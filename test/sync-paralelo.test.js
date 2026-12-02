'use strict';
// Sincronização: fonte lenta não segura as outras; limite de tempo por fonte; "running" órfão.
// Roda só com TEST_DATABASE_URL (PostgreSQL de teste).
const test = require('node:test');
const assert = require('node:assert');
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';

test('fonte lenta não bloqueia as outras e para no limite de tempo', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const config = require('../src/config');
  const { CONECTORES } = require('../src/sources');
  const orig = { pncp: CONECTORES.pncp, doe: CONECTORES.doe };
  const s = Date.now();
  // PNCP "travado": entrega um lote e depois nunca mais responde.
  CONECTORES.pncp = { tipo: 'pncp', async* fetchAll() {
    yield [{ chave: `lento-${s}`, objeto: 'lento' }];
    await new Promise(() => {});
  } };
  CONECTORES.doe = { tipo: 'doe', async* fetchAll() { yield []; } };
  const { rows: [lenta] } = await db.query("INSERT INTO fontes (slug, nome, tipo, ativo) VALUES ($1, 'Lenta', 'pncp', true) RETURNING *", [`lenta-${s}`]);
  const { rows: [rapida] } = await db.query("INSERT INTO fontes (slug, nome, tipo, config, ativo) VALUES ($1, 'Rápida', 'doe', '{\"uf\":\"SP\"}', true) RETURNING *", [`rapida-${s}`]);
  // Sobra de servidor reiniciado.
  await db.query("INSERT INTO sync_runs (fonte) VALUES ($1)", [rapida.slug]);
  const sync = require('../src/sync');
  await sync.limparOrfas();
  assert.equal((await db.query("SELECT count(*)::int AS n FROM sync_runs WHERE fonte=$1 AND status='running'", [rapida.slug])).rows[0].n, 0);

  const prazo = config.sync.prazoFonteMinutos;
  config.sync.prazoFonteMinutos = 0.02; // ~1 s
  const t = Date.now();
  const r = await sync.runSync({ sources: [lenta.slug, rapida.slug], log: () => {} });
  config.sync.prazoFonteMinutos = prazo;
  Object.assign(CONECTORES, orig);
  assert.ok(Date.now() - t < 20000, 'a coleta terminou mesmo com a fonte travada');
  assert.equal(r[lenta.slug].recebidos, 1);
  const { rows: [rl] } = await db.query('SELECT status, mensagem FROM sync_runs WHERE fonte=$1 ORDER BY id DESC LIMIT 1', [lenta.slug]);
  assert.equal(rl.status, 'erro');
  assert.match(rl.mensagem, /tempo limite/);
  const { rows: [rr] } = await db.query('SELECT status FROM sync_runs WHERE fonte=$1 ORDER BY id DESC LIMIT 1', [rapida.slug]);
  assert.equal(rr.status, 'ok');
  assert.equal((await db.query('SELECT 1 FROM licitacoes WHERE chave=$1', [`lento-${s}`])).rowCount, 1); // o lote que chegou ficou gravado
  await db.query('UPDATE fontes SET ativo=false WHERE id = ANY($1)', [[lenta.id, rapida.id]]);
  await db.pool.end();
});
