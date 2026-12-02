'use strict';
/**
 * Diário Oficial do Recife (https://diariooficial.recife.pe.gov.br). API pública conferida em 02/12/2026:
 *   GET https://dome-backend.app.emprel.gov.br/api/publico/edicoes?ano=AAAA&mes=M
 *     -> [{ id, numero, tipo, data: 'AAAA-MM-DD', nome }]
 *   PDF: /api/publico/edicoes/<id>/pdf
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const API = 'https://dome-backend.app.emprel.gov.br/api/publico';
const SITE = 'https://diariooficial.recife.pe.gov.br';
const pad = (n) => String(n).padStart(2, '0');

module.exports = criarDiarioPdf({
  uf: 'PE',
  esfera: 'Municipal',
  municipio: 'Recife',
  nome: 'Diário Oficial do Recife',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const api = cfg.api || API;
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = (await http.getJson(`${api}/edicoes?ano=${dia.getFullYear()}&mes=${dia.getMonth() + 1}`, { timeoutMs: 60000 })) || [];
    return (Array.isArray(lista) ? lista : []).filter((e) => e.data === d).map((e) => ({
      url: `${api}/edicoes/${e.id}/pdf`,
      rotulo: e.nome || `nº ${e.numero}`,
      link: `${SITE}/dia/${d}?edicao=${e.id}`,
    }));
  },
});
