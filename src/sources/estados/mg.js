'use strict';
/**
 * Diário Oficial de Minas Gerais ("Jornal Minas Gerais", https://www.jornalminasgerais.mg.gov.br).
 * API do site (conferida em 02/12/2026), com token anônimo:
 *   POST /api/v1/Autenticacao/Autenticar  {}  -> { dados: <token> }   (enviar "Authorization: Bearer <token>")
 *   GET  /api/v1/Jornal/ObterEdicaoPorDataPublicacao?dataPublicacao=AAAA-MM-DD
 *        -> { dados: { cadernos: [{ id, descricao: 'Diário do Executivo' | 'Diário dos Municípios Mineiros' | 'Diário de Terceiros' }] } }
 *   GET  /api/v1/Caderno/ObterArquivoCadernoPorId?id=<id> -> { dados: { arquivo: <base64 de um .p7s com o PDF dentro> } }
 * As licitações do Estado saem no "Diário do Executivo" (seção "Editais e Avisos"); é o único caderno lido.
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');
const { sem } = require('../text');

const SITE = 'https://www.jornalminasgerais.mg.gov.br';

// PDF de dentro de uma assinatura PKCS#7 (CMS) "attached": o conteúdo vem como OCTET STRING, às vezes em pedaços.
function pdfDoP7s(buf) {
  const ini = buf.indexOf('%PDF');
  if (ini < 0) throw new Error('arquivo sem PDF');
  // cabeçalho da OCTET STRING logo antes do %PDF: 04 <tam> | 04 81 <tam> | 04 82 <2 bytes> | 04 83 <3 bytes> | 04 84 <4 bytes>
  const lerTam = (p) => {
    for (let n = 0; n <= 4; n++) {
      const h = p - (n ? n + 2 : 2);
      if (h < 0 || buf[h] !== 0x04) continue;
      if (n === 0 && buf[h + 1] < 0x80) return buf[h + 1];
      if (n > 0 && buf[h + 1] === 0x80 + n) { let t = 0; for (let i = 0; i < n; i++) t = t * 256 + buf[h + 2 + i]; return t; }
    }
    return null;
  };
  let tam = lerTam(ini);
  if (!tam) { const fim = buf.lastIndexOf('%%EOF'); return buf.subarray(ini, fim > ini ? fim + 5 : buf.length); }
  const partes = [];
  let p = ini;
  while (tam && p + tam <= buf.length) {
    partes.push(buf.subarray(p, p + tam));
    p += tam;
    if (buf[p] !== 0x04) break;
    const b = buf[p + 1];
    if (b < 0x80) { tam = b; p += 2; } else { const n = b - 0x80; tam = 0; for (let i = 0; i < n; i++) tam = tam * 256 + buf[p + 2 + i]; p += 2 + n; }
  }
  return Buffer.concat(partes);
}

async function token(site) {
  const r = JSON.parse(await http.getText(`${site}/api/v1/Autenticacao/Autenticar`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' }, accept: 'application/json', timeoutMs: 60000 }) || '{}');
  if (!r.dados) throw new Error('não foi possível obter o token anônimo do Jornal Minas Gerais');
  return r.dados;
}

const mg = criarDiarioPdf({
  uf: 'MG',
  nome: 'Diário Oficial de Minas Gerais',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const tk = await token(site);
    const headers = { Authorization: `Bearer ${tk}` };
    const r = await http.getJson(`${site}/api/v1/Jornal/ObterEdicaoPorDataPublicacao?dataPublicacao=${dataIso(dia)}`, { headers, timeoutMs: 60000 });
    const cadernos = (r && r.dados && r.dados.cadernos) || [];
    return cadernos
      .filter((c) => sem(c.descricao).includes('executivo'))
      .map((c) => ({
        url: `${site}/api/v1/Caderno/ObterArquivoCadernoPorId?id=${c.id}`,
        link: `${site}/`,
        rotulo: c.descricao,
        async baixar() {
          const j = await http.getJson(`${site}/api/v1/Caderno/ObterArquivoCadernoPorId?id=${c.id}`, { headers, timeoutMs: 5 * 60 * 1000 });
          const arq = j && j.dados && j.dados.arquivo;
          if (!arq) throw new Error('caderno sem arquivo');
          return pdfDoP7s(Buffer.from(arq, 'base64'));
        },
      }));
  },
});

module.exports = { ...mg, pdfDoP7s };
