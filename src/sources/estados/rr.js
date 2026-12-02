'use strict';
/**
 * Diário Oficial do Estado de Roraima (https://www.imprensaoficial.rr.gov.br). Conferido em 02/12/2026:
 * /_visualizar-mes/?ano=AAAA&mes=M lista as edições do mês (data "DD / MM / AAAA" e um formulário com o
 * campo doe=AAAA/MM/doe-AAAAMMDD.pdf). O PDF vem de um POST desse formulário para /_visualizar-doe/.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://www.imprensaoficial.rr.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function edicoesDoMes(html) {
  const out = [];
  const linhas = String(html || '').split(/<tr[\s>]/i);
  for (const l of linhas) {
    const d = l.match(/(\d{2})\s*\/\s*(\d{2})\s*\/\s*(\d{4})/);
    const f = l.match(/name=["']doe["']\s+value=["']([^"']+\.pdf)["']/i);
    const nome = (l.match(/fa-file-pdf-o["']><\/i>\s*-\s*([^<]+)/i) || [])[1];
    if (d && f) out.push({ arquivo: f[1], data: `${d[3]}-${d[2]}-${d[1]}`, nome: (nome || 'Diário Oficial').trim() });
  }
  return out;
}

async function baixarPdf(site, arquivo) {
  const r = await require('../rede').buscar(`${site}/_visualizar-doe/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ doe: arquivo }).toString(),
    signal: AbortSignal.timeout(5 * 60 * 1000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} ao baixar ${arquivo}`);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('a Imprensa Oficial de RR não devolveu o PDF da edição');
  return buf;
}

const rr = criarDiarioPdf({
  uf: 'RR',
  nome: 'Diário Oficial do Estado de Roraima',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const html = await http.getText(`${site}/_visualizar-mes/?ano=${dia.getFullYear()}&mes=${dia.getMonth() + 1}`, { timeoutMs: 60000 });
    return edicoesDoMes(html).filter((e) => e.data === d).map((e) => ({
      url: `${site}/_visualizar-mes/?ano=${dia.getFullYear()}&mes=${dia.getMonth() + 1}`,
      rotulo: `${e.nome} (${e.arquivo})`,
      baixar: () => baixarPdf(site, e.arquivo),
    }));
  },
});

module.exports = { ...rr, edicoesDoMes };
