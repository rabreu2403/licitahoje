'use strict';
/**
 * Conector: Diário Oficial da União (Imprensa Nacional - https://www.in.gov.br), Seção 3
 * (avisos de licitação e contratos). Usa a busca pública do portal, que devolve os
 * resultados em um bloco JSON dentro do HTML.
 *
 * config: { "termos": ["aviso de licitação", "pregão eletrônico"], "secao": "do3" }
 */
const { getText, sleep, addDays, pick } = require('./http');
const { stripHtml, detectarModalidade, detectarValor, dataBr, hash } = require('./text');

const BASE = 'https://www.in.gov.br';
const pad = (n) => String(n).padStart(2, '0');
const dmy = (d) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;

function extrairResultados(html) {
  const m = html.match(/<script[^>]*id="_br_com_seatecnologia_in_buscadou_BuscaDouPortlet_params"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  try {
    const data = JSON.parse(m[1]);
    return data.jsonArray || [];
  } catch {
    return [];
  }
}

function normalize(it, slug) {
  const titulo = stripHtml(pick(it, 'title', 'titulo') || '');
  const conteudo = stripHtml(pick(it, 'content', 'abstract') || '');
  const orgao = (pick(it, 'hierarchyStr') || '').split('/').map((s) => s.trim()).filter(Boolean);
  const link = it.urlTitle ? `${BASE}/web/dou/-/${it.urlTitle}` : null;
  const texto = `${titulo} ${conteudo}`;
  return {
    chave: `${slug}:${it.urlTitle || hash(texto)}`,
    numero: (titulo.match(/n[ºo°.]\s*([\d./-]+)/i) || [])[1] || null,
    objeto: conteudo ? `${titulo} — ${conteudo}` : titulo,
    ...detectarModalidade(texto),
    situacao: 'Publicado no DOU',
    orgao_nome: orgao[0] || null,
    unidade_nome: orgao.length > 1 ? orgao[orgao.length - 1] : null,
    esfera: 'Federal',
    valor_estimado: detectarValor(conteudo),
    data_publicacao: dataBr(pick(it, 'pubDate')),
    link,
    link_origem: link,
    raw: it,
  };
}

async function* fetchAll({ fonte, daysBack = 3, maxPages = 20, log = console.log }) {
  const cfg = fonte.config || {};
  const termos = cfg.termos && cfg.termos.length ? cfg.termos : ['aviso de licitação'];
  const hoje = new Date();
  for (const termo of termos) {
    const vistos = new Set();
    for (let page = 1; page <= Math.min(maxPages, 20); page++) {
      const qs = new URLSearchParams({
        q: `"${termo}"`,
        s: cfg.secao || 'do3',
        exactDate: 'personalizado',
        publishFrom: dmy(addDays(hoje, -daysBack)),
        publishTo: dmy(hoje),
        sortType: '0',
        delta: '75',
        currentPage: String(page),
      });
      let html;
      try {
        html = await getText(`${BASE}/consulta/-/buscar/dou?${qs}`);
      } catch (e) {
        log(`  [${fonte.slug}] "${termo}" falhou: ${e.message}`);
        break;
      }
      const itens = extrairResultados(html || '').filter((it) => !vistos.has(it.urlTitle));
      if (!itens.length) break;
      itens.forEach((it) => vistos.add(it.urlTitle));
      if (page === 1) log(`  [${fonte.slug}] "${termo}": coletando`);
      yield itens.map((it) => normalize(it, fonte.slug));
      if (itens.length < 75) break;
      await sleep(800);
    }
  }
}

module.exports = { tipo: 'dou', nome: 'Diário Oficial da União', fetchAll, normalize, extrairResultados };
