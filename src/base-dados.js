'use strict';
/**
 * Plataforma > Base de Dados: espaço usado no PostgreSQL x limite do plano, contagens e limpeza opcional.
 *
 * Três limpezas, todas DESLIGADAS por padrão (o administrador liga cada uma na tela):
 *  1. editais com prazo já passado que nenhuma empresa acompanha;
 *  2. avisos de Diário Oficial antigos que nunca acharam o edital na fonte (sem par);
 *  3. avisos de Diário Oficial já ligados a um edital cujo prazo passou.
 *
 * Proteções: nunca apaga edital com registro de usuário (acompanhamento, processo, análise, documentos,
 * questionamentos, preços, contestações, "não tem relevância", parecer da IA...). A lista de tabelas protegidas
 * sai do próprio banco (toda tabela com chave para licitacoes, menos as calculadas em DERIVADAS), então uma
 * tabela nova de usuário já nasce protegida. Antes de apagar, faz backup do banco (src/backup.js); se o
 * backup falhar, nada é apagado. Roda sozinha uma vez por dia quando alguma opção está ligada.
 */
const db = require('./db');

// Tabelas calculadas pelo sistema: podem sair junto com o edital (ON DELETE CASCADE / SET NULL).
const DERIVADAS = new Set(['aderencias', 'notificacoes', 'licitacao_arquivos', 'avisos_diario']);
const LOTE = 500;
const TRAVA = 774500; // advisory lock: uma limpeza por vez, mesmo com mais de uma instância do app
const PADRAO = { excluir_editais: false, excluir_avisos: false, excluir_avisos_casados: false, carencia_dias: 30, avisos_dias: 60, limite_gb: 100 };

const estado = { rodando: false, etapa: null, inicio: null, editais: 0, avisos: 0, avisos_casados: 0 };

async function lerConfig() {
  const { rows: [c] } = await db.query('SELECT * FROM base_dados_config WHERE id = 1');
  return { ...PADRAO, ...(c || {}), limite_gb: Number((c && c.limite_gb) || PADRAO.limite_gb) };
}

const inteiro = (v, min, max, padrao) => {
  if (v == null || String(v).trim() === '') return padrao;
  const n = Math.round(Number(String(v).replace(',', '.')));
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
};

/** Normaliza o formulário da tela (checkbox ausente = desligado). */
function lerFormulario(body = {}) {
  const ligado = (v) => v === 'on' || v === '1' || v === true || v === 'true';
  const gb = String(body.limite_gb ?? '').trim() === '' ? NaN : Number(String(body.limite_gb).replace(',', '.'));
  return {
    excluir_editais: ligado(body.excluir_editais),
    excluir_avisos: ligado(body.excluir_avisos),
    excluir_avisos_casados: ligado(body.excluir_avisos_casados),
    carencia_dias: inteiro(body.carencia_dias, 0, 3650, PADRAO.carencia_dias),
    avisos_dias: inteiro(body.avisos_dias, 15, 3650, PADRAO.avisos_dias),
    limite_gb: Number.isFinite(gb) && gb > 0 && gb <= 100000 ? Math.round(gb * 100) / 100 : PADRAO.limite_gb,
  };
}

async function salvarConfig(cfg, userId) {
  await db.query(
    `INSERT INTO base_dados_config (id, excluir_editais, excluir_avisos, excluir_avisos_casados, carencia_dias, avisos_dias, limite_gb, atualizado_em, atualizado_por)
     VALUES (1, $1, $2, $3, $4, $5, $6, now(), $7)
     ON CONFLICT (id) DO UPDATE SET excluir_editais = $1, excluir_avisos = $2, excluir_avisos_casados = $3,
       carencia_dias = $4, avisos_dias = $5, limite_gb = $6, atualizado_em = now(), atualizado_por = $7`,
    [cfg.excluir_editais, cfg.excluir_avisos, cfg.excluir_avisos_casados, cfg.carencia_dias, cfg.avisos_dias, cfg.limite_gb, userId || null]);
}

// Tabelas com registro de usuário ligado ao edital (lidas do banco): o edital com qualquer uma delas fica.
async function tabelasProtegidas() {
  const { rows } = await db.query(
    `SELECT DISTINCT c.conrelid::regclass::text AS tabela, a.attname AS coluna
       FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confrelid = 'licitacoes'::regclass AND cardinality(c.conkey) = 1
      ORDER BY 1`);
  return rows.filter((r) => !DERIVADAS.has(r.tabela.replace(/^public\./, '').replace(/"/g, '')));
}

const ident = (s) => String(s).split('.').map((p) => `"${p.replace(/"/g, '')}"`).join('.');

/** Condição SQL "o edital l tem registro de usuário". */
function sqlProtegida(tabelas, alias = 'l') {
  if (!tabelas.length) return 'false';
  return '(' + tabelas.map((t) => `EXISTS (SELECT 1 FROM ${ident(t.tabela)} p WHERE p.${ident(t.coluna)} = ${alias}.id)`).join(' OR ') + ')';
}

/**
 * Condição SQL "o prazo do edital l já passou há mais de $1 dias". Sem data de encerramento nem de abertura,
 * conta a publicação + 90 dias (senão 40% da base nunca sairia).
 */
function sqlPrazoPassou(alias = 'l', param = '$1') {
  return `COALESCE(${alias}.data_encerramento, ${alias}.data_abertura, ${alias}.data_publicacao + interval '90 days', ${alias}.created_at + interval '90 days')
          < now() - make_interval(days => ${param}::int)`;
}

function consultas(protegidas) {
  const prot = sqlProtegida(protegidas, 'l');
  return {
    editais: `FROM licitacoes l WHERE ${sqlPrazoPassou('l', '$1')} AND NOT ${prot}`,
    avisos: `FROM avisos_diario a WHERE a.licitacao_id IS NULL AND COALESCE(a.data_publicacao, a.created_at) < now() - make_interval(days => $1::int)`,
    avisosCasados: `FROM avisos_diario a JOIN licitacoes l ON l.id = a.licitacao_id WHERE ${sqlPrazoPassou('l', '$1')} AND NOT ${prot}`,
  };
}

/** Números da tela: espaço, tamanho das tabelas, editais e o que cada limpeza apagaria agora. */
async function resumo() {
  const cfg = await lerConfig();
  const protegidas = await tabelasProtegidas();
  const q = consultas(protegidas);
  const prot = sqlProtegida(protegidas, 'l');
  const [{ rows: [esp] }, { rows: tabelas }, { rows: [ed] }, { rows: [av] }, { rows: [lim] }, { rows: historico }] = await Promise.all([
    db.query('SELECT pg_database_size(current_database())::bigint AS bytes'),
    db.query(`SELECT c.relname AS tabela, pg_total_relation_size(c.oid)::bigint AS bytes, c.reltuples::bigint AS linhas
                FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 2 DESC LIMIT 10`),
    db.query(`SELECT count(*)::int AS total,
                     count(*) FILTER (WHERE NOT l.oculta)::int AS visiveis,
                     count(*) FILTER (WHERE COALESCE(l.data_encerramento, l.data_abertura) >= now())::int AS abertos,
                     count(*) FILTER (WHERE l.data_encerramento IS NULL AND l.data_abertura IS NULL)::int AS sem_data,
                     count(*) FILTER (WHERE ${sqlPrazoPassou('l', '0')})::int AS passados,
                     count(*) FILTER (WHERE ${prot})::int AS acompanhados
                FROM licitacoes l`),
    db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE licitacao_id IS NULL)::int AS sem_par,
                     count(*) FILTER (WHERE licitacao_id IS NOT NULL)::int AS casados FROM avisos_diario`),
    db.query(`SELECT (SELECT count(*) ${q.editais})::int AS editais,
                     (SELECT count(*) ${q.avisos.replace('$1', '$2')})::int AS avisos,
                     (SELECT count(*) ${q.avisosCasados})::int AS avisos_casados`, [cfg.carencia_dias, cfg.avisos_dias]),
    db.query('SELECT * FROM base_dados_limpezas ORDER BY id DESC LIMIT 20'),
  ]);
  const limiteBytes = cfg.limite_gb * 1024 ** 3;
  return {
    cfg,
    espaco: { bytes: Number(esp.bytes), limiteBytes, pct: Math.min(100, (Number(esp.bytes) / limiteBytes) * 100) },
    tabelas: tabelas.map((t) => ({ ...t, bytes: Number(t.bytes), linhas: Math.max(0, Number(t.linhas)) })),
    editais: ed,
    avisos: av,
    apagaria: lim,
    protegidas: protegidas.map((t) => t.tabela),
    historico,
    estado: { ...estado },
  };
}

async function apagarEmLotes(coluna, sqlSelecionar, params, apagar, chave) {
  let total = 0;
  for (;;) {
    const n = await db.tx(async (c) => {
      const { rows } = await c.query(`SELECT ${coluna} AS id ${sqlSelecionar} ORDER BY ${coluna} LIMIT ${LOTE}`, params);
      if (!rows.length) return 0;
      await apagar(c, rows.map((r) => r.id));
      return rows.length;
    });
    total += n;
    estado[chave] = total;
    if (n < LOTE) return total;
  }
}

/**
 * Faz a limpeza das opções LIGADAS. Backup antes; se o backup falhar, não apaga nada.
 * Retorna o registro gravado em base_dados_limpezas (ou null se não havia nada a fazer / já rodando).
 */
async function executar({ motivo = 'manual', log = console.log, backup = require('./backup') } = {}) {
  if (estado.rodando) return null;
  const cfg = await lerConfig();
  if (!cfg.excluir_editais && !cfg.excluir_avisos && !cfg.excluir_avisos_casados) return null;
  const trava = await db.pool.connect();
  try {
    const { rows: [t] } = await trava.query('SELECT pg_try_advisory_lock($1) AS ok', [TRAVA]);
    if (!t.ok) return null;
    Object.assign(estado, { rodando: true, etapa: 'contando', inicio: new Date(), editais: 0, avisos: 0, avisos_casados: 0 });
    const { rows: [reg] } = await db.query(
      `INSERT INTO base_dados_limpezas (motivo, opcoes, bytes_antes) VALUES ($1, $2, pg_database_size(current_database())) RETURNING id`,
      [motivo, JSON.stringify({ excluir_editais: cfg.excluir_editais, excluir_avisos: cfg.excluir_avisos, excluir_avisos_casados: cfg.excluir_avisos_casados, carencia_dias: cfg.carencia_dias, avisos_dias: cfg.avisos_dias })]);
    const fim = async (campos) => {
      const { rows: [r] } = await db.query(
        `UPDATE base_dados_limpezas SET fim = now(), editais = $2, avisos = $3, avisos_casados = $4, backup = $5, erro = $6,
                bytes_depois = pg_database_size(current_database()) WHERE id = $1 RETURNING *`,
        [reg.id, estado.editais, estado.avisos, estado.avisos_casados, campos.backup || null, campos.erro || null]);
      return r;
    };
    try {
      const protegidas = await tabelasProtegidas();
      const q = consultas(protegidas);
      const { rows: [n] } = await db.query(
        `SELECT (SELECT count(*) ${q.editais})::int AS editais, (SELECT count(*) ${q.avisos.replace('$1', '$2')})::int AS avisos,
                (SELECT count(*) ${q.avisosCasados})::int AS avisos_casados`, [cfg.carencia_dias, cfg.avisos_dias]);
      const vai = (cfg.excluir_editais && n.editais) || (cfg.excluir_avisos && n.avisos) || (cfg.excluir_avisos_casados && n.avisos_casados);
      if (!vai) return await fim({});
      estado.etapa = 'backup';
      const b = await backup.fazerAsync({ motivo: 'antes-limpeza-base' });
      if (!b.ok) throw new Error(`backup do banco falhou (${b.erro}); nada foi apagado`);
      // Avisos casados primeiro (os de editais que vão sair também iriam junto, abaixo).
      if (cfg.excluir_avisos_casados) {
        estado.etapa = 'avisos de diário já ligados ao edital';
        await apagarEmLotes('a.id', q.avisosCasados, [cfg.carencia_dias],
          (c, ids) => c.query('DELETE FROM avisos_diario WHERE id = ANY($1::bigint[])', [ids]), 'avisos_casados');
      }
      if (cfg.excluir_avisos) {
        estado.etapa = 'avisos de diário sem par';
        await apagarEmLotes('a.id', q.avisos, [cfg.avisos_dias],
          (c, ids) => c.query('DELETE FROM avisos_diario WHERE id = ANY($1::bigint[])', [ids]), 'avisos');
      }
      if (cfg.excluir_editais) {
        estado.etapa = 'editais vencidos não acompanhados';
        await apagarEmLotes('l.id', q.editais, [cfg.carencia_dias], async (c, ids) => {
          // O aviso de diário ligado a um edital que sai vai junto: solto, ele voltaria a aparecer como "sem par".
          await c.query('DELETE FROM avisos_diario WHERE licitacao_id = ANY($1::bigint[])', [ids]);
          await c.query('DELETE FROM licitacoes WHERE id = ANY($1::bigint[])', [ids]);
        }, 'editais');
      }
      estado.etapa = 'liberando espaço';
      // VACUUM comum: libera o espaço para reuso sem travar as tabelas (não encolhe o arquivo na hora).
      for (const tab of ['avisos_diario', 'licitacoes', 'aderencias', 'notificacoes', 'licitacao_arquivos']) {
        await db.query(`VACUUM (ANALYZE) ${tab}`).catch((e) => log(`[base] vacuum ${tab}: ${e.message}`));
      }
      const r = await fim({ backup: require('path').basename(b.arquivo) });
      log(`[base] limpeza ${motivo}: ${r.editais} edital(is), ${r.avisos} aviso(s) sem par, ${r.avisos_casados} aviso(s) ligados`);
      return r;
    } catch (e) {
      log(`[base] limpeza falhou: ${e.message}`);
      return await fim({ erro: e.message });
    }
  } finally {
    Object.assign(estado, { rodando: false, etapa: null });
    await trava.query('SELECT pg_advisory_unlock($1)', [TRAVA]).catch(() => {});
    trava.release();
  }
}

/** Começa em segundo plano (para a tela não esperar). */
function iniciar({ motivo = 'manual', log = console.log } = {}) {
  if (estado.rodando) return false;
  executar({ motivo, log }).catch((e) => log(`[base] ${e.message}`));
  return true;
}

/** Limpeza automática: confere a cada hora; roda se alguma opção estiver ligada e a última foi há 23 h ou mais. */
function agendar({ log = console.log } = {}) {
  const tick = async () => {
    try {
      const cfg = await lerConfig();
      if (!cfg.excluir_editais && !cfg.excluir_avisos && !cfg.excluir_avisos_casados) return;
      const { rows: [u] } = await db.query(`SELECT max(inicio) AS em FROM base_dados_limpezas WHERE motivo = 'automática' AND erro IS NULL`);
      if (u.em && Date.now() - new Date(u.em).getTime() < 23 * 3600_000) return;
      await executar({ motivo: 'automática', log });
    } catch (e) { log(`[base] agendamento: ${e.message}`); }
  };
  setTimeout(tick, 20 * 60_000); // depois da subida, do backup e das migrações
  setInterval(tick, 60 * 60_000);
}

module.exports = { TRAVA, lerConfig, lerFormulario, salvarConfig, resumo, executar, iniciar, agendar, estado, tabelasProtegidas, sqlProtegida, sqlPrazoPassou, DERIVADAS, PADRAO };
