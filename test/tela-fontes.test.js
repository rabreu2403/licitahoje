'use strict';
// Renderiza a tela Plataforma > Fontes de verdade (rota + view), para pegar variável faltando na rota ou na view
// (ex.: "mapeamentos is not defined" depois de juntar dois PRs). Roda só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'teste'; // mostra o botão "Solicitar mapeamento"
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

test('tela Plataforma > Fontes renderiza (com plataforma não mapeada e pedido de mapeamento)', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const express = require('express');
  const session = require('express-session');
  const db = require('../src/db');
  const fmt = require('../src/format');
  const { csrf, flashLocals } = require('../src/middleware');
  await db.migrate();
  // Avisos de diário sem edital: um de plataforma não mapeada (botão) e um com pedido em falha.
  await db.query(`INSERT INTO avisos_diario (chave, fonte, objeto, orgao_nome, uf, data_publicacao, plataforma)
                  VALUES ('tela-fontes-1', 'dou', 'Aquisição de uniformes escolares', 'Prefeitura Teste', 'BA', now() - interval '5 days', 'Plataforma Tela A'),
                         ('tela-fontes-2', 'dou', 'Pavimentação asfáltica de ruas', 'Prefeitura Teste', 'SP', now() - interval '5 days', 'Plataforma Tela B'),
                         ('tela-fontes-3', 'dou', 'Merenda escolar', 'Prefeitura Teste', 'MG', now() - interval '5 days', 'Plataforma Tela C')
                  ON CONFLICT (chave) DO NOTHING`);
  // Plataforma C sendo mapeada agora: círculo girando na linha + andamento em JSON.
  await db.query(`INSERT INTO mapeamentos_ia (plataforma, status, iniciado_em, passos) VALUES ('Plataforma Tela C', 'mapeando', now(), '[{"texto":"Pesquisou na web a plataforma"}]')
                  ON CONFLICT (plataforma) DO UPDATE SET status = 'mapeando', iniciado_em = now()`);
  await db.query(`INSERT INTO mapeamentos_ia (plataforma, status, erro, passos) VALUES ('Plataforma Tela B', 'falha', 'Exige login.', '[{"texto":"Consultou https://x"}]')
                  ON CONFLICT (plataforma) DO UPDATE SET status = 'falha', erro = 'Exige login.'`);

  // Sondagem do PNCP fora do ar (2 falhas seguidas) e um comunicado oficial com data futura.
  await db.query(`INSERT INTO fonte_sondagens (fonte, componente, em, status, ms, erro) VALUES
                  ('pncp', 'api', now() - interval '1 minute', 'fora', 30000, 'tempo esgotado (30 s)'),
                  ('pncp', 'api', now() - interval '6 minutes', 'fora', 30000, 'tempo esgotado (30 s)'),
                  ('pncp', 'busca', now() - interval '1 minute', 'ok', 240, null)`);
  await db.query(`INSERT INTO comunicados_oficiais (orgao, numero, titulo, url, publicado_em, texto, categoria, datas, detalhe_em)
                  VALUES ('pncp', '99/26', 'Nº 99/26 - Indisponibilidade programada do PNCP de teste', 'https://www.gov.br/pncp/teste-99',
                          now() - interval '1 day', 'Prezados usuários, o PNCP ficará indisponível.', 'indisponibilidade', ARRAY[current_date + 5], now())
                  ON CONFLICT (url) DO NOTHING`);

  // Diário do Ceará com 5 coletas seguidas falhando (HTTP 403): aviso diz que a IA vai revisar o modelo de acesso;
  // a fonte mostra quantas vezes a IA já revisou.
  await db.query("DELETE FROM sync_runs WHERE fonte = 'doe-ce'");
  await db.query("INSERT INTO sync_runs (fonte, status, started_at, finished_at, recebidos) VALUES ('doe-ce', 'ok', now() - interval '6 hours', now() - interval '6 hours', 3)");
  for (const h of [5, 4, 3, 2, 1]) {
    await db.query(`INSERT INTO sync_runs (fonte, status, started_at, finished_at, mensagem) VALUES ('doe-ce', 'erro', now() - $1 * interval '1 hour',
                    now() - $1 * interval '1 hour', 'nenhuma edição pôde ser lida: HTTP 403: The requested URL was rejected.')`, [h]);
  }
  const { rows: [ce] } = await db.query("SELECT id FROM fontes WHERE slug = 'doe-ce'");
  await db.query(`INSERT INTO revisoes_acesso_ia (fonte_id, serie_desde, status, solicitado_em, concluido_em, erro, passos)
                  VALUES ($1, now() - interval '30 days', 'sem_correcao', now() - interval '30 days', now() - interval '30 days', 'teste antigo', '[{"texto":"Consultou https://www.ce.gov.br"}]')`, [ce.id]);

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'teste', resave: false, saveUninitialized: true }));
  app.use((req, res, next) => { Object.assign(res.locals, fmt, { allowSignup: true }); next(); });
  app.use(csrf);
  app.use(flashLocals);
  app.use((req, res, next) => {
    req.user = { id: null, name: 'Admin', role: 'admin', is_platform_admin: true, company_id: null };
    res.locals.user = req.user;
    res.locals.path = req.path;
    next();
  });
  app.use(require('../src/routes/plataforma'));
  let erro = null;
  app.use((e, req, res, next) => { erro = e; res.status(500).send(String(e && e.stack)); }); // eslint-disable-line no-unused-vars

  const servidor = app.listen(0);
  try {
    const { port } = servidor.address();
    const r = await fetch(`http://127.0.0.1:${port}/plataforma/fontes`);
    const html = await r.text();
    assert.strictEqual(r.status, 200, erro ? erro.stack : html.slice(0, 500));
    assert.match(html, /Modelo de Acesso será revisado automaticamente pela AI\./);
    assert.match(html, /Modelo de Acesso revisado por AI pela 1ª vez/);
    assert.match(html, /Revisar acesso com IA/);
    assert.match(html, /Plataforma Tela A/);
    assert.match(html, /Solicitar mapeamento/);
    assert.match(html, /Falha no Mapeamento via AI/);
    assert.match(html, /Exige login\./);
    assert.match(html, /Sondagem e comunicados oficiais/);
    assert.match(html, /API de consulta: fora do ar agora/);
    assert.match(html, /class="faixa"/);
    assert.match(html, /Nº 99\/26 - Indisponibilidade programada do PNCP de teste/);
    assert.match(html, /programado: /);
    // Botão "Solicitar mapeamento" gira ao clicar e não aceita clique duplo (data-em-execucao).
    assert.match(html, /action="\/plataforma\/mapeamento" class="form-inline" data-em-execucao/);
    // Linha em mapeamento: círculo girando só nela + script que consulta o andamento.
    assert.match(html, /data-mapeando="plataforma tela c"><span class="girando"/);
    assert.strictEqual((html.match(/data-mapeando=/g) || []).length, 1);
    assert.match(html, /mapeamento-andamento\.js/);
    assert.match(html, /data-texto-rodando="Mapeamento Solicitado"/);
    assert.match(html, /Mapeamento Solicitado · IA mapeando…/);
    assert.doesNotMatch(html, /data-recarregar/);
    const mj = await (await fetch(`http://127.0.0.1:${port}/plataforma/mapeamento.json`)).json();
    assert.strictEqual(mj['plataforma tela c'].status, 'mapeando');
    assert.match(mj['plataforma tela c'].texto, /Pesquisou na web a plataforma/);
    assert.strictEqual(mj['plataforma tela b'].status, 'falha');

    // Remoção das duplicatas em andamento: círculo girando + andamento em JSON (atualizado a cada 1 s na tela).
    const remocao = require('../src/diarios').remocao;
    const antes = { ...remocao };
    Object.assign(remocao, { rodando: true, total: 26, feitas: 3, removidas: 2, mantidas: 1, inicio: new Date(), fim: null, erro: null });
    try {
      const t = await (await fetch(`http://127.0.0.1:${port}/plataforma/fontes`)).text();
      assert.match(t, /class="girando"/);
      assert.match(t, /3 de 26 conferidas · 2 removida\(s\)/);
      assert.match(t, /remocao-andamento\.js/);
      assert.doesNotMatch(t, /Recarregue a página/);
      const j = await (await fetch(`http://127.0.0.1:${port}/plataforma/diarios/remocao.json`)).json();
      assert.deepStrictEqual(j, { rodando: true, total: 26, feitas: 3, removidas: 2, mantidas: 1, erro: null });
    } finally { Object.assign(remocao, antes); }
  } finally {
    servidor.close();
    await db.query("DELETE FROM avisos_diario WHERE chave IN ('tela-fontes-1', 'tela-fontes-2', 'tela-fontes-3')");
    await db.query("DELETE FROM revisoes_acesso_ia");
    await db.query("DELETE FROM sync_runs WHERE fonte = 'doe-ce'");
    await db.query("DELETE FROM mapeamentos_ia WHERE plataforma IN ('Plataforma Tela B', 'Plataforma Tela C')");
    await db.pool.end();
  }
});
