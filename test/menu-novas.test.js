'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ejs = require('ejs');
const path = require('path');
// Testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';

const HEADER = path.join(__dirname, '..', 'views', 'partials', 'header.ejs');
const render = (locals) => ejs.renderFile(HEADER, {
  user: { name: 'Ana', company_name: 'X', role: 'user' }, path: '/conta', csrf: 't', flash: [], ...locals,
}, { views: [path.join(__dirname, '..', 'views', 'partials')] });

test('menu: número de licitações novas em negrito ao lado de "Licitações" só quando há licitações a avaliar', async () => {
  const com = await render({ licitacoesNovas: 3 });
  assert.match(com, />Licitações <b class="qtd">3<\/b><\/a>/);
  const sem = await render({ licitacoesNovas: 0 });
  assert.match(sem, />Licitações<\/a>/);
  assert.doesNotMatch(sem, /Licitações <b/);
});

test('banco: contagem de "Licitações Novas" segue a aba "A avaliar" padrão e usa cache', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const { novas } = require('../src/routes/licitacoes');
  const s = Date.now();
  const { rows: [c] } = await db.query("INSERT INTO companies (name, palavras_chave) VALUES ('Novas', '{governança}') RETURNING id");
  const { rows: [e] } = await db.query("INSERT INTO empresa_cnpjs (company_id, cnpj) VALUES ($1, '11222333000181') RETURNING id", [c.id]);
  const nova = async (chave, encerra = "now() + interval '10 days'") => (await db.query(
    `INSERT INTO licitacoes (chave, fontes, objeto, orgao_nome, data_publicacao, data_encerramento)
     VALUES ($1, '{pncp}', 'Apoio técnico à governança de TI', 'IBGE', now(), ${encerra}) RETURNING id`, [chave])).rows[0].id;
  const nota = (id, n) => db.query('INSERT INTO aderencias (licitacao_id, cnpj_id, company_id, nota) VALUES ($1, $2, $3, $4)', [id, e.id, c.id, n]);
  const boa = await nova(`pncp-novas-boa-${s}`); await nota(boa, 4);
  const fraca = await nova(`pncp-novas-fraca-${s}`); await nota(fraca, 2); // abaixo da aderência mínima
  const fechada = await nova(`pncp-novas-fech-${s}`, "now() - interval '1 day'"); await nota(fechada, 5); // propostas encerradas
  novas.limpar();
  assert.strictEqual(await novas.contar(c.id), 1);
  // Acompanhar o edital tira da aba "A avaliar"; o cache segura o valor até ser limpo.
  await db.query("INSERT INTO favoritos (company_id, licitacao_id, status) VALUES ($1, $2, 'em_analise')", [c.id, boa]);
  assert.strictEqual(await novas.contar(c.id), 1);
  novas.limpar(c.id);
  assert.strictEqual(await novas.contar(c.id), 0);
  await db.pool.end();
});
