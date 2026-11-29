'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

const orig = Module._load;
Module._load = function (r, ...a) { if (/[\\/]db$/.test(r) || r === './db') return { query: async () => ({ rows: [] }) }; return orig.call(this, r, ...a); };
const AL = require('../src/arquivos-licitacao');
Module._load = orig;

test('separa perguntas e respostas, Edital e Termo de Referência', () => {
  assert.strictEqual(AL.tipoDoArquivo('Edital', 'Edital PE 5/2026'), 'edital');
  assert.strictEqual(AL.tipoDoArquivo('Termo de Referência', 'TR'), 'tr');
  assert.strictEqual(AL.tipoDoArquivo(null, 'Resposta ao pedido de esclarecimento sobre o Termo de Referência'), 'qa');
  assert.strictEqual(AL.tipoDoArquivo('Outros', 'Impugnação - Empresa X'), 'qa');
  assert.strictEqual(AL.tipoDoArquivo(null, 'Errata do edital nº 1'), 'qa');
  assert.strictEqual(AL.tipoDoArquivo(null, 'Minuta de contrato'), 'anexo');
});
