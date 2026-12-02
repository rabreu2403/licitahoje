'use strict';
/**
 * Diário Oficial Eletrônico de São Luís (https://diariooficial.saoluis.ma.gov.br). API pública conferida em 02/12/2026:
 *   GET /api/portal/editions?limit=N -> { editions: [{ id, edition_number, edition_date: 'AAAA-MM-DDT00:00:00.000Z' }] }
 *   GET /api/portal/editions/<id>/txt -> texto com uma matéria por bloco:
 *       "33. TÍTULO\nCategoria: Extrato\nOrgao: SEMUS\nResumo: ..."
 * Cada bloco vira um aviso (o filtro de abertura de licitação vem depois, no doe.js).
 */
const http = require('../http');
const { addDays, sleep } = http;

const SITE = 'https://diariooficial.saoluis.ma.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function materiasDoTexto(txt) {
  const out = [];
  const blocos = String(txt || '').split(/\n(?=\d{1,4}\. \S)/);
  for (const b of blocos) {
    const m = b.match(/^(\d{1,4})\. ([^\n]+)\n([\s\S]*)$/);
    if (!m) continue;
    const campo = (nome) => (m[3].match(new RegExp(`^${nome}:\\s*([^\\n]*)`, 'mi')) || [])[1] || null;
    const resumo = (m[3].match(/^Resumo:\s*([\s\S]*)$/mi) || [])[1] || m[3];
    out.push({ n: Number(m[1]), titulo: m[2].trim(), categoria: campo('Categoria'), orgao: campo('Orgao'), texto: resumo.trim() });
  }
  return out;
}

async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const site = cfg.site || SITE;
  const r = (await http.getJson(`${site}/api/portal/editions?limit=40`, { timeoutMs: 60000 })) || {};
  const edicoes = Array.isArray(r.editions) ? r.editions : [];
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const doDia = edicoes.filter((e) => String(e.edition_date || '').slice(0, 10) === d);
    if (!doDia.length) { log(`  ${d}: sem edição`); continue; }
    for (const e of doDia) {
      const txt = await http.getText(`${site}/api/portal/editions/${e.id}/txt`, { timeoutMs: 120000, retries: 2 });
      const lote = materiasDoTexto(txt).map((m) => ({
        id: `slz-${e.id}-${m.n}`,
        title: m.titulo,
        excerpt: `${m.titulo}\n${m.texto}`.slice(0, 4000),
        date: `${d}T12:00:00-03:00`,
        orgao: m.orgao,
        edicao: e.id,
      }));
      log(`  ${d} (${e.edition_number}): ${lote.length} matérias`);
      if (lote.length) yield lote;
      await sleep(300);
    }
  }
}

module.exports = {
  uf: 'MA',
  municipio: 'São Luís',
  esfera: 'Municipal',
  nome: 'Diário Oficial Eletrônico de São Luís',
  site: SITE,
  publicacoes,
  materiasDoTexto,
  link: (it, cfg = {}) => (it.edicao ? `${cfg.site || SITE}/portal/edicoes/${it.edicao}` : null),
  orgaos: (it) => ({ orgao: it.orgao || 'Prefeitura de São Luís', unidade: null }),
};
