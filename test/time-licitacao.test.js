'use strict';
const test = require('node:test');
const assert = require('node:assert');
const ejs = require('ejs');
const path = require('path');
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
const T = require('../src/time-licitacao');

const VIEWS = path.join(__dirname, '..', 'views');
const fmt = require('../src/format');
const base = { user: { name: 'Roberto', company_name: 'Blend IT', role: 'admin' }, csrf: 't', flash: [], ...fmt };

test('menu: "Time de Licitação" no lugar de "Assistente"; sugestões pendentes aparecem no Perfil', async () => {
  const html = await ejs.renderFile(path.join(VIEWS, 'partials', 'header.ejs'), { ...base, path: '/time', assistenteLigado: true, sugestoesPendentes: 2 }, { views: [path.join(VIEWS, 'partials')] });
  assert.match(html, /href="\/time" class="on">Time de Licitação<\/a>/);
  assert.doesNotMatch(html, /href="\/empresa\/assistente"/);
  assert.match(html, />Perfil <span class="badge"[^>]*>2<\/span><\/a>/);
  const noAssistente = await ejs.renderFile(path.join(VIEWS, 'partials', 'header.ejs'), { ...base, path: '/empresa/assistente/3' }, { views: [path.join(VIEWS, 'partials')] });
  assert.match(noAssistente, /href="\/empresa\/perfil" class="on">Perfil/);
});

test('agentes padrão: cinco, na ordem do fluxo, com ícone e parceiro sugerido', () => {
  assert.deepStrictEqual(T.AGENTES.map((a) => a.codigo), ['alana', 'machado', 'precificador', 'juridico', 'vinicius']);
  for (const a of T.AGENTES) assert.ok(T.ICONES[a.icone].startsWith('<svg'), a.codigo);
  const usuarios = [{ id: 7, name: 'Alana Oliveira', email: 'Alana.Oliveira@kron.digital' }];
  const alana = T.montar(T.AGENTES[0], null, usuarios);
  assert.strictEqual(alana.parceiro.id, 7);
  assert.strictEqual(alana.ativo, true);
  const machado = T.montar(T.AGENTES[1], null, usuarios);
  assert.strictEqual(machado.parceiro, null);
  assert.strictEqual(machado.parceiroSugerido, 'carlos.machado@blendit.com');
  assert.strictEqual(T.montar(T.AGENTES[2], null, usuarios).parceiroGestorBid, true);
  const juridico = T.montar(T.AGENTES[3], null, usuarios);
  assert.strictEqual(juridico.parceiro, null); assert.strictEqual(juridico.parceiroSugerido, null);
  // Escolha explícita "sem pessoa parceira" vence a sugestão.
  assert.strictEqual(T.montar(T.AGENTES[0], { parceiro_definido: true, parceiro_id: null, ativo: true }, usuarios).parceiro, null);
  assert.match(T.instrucao(alana), /Agente Alana, Analista de Licitação/);
});

test('telas: página do Time e job description renderizam', async () => {
  const usuarios = [{ id: 1, name: 'Roberto', email: 'r@x.com' }];
  const agentes = T.AGENTES.map((a, i) => T.montar(a, i === 4 ? { ativo: false } : null, usuarios));
  const html = await ejs.renderFile(path.join(VIEWS, 'time.ejs'), { ...base, path: '/time', agentes, usuarios, podeEditar: true, iaLigada: true, numeros: { alana: { hoje: 2, aguardando: 1, sem_tr: 0 } } });
  assert.strictEqual((html.match(/<section class="ag/g) || []).length, 5);
  assert.match(html, /class="ag pausado" id="vinicius"/);
  assert.match(html, /action="\/time\/juridico\/parceiro"/);
  const leitura = await ejs.renderFile(path.join(VIEWS, 'time.ejs'), { ...base, path: '/time', agentes, usuarios, podeEditar: false, iaLigada: false, numeros: { alana: { hoje: 0, aguardando: 0, sem_tr: 0 } } });
  assert.doesNotMatch(leitura, /action="\/time\//);
  const job = await ejs.renderFile(path.join(VIEWS, 'time-agente.ejs'), { ...base, path: '/time/machado', agente: agentes[1], usuarios, historico: [{ criado_em: new Date(), quem: 'Roberto', acao: 'job', versao: 2, copia: { nome: 'Agente Machado', cargo: 'x', missao: 'm', regras: 'r' } }], GATILHOS: T.GATILHOS, ACOES: T.ACOES, podeEditar: true });
  assert.match(job, /Job description · Agente Machado/);
  assert.match(job, /Job description alterado \(versão 2\)/);
});

test('banco: pausar, trocar parceiro, salvar job, voltar ao padrão e histórico', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const s = Date.now();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Time') RETURNING id");
  const { rows: [u] } = await db.query("INSERT INTO users (company_id, name, email, password_hash, role) VALUES ($1, 'Roberto', $2, 'x', 'admin') RETURNING id, name", [c.id, `r${s}@x.com`]);
  const { rows: [outro] } = await db.query("INSERT INTO companies (name) VALUES ('Outra') RETURNING id");
  const { rows: [estranho] } = await db.query("INSERT INTO users (company_id, name, email, password_hash) VALUES ($1, 'Fora', $2, 'x') RETURNING id", [outro.id, `f${s}@x.com`]);

  assert.strictEqual(await T.definirAtivo(c.id, 'vinicius', false, u), true);
  assert.strictEqual(await T.definirAtivo(c.id, 'vinicius', false, u), false); // já pausado: não repete no histórico
  await T.definirParceiro(c.id, 'juridico', String(u.id), u);
  await assert.rejects(T.definirParceiro(c.id, 'juridico', String(estranho.id), u), /Escolha uma pessoa/);
  await T.definirParceiro(c.id, 'precificador', '', u);
  const v = await T.salvarJob(c.id, 'machado', { nome: 'Agente Machado', cargo: 'Especialista', missao: 'Nova missão', regras: 'Margem mínima 18%', gatilhos: ['pedido', 'inventado'] }, u);
  assert.strictEqual(v, 2);

  let { agentes } = await T.listar(c.id);
  const por = Object.fromEntries(agentes.map((a) => [a.codigo, a]));
  assert.strictEqual(por.vinicius.ativo, false);
  assert.strictEqual(por.juridico.parceiro.id, u.id);
  assert.strictEqual(por.precificador.parceiroGestorBid, false);
  assert.strictEqual(por.precificador.parceiro, null);
  assert.strictEqual(por.machado.missao, 'Nova missão');
  assert.deepStrictEqual(por.machado.gatilhos, ['pedido']);
  assert.strictEqual(por.machado.personalizado, true);

  await T.voltarAoPadrao(c.id, 'machado', u);
  ({ agentes } = await T.listar(c.id));
  const m = agentes.find((a) => a.codigo === 'machado');
  assert.strictEqual(m.missao, T.AGENTES[1].missao);
  assert.strictEqual(m.personalizado, false);
  assert.strictEqual(m.versao, 3);
  const h = await T.historico(c.id, 'machado');
  assert.deepStrictEqual(h.map((x) => x.acao), ['padrao', 'job']);
  assert.strictEqual(h[1].copia.regras, 'Margem mínima 18%');
  assert.deepStrictEqual((await T.historico(c.id, 'vinicius')).map((x) => x.acao), ['pausado']);
  // ajustes da Alana
  assert.strictEqual(await T.salvarConfig(c.id, 'alana', { nota_minima: '5', limite_dia: '999' }, u), true);
  const { agente: al } = await T.obter(c.id, 'alana');
  assert.deepStrictEqual(al.config, { nota_minima: 5, limite_dia: 200 });
  await assert.rejects(T.salvarConfig(c.id, 'juridico', {}, u), /não tem ajustes/);
});

test('banco: Agente Alana escolhe editais, respeita pausa e limite, e a parceira revisa', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const parecer = require('../src/parecer');
  const Alana = require('../src/agente-alana');
  const email = require('../src/email');
  const s = Date.now();
  const { rows: [c] } = await db.query("INSERT INTO companies (name, palavras_chave) VALUES ('Alana SA', '{governança}') RETURNING id");
  const { rows: [adm] } = await db.query("INSERT INTO users (company_id, name, email, password_hash, role) VALUES ($1, 'Adm', $2, 'x', 'admin') RETURNING id, name", [c.id, `adm${s}@x.com`]);
  const { rows: [ala] } = await db.query("INSERT INTO users (company_id, name, email, password_hash) VALUES ($1, 'Alana Oliveira', $2, 'x') RETURNING id, name, email", [c.id, `alana${s}@x.com`]);
  const { rows: [e] } = await db.query("INSERT INTO empresa_cnpjs (company_id, cnpj) VALUES ($1, '11222333000181') RETURNING id", [c.id]);
  const nova = async (chave, nota, encerra = "now() + interval '10 days'") => {
    const { rows: [l] } = await db.query(`INSERT INTO licitacoes (chave, fontes, objeto, orgao_nome, data_publicacao, data_encerramento)
      VALUES ($1, '{pncp}', 'Governança de TI', 'IBGE', now(), ${encerra}) RETURNING id`, [chave]);
    await db.query('INSERT INTO aderencias (licitacao_id, cnpj_id, company_id, nota) VALUES ($1, $2, $3, $4)', [l.id, e.id, c.id, nota]);
    return l.id;
  };
  const cinco = await nova(`al5-${s}`, 5); const quatro = await nova(`al4-${s}`, 4);
  await nova(`al3-${s}`, 3); await nova(`alF-${s}`, 5, "now() - interval '1 day'");
  const irrel = await nova(`alI-${s}`, 5);
  await db.query('INSERT INTO irrelevantes (company_id, cnpj_id, licitacao_id) VALUES ($1, $2, $3)', [c.id, e.id, irrel]);
  assert.deepStrictEqual(await Alana.candidatos(c.id, 4, 10), [cinco, quatro]);
  assert.deepStrictEqual(await Alana.candidatos(c.id, 5, 10), [cinco]);

  // Parecer falso (sem chamar a IA): grava como a geração real faria.
  const orig = { iniciar: parecer.iniciar, configurado: parecer.configurado };
  const chamados = [];
  parecer.configurado = () => true;
  parecer.iniciar = async (ci, lid, uid, { origem }) => {
    chamados.push(lid);
    await db.query(`INSERT INTO pareceres_ia (company_id, licitacao_id, status, veredito, conteudo, origem, revisao) VALUES ($1, $2, 'pronto', 'vale', $3, $4, 'aguardando')`,
      [ci, lid, JSON.stringify({ veredito: 'vale', motivo_veredito: 'Combina com o perfil.', termo_referencia: { situacao: 'arquivo_proprio' } }), origem]);
    return { ok: true, pronto: Promise.resolve({}) };
  };
  try {
    await T.definirAtivo(c.id, 'alana', false, adm);
    assert.strictEqual((await Alana.rodarEmpresa(c.id)).motivo, 'pausada');
    await T.definirAtivo(c.id, 'alana', true, adm);
    await T.salvarConfig(c.id, 'alana', { nota_minima: '4', limite_dia: '1' }, adm);
    assert.strictEqual((await Alana.rodarEmpresa(c.id)).feitos, 1);
    assert.deepStrictEqual(chamados, [cinco]);
    assert.strictEqual((await Alana.rodarEmpresa(c.id)).motivo, 'limite do dia');
    const n = await Alana.numeros(c.id);
    assert.strictEqual(n.hoje, 1); assert.strictEqual(n.aguardando, 1);

    // E-mail diário para a parceira (Alana Oliveira), uma vez só.
    await T.definirParceiro(c.id, 'alana', String(ala.id), adm);
    const enviados = [];
    const origEnviar = email.enviar;
    email.enviar = async (m) => { enviados.push(m); };
    try {
      const meioDia = new Date('2026-12-04T15:00:00Z');
      assert.strictEqual(await Alana.avisarParceira(c.id, { agora: meioDia }), true);
      assert.strictEqual(await Alana.avisarParceira(c.id, { agora: meioDia }), false);
      assert.strictEqual(enviados[0].para, ala.email);
      assert.match(enviados[0].html, /Revisar pareceres/);
    } finally { email.enviar = origEnviar; }

    assert.strictEqual(await Alana.revisar(c.id, cinco, 'aprovado', 'Seguir', ala), true);
    assert.strictEqual((await Alana.listar(c.id, 'aguardando')).length, 0);
    const [ap] = await Alana.listar(c.id, 'aprovado');
    assert.strictEqual(ap.licitacao_id, cinco); assert.strictEqual(ap.revisor, 'Alana Oliveira');
    await assert.rejects(Alana.revisar(c.id, cinco, 'qualquer', null, ala), /inválida/);
  } finally { Object.assign(parecer, orig); }
  await db.pool.end();
});
