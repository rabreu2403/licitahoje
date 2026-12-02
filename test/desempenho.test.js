'use strict';
// Desempenho: coleta não regrava edital igual; PDF lido fora do processo do site; contadores do menu só em páginas.
const test = require('node:test');
const assert = require('node:assert');
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';

test('coleta: edital recebido de novo sem mudança não é regravado', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const { upsertBatch } = require('../src/sync');
  const chave = `perf-${Date.now()}`;
  const item = { chave, fonte: 'pncp', objeto: 'Aquisição de papel', uf: 'SP', raw: { a: 1 } };
  assert.equal(await upsertBatch([{ ...item }]), 1);
  const antes = (await db.query('SELECT xmin::text AS v, updated_at FROM licitacoes WHERE chave=$1', [chave])).rows[0];
  assert.equal(await upsertBatch([{ ...item }]), 0);
  const igual = (await db.query('SELECT xmin::text AS v, updated_at FROM licitacoes WHERE chave=$1', [chave])).rows[0];
  assert.equal(igual.v, antes.v, 'linha não foi regravada');
  assert.equal(String(igual.updated_at), String(antes.updated_at));
  // Campo vazio na nova coleta não apaga nem regrava.
  assert.equal(await upsertBatch([{ ...item, uf: null }]), 0);
  assert.equal((await db.query('SELECT xmin::text AS v FROM licitacoes WHERE chave=$1', [chave])).rows[0].v, antes.v);
  // Mudança de verdade (objeto, nova fonte ou raw) regrava.
  await upsertBatch([{ ...item, objeto: 'Aquisição de papel A4' }]);
  const mudou = (await db.query('SELECT xmin::text AS v, objeto FROM licitacoes WHERE chave=$1', [chave])).rows[0];
  assert.notEqual(mudou.v, antes.v);
  assert.equal(mudou.objeto, 'Aquisição de papel A4');
  await upsertBatch([{ ...item, objeto: 'Aquisição de papel A4', fontes: ['comprasgov'] }]);
  assert.deepEqual((await db.query('SELECT fontes FROM licitacoes WHERE chave=$1', [chave])).rows[0].fontes.sort(), ['comprasgov', 'pncp']);
  await upsertBatch([{ ...item, objeto: 'Aquisição de papel A4', raw: { a: 2 } }]);
  assert.deepEqual((await db.query('SELECT raw FROM licitacoes WHERE chave=$1', [chave])).rows[0].raw, { a: 2 });
  await db.query('DELETE FROM licitacoes WHERE chave=$1', [chave]);
  await db.pool.end();
});

test('PDF: texto extraído numa thread separada, igual ao da leitura direta', async () => {
  const { textoDoPdf, textoDoPdfAqui } = require('../src/sources/pdf-texto');
  const pdf = Buffer.from(pdfMinimo('AVISO DE LICITACAO PREGAO 12/2026'));
  const naThread = await textoDoPdf(pdf);
  assert.match(naThread, /AVISO DE LICITACAO PREGAO 12\/2026/);
  assert.equal(naThread, await textoDoPdfAqui(pdf));
  // PDF quebrado: erro volta para quem pediu, e a fila continua andando.
  await assert.rejects(textoDoPdf(Buffer.from('não é pdf')));
  assert.match(await textoDoPdf(pdf), /PREGAO/);
});

test('PDF de diário: avisos separados na thread, iguais aos da leitura direta', async () => {
  const fs = require('fs');
  const path = require('path');
  const { avisosDoPdf, separarAqui, textoDoPdfAqui } = require('../src/sources/pdf-texto');
  const pdf = fs.readFileSync(path.join(__dirname, 'fixtures', 'diario.pdf'));
  const naThread = await avisosDoPdf(pdf, { base: 'SP||2026-12-01' });
  assert.equal(naThread.temTexto, true);
  assert.ok(naThread.avisos.length > 0);
  assert.deepEqual(naThread, await separarAqui(textoDoPdfAqui(pdf), 'SP||2026-12-01'));
});

test('menu: contadores só em páginas (não nas consultas .json de andamento)', () => {
  const { ehPagina } = require('../src/middleware');
  assert.equal(ehPagina({ method: 'GET', path: '/licitacoes' }), true);
  assert.equal(ehPagina({ method: 'POST', path: '/licitacoes' }), false);
  assert.equal(ehPagina({ method: 'GET', path: '/plataforma/mapeamento.json' }), false);
  assert.equal(ehPagina({ method: 'GET', path: '/plataforma/diarios/remocao.json' }), false);
});

// PDF de uma página com uma linha de texto (Helvetica), montado à mão com a tabela xref correta.
function pdfMinimo(texto) {
  const conteudo = `BT /F1 12 Tf 72 720 Td (${texto}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const pos = [];
  objs.forEach((o, i) => { pos.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}
