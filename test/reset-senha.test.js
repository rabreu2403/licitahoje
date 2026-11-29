'use strict';
const test = require('node:test');
const assert = require('node:assert');
const rs = require('../src/resetSenha');

test('reset: verificador aleatório, só o hash é guardado e confere em tempo constante', () => {
  const a = rs.novoVerificador();
  const b = rs.novoVerificador();
  assert.notStrictEqual(a.verificador, b.verificador);
  assert.strictEqual(a.verificador.length, 43);
  assert.notStrictEqual(a.hash, a.verificador);
  assert.ok(rs.confere(a.verificador, a.hash));
  assert.ok(!rs.confere(b.verificador, a.hash));
  assert.ok(!rs.confere(a.verificador, ''));
});
test('reset: formato do token', () => {
  const { verificador } = rs.novoVerificador();
  assert.deepStrictEqual(rs.lerToken(`12.${verificador}`), { id: 12, verificador });
  assert.strictEqual(rs.lerToken('12'), null);
  assert.strictEqual(rs.lerToken(`x.${verificador}`), null);
  assert.strictEqual(rs.lerToken(undefined), null);
});
test('reset: senha forte', () => {
  assert.ok(rs.erroSenha('curta1A'));
  assert.ok(rs.erroSenha('somenteminusculas'));
  assert.ok(rs.erroSenha('Roberto2026!', 'roberto@x.com'));
  assert.strictEqual(rs.erroSenha('Licita-Segura-26', 'roberto@x.com'), null);
});
test('reset: limitador', () => {
  const lim = rs.limitador(2, 60_000);
  assert.ok(lim('a')); assert.ok(lim('a')); assert.ok(!lim('a')); assert.ok(lim('b'));
});
