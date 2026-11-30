'use strict';
/**
 * Arquivos da licitação publicados no PNCP, guardados no banco quando a empresa começa a acompanhar.
 *
 *  - O Edital e o Termo de Referência (PDF, inclusive os que vêm dentro de ZIP) ficam guardados
 *    (bytea), para abrir no app mesmo se o PNCP estiver fora do ar ou o órgão trocar o arquivo.
 *  - Dos demais arquivos (anexos, esclarecimentos, impugnações, respostas) guardamos só o link.
 *  - Os arquivos são da licitação (dados públicos), compartilhados entre as empresas que a acompanham.
 */
const db = require('./db');
const EA = require('./edital-arquivos');

const MAX_DOWNLOADS = 15; // arquivos baixados do PNCP por licitação
const MAX_POR_ARQUIVO = 60 * 1024 * 1024; // ZIPs de "edital e anexos" costumam ser grandes
const MAX_BAIXADO = 120 * 1024 * 1024; // soma dos downloads (ZIPs grandes de edital e anexos)
const RECENTE_MIN = 6 * 60; // não baixa de novo se já baixou há menos de 6 horas (salvo "Baixar de novo")

const TIPOS = { edital: 'Edital', tr: 'Termo de Referência', qa: 'Perguntas e respostas', anexo: 'Anexo' };

// Esclarecimentos, impugnações e respostas publicados como arquivo (testado antes do TR/edital,
// porque "Resposta ao pedido de esclarecimento sobre o Termo de Referência" é pergunta e resposta).
function tipoDoArquivo(tipoInformado, titulo, tipoId) {
  const t = String(`${tipoInformado || ''} | ${titulo || ''}`).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  if (/esclarec|impugna|pergunta|resposta|questionament|recurso|errata|retificac/.test(t)) return 'qa';
  return EA.classificar(tipoInformado, titulo, tipoId);
}

function nomeDoCabecalho(cd) {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd || '');
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return m ? m[1] : null; }
}

async function baixar(url, { timeoutMs = 90_000, maxBytes = MAX_POR_ARQUIVO } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; licitaok/1.0)' }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tam = Number(res.headers.get('content-length') || 0);
    if (tam && tam > maxBytes) throw new Error('arquivo grande demais');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('arquivo grande demais');
    return { buf, tipo: res.headers.get('content-type') || '', nome: nomeDoCabecalho(res.headers.get('content-disposition')) };
  } finally {
    clearTimeout(timer);
  }
}

// Lista de arquivos da compra no PNCP (ativos), com o tipo de cada um.
async function listaPncp(raw) {
  const cnpj = raw && raw.orgaoEntidade && raw.orgaoEntidade.cnpj;
  if (!cnpj || !raw.anoCompra || !raw.sequencialCompra) return null;
  const url = `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${raw.anoCompra}/${raw.sequencialCompra}/arquivos`;
  const { getJson } = require('./sources/http');
  const lista = await getJson(url, { retries: 2, timeoutMs: 30_000 });
  // A API devolve a lista direto; o manual também descreve { documentos: [...] }.
  const itens = Array.isArray(lista) ? lista : (lista && Array.isArray(lista.documentos) ? lista.documentos : []);
  return itens
    .filter((a) => a && a.url && a.statusAtivo !== false)
    .map((a) => ({
      titulo: a.titulo || a.tipoDocumentoNome || `Arquivo ${a.sequencialDocumento || ''}`.trim(),
      tipoInformado: a.tipoDocumentoNome || null,
      tipoId: a.tipoDocumentoId || null,
      url: a.url,
      seq: a.sequencialDocumento || 0,
      tipo: tipoDoArquivo(a.tipoDocumentoNome, a.titulo, a.tipoDocumentoId),
    }));
}

// Baixa os arquivos (Edital e TR primeiro; perguntas e respostas só como link).
async function baixarArquivos(lista) {
  const peso = { edital: 0, tr: 0, anexo: 1, qa: 2 };
  const fila = [...lista].sort((a, b) => peso[a.tipo] - peso[b.tipo] || a.seq - b.seq);
  const baixados = [];
  const ignorados = [];
  let total = 0;
  for (const a of fila) {
    if (a.tipo === 'qa') continue;
    if (baixados.length >= MAX_DOWNLOADS || total >= MAX_BAIXADO) { ignorados.push(`${a.titulo} (limite de arquivos)`); continue; }
    try {
      const r = await baixar(a.url, { maxBytes: Math.min(MAX_POR_ARQUIVO, MAX_BAIXADO - total) });
      total += r.buf.length;
      const nome = r.nome && !String(a.titulo).toLowerCase().includes(String(r.nome).toLowerCase()) ? `${a.titulo} (${r.nome})` : a.titulo;
      baixados.push({ titulo: nome, tipoInformado: a.tipoInformado, tipoId: a.tipoId, buf: r.buf, url: a.url });
    } catch (e) {
      ignorados.push(`${a.titulo} (${e.message})`);
    }
  }
  return { baixados, ignorados };
}

const emAndamento = new Map();

/**
 * Baixa e guarda os arquivos da licitação. Retorna { baixados, ignorados, semPncp } — os arquivos
 * baixados (em memória) servem ao parecer de IA sem baixar de novo.
 * Sem forcar, não faz nada se já baixou há pouco (retorna { recente: true }).
 */
function guardar(licitacaoId, { forcar = false } = {}) {
  // Duas chamadas ao mesmo tempo (ex.: acompanhar e parecer) usam o mesmo download.
  if (emAndamento.has(licitacaoId)) return emAndamento.get(licitacaoId);
  const p = executar(licitacaoId, forcar).finally(() => emAndamento.delete(licitacaoId));
  emAndamento.set(licitacaoId, p);
  return p;
}

async function executar(licitacaoId, forcar) {
  const { rows: [l] } = await db.query('SELECT id, raw, arquivos_em FROM licitacoes WHERE id=$1', [licitacaoId]);
  if (!l) return { baixados: [], ignorados: [], semPncp: true };
  if (!forcar && l.arquivos_em && Date.now() - new Date(l.arquivos_em).getTime() < RECENTE_MIN * 60_000) return { recente: true, baixados: [], ignorados: [] };
  let lista;
  try {
    lista = await listaPncp(l.raw);
  } catch (e) {
    await db.query('UPDATE licitacoes SET arquivos_erro=$2 WHERE id=$1', [licitacaoId, `Não foi possível consultar o PNCP (${e.message}).`]);
    return { baixados: [], ignorados: [`Lista de arquivos do PNCP (${e.message})`] };
  }
  if (!lista) {
    await db.query("UPDATE licitacoes SET arquivos_em=now(), arquivos_erro='Esta licitação não tem identificação do PNCP; os arquivos não puderam ser baixados.' WHERE id=$1", [licitacaoId]);
    return { baixados: [], ignorados: [], semPncp: true };
  }
  const { baixados, ignorados } = await baixarArquivos(lista);

  // Guarda: Edital e TR com o conteúdo (PDF; os de dentro do ZIP também); o resto só com o link.
  const linhas = [];
  const comConteudo = new Set();
  for (const b of baixados) {
    const { pdfs } = EA.extrairPdfs([b]);
    for (const p of pdfs) {
      if (p.tipo === 'anexo') continue;
      linhas.push({ tipo: p.tipo, titulo: p.titulo, url: b.url, conteudo: p.buf });
      comConteudo.add(b.url);
    }
  }
  for (const a of lista) {
    if (comConteudo.has(a.url) && a.tipo !== 'qa') continue;
    linhas.push({ tipo: a.tipo, titulo: a.titulo, url: a.url, conteudo: null });
  }
  await db.tx(async (c) => {
    await c.query('DELETE FROM licitacao_arquivos WHERE licitacao_id=$1', [licitacaoId]);
    for (const [i, r] of linhas.entries()) {
      await c.query(
        `INSERT INTO licitacao_arquivos (licitacao_id, tipo, titulo, url_origem, tamanho, conteudo, ordem)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [licitacaoId, r.tipo, r.titulo.slice(0, 500), r.url, r.conteudo ? r.conteudo.length : null, r.conteudo, i]);
    }
    await c.query('UPDATE licitacoes SET arquivos_em=now(), arquivos_erro=NULL WHERE id=$1', [licitacaoId]);
  });
  return { baixados, ignorados };
}

// Lista para a tela (sem o conteúdo), na ordem Edital, TR, perguntas e respostas, anexos.
async function listar(licitacaoId) {
  const { rows } = await db.query(
    `SELECT id, tipo, titulo, url_origem, tamanho, (conteudo IS NOT NULL) AS guardado, criado_em
       FROM licitacao_arquivos WHERE licitacao_id=$1
      ORDER BY CASE tipo WHEN 'edital' THEN 0 WHEN 'tr' THEN 1 WHEN 'qa' THEN 2 ELSE 3 END, ordem`, [licitacaoId]);
  return rows;
}

async function situacao(licitacaoId) {
  const { rows: [l] } = await db.query('SELECT arquivos_em, arquivos_erro FROM licitacoes WHERE id=$1', [licitacaoId]);
  return { baixando: emAndamento.has(licitacaoId), em: l && l.arquivos_em, erro: l && l.arquivos_erro };
}

async function conteudo(licitacaoId, arquivoId) {
  const { rows: [a] } = await db.query('SELECT titulo, conteudo FROM licitacao_arquivos WHERE id=$1 AND licitacao_id=$2 AND conteudo IS NOT NULL', [arquivoId, licitacaoId]);
  return a || null;
}

module.exports = { TIPOS, tipoDoArquivo, nomeDoCabecalho, guardar, listar, situacao, conteudo };
