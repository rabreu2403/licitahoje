'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const EA = require('../src/edital-arquivos');

// Monta um ZIP simples (deflate) só para o teste.
function zip(arquivos) {
  const locais = [];
  const centrais = [];
  let off = 0;
  for (const [nome, conteudo] of arquivos) {
    const n = Buffer.from(nome, 'utf8');
    const dados = zlib.deflateRawSync(conteudo);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(dados.length, 18); h.writeUInt32LE(conteudo.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(dados.length, 20); c.writeUInt32LE(conteudo.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(h, n, dados); centrais.push(c, n);
    off += 30 + n.length + dados.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(arquivos.length, 8); fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, cd, fim]);
}
const pdf = (txt) => Buffer.from(`%PDF-1.4 ${txt}`);

test('classifica Edital e Termo de Referência pelo tipo do PNCP e pelo nome', () => {
  assert.strictEqual(EA.classificar('Edital', 'Edital PE 12/2026 com TR anexo'), 'edital');
  assert.strictEqual(EA.classificar('Termo de Referência', 'doc.pdf'), 'tr');
  assert.strictEqual(EA.classificar(null, 'Anexo I - Termo de Referência.pdf'), 'tr');
  assert.strictEqual(EA.classificar(null, 'ANEXO_TR_v2.pdf'), 'tr');
  assert.strictEqual(EA.classificar(null, 'Projeto Básico.pdf'), 'tr');
  assert.strictEqual(EA.classificar(null, 'EDITAL_PE_90012.pdf'), 'edital');
  assert.strictEqual(EA.classificar(null, 'Minuta do contrato.pdf'), 'anexo');
  assert.strictEqual(EA.classificar(null, 'Planilha de estratégia.pdf'), 'anexo');
  assert.strictEqual(EA.classificar('Aviso de Contratação Direta', 'Aviso'), 'edital');
  // Aba "Arquivos" do PNCP: o Tipo vale, mesmo com nome de arquivo que não diz nada.
  assert.strictEqual(EA.classificar('Edital', 'EDITAL_ANS_116_2026_E_ANEXOS.zip'), 'edital');
  assert.strictEqual(EA.classificar('Termo de Referência', '140/2026.pdf'), 'tr');
  assert.strictEqual(EA.classificar('Mapa de Riscos', '30/2026.pdf'), 'anexo');
  assert.strictEqual(EA.classificar('Estudo Técnico Preliminar', '22/2026.pdf'), 'anexo');
  // Sem o nome do tipo, usa o código do tipo do PNCP.
  assert.strictEqual(EA.classificar(null, '140/2026.pdf', 4), 'tr');
  assert.strictEqual(EA.classificar(null, '9/2026.pdf', 2), 'edital');
});

test('abre ZIP e acha o TR lá dentro', () => {
  const z = zip([['Edital/EDITAL PE 5-2026.pdf', pdf('edital')], ['Edital/Anexo I - Termo de Referência.pdf', pdf('tr')], ['planilha.xlsx', Buffer.from('xx')]]);
  const { pdfs, ignorados } = EA.extrairPdfs([{ titulo: 'Edital e anexos.zip', tipoInformado: 'Edital', buf: z }]);
  assert.deepStrictEqual(pdfs.map((p) => p.tipo), ['edital', 'tr']);
  assert.match(pdfs[1].titulo, /Termo de Referência\.pdf \(em Edital e anexos\.zip\)/);
  assert.strictEqual(pdfs[1].buf.toString(), '%PDF-1.4 tr');
  assert.strictEqual(ignorados.length, 0);
});

test('PDFs soltos dentro de um ZIP de TR contam como TR', () => {
  const z = zip([['especificacoes-lote1.pdf', pdf('a')]]);
  const { pdfs } = EA.extrairPdfs([{ titulo: 'TR.zip', tipoInformado: 'Termo de Referência', buf: z }]);
  assert.strictEqual(pdfs[0].tipo, 'tr');
});

test('Edital e TR entram primeiro, mesmo com muitos anexos antes deles', () => {
  const pdfs = [
    ...Array.from({ length: 6 }, (_, i) => ({ titulo: `anexo ${i}`, tipo: 'anexo', buf: Buffer.alloc(10) })),
    { titulo: 'TR', tipo: 'tr', buf: Buffer.alloc(10) },
    { titulo: 'Edital', tipo: 'edital', buf: Buffer.alloc(10) },
  ];
  const { lidos, fora } = EA.escolher(pdfs, { maxBytes: 1000, maxArquivos: 3 });
  assert.deepStrictEqual(lidos.map((p) => p.titulo), ['Edital', 'TR', 'anexo 0']);
  assert.strictEqual(fora.length, 5);
});

test('TR grande não é trocado por anexos: respeita o limite de bytes', () => {
  const pdfs = [{ titulo: 'Edital', tipo: 'edital', buf: Buffer.alloc(50) }, { titulo: 'TR', tipo: 'tr', buf: Buffer.alloc(40) }, { titulo: 'x', tipo: 'anexo', buf: Buffer.alloc(20) }];
  const { lidos } = EA.escolher(pdfs, { maxBytes: 95, maxArquivos: 8 });
  assert.deepStrictEqual(lidos.map((p) => p.titulo), ['Edital', 'TR']);
});

test('arquivo que não é PDF nem ZIP é listado como não lido', () => {
  const { pdfs, ignorados } = EA.extrairPdfs([{ titulo: 'TR.docx', tipoInformado: null, buf: Buffer.from('nao') }]);
  assert.strictEqual(pdfs.length, 0);
  assert.match(ignorados[0], /TR\.docx \(DOCX não lido/);
});

test('extrairPdfs usa o código do tipo do PNCP quando falta o nome do tipo', () => {
  const pdf = Buffer.from('%PDF-1.4 teste');
  const { pdfs } = EA.extrairPdfs([{ titulo: '140/2026.pdf', tipoInformado: null, tipoId: 4, buf: pdf }]);
  assert.strictEqual(pdfs[0].tipo, 'tr');
});
