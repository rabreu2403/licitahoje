'use strict';
/**
 * Diário Oficial do Estado do Pará (IOEPA, http://www.ioepa.com.br).
 * O PDF da edição do dia fica num endereço fixo (conferido em 02/12/2026):
 *   http://www.ioepa.com.br/pages/AAAA/AAAA.MM.DD.DOE.pdf   (404 = sem edição)
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'http://www.ioepa.com.br';
const pad = (n) => String(n).padStart(2, '0');

module.exports = criarDiarioPdf({
  uf: 'PA',
  nome: 'Diário Oficial do Estado do Pará',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const y = dia.getFullYear();
    const url = `${cfg.site || SITE}/pages/${y}/${y}.${pad(dia.getMonth() + 1)}.${pad(dia.getDate())}.DOE.pdf`;
    return [{
      url,
      rotulo: 'DOE',
      async baixar() {
        try {
          return (await http.getBuffer(url, { timeoutMs: 5 * 60 * 1000, maxBytes: 150 * 1024 * 1024 })).buf;
        } catch (e) {
          if (/HTTP 404/.test(e.message)) { const s = new Error('sem edição'); s.semEdicao = true; throw s; }
          throw e;
        }
      },
    }];
  },
});
