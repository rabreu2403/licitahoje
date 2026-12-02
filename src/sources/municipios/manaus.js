'use strict';
/**
 * Diário Oficial do Município de Manaus (https://dom.manaus.am.gov.br). Conferido em 02/12/2026: a página
 * /?go=dom ("Últimos postados") lista os cadernos recentes em /pdf/AAAA/<mês>/DOM NNNN DD.MM.AAAA CAD N.pdf.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://dom.manaus.am.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function cadernosDaPagina(html, site = SITE) {
  const out = [];
  const re = /href=["']((?:https?:\/\/dom\.manaus\.am\.gov\.br)?\/pdf\/\d{4}\/[^"']*?DOM(?:%20|\s)+(\d+)(?:%20|\s)+(\d{2})\.(\d{2})\.(\d{4})([^"']*?)\.pdf)["']/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const url = m[1].startsWith('http') ? m[1] : site + m[1];
    const cad = decodeURIComponent(m[6]).replace(/\s+/g, ' ').trim();
    if (!out.some((o) => o.url === url)) out.push({ url, data: `${m[5]}-${m[4]}-${m[3]}`, rotulo: `nº ${m[2]}${cad ? ` ${cad.toLowerCase()}` : ''}` });
  }
  return out;
}

const manaus = criarDiarioPdf({
  uf: 'AM',
  esfera: 'Municipal',
  municipio: 'Manaus',
  nome: 'Diário Oficial do Município de Manaus',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = cadernosDaPagina(await http.getText(`${site}/?go=dom`, { timeoutMs: 60000 }), site);
    return lista.filter((e) => e.data === d).map((e) => ({ url: e.url, rotulo: e.rotulo }));
  },
});

module.exports = { ...manaus, cadernosDaPagina };
