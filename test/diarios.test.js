'use strict';
const test = require('node:test');
const assert = require('node:assert');
// Testes de banco rodam só com TEST_DATABASE_URL (PostgreSQL vazio).
const BANCO = process.env.TEST_DATABASE_URL;
process.env.DATABASE_URL = BANCO || process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
const { comparar, numeroAno, fonteDaPlataforma } = require('../src/diarios');

test('número/ano do edital ignora zeros à esquerda', () => {
  assert.deepEqual(numeroAno('Pregão Eletrônico nº 090012/2026'), { n: '90012', ano: '2026' });
  assert.equal(numeroAno('sem número'), null);
});

test('aviso do DOU casa com a licitação do PNCP (mesmo número + órgão)', () => {
  const aviso = { numero: '90012/2026', processo: null, orgao_nome: 'Agência Nacional de Saúde Suplementar',
    objeto: 'AVISO DE LICITAÇÃO Pregão Eletrônico Nº 90012/2026 — Contratação de serviços de sustentação de sistemas de tecnologia da informação' };
  const pncp = { numero: '90012/2026', processo: '33910.012345/2026-11', orgao_nome: 'AGENCIA NACIONAL DE SAUDE SUPLEMENTAR',
    objeto: 'Contratação de serviços continuados de sustentação e desenvolvimento de sistemas de tecnologia da informação' };
  assert.ok(comparar(aviso, pncp) >= 0.75);
  const outro = { ...pncp, orgao_nome: 'Universidade Federal do Pará', objeto: 'Aquisição de reagentes para laboratório' };
  assert.ok(comparar(aviso, outro) < 0.75); // mesmo número, outro órgão e outro objeto
});

test('mesmo processo é o mesmo edital', () => {
  assert.equal(comparar({ processo: '6011.2026/0001234-5', objeto: 'x' }, { processo: '60112026/00012345', objeto: 'y' }), 1);
});

test('objeto parecido sem número não basta se o órgão é outro', () => {
  const a = { orgao_nome: 'Prefeitura de São Paulo', objeto: 'Aquisição de merenda escolar com gêneros da agricultura familiar' };
  assert.ok(comparar(a, { orgao_nome: 'Governo do Estado do Paraná', objeto: 'Aquisição de merenda escolar com gêneros da agricultura familiar' }) < 0.75);
  assert.ok(comparar(a, { orgao_nome: 'Secretaria Municipal de Educação - Prefeitura de São Paulo', objeto: 'Aquisição de gêneros para merenda escolar da agricultura familiar' }) >= 0.75);
});

test('plataforma do aviso: já coberta por fonte cadastrada?', () => {
  const fontes = [{ nome: 'PNCP', tipo: 'pncp', ativo: true }, { nome: 'BLL Compras', tipo: 'plataforma', ativo: true }];
  assert.equal(fonteDaPlataforma('Compras.gov.br', fontes).nome, 'PNCP');
  assert.equal(fonteDaPlataforma('BLL Compras', fontes).nome, 'BLL Compras');
  assert.equal(fonteDaPlataforma('BEC/SP', fontes), null);
});

test('banco: aviso do diário não vira licitação, casa com a do PNCP e completa a plataforma', { skip: !BANCO && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  const db = require('../src/db');
  await db.migrate();
  const diarios = require('../src/diarios');
  const sufixo = Date.now();
  const { rows: [l] } = await db.query(
    `INSERT INTO licitacoes (chave, fontes, numero, processo, objeto, orgao_nome, uf, data_publicacao)
     VALUES ($1, '{pncp}', '90012/2026', '33910.000001/2026-01', 'Contratação de serviços de sustentação de sistemas de tecnologia da informação',
             'AGENCIA NACIONAL DE SAUDE SUPLEMENTAR', 'RJ', now()) RETURNING id`, [`teste-pncp-${sufixo}`]);
  const aviso = { chave: `dou:teste-${sufixo}`, numero: '90012/2026', orgao_nome: 'Agência Nacional de Saúde Suplementar',
    objeto: 'AVISO DE LICITAÇÃO Pregão Eletrônico Nº 90012/2026 — Objeto: sustentação de sistemas de tecnologia da informação. Edital em www.gov.br/compras, UASG 253003.',
    data_publicacao: new Date().toISOString(), link: 'https://www.in.gov.br/x' };
  const soDiario = { chave: `dou:teste2-${sufixo}`, numero: '77/2026', orgao_nome: 'Prefeitura de Lugar Nenhum',
    objeto: 'Aviso de licitação — fornecimento de pedras ornamentais para praças, sessão na plataforma BBMNET', data_publicacao: new Date(Date.now() - 5 * 864e5).toISOString() };
  assert.equal(await diarios.guardar([aviso, soDiario], 'dou'), 2);
  const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM licitacoes WHERE chave LIKE $1', [`dou:teste%-${sufixo}`]);
  assert.equal(n, 0); // nada do diário em licitacoes
  await diarios.casarPendentes();
  const { rows: [a] } = await db.query('SELECT licitacao_id FROM avisos_diario WHERE chave = $1', [aviso.chave]);
  assert.equal(String(a.licitacao_id), String(l.id));
  const { rows: [l2] } = await db.query('SELECT plataforma FROM licitacoes WHERE id = $1', [l.id]);
  assert.equal(l2.plataforma, 'Compras.gov.br');
  assert.equal((await diarios.daLicitacao(l.id)).length, 1);
  const r = await diarios.naoLocalizados();
  assert.ok(r.grupos.some((g) => g.plataforma === 'BBMNET' && !g.fonte));
  await db.pool.end();
});
