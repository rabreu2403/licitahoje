'use strict';
/**
 * Diário Oficial de João Pessoa (https://www.joaopessoa.pb.gov.br/doe-jp/). Conferido em 02/12/2026: a página
 * lista as edições recentes como "DD/MM/AAAA | Edição NNNN/AAAA (SUPLEMENTO ...)" seguidas do link do PDF
 * (/wp-content/uploads/AAAA/MM/...pdf).
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://www.joaopessoa.pb.gov.br/doe-jp/';
const pad = (n) => String(n).padStart(2, '0');

function edicoesDaPagina(html) {
  const out = [];
  const re = />\s*(\d{2})\/(\d{2})\/(\d{4})\s*\|\s*([^<]+)<\/a>[\s\S]{0,400}?href=["']([^"']+\.pdf)["']/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    if (!out.some((o) => o.url === m[5])) out.push({ url: m[5], data: `${m[3]}-${m[2]}-${m[1]}`, rotulo: m[4].replace(/\s+/g, ' ').trim() });
  }
  return out;
}

const jp = criarDiarioPdf({
  uf: 'PB',
  esfera: 'Municipal',
  municipio: 'João Pessoa',
  nome: 'Diário Oficial de João Pessoa',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = edicoesDaPagina(await http.getText(cfg.site || SITE, { timeoutMs: 60000 }));
    return lista.filter((e) => e.data === d).map((e) => ({ url: e.url, rotulo: e.rotulo }));
  },
});

module.exports = { ...jp, edicoesDaPagina };
