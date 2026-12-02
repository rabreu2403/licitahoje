'use strict';
/**
 * Diário Oficial do Estado do Tocantins (https://diariooficial.to.gov.br). Conferido em 02/12/2026:
 * a página inicial lista a última edição e as anteriores com links https://doe.to.gov.br/diario/<id>/download,
 * e a data (DD/MM/AAAA) dentro do próprio link. O PDF do dia é achado pela data.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://diariooficial.to.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function edicoesDaPagina(html) {
  const out = [];
  const re = /<a[^>]+href=["'](https:\/\/doe\.to\.gov\.br\/diario\/(\d+)\/download)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const texto = m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const d = texto.match(/(\d{2})\/(\d{2})\/(\d{4})/);
    const n = texto.match(/N[ºo°]\s*(\d+)/);
    if (d && !out.some((o) => o.url === m[1])) out.push({ url: m[1], data: `${d[3]}-${d[2]}-${d[1]}`, numero: n ? n[1] : null });
  }
  return out;
}

const to = criarDiarioPdf({
  uf: 'TO',
  nome: 'Diário Oficial do Estado do Tocantins',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = edicoesDaPagina(await http.getText(`${cfg.site || SITE}/`, { timeoutMs: 60000 }));
    return lista.filter((e) => e.data === d).map((e) => ({ url: e.url, rotulo: `nº ${e.numero || '?'}` }));
  },
});

module.exports = { ...to, edicoesDaPagina };
