'use strict';
/**
 * Diário Oficial do Município de Belo Horizonte (DOM, https://dom-web.pbh.gov.br). API pública conferida em 02/12/2026:
 *   GET https://api-dom.pbh.gov.br/api/v1/edicoes/buscarpublicacaopordata?data=AAAA-MM-DD
 *     -> { data: [{ id, numero_edicao, tipo_edicao ('P' normal, 'E' extra), documento_jornal: { nome_minio, prefix } }] }
 *   GET /api/v1/edicoes/<id>/sumario -> árvore de órgãos (tipo 'O') e atos (tipo 'A', com categoria, órgão,
 *     descricao e documento_ato.nome_minio)
 *   GET /api/v1/documentos/<nome_minio>?prefix=<prefix do jornal da edição> -> HTML do ato
 * Só baixamos os atos das categorias de licitação (LICITAÇÃO, EDITAL, CHAMAMENTO PÚBLICO).
 */
const http = require('../http');
const { addDays, sleep } = http;

const API = 'https://api-dom.pbh.gov.br/api/v1';
const SITE = 'https://dom-web.pbh.gov.br';
const CATEGORIAS = /licita|edital|chamamento/i;
const pad = (n) => String(n).padStart(2, '0');

function atosDoSumario(nos, out = []) {
  for (const n of nos || []) {
    if (n.tipo === 'A') out.push(n);
    if (n.filhos) atosDoSumario(n.filhos, out);
  }
  return out;
}

function textoDoHtml(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|tr|li|h\d)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&([a-z]+);/gi, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', ordm: 'º', ordf: 'ª', deg: '°' }[e.toLowerCase()] || decodeEntidade(e) || m))
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// &Ccedil; &atilde; &eacute; ... -> letra acentuada
function decodeEntidade(e) {
  const m = e.match(/^([a-zA-Z])(acute|grave|circ|tilde|uml|cedil)$/);
  if (!m) return null;
  const marca = { acute: '́', grave: '̀', circ: '̂', tilde: '̃', uml: '̈', cedil: '̧' }[m[2]];
  return (m[1] + marca).normalize('NFC');
}

async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const api = cfg.api || API;
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const r = (await http.getJson(`${api}/edicoes/buscarpublicacaopordata?data=${d}`, { timeoutMs: 60000 })) || {};
    const edicoes = Array.isArray(r.data) ? r.data : [];
    if (!edicoes.length) { log(`  ${d}: sem edição`); continue; }
    for (const ed of edicoes) {
      const prefix = (ed.documento_jornal && ed.documento_jornal.prefix) || d.replace(/-/g, '');
      const s = (await http.getJson(`${api}/edicoes/${ed.id}/sumario`, { timeoutMs: 60000 })) || {};
      const atos = atosDoSumario(s.data).filter((a) => CATEGORIAS.test((a.categoria && a.categoria.nome_categoria) || ''));
      const lote = [];
      let falhas = 0;
      for (const a of atos) {
        const minio = a.documento_ato && a.documento_ato.nome_minio;
        if (!minio) continue;
        let html;
        try {
          html = await http.getText(`${api}/documentos/${minio}?prefix=${prefix}`, { timeoutMs: 60000, retries: 2 });
        } catch (e) {
          falhas++;
          continue;
        }
        lote.push({
          id: `pbh-${a.id}`,
          title: a.descricao,
          excerpt: textoDoHtml(html).slice(0, 4000),
          date: `${d}T12:00:00-03:00`,
          orgao: a.orgao && a.orgao.nome_orgao,
          categoria: a.categoria && a.categoria.nome_categoria,
          edicao: ed.id,
        });
        await sleep(200);
      }
      log(`  ${d} (edição ${ed.numero_edicao}${ed.tipo_edicao === 'E' ? ', extra' : ''}): ${lote.length} atos de licitação`);
      if (atos.length && !lote.length && falhas) throw new Error(`nenhum ato do DOM de BH pôde ser baixado (${falhas} falha(s))`);
      if (lote.length) yield lote;
    }
  }
}

module.exports = {
  uf: 'MG',
  municipio: 'Belo Horizonte',
  esfera: 'Municipal',
  nome: 'Diário Oficial do Município de Belo Horizonte',
  site: SITE,
  publicacoes,
  atosDoSumario,
  textoDoHtml,
  link: (it, cfg = {}) => (it.edicao ? `${cfg.site || SITE}/visualizacao/edicao/${it.edicao}` : null),
  orgaos: (it) => ({ orgao: it.orgao || 'Prefeitura de Belo Horizonte', unidade: null }),
};
