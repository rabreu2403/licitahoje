'use strict';
/**
 * Diário Oficial do Estado de Rondônia (https://diof.ro.gov.br). Conferido em 02/12/2026: a página inicial
 * lista os PDFs recentes em /data/uploads/AAAA/MM/DOE-DD-MM-AAAA.pdf (e DOE-SUPLEMENTAR-...). Lemos os do dia.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://diof.ro.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function pdfsDaPagina(html, site = SITE) {
  const out = [];
  const re = /href=["']((?:https?:\/\/diof\.ro\.gov\.br)?\/data\/uploads\/\d{4}\/\d{2}\/([^"']*?(\d{2})-(\d{2})-(\d{4})[^"']*?\.pdf))["']/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const url = m[1].startsWith('http') ? m[1] : site + m[1];
    if (!out.some((o) => o.url === url)) out.push({ url, data: `${m[5]}-${m[4]}-${m[3]}`, rotulo: /SUPLEMENT/i.test(m[2]) ? 'suplementar' : 'edição' });
  }
  return out;
}

const ro = criarDiarioPdf({
  uf: 'RO',
  nome: 'Diário Oficial do Estado de Rondônia',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = pdfsDaPagina(await http.getText(`${cfg.site || SITE}/`, { timeoutMs: 60000 }), cfg.site || SITE);
    return lista.filter((e) => e.data === d).map((e) => ({ url: e.url, rotulo: e.rotulo }));
  },
});

module.exports = { ...ro, pdfsDaPagina };
