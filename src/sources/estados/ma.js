'use strict';
/**
 * Diário Oficial do Estado do Maranhão (DOEMA, https://www.diariooficial.ma.gov.br).
 * PDF por código do caderno + data (conferido em 02/12/2026): /download.php?arq=EXAAAAMMDD (Executivo)
 * e EEAAAAMMDD (Extra Executivo). Dia sem caderno responde 200 com HTML (tratado como "sem edição").
 * Os cadernos TE/ET são de terceiros (particulares) e não são lidos.
 */
const { criarPdfFixo } = require('../diario-pdf');

const SITE = 'https://www.diariooficial.ma.gov.br';
const pad = (n) => String(n).padStart(2, '0');

module.exports = criarPdfFixo({
  uf: 'MA',
  nome: 'Diário Oficial do Estado do Maranhão',
  site: SITE,
  url: (dia, cfg) => {
    const d = `${dia.getFullYear()}${pad(dia.getMonth() + 1)}${pad(dia.getDate())}`;
    return [
      { url: `${cfg.site || SITE}/download.php?arq=EX${d}`, rotulo: 'Executivo' },
      { url: `${cfg.site || SITE}/download.php?arq=EE${d}`, rotulo: 'Extra Executivo' },
    ];
  },
});
