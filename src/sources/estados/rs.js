'use strict';
/**
 * Diário Oficial do Estado do Rio Grande do Sul (https://www.diariooficial.rs.gov.br).
 * O site usa a API doe-backend.pro.rs.gov.br (conferido em 02/12/2026):
 *   GET /public/diarios/consultar/?tipoDiario=1&data=AAAA-MM-DD&tipoRetorno=0 -> { id, nroDiario, qtdPaginas } (204 = sem edição)
 *   GET /public/diarios/download/<id>/pdf -> PDF da edição inteira (~2 MB, inclui as edições extras do dia)
 * tipoDiario 1 = DOE (0 = Diário Oficial de Comércio/Indústria). A busca de matérias da API só cobre o caderno comercial.
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const API = 'https://doe-backend.pro.rs.gov.br';

module.exports = criarDiarioPdf({
  uf: 'RS',
  nome: 'Diário Oficial do Estado do Rio Grande do Sul',
  site: 'https://www.diariooficial.rs.gov.br',
  async edicoes(dia, { cfg }) {
    const api = cfg.api || API;
    const d = await http.getJson(`${api}/public/diarios/consultar/?tipoDiario=1&data=${dataIso(dia)}&tipoRetorno=0`, { timeoutMs: 60000 });
    if (!d || !d.id) return [];
    return [{ url: `${api}/public/diarios/download/${d.id}/pdf`, rotulo: `DOE nº ${d.nroDiario || '?'}`}];
  },
});
