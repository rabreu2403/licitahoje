'use strict';
// Mapeamento de plataformas via IA e conector genérico de API. Testes de banco só com TEST_DATABASE_URL.
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'teste';
const test = require('node:test');
const assert = require('node:assert');
const api = require('../src/sources/api');
const { ipPrivado, urlSegura } = require('../src/sources/url-segura');
const mapeamento = require('../src/mapeamento-ia');

const fonte = {
  slug: 'ia-portal',
  config: {
    url: 'https://exemplo.com/api?inicio={data_inicio}&fim={data_fim}&p={pagina}',
    plataforma: 'Portal de Compras Públicas',
    itens: 'dados.processos',
    campos: { id: 'codigo', objeto: ['resumo', 'objeto'], numero: 'numero', orgao_nome: 'orgao.nome', uf: 'orgao.uf',
      modalidade: 'tipo', valor_estimado: 'valor', data_publicacao: 'publicado', data_abertura: 'abertura' },
    link: 'https://exemplo.com/processo/{codigo}',
  },
};

test('api: marcadores, caminhos e datas', () => {
  const vars = { data_inicio: '2026-12-01', data_fim: '2026-12-02', pagina: 3, hoje: '2026-12-02' };
  assert.strictEqual(api.preencher('a={data_inicio}&b={pagina}', vars), 'a=2026-12-01&b=3');
  assert.deepStrictEqual(api.preencher({ f: { p: '{pagina}' }, l: ['{hoje}'] }, vars), { f: { p: '3' }, l: ['2026-12-02'] });
  assert.strictEqual(api.caminho({ a: { b: [{ c: 7 }] } }, 'a.b.0.c'), 7);
  assert.strictEqual(api.caminho({ x: '', y: 'ok' }, ['x', 'y']), 'ok');
  assert.strictEqual(api.formatarData(new Date(2026, 11, 2), 'DD/MM/AAAA'), '02/12/2026');
  assert.strictEqual(api.lerData('14/12/2026 08:30').toISOString(), '2026-12-14T11:30:00.000Z');
  assert.ok(api.lerData('2026-12-14T08:30:00') instanceof Date);
});

test('api: normaliza um processo', () => {
  const n = api.normalizar({ codigo: 991, resumo: 'Aquisição de uniformes escolares', numero: '37/2026', orgao: { nome: 'Prefeitura de Macaúbas', uf: 'ba' },
    tipo: 'Pregão Eletrônico', valor: '12.500,00', publicado: '27/11/2026', abertura: '2026-12-14T08:30:00-03:00' }, fonte);
  assert.match(n.chave, /^ia-portal:/);
  assert.strictEqual(n.uf, 'BA');
  assert.strictEqual(n.modalidade_id, 6);
  assert.strictEqual(n.valor_estimado, 12500);
  assert.strictEqual(n.link, 'https://exemplo.com/processo/991');
  assert.strictEqual(n.plataforma, 'Portal de Compras Públicas');
  assert.strictEqual(api.normalizar({ codigo: 1 }, fonte), null); // sem objeto: ignora
});

test('api: valida configuração', () => {
  assert.strictEqual(api.validar(fonte.config), null);
  assert.match(api.validar({ url: 'ftp://x' }), /url/);
  assert.match(api.validar({ url: 'https://x', campos: {} }), /objeto/);
  assert.match(api.validar({ url: 'https://x', campos: { objeto: 'a', senha: 'b' } }), /desconhecidos/);
});

test('url segura: bloqueia rede interna', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '169.254.169.254', '172.20.0.1', '::1', '::ffff:127.0.0.1', 'fd00::1']) assert.ok(ipPrivado(ip), ip);
  for (const ip of ['8.8.8.8', '200.152.38.1']) assert.ok(!ipPrivado(ip), ip);
  await assert.rejects(urlSegura('http://localhost:3000/diag'), /interno/);
  await assert.rejects(urlSegura('http://169.254.169.254/latest'), /interno/);
  await assert.rejects(urlSegura('file:///etc/passwd'), /http/);
});

test('mapeamento: ferramentas e resumo de HTML', () => {
  const nomes = mapeamento.DEFINICOES.map((d) => d.name);
  assert.deepStrictEqual(nomes, ['buscar_url', 'testar_fonte', 'concluir', 'nao_foi_possivel']);
  for (const d of mapeamento.DEFINICOES) for (const r of d.input_schema.required) assert.ok(d.input_schema.properties[r]);
  const t = mapeamento.trechos('xxx fetch("/api/v1/processos") yyy', ['api/']);
  assert.strictEqual(t.length, 1);
  assert.match(t[0], /api\/v1\/processos/);
  const h = mapeamento.resumirHtml('<html><title>Portal</title><a href="/busca">Pesquisar processos</a><script src="/main.js"></script></html>', 'https://p.com/');
  assert.match(h, /Pesquisar processos -> https:\/\/p\.com\/busca/);
  assert.match(h, /https:\/\/p\.com\/main\.js/);
  assert.strictEqual(mapeamento.slugify('Licitações-e (BB)'), 'licitacoes-e-bb');
});

test('mapeamento: banco + agente (falha e sucesso) com IA falsa', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  const assistente = require('../src/assistente');
  await db.migrate();
  await db.query("DELETE FROM mapeamentos_ia WHERE plataforma IN ('Plataforma X', 'Plataforma Y')");
  await db.query("DELETE FROM fontes WHERE slug IN ('ia-plataforma-x', 'ia-plataforma-y')");
  await db.query(`INSERT INTO licitacoes (chave, fontes, objeto, orgao_nome, uf, data_publicacao, link_origem)
                  VALUES ('teste-ia-1', '{pncp}', 'Aquisição de uniformes escolares para a rede municipal', 'Prefeitura Y', 'BA', now(), 'https://www.plataformay.com.br/processo/1')
                  ON CONFLICT (chave) DO NOTHING`);

  // Roteiro da IA falsa: responde chamando as ferramentas indicadas.
  let roteiro = [];
  const pedidos = [];
  assistente._definirCliente({ beta: { messages: { create: async (p) => {
    pedidos.push(p);
    const passo = roteiro.shift();
    return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: `t${pedidos.length}`, name: passo.name, input: passo.input }] };
  } } } });

  // 1) A IA tenta consultar um endereço interno (bloqueado) e desiste: fica "falha".
  roteiro = [
    { name: 'buscar_url', input: { url: 'http://127.0.0.1:5432/' } },
    { name: 'nao_foi_possivel', input: { motivo: 'A plataforma exige login para ver os processos.' } },
  ];
  let r = await mapeamento.solicitar('Plataforma X', null);
  assert.ok(r.ok);
  for (let i = 0; i < 50 && (await db.query("SELECT status FROM mapeamentos_ia WHERE plataforma = 'Plataforma X'")).rows[0].status !== 'falha'; i++) await new Promise((ok) => setTimeout(ok, 50));
  let { rows: [m] } = await db.query("SELECT * FROM mapeamentos_ia WHERE plataforma = 'Plataforma X'");
  assert.strictEqual(m.status, 'falha');
  assert.strictEqual(m.erro, 'A plataforma exige login para ver os processos.');
  assert.match(m.passos[0].texto, /Consultou http:\/\/127\.0\.0\.1/);
  const bloqueado = pedidos[1].messages[2].content[0];
  assert.ok(bloqueado.is_error && /interno/.test(bloqueado.content), 'endereço interno bloqueado');
  assert.ok(pedidos[0].tools.some((t) => t.name === 'web_search'));

  // 2) concluir sem editais é recusado; depois, com o domínio certo, cria a fonte (tipo plataforma, via PNCP).
  roteiro = [
    { name: 'concluir', input: { tipo: 'plataforma', config: { dominios: ['nada-aqui.com.br'] }, resumo: 'x' } },
    { name: 'concluir', input: { tipo: 'plataforma', config: { dominios: ['plataformay.com.br'] }, site: 'https://www.plataformay.com.br', resumo: 'Os editais chegam pelo PNCP com link para a plataforma.' } },
  ];
  r = await mapeamento.solicitar('Plataforma Y', null);
  assert.ok(r.ok);
  for (let i = 0; i < 50 && (await db.query("SELECT status FROM mapeamentos_ia WHERE plataforma = 'Plataforma Y'")).rows[0].status !== 'mapeada'; i++) await new Promise((ok) => setTimeout(ok, 50));
  ({ rows: [m] } = await db.query("SELECT * FROM mapeamentos_ia WHERE plataforma = 'Plataforma Y'"));
  assert.strictEqual(m.status, 'mapeada');
  const { rows: [f] } = await db.query('SELECT * FROM fontes WHERE id = $1', [m.fonte_id]);
  assert.strictEqual(f.slug, 'ia-plataforma-y');
  assert.strictEqual(f.nome, 'Plataforma Y');
  assert.strictEqual(f.tipo, 'plataforma');
  assert.strictEqual(f.config.gerada_por_ia, true);
  assert.strictEqual(f.ativo, true);
  const porPlat = await mapeamento.porPlataforma();
  assert.strictEqual(porPlat['plataforma y'].fonte_nome, 'Plataforma Y');

  // Desativar a fonte não quebra nada; pedir de novo volta para a fila.
  await db.query('UPDATE fontes SET ativo = false WHERE id = $1', [f.id]);
  roteiro = [{ name: 'nao_foi_possivel', input: { motivo: 'teste' } }];
  r = await mapeamento.solicitar('Plataforma Y', null);
  assert.ok(r.ok);
  for (let i = 0; i < 50 && (await db.query("SELECT status FROM mapeamentos_ia WHERE plataforma = 'Plataforma Y'")).rows[0].status !== 'falha'; i++) await new Promise((ok) => setTimeout(ok, 50));
  ({ rows: [m] } = await db.query("SELECT * FROM mapeamentos_ia WHERE plataforma = 'Plataforma Y'"));
  assert.strictEqual(m.status, 'falha');
  assert.strictEqual(m.fonte_id, f.id, 'a fonte anterior continua ligada');

  await db.query("DELETE FROM licitacoes WHERE chave = 'teste-ia-1'");
  await db.pool.end();
});
