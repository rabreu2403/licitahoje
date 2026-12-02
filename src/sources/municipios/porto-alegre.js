'use strict';
/**
 * Diário Oficial de Porto Alegre (DOPA, https://dopa.portoalegre.rs.gov.br). API conferida em 02/12/2026:
 *   GET <API>/diarios/executivo/ultimos -> [{ data: 'DD/MM/AAAA', publicacoes: [{ idEdicao, tituloPublicacao, linkDownload }] }]
 *   (os últimos dias com edição, ordinária e extra); o PDF é <API>/diarios/edicao/<id>/download?tipo=executivo.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const API = 'https://apigateway.procempa.com.br/apiman-gateway/administracao-planejamento/dopa/1.1/api';
const pad = (n) => String(n).padStart(2, '0');

const poa = criarDiarioPdf({
  uf: 'RS',
  esfera: 'Municipal',
  municipio: 'Porto Alegre',
  nome: 'Diário Oficial de Porto Alegre',
  site: 'https://dopa.portoalegre.rs.gov.br',
  async edicoes(dia, { cfg }) {
    const api = cfg.api || API;
    const d = `${pad(dia.getDate())}/${pad(dia.getMonth() + 1)}/${dia.getFullYear()}`;
    const dias = (await http.getJson(`${api}/diarios/executivo/ultimos`, { timeoutMs: 60000 })) || [];
    const doDia = (Array.isArray(dias) ? dias : []).find((x) => x.data === d);
    return ((doDia && doDia.publicacoes) || []).map((p) => ({
      url: `${api}/diarios/edicao/${p.idEdicao}/download?tipo=executivo`,
      rotulo: p.tituloPublicacao || `edição ${p.idEdicao}`,
    }));
  },
});

module.exports = poa;
