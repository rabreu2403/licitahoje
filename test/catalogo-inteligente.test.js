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
    porCnpj: [{ c: cn[0], gerando: false, sugeridos: todos.filter((i) => i.status === 'sugerido'), confirmados: todos.filter((i) => i.status === 'confirmado'), recusados: todos.filter((i) => i.status === 'recusado'), docs: [], casos: [] }],
    ligado: true, algumGerando: false, ajustes: [], revisaoEm: null, TIPOS_DOC: catIA.TIPOS_DOC, MAX_PDF_MB: catIA.MAX_PDF_MB, formatarCnpj: require('../src/perfil').formatarCnpj,
    user: { ...user, company_name: 'X' }, csrf: 't', flash: [], path: '/empresa/catalogo', ...require('../src/format'),
  });
  assert.match(html, /grupo gerador/);
  assert.match(html, /Locação de gerador/);
});

test('casos de sucesso: limpa o que a IA devolve', () => {
  const casos = catIA.normalizarCasos([
    { titulo: 'Manutenção de no-breaks na Prefeitura de Campinas', orgao: 'Prefeitura de Campinas', objeto: 'Manutenção preventiva de no-breaks', valor: 'R$ 1,2 milhão', ano: 2024, termos: ['manutenção de no-break', 'serviços', 'grupo gerador'] },
    { titulo: 'x', orgao: '', objeto: 'curto', valor: '', ano: 0, termos: [] },
    { titulo: 'Caso antigo', orgao: '', objeto: 'Locação de geradores', valor: '', ano: 1700, termos: [] },
    { titulo: 'Já existe', orgao: '', objeto: 'Qualquer coisa aqui', valor: '', ano: 2020, termos: [] },
  ], [{ titulo: 'já existe' }]);
  assert.deepStrictEqual(casos.map((k) => k.titulo), ['Manutenção de no-breaks na Prefeitura de Campinas', 'Caso antigo']);
  assert.deepStrictEqual(casos[0].termos, ['manutenção de no-break', 'grupo gerador']);
  assert.strictEqual(casos[1].ano, null);
  assert.strictEqual(casos[1].orgao, null);
});

test('aderência: caso de sucesso dá +1 com produto confirmado e manda para "A verificar" sem produto', () => {
  const objeto = 'Manutenção preventiva e corretiva de no-breaks e grupos geradores';
  const perfil = { palavras: ['nobreak'], excluir: [], ufs: [], especiais: [], combinacoes: [],
    casos: [{ titulo: 'No-breaks em Campinas', orgao: 'Prefeitura de Campinas', ano: 2024, objeto, termos: ['grupo gerador'], radicais: aderencia.radicais(objeto) }] };
  const com = aderencia.calcularNota({ objeto: 'Manutenção de nobreak e grupo gerador do fórum' }, perfil);
  assert.strictEqual(com.nota, 5);
  assert.match(com.motivo, /Nota \+1: parecido com o caso de sucesso "No-breaks em Campinas" \(Prefeitura de Campinas, 2024\)/);
  const sem = aderencia.calcularNota({ objeto: 'Aquisição de grupo gerador a diesel' }, perfil);
  assert.strictEqual(sem.verificar, true);
  assert.deepStrictEqual(sem.catalogo, ['Caso: No-breaks em Campinas']);
  const nada = aderencia.calcularNota({ objeto: 'Manutenção de veículos da frota' }, perfil);
  assert.strictEqual(nada.verificar, false);
  assert.strictEqual(nada.nota, 1);
});

test('revisão: ajustes da IA viram sugestões do tipo certo', () => {
  assert.deepStrictEqual(catIA.paraSugestao({ acao: 'recusar_item', item_id: 7, cnpj_id: 0, nome: '', termos: [] }), { tipo: 'catalogo', dados: { acao: 'recusar', item_id: 7 } });
  assert.deepStrictEqual(catIA.paraSugestao({ acao: 'palavras_excluidas', item_id: 0, cnpj_id: 0, nome: '', termos: ['capoeira'] }), { tipo: 'palavras', dados: { alvo: 'excluidas', adicionar: ['capoeira'] } });
  assert.strictEqual(catIA.paraSugestao({ acao: 'apagar_tudo' }), null);
  for (const esq of [catIA.ESQUEMA_DOC, catIA.ESQUEMA_REVISAO]) {
    const ver = (x) => {
      if (x.type === 'object') { assert.strictEqual(x.additionalProperties, false); assert.deepStrictEqual([...x.required].sort(), Object.keys(x.properties).sort()); Object.values(x.properties).forEach(ver); }
      if (x.type === 'array') ver(x.items);
    };
    ver(esq);
  }
});

test('etapas 2 e 3: documento PDF -> itens e casos; revisão -> sugestões aceitas', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  const assistente = require('../src/assistente');
  const aplicar = require('../src/assistente/aplicar');
  await db.migrate();
  const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Docs Teste') RETURNING id");
  const { rows: [u] } = await db.query("INSERT INTO users (company_id, name, email, password_hash, role) VALUES ($1, 'Caio', $2, 'x', 'admin') RETURNING *", [c.id, `caio${Date.now()}@t.br`]);
  const { rows: [e] } = await db.query("INSERT INTO empresa_cnpjs (company_id, cnpj, razao_social, cnaes, atualizado_em, consulta_ok) VALUES ($1, '11444777000161', 'GERA LTDA', '[]', now(), true) RETURNING id", [c.id]);
  const user = { id: u.id, company_id: c.id, role: 'admin', name: 'Caio' };

  const fila = [];
  const pedidos = [];
  assistente._definirCliente({ beta: { messages: { create: async (p) => { pedidos.push(p); return fila.shift(); } } } });
  const resp = (obj) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(obj) }] });

  // Não-PDF é recusado.
  const ruim = await catIA.incluirDocumento(user, e.id, { tipo: 'caso', arquivo: { buffer: Buffer.from('oi'), originalname: 'a.docx', size: 2 } });
  assert.strictEqual(ruim.ok, false);

  fila.push(resp({
    resumo: 'Portfólio de energia.',
    itens: [{ nome: 'grupo gerador', tipo: 'produto', sinonimos: ['gerador a diesel'], origem: 'documento', evidencia: 'fornecemos geradores' }],
    casos: [{ titulo: 'Geradores no TRT', orgao: 'TRT 2ª Região', objeto: 'Fornecimento e instalação de grupos geradores', valor: 'R$ 800 mil', ano: 2023, termos: ['grupo gerador'] }],
  }));
  const pdf = Buffer.from('%PDF-1.4\n% teste\n');
  const r = await catIA.incluirDocumento(user, e.id, { tipo: 'caso', titulo: '', arquivo: { buffer: pdf, originalname: 'portfolio.pdf', size: pdf.length } });
  assert.ok(r.ok, r.mensagem);
  // Leitura em segundo plano: espera terminar.
  for (let i = 0; i < 50; i++) {
    const { rows: [d] } = await db.query('SELECT status FROM catalogo_documentos WHERE id = $1', [r.id]);
    if (d.status !== 'lendo') break;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  const { rows: [doc] } = await db.query('SELECT * FROM catalogo_documentos WHERE id = $1', [r.id]);
  assert.strictEqual(doc.status, 'lido', doc.erro);
  assert.strictEqual(doc.titulo, 'portfolio');
  assert.strictEqual(pedidos[0].messages[0].content[0].type, 'document');
  assert.strictEqual(pedidos[0].output_config.format.schema, catIA.ESQUEMA_DOC);
  const { rows: itens } = await db.query('SELECT * FROM catalogo_itens WHERE cnpj_id = $1', [e.id]);
  assert.deepStrictEqual(itens.map((i) => [i.nome, i.origem, i.status]), [['grupo gerador', 'documento', 'sugerido']]);
  const { rows: casos } = await db.query('SELECT * FROM catalogo_casos WHERE cnpj_id = $1', [e.id]);
  assert.deepStrictEqual(casos.map((k) => [k.titulo, k.ano, k.documento_id]), [['Geradores no TRT', 2023, r.id]]);

  // Edital marcado como sem relevância, com motivo; revisão da IA propõe ajustes.
  const { rows: [lic] } = await db.query("INSERT INTO licitacoes (chave, objeto, updated_at) VALUES ($1, 'Locação de gerador para evento', now()) RETURNING id", [`d-${Date.now()}`]);
  await db.query("INSERT INTO irrelevantes (company_id, cnpj_id, licitacao_id, user_id, objeto, motivo_tipo, comentario) VALUES ($1, $2, $3, $4, 'Locação de gerador para evento', 'nao_fornece', 'não alugamos')", [c.id, e.id, lic.id, u.id]);
  fila.push(resp({ resumo: 'Ajustes.', ajustes: [
    { acao: 'confirmar_item', cnpj_id: 0, item_id: itens[0].id, nome: '', termos: [], motivo: 'Aparece nos acompanhados.' },
    { acao: 'incluir_item', cnpj_id: e.id, item_id: 0, nome: 'manutenção de gerador', termos: ['manutenção de grupo gerador'], motivo: 'x' },
    { acao: 'combinacoes', cnpj_id: 0, item_id: 0, nome: '', termos: ['locação & gerador'], motivo: '1 edital descartado: não alugamos.' },
    { acao: 'recusar_item', cnpj_id: 0, item_id: 999999, nome: '', termos: [], motivo: 'id inventado' },
  ] }));
  const rev = await catIA.revisarCatalogo(c.id, { dias: 7 });
  assert.ifError(rev.erro);
  assert.strictEqual(rev.sugestoes.length, 3);
  assert.match(pedidos[1].messages[0].content[0].text, /motivo: Não fornecemos este produto\/serviço · comentário: "não alugamos"/);
  for (const s of rev.sugestoes) assert.ok((await aplicar.decidir(s.id, user, true)).ok);
  const { rows: depois } = await db.query('SELECT nome, status FROM catalogo_itens WHERE cnpj_id = $1 ORDER BY id', [e.id]);
  assert.deepStrictEqual(depois.map((i) => [i.nome, i.status]), [['grupo gerador', 'confirmado'], ['manutenção de gerador', 'confirmado']]);
  const { rows: [co] } = await db.query('SELECT palavras_combinadas, catalogo_revisao_em FROM companies WHERE id = $1', [c.id]);
  assert.deepStrictEqual(co.palavras_combinadas, ['locação & gerador']);
  assert.ok(co.catalogo_revisao_em);

  // Caso desligado deixa de contar.
  assert.ok(await catIA.ativarCaso(user, casos[0].id, false));
  assert.strictEqual(await catIA.ativarCaso({ ...user, company_id: c.id + 999999 }, casos[0].id, true), false);
  assert.ok(await catIA.excluirDocumento(user, r.id));
  const { rows: [k] } = await db.query('SELECT documento_id, ativo FROM catalogo_casos WHERE id = $1', [casos[0].id]);
  assert.deepStrictEqual([k.documento_id, k.ativo], [null, false]);
});
