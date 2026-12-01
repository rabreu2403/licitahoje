'use strict';
/**
 * Diário Oficial do Estado de São Paulo (DOE-SP, https://doe.sp.gov.br).
 * Desde 2023 o DOE-SP tem uma busca pública que devolve JSON:
 *   GET https://do-api-web-search.doe.sp.gov.br/v2/advanced-search/publications
 *       ?Terms[0]=<termo>&FromDate=AAAA-MM-DD&ToDate=AAAA-MM-DD&PageNumber=1&PageSize=100&SortField=Date
 * Resposta: { totalItems, totalPages, hasNextPage, items: [{ id, title, date, excerpt, hierarchy, slug }] }
 * Cada publicação pode ser aberta em https://doe.sp.gov.br/<slug>.
 */
const { getJson, ymd, pick } = require('../http');

const API = 'https://do-api-web-search.doe.sp.gov.br/v2/advanced-search/publications';
const SITE = 'https://doe.sp.gov.br';

// Busca uma página de resultados. Devolve { itens, temMais, total }.
async function buscar({ termo, de, ate, pagina = 1, porPagina = 100, cfg = {} }) {
  const qs = new URLSearchParams({
    'Terms[0]': termo,
    FromDate: ymd(de, '-'),
    ToDate: ymd(ate, '-'),
    PageNumber: String(pagina),
    PageSize: String(porPagina),
    SortField: 'Date',
  });
  if (cfg.journalId) qs.set('JournalId', cfg.journalId);
  if (cfg.sectionId) qs.set('SectionId', cfg.sectionId);
  const data = (await getJson(`${cfg.api || API}?${qs}`)) || {};
  const itens = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
  return { itens, temMais: Boolean(data.hasNextPage), total: data.totalItems ?? null };
}

// "Executivo > Secretaria da Saúde > Hospital X" (texto ou lista) -> ['Executivo', 'Secretaria da Saúde', 'Hospital X']
function partesHierarquia(h) {
  if (!h) return [];
  if (Array.isArray(h)) return h.map((x) => (typeof x === 'string' ? x : pick(x, 'name', 'title', 'nome') || '')).map((s) => s.trim()).filter(Boolean);
  return String(h).split(/\s*(?:>|\/|\||»)\s*/).map((s) => s.trim()).filter(Boolean);
}

// Cadernos que não são órgãos (ficam fora do nome do órgão).
const CADERNOS = /^(executivo|legislativo|municipios|munic[ií]pios|caderno .*|se[cç][aã]o .*|atos .*|di[aá]rio oficial.*)$/i;

function link(it, cfg = {}) {
  const slug = pick(it, 'slug', 'url', 'urlTitle');
  if (slug && /^https?:\/\//.test(slug)) return slug;
  if (slug) return `${cfg.site || SITE}/${String(slug).replace(/^\/+/, '')}`;
  return null;
}

function orgaos(it) {
  const partes = partesHierarquia(pick(it, 'hierarchy', 'hierarchyStr', 'hierarquia'));
  const uteis = partes.filter((p) => !CADERNOS.test(p));
  const lista = uteis.length ? uteis : partes;
  return { orgao: lista[0] || null, unidade: lista.length > 1 ? lista[lista.length - 1] : null, caderno: partes[0] || null };
}

module.exports = { uf: 'SP', nome: 'Diário Oficial do Estado de São Paulo', site: SITE, municipioCapital: 'São Paulo', buscar, link, orgaos, partesHierarquia };
