'use strict';
/**
 * Texto de um PDF de diário oficial (pdfjs-dist, sem programas externos).
 * Mantém as quebras de linha do PDF (hasEOL) e separa as páginas com "\n\n", para o separador de avisos
 * (./diario-texto.js) reconhecer títulos em linhas próprias. PDF escaneado (só imagem) devolve texto vazio.
 */
let pdfjs = null;
async function carregar() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

/**
 * buf (Buffer/Uint8Array) -> texto. opcoes.maxPaginas limita páginas lidas (padrão 1500).
 * opcoes.prazoMs: para de ler quando o tempo acaba e devolve o que já leu (sem travar a fonte).
 */
async function textoDoPdf(buf, { maxPaginas = 1500, prazoMs = 10 * 60 * 1000 } = {}) {
  const { getDocument } = await carregar();
  const data = buf instanceof Uint8Array && !Buffer.isBuffer(buf) ? buf : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  const doc = await getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const fim = Date.now() + prazoMs;
  const paginas = [];
  try {
    const total = Math.min(doc.numPages, maxPaginas);
    for (let n = 1; n <= total; n++) {
      if (Date.now() > fim) break;
      const pagina = await doc.getPage(n);
      const conteudo = await pagina.getTextContent();
      let linha = '';
      const linhas = [];
      for (const it of conteudo.items) {
        if (typeof it.str !== 'string') continue;
        linha += it.str;
        if (it.hasEOL) { linhas.push(linha); linha = ''; }
      }
      if (linha) linhas.push(linha);
      paginas.push(linhas.join('\n'));
      pagina.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return paginas.join('\n\n');
}

module.exports = { textoDoPdf };
