'use strict';
const db = require('./db');
const config = require('./config');
const { CONECTORES } = require('./sources');
const aderencia = require('./aderencia');
const alertas = require('./alertas');
const plataformas = require('./plataformas');
const saude = require('./saude-fontes');
const diarios = require('./diarios');

const COLS = [
  'numero_controle_pncp', 'numero', 'processo', 'objeto', 'informacao_complementar', 'modalidade_id', 'modalidade',
  'modo_disputa', 'situacao', 'srp', 'orgao_cnpj', 'orgao_nome', 'esfera', 'unidade_nome', 'uf', 'municipio',
  'codigo_ibge', 'valor_estimado', 'data_publicacao', 'data_abertura', 'data_encerramento', 'link', 'link_origem', 'plataforma', 'raw',
];

const UPSERT_SQL = `
  INSERT INTO licitacoes (chave, fontes, ${COLS.join(', ')})
  VALUES ($1, $2::text[], ${COLS.map((_, i) => `$${i + 3}`).join(', ')})
  ON CONFLICT (chave) DO UPDATE SET
    fontes = ARRAY(SELECT DISTINCT unnest(licitacoes.fontes || EXCLUDED.fontes)),
    ${COLS.map((c) => `${c} = COALESCE(EXCLUDED.${c}, licitacoes.${c})`).join(',\n    ')},
    updated_at = now()
  RETURNING (xmax = 0) AS inserted`;

// Regras do tipo 'plataforma': marca registros cujo link de origem pertence ao domínio da plataforma.
function plataformaTagger(fontes) {
  const regras = fontes
    .filter((f) => f.tipo === 'plataforma' && f.ativo)
    .map((f) => ({ slug: f.slug, dominios: ((f.config && f.config.dominios) || []).map((d) => String(d).toLowerCase()) }));
  return (item) => {
    const url = String(item.link_origem || '').toLowerCase();
    let host = '';
    try { host = new URL(url).hostname; } catch { host = url; }
    for (const r of regras) {
      if (r.dominios.some((d) => host === d || host.endsWith(`.${d}`) || url.includes(d))) item.fontes.push(r.slug);
    }
    return item;
  };
}

async function upsertBatch(items) {
  let novos = 0;
  await db.tx(async (client) => {
    for (const it of items) {
      if (!it || !it.chave) continue;
      if (!it.plataforma) it.plataforma = plataformas.detectar(it);
      const vals = COLS.map((c) => (c === 'raw' ? JSON.stringify(it.raw ?? null) : it[c] ?? null));
      const fontes = it.fontes && it.fontes.length ? it.fontes : [it.fonte || 'desconhecida'];
      const { rows } = await client.query(UPSERT_SQL, [it.chave, fontes, ...vals]);
      if (rows[0] && rows[0].inserted) novos++;
    }
  });
  return novos;
}

const LOCK_ID = 774411; // advisory lock: evita duas sincronizações simultâneas

async function runSync({ sources, log = console.log } = {}) {
  const lock = await db.pool.connect();
  try {
    const { rows } = await lock.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID]);
    if (!rows[0].ok) {
      log('[sync] já existe uma sincronização em andamento; ignorando.');
      return { skipped: true };
    }
    // Execuções que ficaram "running" (ex.: servidor reiniciado) são marcadas como interrompidas.
    await db.query("UPDATE sync_runs SET status='interrompida', finished_at=now() WHERE status='running'");

    const { rows: todas } = await db.query('SELECT * FROM fontes ORDER BY id');
    const tag = plataformaTagger(todas);
    const filtro = sources && sources.length ? sources : config.sync.sources;
    const alvo = todas.filter((f) => f.ativo && CONECTORES[f.tipo] && (!filtro.length || filtro.includes(f.slug) || filtro.includes('todas')));

    const resumo = {};
    for (const fonte of alvo) {
      const conector = CONECTORES[fonte.tipo];
      const { rows: [run] } = await db.query('INSERT INTO sync_runs (fonte) VALUES ($1) RETURNING id', [fonte.slug]);
      let recebidos = 0;
      let novos = 0;
      // Guarda as falhas parciais que o conector registra no log (ex.: um arquivo do dia que não baixou),
      // para a tela Fontes e o aviso de fonte com problema (src/saude-fontes.js).
      const falhas = [];
      const logFonte = (m) => { if (saude.FALHA_LOG.test(String(m))) falhas.push(String(m).trim()); log(m); };
      log(`[sync] ${fonte.nome}: iniciando`);
      try {
        const it = conector.fetchAll({ fonte, daysBack: config.sync.daysBack, maxPages: config.sync.maxPages, log: logFonte });
        for await (const batch of it) {
          const itens = batch.map((x) => tag({ ...x, fontes: [fonte.slug] }));
          recebidos += itens.length;
          // Diário Oficial: o aviso não vira licitação própria (duplicaria o edital da fonte original, que tem os
          // documentos); fica em avisos_diario para localizar o edital e apontar plataformas não mapeadas.
          novos += diarios.ehDiario(fonte) ? await diarios.guardar(itens, fonte.slug) : await upsertBatch(itens);
          await db.query('UPDATE sync_runs SET recebidos=$2, novos=$3 WHERE id=$1', [run.id, recebidos, novos]);
        }
        await db.query("UPDATE sync_runs SET status='ok', finished_at=now(), recebidos=$2, novos=$3, mensagem=$4 WHERE id=$1",
          [run.id, recebidos, novos, falhas.length ? falhas.slice(0, 5).join(' | ').slice(0, 1000) : null]);
        log(`[sync] ${fonte.nome}: ${recebidos} recebidos, ${novos} novos`);
      } catch (e) {
        await db.query("UPDATE sync_runs SET status='erro', finished_at=now(), recebidos=$2, novos=$3, mensagem=$4 WHERE id=$1",
          [run.id, recebidos, novos, String(e.message || e).slice(0, 1000)]);
        log(`[sync] ${fonte.nome}: ERRO ${e.message}`);
      }
      resumo[fonte.slug] = { recebidos, novos };
    }
    saude.limpar();
    // Liga os avisos dos diários às licitações das fontes mapeadas (e completa a plataforma da disputa).
    resumo.diarios = await diarios.casarPendentes({ log }).catch((e) => { log(`[diarios] ${e.message}`); return null; });
    // Depois da coleta: calcula a aderência dos editais novos para cada CNPJ e envia os alertas de WhatsApp.
    try {
      resumo.licitantes = await require('./licitante').enriquecer({ log }).catch((e) => { log(`[licitante] ${e.message}`); return null; });
      resumo.aderencias = await aderencia.pontuar({ log });
      resumo.alertas = await alertas.enviarAlertas({ log });
    } catch (e) {
      log(`[sync] aderência/alertas falhou: ${e.message}`);
    }
    return resumo;
  } finally {
    await lock.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    lock.release();
  }
}

function startScheduler() {
  const min = config.sync.intervalMinutes;
  if (!min || min <= 0) return;
  const tick = () => runSync().catch((e) => console.error('[sync] falha:', e));
  setTimeout(tick, 15_000); // primeira execução logo após subir
  setInterval(tick, min * 60_000);
  console.log(`[sync] sincronização automática a cada ${min} min`);
}

module.exports = { runSync, upsertBatch, startScheduler, plataformaTagger };
