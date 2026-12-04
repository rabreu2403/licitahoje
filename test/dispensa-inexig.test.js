'use strict';
// Plataforma > Fontes: "Não trazer Dispensa e Inexigibilidade". Teste de banco só com TEST_DATABASE_URL, em schema próprio.
const BANCO = process.env.TEST_DATABASE_URL;
const SCHEMA = 'teste_dispensa';
const comSchema = (url) => `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;
process.env.DATABASE_URL = BANCO ? comSchema(BANCO) : (process.env.DATABASE_URL || 'postgres://localhost/nao-usado');
const test = require('node:test');
const assert = require('node:assert');
const DI = require('../src/dispensa-inexig');

test('Dispensa e Inexigibilidade: reconhece pelo código do PNCP e pelo nome, em qualquer fonte', () => {
  const { ehDispensaInexig } = DI;
  assert.ok(ehDispensaInexig({ modalidade_id: 8 }));
  assert.ok(ehDispensaInexig({ modalidade_id: 9 }));
  assert.ok(ehDispensaInexig({ modalidade: 'Dispensa' }));
  assert.ok(ehDispensaInexig({ modalidade: 'Dispensa de Licitação' }));
  assert.ok(ehDispensaInexig({ modalidade: 'INEXIGIBILIDADE DE LICITAÇÃO' }));
  assert.ok(!ehDispensaInexig({ modalidade_id: 6, modalidade: 'Pregão - Eletrônico' }));
  assert.ok(!ehDispensaInexig({ modalidade_id: 12, modalidade: 'Credenciamento' }));
  assert.ok(!ehDispensaInexig(null));
});

test('Dispensa e Inexigibilidade: começa desligada; exclusão poupa o acompanhado e as outras modalidades', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const { Client } = require('pg');
  const adm = new Client({ connectionString: BANCO });
  await adm.connect();
  await adm.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await adm.query(`CREATE SCHEMA ${SCHEMA}`);
  await adm.end();
  const db = require('../src/db');
  await db.migrate();
  assert.strictEqual(await DI.ligada(), false);
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Dispensa Teste') RETURNING id");
  const lic = async (chave, id, nome) => (await db.query(
    'INSERT INTO licitacoes (chave, objeto, modalidade_id, modalidade) VALUES ($1, $2, $3, $4) RETURNING id', [chave, 'x', id, nome])).rows[0].id;
  const disp = await lic('d1', 8, 'Dispensa');
  const inex = await lic('d2', null, 'Inexigibilidade');
  const acomp = await lic('d3', 9, 'Inexigibilidade');
  const preg = await lic('d4', 6, 'Pregão - Eletrônico');
  await db.query('INSERT INTO favoritos (company_id, licitacao_id) VALUES ($1, $2)', [c.id, acomp]);
  await DI.salvar(true, null);
  assert.strictEqual(await DI.ligada(), true);
  assert.strictEqual(await DI.contar(), 2);
  let backups = 0;
  const r = await DI.excluir({ log: () => {}, backup: { fazerAsync: async () => { backups++; return { ok: true, arquivo: '/x/b.dump' }; } } });
  assert.strictEqual(r.erro, null);
  assert.strictEqual(r.excluidos, 2);
  assert.strictEqual(backups, 1);
  const ficam = (await db.query('SELECT id FROM licitacoes ORDER BY id')).rows.map((x) => x.id);
  assert.deepStrictEqual(ficam, [acomp, preg]);
  assert.ok(!ficam.includes(disp) && !ficam.includes(inex));
  // Backup falhou: nada sai.
  await lic('d5', 8, 'Dispensa');
  const f = await DI.excluir({ log: () => {}, backup: { fazerAsync: async () => ({ ok: false, erro: 'sem disco' }) } });
  assert.match(f.erro, /nada foi apagado/);
  assert.strictEqual(await DI.contar(), 1);
  await db.pool.end();
});
