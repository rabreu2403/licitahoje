'use strict';
/**
 * Diário Oficial do Estado da Paraíba (A União, https://auniao.pb.gov.br). Conferido em 02/12/2026:
 * as edições são arquivos PDF do Plone listados em /doe/edicoes-recentes e em /servicos/doe/AAAA/<mês>,
 * com nomes como "diario-oficial-01-12-2026-b68bd9mh3o88-portal.pdf" (o sufixo muda; acha-se pela data).
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://auniao.pb.gov.br';
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const pad = (n) => String(n).padStart(2, '0');

function linksDoDia(html, dia, site = SITE) {
  const alvo = `diario-oficial-${pad(dia.getDate())}-${pad(dia.getMonth() + 1)}-${dia.getFullYear()}`;
  const out = [];
  const re = /href=["']([^"']+\.pdf)["']/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const u = m[1].startsWith('http') ? m[1] : `${site}${m[1].startsWith('/') ? '' : '/'}${m[1]}`;
    if (u.toLowerCase().includes(alvo) && !out.includes(u)) out.push(u);
  }
  return out;
}

const pb = criarDiarioPdf({
  uf: 'PB',
  nome: 'Diário Oficial do Estado da Paraíba',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    let links = linksDoDia(await http.getText(`${site}/doe/edicoes-recentes`, { timeoutMs: 60000 }), dia, site);
    if (!links.length) {
      const mes = `${site}/servicos/doe/${dia.getFullYear()}/${MESES[dia.getMonth()]}`;
      links = linksDoDia(await http.getText(mes, { timeoutMs: 60000 }).catch(() => ''), dia, site);
    }
    return links.map((url, i) => ({ url, rotulo: links.length > 1 ? `arquivo ${i + 1}` : 'DOE' }));
  },
});

module.exports = { ...pb, linksDoDia };
