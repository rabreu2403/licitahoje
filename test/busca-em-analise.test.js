'use strict';
const test = require('node:test');
const assert = require('node:assert');
// Testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';

test('banco: edital acompanhado aparece em "Em análise" mesmo com aderência abaixo do mínimo', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const { whereCompleto } = require('../src/routes/licitacoes');
  const { ACOMPANHADO_SQL } = require('../src/busca');
  const s = Date.now();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Analise') RETURNING id");
  const nova = async (chave, oculta = false) => (await db.query(
    `INSERT INTO licitacoes (chave, fontes, objeto, orgao_nome, data_publicacao, data_encerramento, oculta)
     VALUES ($1, '{pncp}', 'Apoio técnico à governança de TI', 'IBGE', now(), now() + interval '10 days', $2) RETURNING id`,
    [chave, oculta])).rows[0].id;
  const seguida = await nova(`pncp-seg-${s}`); // acompanhada, sem nota (aderência 1)
  const oculta = await nova(`dou:seg-${s}`, true); // acompanhada, veio só de diário
  const solta = await nova(`pncp-solta-${s}`); // não acompanhada, sem nota
  for (const id of [seguida, oculta]) {
    await db.query("INSERT INTO favoritos (company_id, licitacao_id, status) VALUES ($1, $2, 'em_analise')", [c.id, id]);
  }
  const p = { compat: '1', aderencia_min: '3', abertas: '1' };
  const { where, values } = whereCompleto(p, c.id, [], { acompanhados: true });
  values.push(c.id);
  const { rows: busca } = await db.query(
    `SELECT l.id, ${ACOMPANHADO_SQL} AS acompanhado FROM licitacoes l
       LEFT JOIN favoritos f ON f.licitacao_id = l.id AND f.company_id = $${values.length} ${where}`, values);
  const analise = busca.filter((r) => r.acompanhado).map((r) => String(r.id));
  assert.ok(analise.includes(String(seguida)));
  assert.ok(analise.includes(String(oculta)));
  assert.ok(!busca.some((r) => String(r.id) === String(solta))); // "A avaliar" continua com o filtro de aderência
  // Buscas salvas (sem o JOIN de favoritos) seguem como antes.
  const salva = whereCompleto(p, c.id);
  const { rows } = await db.query(`SELECT l.id FROM licitacoes l ${salva.where}`, salva.values);
  assert.ok(!rows.some((r) => [seguida, oculta].map(String).includes(String(r.id))));
  await db.pool.end();
});
