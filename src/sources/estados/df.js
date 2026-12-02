'use strict';
/**
 * Diário Oficial do Distrito Federal (DODF, https://dodf.df.gov.br). Vale também para Brasília (capital).
 *
 * A página "Diário do Dia" carrega as matérias por um POST (conferido em 02/12/2026):
 *   POST /dodf/jornal/diario  (form: data=<unix da 0h de Brasília | 0 = último>, pagina, tpJornal, letra, tpMateria)
 *   -> { type: 'success', lstMaterias: [{ coMateria, secao, poder: [órgão, unidade], tipo, titulo, texto, slug }],
 *        totalPaginas, totalMaterias, lstJornalDia: ['DODF 221 01-12-2026 INTEGRA.pdf', ...] }
 * São 10 matérias por página. tpMateria filtra pelo tipo: 168 = "Aviso de licitação", 167 = "Aviso", 189 = "Edital".
 * Cada matéria abre em /dodf/materia/visualizar?co_data=<coMateria>&p=<slug>. O texto da lista é o começo da matéria.
 */
const http = require('../http');
const { addDays, sleep } = http;

const SITE = 'https://dodf.df.gov.br';
const TIPOS = ['168', '167', '189'];
const MAX_PAGINAS = 30;

// 0h do dia em Brasília (UTC-3), em segundos: é o "data" que o site usa.
const dataDodf = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), 3) / 1000);

async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const site = cfg.site || SITE;
  const tipos = cfg.tipos || TIPOS;
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const data = dataDodf(dia);
    const rotulo = `${String(dia.getDate()).padStart(2, '0')}/${String(dia.getMonth() + 1).padStart(2, '0')}`;
    let total = 0;
    for (const tpMateria of tipos) {
      for (let pagina = 1; pagina <= MAX_PAGINAS; pagina++) {
        const r = (await http.postForm(`${site}/dodf/jornal/diario`, { data, pagina, tpJornal: '', letra: '', tpMateria }, { timeoutMs: 60000 })) || {};
        if (r.type && r.type !== 'success') throw new Error(`DODF respondeu ${r.type}`);
        const lista = (r.lstMaterias || []).map((m) => ({ ...m, id: m.coMateria, excerpt: m.texto, date: `${dia.getFullYear()}-${String(dia.getMonth() + 1).padStart(2, '0')}-${String(dia.getDate()).padStart(2, '0')}T12:00:00-03:00` }));
        total += lista.length;
        if (lista.length) yield lista;
        if (pagina >= Number(r.totalPaginas || 0)) break;
        await sleep(300);
      }
    }
    log(`  ${rotulo}: ${total} matérias (avisos, editais)`);
  }
}

module.exports = {
  uf: 'DF',
  nome: 'Diário Oficial do Distrito Federal',
  site: SITE,
  publicacoes,
  dataDodf,
  // "titulo" é o tipo ("AVISO DE LICITAÇÃO"); o número/objeto vêm no texto.
  link: (it, cfg = {}) => (it.coMateria ? `${cfg.site || SITE}/dodf/materia/visualizar?co_data=${it.coMateria}&p=${it.slug || ''}` : null),
  orgaos: (it) => {
    const p = Array.isArray(it.poder) ? it.poder : [it.poder].filter(Boolean);
    return { orgao: p[0] || null, unidade: p.length > 1 ? p[p.length - 1] : null };
  },
};
