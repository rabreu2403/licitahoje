'use strict';
/**
 * Plataforma de diário com API de edições (usada pelo Diário Oficial de Alagoas e pela Gazeta Municipal de Cuiabá).
 * API (conferida em 02/12/2026):
 *   GET <base>/editions/published?page=N -> { editions: [{ id, number, suplement, publication_date: '2026-12-01T03:00:00.000000Z' }] }
 *       (5 por página, mais recentes primeiro)
 *   GET <base>/editions/downloadPdf/<id> -> PDF da edição
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const MAX_PAGINAS = 6;

function criarEditionsApi({ uf, nome, site: SITE, base = '/apinova/api', esfera, municipio }) {
  return criarDiarioPdf({
    uf,
    nome,
    site: SITE,
    esfera,
    municipio,
    async edicoes(dia, { cfg }) {
      const site = cfg.site || SITE;
      const d = dataIso(dia);
      const achadas = [];
      for (let p = 1; p <= MAX_PAGINAS; p++) {
        const r = await http.getJson(`${site}${base}/editions/published?page=${p}`, { timeoutMs: 60000 });
        const eds = (r && r.editions) || [];
        if (!eds.length) break;
        for (const e of eds) if (String(e.publication_date || '').slice(0, 10) === d) achadas.push(e);
        if (eds.every((e) => String(e.publication_date || '').slice(0, 10) < d)) break; // já passou do dia
      }
      return achadas.map((e) => ({ url: `${site}${base}/editions/downloadPdf/${e.id}`, rotulo: `nº ${e.number}${e.suplement ? ' (suplemento)' : ''}` }));
    },
  });
}

module.exports = {
  ...criarEditionsApi({ uf: 'AL', nome: 'Diário Oficial do Estado de Alagoas', site: 'https://diario.imprensaoficial.al.gov.br' }),
  criarEditionsApi,
};
