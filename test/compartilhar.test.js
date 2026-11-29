'use strict';
const test = require('node:test');
const assert = require('node:assert');
process.env.APP_URL = 'https://app.licitaok.com.br';
const c = require('../src/compartilhar');

const l = { id: 42, objeto: 'Aquisição de NOTEBOOKS e computadores para as escolas municipais — lote único', orgao_nome: 'PREFEITURA DE CAMPINAS', municipio: 'Campinas', uf: 'SP', valor_estimado: 1850000, data_encerramento: '2026-12-08T12:00:00Z' };

test('slug sem acentos, minúsculo e curto', () => {
  assert.strictEqual(c.slug('Manutenção Predial — Água & Esgoto'), 'manutencao-predial-agua-esgoto');
  assert.strictEqual(c.slug(''), 'licitacao');
  assert.ok(c.slug('a '.repeat(200)).length <= 70);
});

test('link público começa pelo id e usa o endereço do app', () => {
  assert.match(c.url(l), /^https:\/\/app\.licitaok\.com\.br\/edital\/42-aquisicao-de-notebooks/);
});

test('texto do WhatsApp traz objeto, órgão, valor, prazo e o link, sem nota nem empresa', () => {
  const t = c.textoWhatsapp(l);
  assert.match(t, /NOTEBOOKS/);
  assert.match(t, /PREFEITURA DE CAMPINAS · Campinas\/SP/);
  assert.match(t, /R\$\s?1\.850\.000,00/);
  assert.match(t, /Propostas até/);
  assert.ok(t.endsWith(c.url(l)));
  assert.doesNotMatch(t, /aderência|nota/i);
  assert.ok(c.linkWhatsapp(l).startsWith('https://wa.me/?text='));
});
