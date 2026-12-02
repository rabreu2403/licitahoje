'use strict';
/**
 * Diário Oficial do Estado de Alagoas (https://diario.imprensaoficial.al.gov.br). API do site (conferida em 02/12/2026):
 *   GET /apinova/api/editions/published?page=N -> { editions: [{ id, number, suplement, publication_date: '2026-12-01T03:00:00.000000Z' }] }
 *       (5 por página, mais recentes primeiro)
 *   GET /apinova/api/editions/downloadPdf/<id> -> PDF da edição
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const SITE = 'https://diario.imprensaoficial.al.gov.br';
const MAX_PAGINAS = 6;

module.exports = criarDiarioPdf({
  uf: 'AL',
  nome: 'Diário Oficial do Estado de Alagoas',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = dataIso(dia);
    const achadas = [];
    for (let p = 1; p <= MAX_PAGINAS; p++) {
      const r = await http.getJson(`${site}/apinova/api/editions/published?page=${p}`, { timeoutMs: 60000 });
      const eds = (r && r.editions) || [];
      if (!eds.length) break;
      for (const e of eds) if (String(e.publication_date || '').slice(0, 10) === d) achadas.push(e);
      if (eds.every((e) => String(e.publication_date || '').slice(0, 10) < d)) break; // já passou do dia
    }
    return achadas.map((e) => ({ url: `${site}/apinova/api/editions/downloadPdf/${e.id}`, rotulo: `nº ${e.number}${e.suplement ? ' (suplemento)' : ''}` }));
  },
});
