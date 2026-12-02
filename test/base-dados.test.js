'use strict';
// Plataforma > Base de Dados. Testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
// A limpeza vale para a base toda: o teste usa um schema próprio para não apagar dados dos outros testes.
const BANCO = process.env.TEST_DATABASE_URL;
const SCHEMA = 'teste_base_dados';
const comSchema = (url) => `${url}${url.includes('?') ? '&' : '?'}options=${encodeURIComponent(`-c search_path=${SCHEMA}`)}`;
process.env.DATABASE_URL = BANCO ? comSchema(BANCO) : (process.env.DATABASE_URL || 'postgres://localhost/nao-usado');
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ejs = require('ejs');
const base = require('../src/base-dados');

test('base de dados: formulário sem marcar nada deixa as três exclusões desligadas', () => {
  const f = base.lerFormulario({});
  assert.deepStrictEqual([f.excluir_editais, f.excluir_avisos, f.excluir_avisos_casados], [false, false, false]);
  assert.strictEqual(f.carencia_dias, 30);
  assert.strictEqual(f.limite_gb, 100);
  const g = base.lerFormulario({ excluir_editais: 'on', carencia_dias: '-5', avisos_dias: '3', limite_gb: '1,5' });
  assert.strictEqual(g.excluir_editais, true);
  assert.strictEqual(g.carencia_dias, 30); // inválido volta ao padrão
  assert.strictEqual(g.avisos_dias, 60);
  assert.strictEqual(g.limite_gb, 1.5);
  assert.deepStrictEqual(base.PADRAO.excluir_editais || base.PADRAO.excluir_avisos || base.PADRAO.excluir_avisos_casados, false);
});

test('base de dados: tabelas de usuário protegem o edital (só as calculadas podem sair junto)', () => {
  assert.deepStrictEqual([...base.DERIVADAS].sort(), ['aderencias', 'avisos_diario', 'licitacao_arquivos', 'notificacoes']);
  assert.match(base.sqlProtegida([{ tabela: 'favoritos', coluna: 'licitacao_id' }]), /EXISTS \(SELECT 1 FROM "favoritos" p WHERE p\."licitacao_id" = l\.id\)/);
  assert.strictEqual(base.sqlProtegida([]), 'false');
});

test('base de dados: limpeza apaga só o que está ligado e nunca o acompanhado', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const { Client } = require('pg');
  const adm = new Client({ connectionString: BANCO });
  await adm.connect();
  await adm.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  await adm.query(`CREATE SCHEMA ${SCHEMA}`);
  await adm.end();
  const db = require('../src/db');
  await db.migrate();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Base Teste') RETURNING id");
  const k = `bd-${Date.now()}`;
  const lic = async (sufixo, encerra) => (await db.query(
    `INSERT INTO licitacoes (chave, objeto, data_encerramento, data_publicacao) VALUES ($1, 'x', now() + make_interval(days => $2), now() - interval '100 days') RETURNING id`,
    [`${k}-${sufixo}`, encerra])).rows[0].id;
  const vencido = await lic('vencido', -60);
  const acompanhado = await lic('acompanhado', -60);
  const recente = await lic('recente', -5); // dentro da carência de 30 dias
  const aberto = await lic('aberto', 10);
  await db.query('INSERT INTO favoritos (company_id, licitacao_id) VALUES ($1, $2)', [c.id, acompanhado]);
  const aviso = async (sufixo, licId, dias) => (await db.query(
    `INSERT INTO avisos_diario (chave, fonte, licitacao_id, data_publicacao) VALUES ($1, 'dou', $2, now() - make_interval(days => $3)) RETURNING id`,
    [`${k}-${sufixo}`, licId, dias])).rows[0].id;
  const semParVelho = await aviso('sp-velho', null, 90);
  const semParNovo = await aviso('sp-novo', null, 5);
  const casadoAberto = await aviso('c-aberto', aberto, 3);
  const casadoAcomp = await aviso('c-acomp', acompanhado, 80);
  const casadoVencido = await aviso('c-venc', vencido, 80);

  const existe = async (tab, id) => (await db.query(`SELECT 1 FROM ${tab} WHERE id = $1`, [id])).rowCount === 1;
  let backups = 0;
  const backup = { fazerAsync: async () => { backups++; return { ok: true, arquivo: '/x/licitaok-teste.dump' }; } };

  // Tudo desligado (padrão): nada acontece.
  assert.strictEqual(await base.executar({ backup, log: () => {} }), null);

  let r = await base.resumo();
  assert.ok(r.espaco.bytes > 0);
  assert.ok(r.apagaria.editais >= 1 && r.apagaria.avisos >= 1 && r.apagaria.avisos_casados >= 1);
  assert.ok(r.protegidas.some((t) => /favoritos/.test(t)));

  // Só os avisos sem par.
  await base.salvarConfig({ ...base.PADRAO, excluir_avisos: true }, null);
  let reg = await base.executar({ backup, log: () => {} });
  assert.strictEqual(reg.erro, null);
  assert.strictEqual(backups, 1);
  assert.strictEqual(await existe('avisos_diario', semParVelho), false);
  assert.strictEqual(await existe('avisos_diario', semParNovo), true);
  assert.strictEqual(await existe('avisos_diario', casadoVencido), true);
  assert.strictEqual(await existe('licitacoes', vencido), true);

  // Backup falhou: nada é apagado.
  await base.salvarConfig({ ...base.PADRAO, excluir_editais: true, excluir_avisos_casados: true }, null);
  reg = await base.executar({ backup: { fazerAsync: async () => ({ ok: false, erro: 'sem disco' }) }, log: () => {} });
  assert.match(reg.erro, /backup do banco falhou/);
  assert.strictEqual(await existe('licitacoes', vencido), true);

  // Editais e avisos ligados.
  reg = await base.executar({ backup, log: () => {} });
  assert.strictEqual(reg.erro, null);
  assert.ok(reg.editais >= 1 && reg.avisos_casados >= 1);
  assert.strictEqual(await existe('licitacoes', vencido), false);
  assert.strictEqual(await existe('avisos_diario', casadoVencido), false);
  assert.strictEqual(await existe('licitacoes', acompanhado), true, 'acompanhado nunca sai');
  assert.strictEqual(await existe('avisos_diario', casadoAcomp), true, 'aviso de edital acompanhado fica');
  assert.strictEqual(await existe('licitacoes', recente), true, 'dentro da carência fica');
  assert.strictEqual(await existe('licitacoes', aberto), true);
  assert.strictEqual(await existe('avisos_diario', casadoAberto), true);

  // A tela renderiza.
  r = await base.resumo();
  const html = await ejs.renderFile(path.join(__dirname, '..', 'views', 'base-dados.ejs'), {
    r, user: { name: 'Admin', company_name: 'X', is_platform_admin: true }, csrf: 't', flash: [], path: '/plataforma/base-dados', ...require('../src/format'),
  });
  assert.match(html, /Base de Dados/);
  assert.match(html, /Limpezas feitas/);
  assert.match(html, /usados de/);
  await db.pool.end();
});
