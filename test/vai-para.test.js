'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://x:x@localhost/x';
const { _pessoasNovas } = require('../src/routes/processo');

test('pessoas novas do "Vai para": pares nome+e-mail, ignora linhas vazias e normaliza o e-mail', () => {
  assert.deepStrictEqual(_pessoasNovas({ novo_nome: ['Julia ', '', 'Sem email'], novo_email: [' Julia@Nova.com', '', ''] }),
    [{ nome: 'Julia', email: 'julia@nova.com' }, { nome: 'Sem email', email: '' }]);
  assert.deepStrictEqual(_pessoasNovas({ novo_nome: 'Ana', novo_email: 'ana@x.com' }), [{ nome: 'Ana', email: 'ana@x.com' }]);
  assert.deepStrictEqual(_pessoasNovas({}), []);
});
