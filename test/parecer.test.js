'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

// O módulo importa o banco; aqui só testamos as partes puras.
const orig = Module._load;
Module._load = function (r, ...a) { if (/[\\/]db$/.test(r) || r === './db') return { query: async () => ({ rows: [] }) }; return orig.call(this, r, ...a); };
const parecer = require('../src/parecer');
Module._load = orig;

test('reconhece PDF pela assinatura do arquivo', () => {
  assert.ok(parecer._internos.ehPdf(Buffer.from('%PDF-1.7 ...')));
  assert.ok(!parecer._internos.ehPdf(Buffer.from('PK\u0003\u0004zip')));
  assert.ok(!parecer._internos.ehPdf(null));
});

test('lê o nome do arquivo do cabeçalho Content-Disposition', () => {
  assert.strictEqual(parecer._internos.nomeDoCabecalho('attachment; filename="Edital 12.pdf"'), 'Edital 12.pdf');
  assert.strictEqual(parecer._internos.nomeDoCabecalho("attachment; filename*=UTF-8''Termo%20de%20Refer%C3%AAncia.pdf"), 'Termo de Referência.pdf');
  assert.strictEqual(parecer._internos.nomeDoCabecalho(null), null);
});

test('esquema do parecer é estrito (structured outputs exige additionalProperties: false e todos os campos)', () => {
  const verifica = (s) => {
    if (s.type === 'object') {
      assert.strictEqual(s.additionalProperties, false);
      assert.deepStrictEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(verifica);
    }
    if (s.type === 'array') verifica(s.items);
  };
  verifica(parecer.SCHEMA);
  assert.deepStrictEqual(Object.keys(parecer.VEREDITOS), parecer.SCHEMA.properties.veredito.enum);
});

test('sem chave da Anthropic o parecer fica desligado', async () => {
  const antes = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  const r = await parecer.iniciar(1, 1, 1);
  assert.strictEqual(r.ok, false);
  if (antes) process.env.ANTHROPIC_API_KEY = antes;
});
