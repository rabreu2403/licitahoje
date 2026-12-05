'use strict';
/**
 * Agente Alana (Time de Licitação, etapa 2): faz sozinha o parecer de IA de TODOS os editais abertos selecionados
 * pelo Perfil (nota 3 ou mais, como a lista padrão) ou pelo Catálogo Inteligente, sem esperar o "Acompanhar"
 * (pedido do Roberto, 2026-12-05). Lê no mínimo o Edital e o Termo de Referência.
 *
 * - Roda a cada ALANA_INTERVALO_MIN minutos (padrão 20; 0 desliga), um parecer por vez.
 * - Respeita, por empresa: agente ativo/pausado, gatilho "filtro_perfil", nota mínima e limite por dia.
 * - O parecer vai para revisão da pessoa parceira (aprovar ou descartar); uma vez por dia ela recebe
 *   um e-mail com os pareceres que aguardam revisão.
 * - Usa a mesma geração do parecer de IA (src/parecer.js), com o job description da Alana.
 */
const db = require('./db');
const parecer = require('./parecer');
const T = require('./time-licitacao');

const INTERVALO_MIN = (() => { const n = parseInt(process.env.ALANA_INTERVALO_MIN, 10); return Number.isNaN(n) ? 20 : n; })();

/** Editais que a Alana ainda deve analisar para a empresa (os de nota mais alta e mais urgentes primeiro). */
async function candidatos(companyId, notaMinima, limite) {
  const { whereCompleto } = require('./routes/licitacoes');
  const { where, values } = whereCompleto({ abertas: '1' }, companyId, []);
  values.push(companyId);
  const ci = values.length;
  values.push(Math.min(5, Math.max(3, Number(notaMinima) || 3)));
  const nm = values.length;
  values.push(limite);
  // Selecionados pelo Perfil (nota mínima) ou apontados pelo Catálogo Inteligente / palavra especial ("A verificar").
  const { rows } = await db.query(
    `SELECT l.id FROM licitacoes l
       ${where}
        AND EXISTS (SELECT 1 FROM aderencias a WHERE a.licitacao_id = l.id AND a.company_id = $${ci}
                     AND (a.nota >= $${nm} OR cardinality(a.catalogo) > 0 OR a.verificar))
        AND NOT EXISTS (SELECT 1 FROM pareceres_ia p WHERE p.company_id = $${ci} AND p.licitacao_id = l.id)
        AND NOT EXISTS (SELECT 1 FROM irrelevantes i WHERE i.company_id = $${ci} AND i.licitacao_id = l.id)
      ORDER BY (SELECT max(a.nota) FROM aderencias a WHERE a.licitacao_id = l.id AND a.company_id = $${ci}) DESC,
               l.data_encerramento ASC NULLS LAST, l.id DESC
      LIMIT $${values.length}`, values);
  return rows.map((r) => r.id);
}

/** Quantos pareceres a Alana já começou hoje (horário de Brasília) para a empresa. */
async function feitosHoje(companyId) {
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM pareceres_ia WHERE company_id = $1 AND origem = 'alana' AND cardinality(faltando) = 0
        AND criado_em >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo')`, [companyId]);
  return r.n;
}

/** Números do card da Alana. */
async function numeros(companyId) {
  const { rows: [r] } = await db.query(
    `SELECT count(*) FILTER (WHERE criado_em >= (date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'America/Sao_Paulo'))::int AS hoje,
            count(*) FILTER (WHERE status = 'pronto' AND revisao = 'aguardando')::int AS aguardando,
            count(*) FILTER (WHERE status = 'gerando')::int AS gerando,
            count(*) FILTER (WHERE cardinality(faltando) > 0)::int AS documentos,
            count(*) FILTER (WHERE status = 'pronto' AND conteudo->'termo_referencia'->>'situacao' = 'nao_encontrado')::int AS sem_tr
       FROM pareceres_ia WHERE company_id = $1 AND origem = 'alana'`, [companyId]);
  return r;
}

/** Analisa os próximos editais da empresa (um de cada vez). Retorna quantos pareceres ficaram prontos. */
async function rodarEmpresa(companyId, { maximo = Infinity, log = () => {} } = {}) {
  if (!parecer.configurado()) return { feitos: 0, motivo: 'sem chave da Anthropic' };
  const { agente } = await T.obter(companyId, 'alana');
  if (!agente || !agente.ativo) return { feitos: 0, motivo: 'pausada' };
  if (!agente.gatilhos.includes('filtro_perfil')) return { feitos: 0, motivo: 'gatilho desligado' };
  const resta = Math.min(maximo, agente.config.limite_dia - await feitosHoje(companyId));
  if (resta <= 0) return { feitos: 0, motivo: 'limite do dia' };
  const ids = await candidatos(companyId, agente.config.nota_minima, resta);
  let feitos = 0;
  for (const id of ids) {
    const r = await parecer.iniciar(companyId, id, null, { origem: 'alana' });
    if (!r.ok || !r.pronto) continue;
    if (await r.pronto) feitos += 1;
    log(`[alana] empresa ${companyId}: parecer do edital ${id}`);
  }
  await avisarDocumentos(companyId).catch((e) => console.error('[alana] e-mail documentos:', e.message));
  return { feitos, analisados: ids.length };
}

let rodando = false;
async function rodada() {
  if (rodando) return;
  rodando = true;
  try {
    const { rows } = await db.query(
      `SELECT c.id FROM companies c
        WHERE EXISTS (SELECT 1 FROM empresa_cnpjs e WHERE e.company_id = c.id)
          AND EXISTS (SELECT 1 FROM agentes_time a WHERE a.company_id = c.id AND a.codigo = 'alana' AND a.ativo)
        ORDER BY c.id`);
    for (const { id } of rows) {
      try {
        // No máximo 5 por empresa a cada rodada, para uma empresa não segurar as outras.
        const r = await rodarEmpresa(id, { maximo: 5, log: console.log });
        if (r.feitos) console.log(`[alana] empresa ${id}: ${r.feitos} parecer(es) pronto(s)`);
        await avisarParceira(id).catch((e) => console.error('[alana] e-mail:', e.message));
      } catch (e) {
        console.error(`[alana] empresa ${id}:`, e.message);
      }
    }
  } finally { rodando = false; }
}

/** E-mail diário (a partir das 8h de Brasília) para a pessoa parceira com os pareceres que aguardam revisão. */
async function avisarParceira(companyId, { agora = new Date() } = {}) {
  const hora = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(agora));
  if (hora < 8) return false;
  const { rows: [a] } = await db.query("SELECT aviso_em FROM agentes_time WHERE company_id = $1 AND codigo = 'alana'", [companyId]);
  if (a && a.aviso_em && agora - new Date(a.aviso_em) < 20 * 3600_000) return false;
  const { agente } = await T.obter(companyId, 'alana');
  if (!agente || !agente.ativo) return false;
  let para = agente.parceiro;
  if (!para) {
    const { rows: [adm] } = await db.query("SELECT id, name, email FROM users WHERE company_id = $1 AND role = 'admin' AND active", [companyId]);
    para = adm;
  }
  if (!para) return false;
  const { rows: lista } = await db.query(
    `SELECT p.licitacao_id, p.veredito, l.objeto, l.orgao_nome FROM pareceres_ia p JOIN licitacoes l ON l.id = p.licitacao_id
      WHERE p.company_id = $1 AND p.origem = 'alana' AND p.status = 'pronto' AND p.revisao = 'aguardando'
      ORDER BY CASE p.veredito WHEN 'vale' THEN 0 WHEN 'talvez' THEN 1 ELSE 2 END, p.atualizado_em DESC LIMIT 15`, [companyId]);
  if (!lista.length) return false;
  const { rows: [tot] } = await db.query(
    "SELECT count(*)::int AS n FROM pareceres_ia WHERE company_id = $1 AND origem = 'alana' AND status = 'pronto' AND revisao = 'aguardando'", [companyId]);
  await db.query(`INSERT INTO agentes_time (company_id, codigo, aviso_em) VALUES ($1, 'alana', now())
                  ON CONFLICT (company_id, codigo) DO UPDATE SET aviso_em = now()`, [companyId]);
  const email = require('./email');
  const { appUrl } = require('./compartilhar');
  const { esc } = email;
  const VER = parecer.VEREDITOS;
  await email.enviar({
    para: para.email,
    assunto: `LicitaOK: ${tot.n} parecer(es) da Agente Alana aguardando sua revisão`,
    tipo: 'alana_resumo',
    html: email.html({
      titulo: 'Pareceres da Agente Alana',
      paragrafos: [
        `Olá, ${esc(para.name)}!`,
        `A Agente Alana analisou editais que passaram no filtro do Perfil. ${tot.n === 1 ? 'Um parecer aguarda' : `${tot.n} pareceres aguardam`} a sua revisão:`,
        `<ul style="padding-left:18px;margin:0">${lista.map((p) => `<li style="margin-bottom:6px"><b>${esc(VER[p.veredito] || '')}</b> · ${esc(String(p.objeto || '').slice(0, 160))} <span style="color:#66706a">(${esc(p.orgao_nome || '')})</span></li>`).join('')}</ul>`,
        'Aprove os que valem seguir ou descarte os que não interessam.',
      ],
      botao: { texto: 'Revisar pareceres', href: `${appUrl()}/time/alana/pareceres` },
    }),
  });
  return true;
}

/** Pede à pessoa parceira (ou ao administrador) que envie o Edital/TR que a Alana não conseguiu baixar. Um e-mail por lote novo. */
async function avisarDocumentos(companyId) {
  const { rows: lista } = await db.query(
    `SELECT p.licitacao_id, p.faltando, l.objeto, l.orgao_nome, l.data_encerramento FROM pareceres_ia p JOIN licitacoes l ON l.id = p.licitacao_id
      WHERE p.company_id = $1 AND p.origem = 'alana' AND cardinality(p.faltando) > 0 AND p.docs_avisado_em IS NULL
      ORDER BY l.data_encerramento ASC NULLS LAST LIMIT 20`, [companyId]);
  if (!lista.length) return false;
  const { agente } = await T.obter(companyId, 'alana');
  let para = agente && agente.parceiro;
  if (!para) {
    const { rows: [adm] } = await db.query("SELECT id, name, email FROM users WHERE company_id = $1 AND role = 'admin' AND active ORDER BY id LIMIT 1", [companyId]);
    para = adm;
  }
  await db.query(`UPDATE pareceres_ia SET docs_avisado_em = now() WHERE company_id = $1 AND licitacao_id = ANY($2::bigint[])`,
    [companyId, lista.map((p) => p.licitacao_id)]);
  if (!para) return false;
  const email = require('./email');
  const { appUrl } = require('./compartilhar');
  const { esc } = email;
  await email.enviar({
    para: para.email,
    assunto: `LicitaOK: a Agente Alana precisa de ${lista.length === 1 ? 'um documento' : 'documentos'} para escrever o parecer`,
    tipo: 'alana_documentos',
    html: email.html({
      titulo: 'A Alana precisa da sua ajuda',
      paragrafos: [
        `Olá, ${esc(para.name)}!`,
        `Não consegui baixar o Edital ou o Termo de Referência ${lista.length === 1 ? 'deste edital' : 'destes editais'}. Envie os arquivos e eu escrevo o parecer em seguida:`,
        `<ul style="padding-left:18px;margin:0">${lista.map((p) => `<li style="margin-bottom:6px"><b>Falta: ${esc(p.faltando.join(' e '))}</b> · <a href="${appUrl()}/time/alana/parecer/${p.licitacao_id}">${esc(String(p.objeto || '').slice(0, 160))}</a> <span style="color:#66706a">(${esc(p.orgao_nome || '')})</span></li>`).join('')}</ul>`,
        'Se o TR já está dentro do edital, abra o edital e clique em "Seguir sem esse arquivo".',
      ],
      botao: { texto: 'Enviar documentos', href: `${appUrl()}/time/alana/pareceres?f=documentos` },
    }),
  });
  return true;
}

/** Guarda o Edital ou o TR enviado pela pessoa (etapa 1 do fluxo, onde o parecer já procura arquivos da empresa). */
async function guardarDocumento(companyId, licitacaoId, { tipo, arquivo }, user) {
  const descricao = { edital: 'Edital', tr: 'Termo de Referência' }[tipo];
  if (!descricao) throw Object.assign(new Error('Escolha se o arquivo é o Edital ou o Termo de Referência.'), { publico: true });
  const ehPdfOuZip = /^%PDF-/.test(arquivo.buffer.subarray(0, 5).toString('latin1')) || arquivo.buffer.readUInt32LE(0) === 0x04034b50;
  if (arquivo.buffer.length < 5 || !ehPdfOuZip) throw Object.assign(new Error('Envie o arquivo em PDF (ou ZIP com PDFs).'), { publico: true });
  await db.query(
    `INSERT INTO documentos (company_id, licitacao_id, etapa, nome_arquivo, mime, tamanho, conteudo, descricao, enviado_por)
     VALUES ($1,$2,1,$3,$4,$5,$6,$7,$8)`,
    [companyId, licitacaoId, String(arquivo.nome).slice(0, 250), arquivo.mime, arquivo.buffer.length, arquivo.buffer, descricao, user.id]);
  return descricao;
}

function iniciar() {
  if (!INTERVALO_MIN) return;
  // Começa alguns minutos depois de subir o app, para não disputar com a coleta inicial.
  setTimeout(() => { rodada().catch((e) => console.error('[alana]', e.message)); }, 3 * 60_000).unref();
  setInterval(() => { rodada().catch((e) => console.error('[alana]', e.message)); }, INTERVALO_MIN * 60_000).unref();
}

/** Aprova ou descarta um parecer da Alana (pessoa parceira ou administrador). */
async function revisar(companyId, licitacaoId, decisao, nota, user) {
  if (!['aprovado', 'descartado', 'aguardando'].includes(decisao)) throw new Error('Decisão inválida.');
  const { rowCount } = await db.query(
    `UPDATE pareceres_ia SET revisao = $3, revisao_nota = $4, revisado_por = $5, revisado_em = now()
      WHERE company_id = $1 AND licitacao_id = $2 AND origem = 'alana'`,
    [companyId, licitacaoId, decisao, nota ? String(nota).slice(0, 2000) : null, decisao === 'aguardando' ? null : user.id]);
  return rowCount > 0;
}

async function listar(companyId, filtro = 'aguardando', limite = 200) {
  const cond = {
    aguardando: "p.status = 'pronto' AND p.revisao = 'aguardando'",
    aprovado: "p.revisao = 'aprovado'",
    descartado: "p.revisao = 'descartado'",
    documentos: 'cardinality(p.faltando) > 0',
    andamento: "p.status IN ('gerando', 'erro') AND cardinality(p.faltando) = 0",
  }[filtro] || "p.status = 'pronto' AND p.revisao = 'aguardando'";
  const { rows } = await db.query(
    `SELECT p.licitacao_id, p.status, p.faltando, p.veredito, p.conteudo->>'motivo_veredito' AS motivo, p.conteudo->'termo_referencia'->>'situacao' AS tr,
            p.erro, p.revisao, p.revisao_nota, p.revisado_em, p.atualizado_em, u.name AS revisor,
            l.objeto, l.orgao_nome, l.uf, l.data_encerramento, l.numero,
            (SELECT max(a.nota) FROM aderencias a WHERE a.licitacao_id = l.id AND a.company_id = p.company_id) AS nota,
            EXISTS (SELECT 1 FROM favoritos f WHERE f.company_id = p.company_id AND f.licitacao_id = l.id) AS acompanhado
       FROM pareceres_ia p JOIN licitacoes l ON l.id = p.licitacao_id LEFT JOIN users u ON u.id = p.revisado_por
      WHERE p.company_id = $1 AND p.origem = 'alana' AND ${cond}
      ORDER BY CASE p.veredito WHEN 'vale' THEN 0 WHEN 'talvez' THEN 1 ELSE 2 END, l.data_encerramento ASC NULLS LAST
      LIMIT $2`, [companyId, limite]);
  return rows;
}

module.exports = { iniciar, rodada, rodarEmpresa, avisarDocumentos, guardarDocumento, candidatos, numeros, avisarParceira, revisar, listar, INTERVALO_MIN };
