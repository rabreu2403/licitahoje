'use strict';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://x@localhost/x';
const test = require('node:test');
const assert = require('node:assert');
const { diferencas } = require('../src/historico');

test('histórico: inclui, exclui e modifica (maiúsculas/acentos)', () => {
  const d = diferencas(['inteligência artificial', 'data center'], ['Inteligência Artificial', 'nuvem']);
  assert.deepStrictEqual(d.map((e) => `${e.acao}:${e.item}`).sort(),
    ['excluido:data center', 'incluido:nuvem', 'modificado:Inteligência Artificial']);
  assert.deepStrictEqual(diferencas([], ['SP'], 'UF '), [{ acao: 'incluido', item: 'UF SP' }]);
  assert.deepStrictEqual(diferencas(['a'], ['a']), []);
});
