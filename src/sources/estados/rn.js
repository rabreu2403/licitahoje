'use strict';
/**
 * Diário Oficial do Estado do Rio Grande do Norte (https://www.diariooficial.rn.gov.br).
 * PDFs do dia em endereço fixo (conferido em 02/12/2026; 404 = sem edição):
 *   https://webdisk.diariooficial.rn.gov.br/Jornal/1AAAA-MM-DD.pdf   (edição normal, ~5 MB)
 *   https://webdisk.diariooficial.rn.gov.br/Jornal/1AAAA-MM-DDE.pdf  (edição extra)
 */
const { criarPdfFixo, dataIso } = require('../diario-pdf');

const PDFS = 'https://webdisk.diariooficial.rn.gov.br/Jornal';

module.exports = criarPdfFixo({
  uf: 'RN',
  nome: 'Diário Oficial do Estado do Rio Grande do Norte',
  site: 'https://www.diariooficial.rn.gov.br',
  url: (dia, cfg) => [
    { url: `${cfg.pdfs || PDFS}/1${dataIso(dia)}.pdf`, rotulo: 'edição normal' },
    { url: `${cfg.pdfs || PDFS}/1${dataIso(dia)}E.pdf`, rotulo: 'edição extra' },
  ],
});
