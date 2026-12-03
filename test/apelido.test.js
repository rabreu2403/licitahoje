'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/apelido');

test('apelido: limpa espaços e corta em 40 caracteres', () => {
  assert.strictEqual(A.limpar('  CAESB \n  Dados  '), 'CAESB Dados');
  assert.ok(A.limpar('x'.repeat(80)).length <= A.MAX);
  assert.strictEqual(A.limpar(''), '');
});

test('apelido: sugestão usa a sigla do órgão e o assunto do objeto', () => {
  const s = A.sugerirLocal({ orgao_nome: 'Companhia de Saneamento Ambiental do Distrito Federal - CAESB', objeto: 'Contratação de empresa especializada em desenvolvimento de software' });
  assert.match(s, /^CAESB – Desenvolvimento/);
  assert.match(A.sugerirLocal({ orgao_nome: 'SERVICO FEDERAL DE PROCESSAMENTO DE DADOS (SERPRO)', objeto: 'x' }), /^SERPRO/);
  assert.match(A.sugerirLocal({ orgao_nome: 'FUNDACAO INSTIT BRAS DE GEOGRAFIA E ESTATISTICA IBGE', objeto: 'x' }), /^IBGE/);
});

test('apelido: município vira "Pref. <cidade>" (cidade não é confundida com sigla)', () => {
  assert.match(A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE NATAL', objeto: 'AQUISIÇÃO DE MEDICAMENTOS' }), /^Pref\. Natal – Medicamentos/);
  assert.match(A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE TRES BARRAS', unidade_nome: 'SVOS - OBRAS', objeto: 'x' }), /^Pref\. Tres Barras/);
});

test('apelido: sugestão nunca passa de 40 caracteres', () => {
  const s = A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE SAO JOAO DO PARAISO DO NORTE DE MINAS', objeto: 'Registro de preços para futura e eventual aquisição de materiais de construção civil' });
  assert.ok(s.length <= A.MAX, s);
});
