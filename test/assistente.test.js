'use strict';
// Assistente de IA do perfil. Os testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'teste';
process.env.ASSISTENTE_REVISAO_DIAS = '7';
const test = require('node:test');
const assert = require('node:assert');
const assistente = require('../src/assistente');
const aplicar = require('../src/assistente/aplicar');
const { DEFINICOES } = require('../src/assistente/ferramentas');

test('assistente: ferramentas com nomes únicos e esquemas válidos', () => {
  const nomes = DEFINICOES.map((d) => d.name);
  assert.strictEqual(new Set(nomes).size, nomes.length);
  for (const d of DEFINICOES) {
    assert.strictEqual(d.input_schema.type, 'object');
    for (const r of d.input_schema.required) assert.ok(d.input_schema.properties[r], `${d.name}.${r}`);
    assert.ok(d.description.length > 20);
  }
  // Todas as ferramentas de mudança só SUGEREM (pedem motivo).
  for (const d of DEFINICOES.filter((x) => x.name.startsWith('sugerir_'))) assert.ok(d.input_schema.required.includes('motivo'));
});

test('assistente: tela esconde mensagens internas e resultados de ferramentas, e liga sugestões à resposta', () => {
  const itens = assistente.paraTela([
    { role: 'user', content: [{ type: 'text', text: '⟦início⟧ instruções internas' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: '' }, { type: 'tool_use', id: 't1', name: 'sugerir_ufs', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'Sugestão nº 42 registrada: "UFs"' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Deixei uma sugestão.' }] },
    { role: 'user', content: [{ type: 'text', text: 'Obrigado' }] },
  ]);
  assert.deepStrictEqual(itens.map((i) => i.papel), ['assistente', 'usuario']);
  assert.deepStrictEqual(itens[0].sugestoes, [42]);
  assert.strictEqual(itens[1].texto, 'Obrigado');
});

test('assistente: formatação escapa HTML e faz listas/negrito', () => {
  const h = assistente.formatar('Olá **Ana** <script>x</script>\n- um\n- dois');
  assert.ok(!h.includes('<script>'));
  assert.ok(h.includes('<strong>Ana</strong>'));
  assert.ok(h.includes('<ul><li>um</li><li>dois</li></ul>'));
});

test('assistente: mesclar listas sem diferenciar acento e maiúsculas', () => {
  assert.deepStrictEqual(aplicar.mesclar(['Manutenção predial', 'notebook'], ['manutencao predial', 'impressora'], ['NOTEBOOK']), ['Manutenção predial', 'impressora']);
  assert.deepStrictEqual(aplicar.limparPalavras(['  ar   condicionado ', 'ab', 'Ar condicionado']), ['ar condicionado']);
});

test('assistente: descrição dos cartões', () => {
  assert.strictEqual(aplicar.descrever('ufs', { ufs: [] }), 'UFs de interesse: todas (sem restrição)');
  assert.strictEqual(aplicar.descrever('palavras', { alvo: 'excluidas', adicionar: ['obras'], remover: [] }), 'Incluir em Palavras excluídas: "obras"');
  assert.match(aplicar.descrever('licitante', { modalidades: ['6', '8'] }), /Pregão - Eletrônico, Dispensa de Licitação/);
});

test('assistente: histórico limpo tira raciocínio de respostas antigas e campos extras', () => {
  const assistente = require('../src/assistente');
  const msgs = [
    { role: 'user', content: [{ type: 'text', text: 'oi' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'ver_perfil', input: {}, caller: { type: 'direct' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: '{}' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: 'Olá', citations: null }] },
    { role: 'user', content: [{ type: 'text', text: 'e agora?' }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'y' }, { type: 'tool_use', id: 'u', name: 'ver_historico', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'u', content: '{}' }] },
  ];
  const l = assistente.historicoLimpo(msgs);
  assert.deepStrictEqual(l[1].content, [{ type: 'tool_use', id: 't', name: 'ver_perfil', input: {} }]);
  assert.deepStrictEqual(l[3].content, [{ type: 'text', text: 'Olá' }]);
  assert.strictEqual(l[5].content[0].type, 'thinking'); // turno em andamento fica intacto
  assert.strictEqual(msgs[3].content.length, 2); // não altera o original
});

test('assistente: histórico enxuto manda completos só os 2 últimos pedidos; os antigos vão só com texto', () => {
  const assistente = require('../src/assistente');
  const turno = (n) => [
    { role: 'user', content: [{ type: 'text', text: `pedido ${n}` }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'ver_perfil', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: 'x'.repeat(5000) }] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: `resposta ${n}` }] },
  ];
  const curta = [...turno(1), ...turno(2)];
  assert.strictEqual(assistente.historicoEnxuto(curta), curta); // até 2 pedidos: igual
  const longa = [];
  for (let n = 1; n <= 12; n++) longa.push(...turno(n));
  longa.push({ role: 'user', content: [{ type: 'text', text: 'pedido 13' }] });
  const e = assistente.historicoEnxuto(longa);
  const txt = JSON.stringify(e);
  assert.ok(txt.length < JSON.stringify(longa).length / 3);
  assert.doesNotMatch(txt, /"pedido 1"|"pedido 2"|"pedido 3"/); // mais antigos que 8 pedidos: fora
  assert.match(txt, /omitido/);
  assert.match(txt, /resposta 4/);
  assert.strictEqual((txt.match(/tool_result/g) || []).length, 1); // só o do pedido 12 (13 ainda sem consulta)
  const velhos = e.slice(0, e.findIndex((m) => m.content.some((b) => b.text === 'pedido 12')));
  for (let i = 1; i < velhos.length; i++) assert.notStrictEqual(velhos[i].role, velhos[i - 1].role); // papéis alternados
  assert.strictEqual(e[0].role, 'user');
  assert.strictEqual(e[e.length - 1].content[0].text, 'pedido 13');
  assert.strictEqual(longa.length, 49); // não altera o original
});

test('assistente: pedido recusado (400) tenta de novo com histórico limpo; erro aparece com detalhe', async () => {
  const assistente = require('../src/assistente');
  const Anthropic = require('@anthropic-ai/sdk');
  const db = require('../src/db');
  const q = db.query; db.query = async (sql, params) => {
    if (/FROM assistente_conversas WHERE id/.test(sql)) return { rows: [{ id: 1, user_id: 1, mensagens: [
      { role: 'user', content: [{ type: 'text', text: 'oi' }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'velha' }, { type: 'text', text: 'Olá' }] },
      { role: 'user', content: [{ type: 'text', text: 'tudo bem?' }] },
    ] }] };
    return { rows: [] };
  };
  const erro400 = () => new Anthropic.BadRequestError(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Invalid signature in thinking block' } }, 'Invalid signature in thinking block', new Headers());
  try {
    const pedidos = [];
    assistente._definirCliente({ beta: { messages: { create: async (p) => {
      pedidos.push(p);
      if (p.messages.some((m) => (m.content || []).some((b) => b.type === 'thinking'))) throw erro400();
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tudo!' }] };
    } } } });
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'teste';
    const r = await assistente.conversar(1, { companyId: 1 });
    assert.ok(r.ok, r.erro);
    assert.strictEqual(pedidos.length, 2);

    assistente._definirCliente({ beta: { messages: { create: async () => { throw erro400(); } } } });
    const r2 = await assistente.conversar(1, { companyId: 1 });
    assert.strictEqual(r2.ok, false);
    assert.match(r2.erro, /detalhe técnico: 400/);
  } finally {
    db.query = q;
    assistente._definirCliente(null);
  }
});

test('assistente: banco + laço de ferramentas + aceitar/recusar', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Teste IA') RETURNING id");
  const { rows: [u] } = await db.query("INSERT INTO users (company_id, name, email, password_hash, role) VALUES ($1, 'Ana', $2, 'x', 'admin') RETURNING *", [c.id, `ana${Date.now()}@t.br`]);
  const { rows: [e] } = await db.query("INSERT INTO empresa_cnpjs (company_id, cnpj, razao_social, palavras_chave, atualizado_em, consulta_ok) VALUES ($1, '11222333000181', 'ACME LTDA', '{notebook}', now(), true) RETURNING id", [c.id]);
  await db.query("INSERT INTO catalogo (tipo, codigo, nome) VALUES ('servico', '9999', 'MANUTENÇÃO PREDIAL') ON CONFLICT DO NOTHING");
  const user = { id: u.id, company_id: c.id, role: 'admin', name: 'Ana' };

  // Modelo falso: 1) consulta o perfil e sugere; 2) responde em texto.
  const pedidos = [];
  const respostas = [
    { stop_reason: 'tool_use', content: [
      { type: 'text', text: 'Vou olhar o perfil.' },
      { type: 'tool_use', id: 'a', name: 'ver_perfil', input: {} },
      { type: 'tool_use', id: 'b', name: 'sugerir_palavras', input: { alvo: 'cnpj', cnpj_id: e.id, adicionar: ['impressora', 'Notebook'], remover: [], motivo: 'Vende impressoras.' } },
      { type: 'tool_use', id: 'c', name: 'sugerir_categorias', input: { cnpj_id: e.id, adicionar: [{ tipo: 'servico', codigo: '9999' }], remover: [], motivo: 'Presta manutenção.' } },
      { type: 'tool_use', id: 'd', name: 'sugerir_ufs', input: { ufs: ['XX'], motivo: 'erro de propósito' } },
      { type: 'tool_use', id: 'e', name: 'sugerir_licitante', input: { modalidades: ['Pregão - Eletrônico'], esferas: ['Federal'], motivo: 'Só federal.' } },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Deixei 3 sugestões para você aceitar ou recusar.' }] },
  ];
  assistente._definirCliente({ beta: { messages: { create: async (p) => { pedidos.push(JSON.parse(JSON.stringify(p))); return respostas.shift(); } } } });

  const conv = await assistente.criarConversa({ companyId: c.id, userId: u.id, primeira: assistente.abertura(user) });
  const r = await assistente.conversar(conv.id, { user, companyId: c.id });
  assert.ok(r.ok, r.erro);
  assert.strictEqual(r.sugestoes.length, 3);
  assert.strictEqual(pedidos.length, 2);
  assert.strictEqual(pedidos[0].model, 'claude-sonnet-5-5'); // melhor custo-benefício para o chat (src/ia-modelos.js)
  // Segundo pedido leva os resultados de todas as ferramentas numa única mensagem; a UF inválida volta como erro.
  const resultados = pedidos[1].messages.at(-1).content;
  assert.strictEqual(resultados.length, 5);
  assert.ok(resultados.find((x) => x.tool_use_id === 'd').is_error);
  assert.match(resultados.find((x) => x.tool_use_id === 'a').content, /ACME LTDA/);

  // Nada mudou ainda: só sugestões pendentes.
  let { rows: [cn] } = await db.query('SELECT palavras_chave FROM empresa_cnpjs WHERE id = $1', [e.id]);
  assert.deepStrictEqual(cn.palavras_chave, ['notebook']);

  const { rows: [salva] } = await db.query('SELECT mensagens FROM assistente_conversas WHERE id = $1', [conv.id]);
  const tela = assistente.paraTela(salva.mensagens);
  assert.strictEqual(tela.at(-1).texto, 'Deixei 3 sugestões para você aceitar ou recusar.');
  assert.strictEqual(tela.flatMap((i) => i.sugestoes || []).length, 3);

  const [sPal, sCat, sLic] = r.sugestoes;
  assert.deepStrictEqual(sPal.dados.adicionar, ['impressora', 'Notebook']);
  assert.ok((await aplicar.decidir(sPal.id, user, true)).ok);
  ({ rows: [cn] } = await db.query('SELECT palavras_chave FROM empresa_cnpjs WHERE id = $1', [e.id]));
  assert.deepStrictEqual(cn.palavras_chave, ['notebook', 'impressora']);

  assert.ok((await aplicar.decidir(sCat.id, user, true)).ok);
  const { rows: cats } = await db.query('SELECT codigo FROM cnpj_categorias WHERE cnpj_id = $1', [e.id]);
  assert.deepStrictEqual(cats.map((x) => x.codigo), ['9999']);

  assert.ok((await aplicar.decidir(sLic.id, user, false)).ok);
  const { rows: [co] } = await db.query('SELECT licitante_modalidades, licitante_esferas FROM companies WHERE id = $1', [c.id]);
  assert.deepStrictEqual([co.licitante_modalidades, co.licitante_esferas], [[], []]);
  assert.strictEqual((await aplicar.decidir(sLic.id, user, true)).ok, false); // já decidida

  // Usuário comum não aceita inclusão de CNPJ.
  const sC = await aplicar.registrar({ companyId: c.id, tipo: 'cnpjs', dados: { cnpjs: ['11.444.777/0001-61'] }, motivo: 'x' });
  const nega = await aplicar.decidir(sC.id, { ...user, role: 'member' }, true);
  assert.strictEqual(nega.ok, false);
  assert.match(nega.mensagem, /administrador/);

  // Palavras excluídas e combinações.
  const sEx = await aplicar.registrar({ companyId: c.id, tipo: 'palavras', dados: { alvo: 'excluidas', adicionar: ['Pavimentação'] }, motivo: 'x' });
  await aplicar.decidir(sEx.id, user, true);
  await assert.rejects(aplicar.registrar({ companyId: c.id, tipo: 'palavras', dados: { alvo: 'combinacoes', adicionar: ['locação'] }, motivo: 'x' }), /&/);
  const sCo = await aplicar.registrar({ companyId: c.id, tipo: 'palavras', dados: { alvo: 'combinacoes', adicionar: ['locação&veículos'] }, motivo: 'x' });
  await aplicar.decidir(sCo.id, user, true);
  const { rows: [co2] } = await db.query('SELECT palavras_excluir, palavras_combinadas FROM companies WHERE id = $1', [c.id]);
  assert.deepStrictEqual(co2.palavras_excluir, ['pavimentação']);
  assert.deepStrictEqual(co2.palavras_combinadas, ['locação & veículos']);

  // Isolamento: cnpj_id de outra empresa é recusado.
  const { rows: [c2] } = await db.query("INSERT INTO companies (name) VALUES ('Outra') RETURNING id");
  await assert.rejects(aplicar.registrar({ companyId: c2.id, tipo: 'palavras', dados: { alvo: 'cnpj', cnpj_id: e.id, adicionar: ['xyz'] }, motivo: 'x' }), /cnpj_id inválido/);

  // Mudanças aceitas aparecem no Histórico de modificação do Perfil.
  const { rows: hist } = await db.query("SELECT secao, acao, item, detalhe FROM perfil_historico WHERE company_id = $1", [c.id]);
  assert.ok(hist.some((h) => h.secao === 'excluidas' && h.item === 'pavimentação' && /assistente/.test(h.detalhe)), JSON.stringify(hist));
  assert.ok(hist.some((h) => h.secao === 'cnpjs' && /impressora/.test(h.detalhe)));

  // Revisão sem atividade não chama o modelo.
  const rv = await require('../src/assistente/revisao').revisarEmpresa(c.id);
  assert.ok(rv.semAtividade);
  await require('../src/aderencia').pontuar({ companyId: c.id }).catch(() => {});
  await db.pool.end();
});
