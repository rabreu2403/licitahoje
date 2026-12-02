'use strict';
/**
 * Diário Oficial do Estado de Pernambuco (CEPE, https://diariooficial.cepe.com.br).
 * O PDF do caderno "Poder Executivo" é público num endereço fixo (conferido em 02/12/2026):
 *   https://diariooficial.cepe.com.br/1/arquivos/resumoDiario/AAAA-MM-DD/AAAA-MM-DD.pdf
 * (a API REST do CEPE exige cadastro e é paga; não é usada).
 */
const { criarPdfFixo, dataIso } = require('../diario-pdf');

const SITE = 'https://diariooficial.cepe.com.br';

module.exports = criarPdfFixo({
  uf: 'PE',
  nome: 'Diário Oficial do Estado de Pernambuco',
  site: SITE,
  rotulo: 'Poder Executivo',
  url: (dia, cfg) => `${cfg.site || SITE}/1/arquivos/resumoDiario/${dataIso(dia)}/${dataIso(dia)}.pdf`,
});
