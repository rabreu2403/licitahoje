'use strict';
/**
 * Diário Oficial do Estado do Ceará (https://www.ce.gov.br/diario-oficial/). Conferido em 02/12/2026:
 * a página usa um "proxy" do WordPress que precisa do nonce público impresso nela (var OCRDOE = {"nonce":"..."}).
 *   GET /wp-admin/admin-ajax.php?action=ocrdoe_proxy&nonce=<n>&path=/ocr_documents/publications&start_date=D&end_date=D&per_page=10
 *       -> { publications: [{ date, journal_number, total_pages }] }  (um item por caderno)
 *   GET /wp-admin/admin-ajax.php?action=ocrdoe_proxy&nonce=<n>&path=/ocr_documents/export_pdf&method=GET&date=D&journal_number=N
 *       -> PDF do caderno (~1 MB)
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const SITE = 'https://www.ce.gov.br';

function nonceDaPagina(html) {
  const m = String(html || '').match(/var\s+OCRDOE\s*=\s*\{[^}]*"nonce"\s*:\s*"([^"]+)"/);
  if (!m) throw new Error('não achei o código (nonce) da página do Diário Oficial do Ceará');
  return m[1];
}

module.exports = criarDiarioPdf({
  uf: 'CE',
  nome: 'Diário Oficial do Estado do Ceará',
  site: `${SITE}/diario-oficial/`,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const nonce = nonceDaPagina(await http.getText(`${site}/diario-oficial/`, { timeoutMs: 60000 }));
    const d = dataIso(dia);
    const ajax = (q) => `${site}/wp-admin/admin-ajax.php?${new URLSearchParams({ action: 'ocrdoe_proxy', nonce, ...q })}`;
    const r = await http.getJson(ajax({ path: '/ocr_documents/publications', page: 1, order_by: 'date:desc', per_page: 10, start_date: d, end_date: d }), { timeoutMs: 60000 });
    const lista = ((r && r.publications) || []).filter((p) => p.date === d);
    return lista.map((p) => ({
      url: ajax({ path: '/ocr_documents/export_pdf', method: 'GET', date: d, journal_number: p.journal_number, include_header: false, include_missing_report: false, filename: `DOE-${d}-Caderno-${p.journal_number}.pdf` }),
      link: `${site}/diario-oficial/`,
      rotulo: `Caderno ${p.journal_number}`,
    }));
  },
});
module.exports.nonceDaPagina = nonceDaPagina;
