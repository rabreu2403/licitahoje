'use strict';
/**
 * Diário Oficial do Município de Teresina (https://dom.pmt.pi.gov.br). Conferido em 02/12/2026: /lista_diario.php
 * é uma tabela (número, data DD/MM/AAAA, link do PDF em /admin/upload/DOMNNNN-DDMMAAAA-ASSINADO.pdf), mais recentes primeiro.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://dom.pmt.pi.gov.br';
const pad = (n) => String(n).padStart(2, '0');

// Linhas de tabela com uma data DD/MM/AAAA e links de PDF.
function pdfsPorLinha(html, base) {
  const out = [];
  for (const l of String(html || '').split(/<tr[\s>]/i)) {
    const d = l.match(/>\s*(\d{2})\/(\d{2})\/(\d{4})\s*</);
    if (!d) continue;
    for (const m of l.matchAll(/href=["']([^"']+\.pdf)["'][^>]*>([^<]*)</gi)) {
      const url = new URL(m[1], base).href;
      if (!out.some((o) => o.url === url)) out.push({ url, data: `${d[3]}-${d[2]}-${d[1]}`, rotulo: m[2].trim() || 'edição' });
    }
  }
  return out;
}

const teresina = criarDiarioPdf({
  uf: 'PI',
  esfera: 'Municipal',
  municipio: 'Teresina',
  nome: 'Diário Oficial do Município de Teresina',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const lista = pdfsPorLinha(await http.getText(`${site}/lista_diario.php`, { timeoutMs: 60000 }), `${site}/`);
    return lista.filter((e) => e.data === d).map((e) => ({ url: e.url, rotulo: e.rotulo }));
  },
});

module.exports = { ...teresina, pdfsPorLinha };
