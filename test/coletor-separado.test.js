'use strict';
// A coleta roda num processo separado (src/coletor.js) e o resultado volta para o processo do site.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';

test('coleta em processo separado grava e devolve o resultado', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  process.env.COLETA_SEPARADA = '1';
  process.env.COLETOR_TESTE_MODULO = path.join(__dirname, 'fixtures', 'conector-teste.js');
  const db = require('../src/db');
  await db.migrate();
  const sync = require('../src/sync');
  const slug = `coletor-${Date.now()}`;
  const { rows: [f] } = await db.query("INSERT INTO fontes (slug, nome, tipo, ativo) VALUES ($1, 'Teste coletor', 'web', true) RETURNING *", [slug]);
  const logs = [];
  try {
    const r = await sync.runSync({ sources: [slug], log: (m) => logs.push(m) });
    assert.equal(r[slug].recebidos, 1);
    assert.equal(r[slug].novos, 1);
    const { rows: [l] } = await db.query('SELECT objeto FROM licitacoes WHERE chave=$1', [`coletor-${slug}`]);
    const pid = Number(l.objeto.match(/\d+$/)[0]);
    assert.notEqual(pid, process.pid, 'coletou em outro processo');
    assert.ok(logs.some((m) => m.includes(`coletando ${slug}`)), 'o log do processo da coleta chega ao site');
  } finally {
    sync.fecharColetor();
    await db.query('DELETE FROM licitacoes WHERE chave=$1', [`coletor-${slug}`]);
    await db.query('UPDATE fontes SET ativo=false WHERE id=$1', [f.id]);
    delete process.env.COLETA_SEPARADA;
    await db.pool.end();
  }
});
