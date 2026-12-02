'use strict';
/**
 * Diário Oficial do Estado de Santa Catarina (https://portal.doe.sea.sc.gov.br).
 * API do portal (conferida em 02/12/2026):
 *   GET /apis/jornal/?page=1&perPage=20&dtStart=AAAA-MM-DD 00:00:00&dtEnd=AAAA-MM-DD 23:59:59
 *   -> { records: { data: [{ cdJornal, vlNumero, dtPublicacao, dsArquivo: '/2026/20261201/Jornal/22892-v3.pdf', stCancelado }] } }
 * PDF da edição: https://portal.doe.sea.sc.gov.br/repositorio + dsArquivo (edição ordinária ~70 páginas, extras à parte).
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const SITE = 'https://portal.doe.sea.sc.gov.br';

module.exports = criarDiarioPdf({
  uf: 'SC',
  nome: 'Diário Oficial do Estado de Santa Catarina',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = dataIso(dia);
    const r = await http.getJson(`${site}/apis/jornal/?page=1&perPage=20&dtStart=${encodeURIComponent(`${d} 00:00:00`)}&dtEnd=${encodeURIComponent(`${d} 23:59:59`)}`, { timeoutMs: 60000 });
    const lista = (r && r.records && r.records.data) || [];
    return lista
      .filter((j) => j.dsArquivo && !j.stCancelado && String(j.dtPublicacao || '').startsWith(d))
      .map((j) => ({ url: `${site}/repositorio${j.dsArquivo}`, rotulo: `edição ${j.vlNumero}` }));
  },
});
