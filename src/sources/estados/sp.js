'use strict';
/**
 * Diário Oficial do Estado de São Paulo (DOE-SP, https://doe.sp.gov.br).
 *
 * As licitações do Estado saem no caderno "Executivo", seção "Atos de Gestão e Despesas".
 * O próprio site usa uma API pública em JSON (conferida em 01/12/2026):
 *   GET /v2/journals?date=2026-12-1                         -> cadernos do dia (Executivo, Legislativo, Municípios, Empresarial)
 *   GET /v2/sections?journalId=<id>&date=2026-12-1          -> seções do caderno
 *   GET /v2/summary/list?Date=2026-12-1&JournalId=<id>&SectionId=<id>&name=publications
 *        -> { pages, pageSize, publications: [{ id, title, date, excerpt, hierarchy, slug }] } (o caderno inteiro)
 * Cada publicação abre em https://doe.sp.gov.br/<slug>.
 * O PDF do caderno: do-api-publication-pdf.doe.sp.gov.br/v1/editions/url?JournalId&RootSectionId&EditionDate.
 */
const { getJson, addDays, pick, sleep } = require('../http');
const { sem } = require('../text');

const API = 'https://do-api-web-search.doe.sp.gov.br';
const PDF_API = 'https://do-api-publication-pdf.doe.sp.gov.br';
const SITE = 'https://doe.sp.gov.br';

const dataApi = (d) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; // o site usa sem zero à esquerda
const itens = (r) => (Array.isArray(r) ? r : (r && (r.items || r.publications)) || []);
const porNome = (lista, nome) => lista.find((x) => sem(x.name) === sem(nome));

// Caderno e seção onde saem as licitações (nomes configuráveis em config.caderno / config.secao).
async function localizarSecao(dia, cfg = {}) {
  const base = cfg.api || API;
  const cadernos = itens(await getJson(`${base}/v2/journals?date=${dataApi(dia)}`));
  const caderno = porNome(cadernos, cfg.caderno || 'Executivo');
  if (!caderno) return null;
  const secoes = itens(await getJson(`${base}/v2/sections?journalId=${caderno.id}&date=${dataApi(dia)}`));
  const secao = porNome(secoes, cfg.secao || 'Atos de Gestão e Despesas') || secoes.find((s) => s.isCategorizable);
  return secao ? { caderno, secao } : null;
}

// Todas as publicações da seção, dia a dia (de..ate). Gera lotes de publicações cruas.
async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const base = cfg.api || API;
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const onde = await localizarSecao(dia, cfg);
    if (!onde) continue; // sem edição (fim de semana/feriado)
    const qs = `Date=${dataApi(dia)}&JournalId=${onde.caderno.id}&SectionId=${onde.secao.id}&name=publications`;
    const r = (await getJson(`${base}/v2/summary/list?${qs}`)) || {};
    const lista = itens(r);
    log(`  ${dataApi(dia)}: ${lista.length} publicações em ${onde.caderno.name} / ${onde.secao.name}`);
    if (lista.length) yield lista;
    await sleep(500);
  }
}

// Endereço do PDF do caderno (para baixar a edição inteira).
async function urlPdf(dia, cfg = {}) {
  const onde = await localizarSecao(dia, cfg);
  if (!onde) return null;
  const r = await getJson(`${PDF_API}/v1/editions/url?JournalId=${onde.caderno.id}&RootSectionId=${onde.secao.id}&EditionDate=${dataApi(dia)}`);
  return r && r.url ? r.url.replace(/^http:/, 'https:') : null;
}

// "Executivo > Atos de Gestão e Despesas > Secretaria da Saúde > Hospital X" -> partes
function partesHierarquia(h) {
  if (!h) return [];
  if (Array.isArray(h)) return h.map((x) => (typeof x === 'string' ? x : pick(x, 'name', 'title', 'nome') || '')).map((s) => s.trim()).filter(Boolean);
  return String(h).split(/\s*>\s*/).map((s) => s.trim()).filter(Boolean);
}

const CADERNOS = /^(executivo|legislativo|munic[ií]pios|empresarial|atos (normativos|de pessoal|de gest[aã]o e despesas)|editais)$/i;

function orgaos(it) {
  const partes = partesHierarquia(pick(it, 'hierarchy', 'hierarquia'));
  const uteis = partes.filter((p) => !CADERNOS.test(p));
  return { orgao: uteis[0] || null, unidade: uteis.length > 1 ? uteis[uteis.length - 1] : null };
}

function link(it, cfg = {}) {
  const slug = pick(it, 'slug');
  if (!slug) return null;
  return /^https?:\/\//.test(slug) ? slug : `${cfg.site || SITE}/${String(slug).replace(/^\/+/, '')}`;
}

module.exports = { uf: 'SP', nome: 'Diário Oficial do Estado de São Paulo', site: SITE, publicacoes, urlPdf, localizarSecao, link, orgaos, partesHierarquia, dataApi };
