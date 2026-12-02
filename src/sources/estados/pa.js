'use strict';
/**
 * Diário Oficial do Estado do Pará (IOEPA, http://www.ioepa.com.br).
 * O PDF da edição do dia fica num endereço fixo (conferido em 02/12/2026):
 *   http://www.ioepa.com.br/pages/AAAA/AAAA.MM.DD.DOE.pdf   (404 = sem edição)
 */
const { criarPdfFixo } = require('../diario-pdf');

const SITE = 'http://www.ioepa.com.br';
const pad = (n) => String(n).padStart(2, '0');

module.exports = criarPdfFixo({
  uf: 'PA',
  nome: 'Diário Oficial do Estado do Pará',
  site: SITE,
  rotulo: 'DOE',
  url: (dia, cfg) => `${cfg.site || SITE}/pages/${dia.getFullYear()}/${dia.getFullYear()}.${pad(dia.getMonth() + 1)}.${pad(dia.getDate())}.DOE.pdf`,
});
