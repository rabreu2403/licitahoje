'use strict';
// Catálogo Inteligente (etapa 1: CNAE + site). Testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'teste';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const ejs = require('ejs');
const catIA = require('../src/catalogo-inteligente');
const aderencia = require('../src/aderencia');

test('catálogo: limpa itens da IA (genéricos, repetidos, já existentes, sinônimos)', () => {
  const itens = catIA.normalizarItens([
    { nome: 'Serviços', tipo: 'servico', sinonimos: [], origem: 'cnae', evidencia: 'x' },
    { nome: ' "Manutenção de no-break". ', tipo: 'servico', sinonimos: ['nobreak', 'UPS', 'manutenção', 'Manutenção de no-break'], origem: 'site', evidencia: 'Somos especialistas em no-breaks' },
    { nome: 'manutencao de no-break', tipo: 'servico', sinonimos: [], origem: 'cnae', evidencia: '' },
    { nome: 'Notebook', tipo: 'produto', sinonimos: [], origem: 'qualquer', evidencia: '' },
    { nome: 'Limpeza predial', tipo: 'servico', sinonimos: [], origem: 'cnae', evidencia: '8121-4/00' },
  ], [{ nome: 'limpeza predial' }]);
  assert.deepStrictEqual(itens.map((i) => i.nome), ['Manutenção de no-break', 'Notebook']);
  assert.deepStrictEqual(itens[0].sinonimos, ['nobreak', 'UPS']);
  assert.strictEqual(itens[1].origem, 'cnae');
  assert.strictEqual(itens[1].evidencia, null);
});

test('catálogo: esquema de saída estruturada é estrito', () => {
  const ver = (s) => {
    if (s.type === 'object') {
      assert.strictEqual(s.additionalProperties, false);
      assert.deepStrictEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(ver);
    }
    if (s.type === 'array') ver(s.items);
  };
  ver(catIA.ESQUEMA);
});

test('aderência: item sugerido manda para "A verificar"; confirmado vale como produto', () => {
  const base = { palavras: ['notebook'], excluir: [], ufs: [], especiais: [], combinacoes: [],
    catalogoSugerido: [{ nome: 'manutenção de no-break', sinonimos: ['nobreak'], origem: 'site' }] };
  const r = aderencia.calcularNota({ objeto: 'Manutenção preventiva de nobreaks do campus' }, base);
  assert.strictEqual(r.verificar, true);
  assert.strictEqual(r.nota, 1);
  assert.deepStrictEqual(r.catalogo, ['manutenção de no-break']);
  assert.match(r.motivo, /Catálogo Inteligente a partir do site/);
  // Com produto confirmado no objeto, o item sugerido não interfere.
  const r2 = aderencia.calcularNota({ objeto: 'Aquisição de notebooks e nobreaks' }, base);
  assert.strictEqual(r2.nota, 4);
  assert.strictEqual(r2.verificar, false);
  // Palavra genérica sozinha ("manutenção") não basta.
  const r3 = aderencia.calcularNota({ objeto: 'Serviço de manutenção em geral' }, base);
  assert.strictEqual(r3.verificar, false);
  // Item sugerido entra na assinatura (muda o perfil => recalcula).
  assert.notStrictEqual(aderencia.assinatura(base), aderencia.assinatura({ ...base, catalogoSugerido: [] }));
});

test('catálogo: banco + IA falsa + confirmar/recusar + nota', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  const assistente = require('../src/assistente');
  await db.migrate();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Catálogo Teste') RETURNING id");
  const { rows: [u] } = await db.query("INSERT INTO users (company_id, name, email, password_hash, role) VALUES ($1, 'Bia', $2, 'x', 'admin') RETURNING *", [c.id, `bia${Date.now()}@t.br`]);
  const cnaes = [{ codigo: '3313999', descricao: 'Manutenção e reparação de máquinas, aparelhos e materiais elétricos', principal: true }];
  const { rows: [e] } = await db.query("INSERT INTO empresa_cnpjs (company_id, cnpj, razao_social, cnaes, atualizado_em, consulta_ok) VALUES ($1, '11222333000181', 'ENERGIA LTDA', $2, now(), true) RETURNING id", [c.id, JSON.stringify(cnaes)]);
  await db.query("INSERT INTO catalogo (tipo, codigo, nome) VALUES ('servico', '88888', 'MANUTENÇÃO DE NO-BREAK') ON CONFLICT DO NOTHING");
  const user = { id: u.id, company_id: c.id, role: 'admin', name: 'Bia' };
  const chave = `t-${Date.now()}`;
  const { rows: [lic] } = await db.query(
    "INSERT INTO licitacoes (chave, objeto, uf, updated_at) VALUES ($1, 'Contratação de manutenção preventiva e corretiva de nobreaks', 'SP', now()) RETURNING id", [chave]);

  const pedidos = [];
  assistente._definirCliente({ beta: { messages: { create: async (p) => {
    pedidos.push(p);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({
      resumo: 'Manutenção de equipamentos elétricos e no-breaks.',
      itens: [
        { nome: 'manutenção de no-break', tipo: 'servico', sinonimos: ['nobreak', 'UPS'], origem: 'cnae', evidencia: '3313-9/99' },
        { nome: 'equipamentos', tipo: 'produto', sinonimos: [], origem: 'cnae', evidencia: 'genérico' },
        { nome: 'grupo gerador', tipo: 'produto', sinonimos: [], origem: 'cnae', evidencia: '3313-9/99' },
      ] }) }] };
  } } } });

  const r = await catIA.gerar(e.id);
  assert.ok(r.ok, r.erro);
  assert.strictEqual(r.novos, 2);
  assert.strictEqual(pedidos[0].output_config.format.type, 'json_schema');
  assert.match(pedidos[0].messages[0].content[0].text, /3313999 Manutenção e reparação/);
  const { rows: itens } = await db.query('SELECT * FROM catalogo_itens WHERE cnpj_id = $1 ORDER BY id', [e.id]);
  assert.deepStrictEqual(itens.map((i) => [i.nome, i.status]), [['manutenção de no-break', 'sugerido'], ['grupo gerador', 'sugerido']]);
  assert.strictEqual(itens[0].categorias[0].codigo, '88888');

  // Sugerido: o edital fica em "A verificar" com o motivo do catálogo.
  await aderencia.pontuar({ companyId: c.id, recalcular: true });
  let { rows: [a] } = await db.query('SELECT * FROM aderencias WHERE licitacao_id = $1 AND cnpj_id = $2', [lic.id, e.id]);
  assert.ok(a, 'edital deveria ter aderência gravada');
  assert.strictEqual(a.verificar, true);
  assert.deepStrictEqual(a.catalogo, ['manutenção de no-break']);

  // Segunda geração: a IA vê o que já existe e itens repetidos não duplicam.
  const r2 = await catIA.gerar(e.id);
  assert.strictEqual(r2.novos, 0);
  assert.match(pedidos[1].messages[0].content[0].text, /manutenção de no-break \(sugerido\)/);

  // Confirmado: vira produto/serviço confirmado (nota 5: expressão de 2+ palavras... aqui o sinônimo "nobreak" => 4).
  assert.strictEqual(await catIA.decidir(user, [itens[0].id], 'confirmado'), 1);
  await aderencia.pontuar({ companyId: c.id });
  ({ rows: [a] } = await db.query('SELECT * FROM aderencias WHERE licitacao_id = $1 AND cnpj_id = $2', [lic.id, e.id]));
  assert.ok(a.nota >= 4, `nota ${a.nota}`);
  assert.strictEqual(a.verificar, false);

  // Recusado: não conta e o edital deixa de ter nota.
  await catIA.decidir(user, [itens[0].id], 'recusado');
  await aderencia.pontuar({ companyId: c.id });
  ({ rows: [a] } = await db.query('SELECT * FROM aderencias WHERE licitacao_id = $1 AND cnpj_id = $2', [lic.id, e.id]));
  assert.strictEqual(a, undefined);

  // Isolamento: outra empresa não decide itens desta.
  assert.strictEqual(await catIA.decidir({ ...user, company_id: c.id + 999999 }, [itens[1].id], 'confirmado'), 0);

  // Item manual entra confirmado; histórico registra.
  const m = await catIA.incluir(user, e.id, { nome: 'Locação de gerador', sinonimos: 'aluguel de gerador', tipo: 'servico' });
  assert.ok(m.ok, m.mensagem);
  assert.strictEqual((await catIA.incluir(user, e.id, { nome: 'serviços' })).ok, false);
  const { rows: hist } = await db.query("SELECT detalhe FROM perfil_historico WHERE company_id = $1 AND secao = 'cnpjs'", [c.id]);
  assert.ok(hist.some((h) => /Catálogo Inteligente confirmado: Locação de gerador/.test(h.detalhe)), JSON.stringify(hist));

  // A tela renderiza.
  const { rows: cn } = await db.query('SELECT * FROM empresa_cnpjs WHERE id = $1', [e.id]);
  const { rows: todos } = await db.query('SELECT *, 0 AS editais FROM catalogo_itens WHERE cnpj_id = $1', [e.id]);
  const html = await ejs.renderFile(path.join(__dirname, '..', 'views', 'catalogo-inteligente.ejs'), {
    porCnpj: [{ c: cn[0], gerando: false, sugeridos: todos.filter((i) => i.status === 'sugerido'), confirmados: todos.filter((i) => i.status === 'confirmado'), recusados: todos.filter((i) => i.status === 'recusado') }],
    ligado: true, algumGerando: false, formatarCnpj: require('../src/perfil').formatarCnpj,
    user: { ...user, company_name: 'X' }, csrf: 't', flash: [], path: '/empresa/catalogo', ...require('../src/format'),
  });
  assert.match(html, /grupo gerador/);
  assert.match(html, /Locação de gerador/);
});
