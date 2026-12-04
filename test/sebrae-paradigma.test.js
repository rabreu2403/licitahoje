'use strict';
// Canal do Fornecedor Sebrae (src/sources/sebrae.js) e Rede Empresas, portal WBC da Paradigma (src/sources/paradigma.js).
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const sebrae = require('../src/sources/sebrae');
const paradigma = require('../src/sources/paradigma');
const { CONECTORES, TIPOS } = require('../src/sources');

const GRID = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sebrae-grid.json'), 'utf8')).aaData;
const DETALHE = fs.readFileSync(path.join(__dirname, 'fixtures/sebrae-detalhe.html'), 'utf8');
const PROC = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/paradigma-processos.json'), 'utf8')).d;
const FS = { slug: 'sebrae', nome: 'Canal do Fornecedor Sebrae', tipo: 'sebrae', config: {} };
const FP = {
  slug: 'redeempresas', nome: 'Rede Empresas (Paradigma)', tipo: 'paradigma',
  config: { site: 'https://www.redeempresas.com.br', nome_plataforma: 'Rede Empresas', ignorar: ['sebrae', 'servico de apoio as micro'], ufs: { acre: 'AC', pernambuco: 'PE', famesp: 'SP', 'fundacao para o desenvolvimento medico': 'SP' } },
};

test('os tipos sebrae e paradigma estão registrados e na regra do banco', () => {
  assert.strictEqual(CONECTORES.sebrae, sebrae);
  assert.strictEqual(CONECTORES.paradigma, paradigma);
  assert.ok(TIPOS.sebrae && TIPOS.paradigma);
  const sql = fs.readFileSync(path.join(__dirname, '../src/schema.sql'), 'utf8');
  for (const l of sql.split('\n').filter((x) => /fontes_tipo_check CHECK|tipo IN \('pncp'/.test(x))) {
    assert.match(l, /'sebrae', 'paradigma'/);
  }
});

test('Sebrae: normaliza o processo da lista', () => {
  const it = GRID.find((x) => x.Numero === 'PE/34-SEBRAE-AC-2026');
  const n = sebrae.normalizar(it, FS);
  assert.strictEqual(n.chave, `sebrae:${it.Id}`);
  assert.strictEqual(n.orgao_cnpj, it.ZSebrae.Cnpj);
  assert.strictEqual(n.uf, 'AC');
  assert.strictEqual(n.esfera, 'Paraestatal');
  assert.strictEqual(n.plataforma, 'Rede Empresas');
  assert.strictEqual(n.data_abertura.toISOString(), '2026-12-15T14:00:00.000Z');
  assert.ok(n.link.endsWith(`/PortalCf/Licitacoes/Detalhe/${it.Id}`));
  assert.match(n.informacao_complementar, /redeempresas/);
});

test('Sebrae: número/ano para achar o mesmo processo no PNCP', () => {
  assert.deepStrictEqual(sebrae.numeroAno('PE/14-SEBRAE-PR-2026'), { n: 14, ano: 2026 });
  assert.deepStrictEqual(sebrae.numeroAno('040/2026/2026'), { n: 40, ano: 2026 });
  assert.deepStrictEqual(sebrae.numeroAno('14/2026'), { n: 14, ano: 2026 });
  const n = sebrae.normalizar(GRID.find((x) => x.Numero === 'PE/34-SEBRAE-AC-2026'), FS);
  assert.ok(sebrae.ehDuplicado(n, new Set([`${n.orgao_cnpj}|34|2026`])));
  assert.ok(!sebrae.ehDuplicado(n, new Set([`${n.orgao_cnpj}|35|2026`])));
});

test('Sebrae: coleta pula o que já veio do PNCP', async () => {
  const http = require('../src/sources/http');
  const orig = http.getText;
  http.getText = async () => JSON.stringify({ aaData: GRID });
  delete require.cache[require.resolve('../src/sources/sebrae')];
  const s = require('../src/sources/sebrae');
  const ma = GRID.find((x) => /-MA-/.test(x.Numero));
  const db = { query: async () => ({ rows: [{ orgao_cnpj: ma.ZSebrae.Cnpj, numero: '1/2026', data_abertura: null }] }) };
  const lotes = [];
  try {
    for await (const l of s.fetchAll({ fonte: FS, db, log: () => {} })) lotes.push(...l);
  } finally { http.getText = orig; }
  assert.strictEqual(lotes.length, GRID.length - 1);
  assert.ok(!lotes.some((x) => x.orgao_cnpj === ma.ZSebrae.Cnpj));
});

test('Sebrae: lista os arquivos da página do processo, cada um com download próprio', async () => {
  const arqs = sebrae.arquivosDaPagina(DETALHE);
  assert.ok(arqs.length >= 2);
  assert.strictEqual(arqs[0].idArquivo, 147737);
  assert.match(arqs[0].tipo, /EDITAL/);
  const l = { raw: { _origem: 'sebrae', Id: 15664 } };
  const docs = await sebrae.documentos(l, { lerPagina: async () => DETALHE });
  assert.strictEqual(docs.length, arqs.length);
  assert.strictEqual(typeof docs[0].baixar, 'function');
  assert.notStrictEqual(docs[0].url, docs[1].url);
});

test('Sebrae: download usa o cookie de sessão do PreDownloadArquivo', async () => {
  const pedidos = [];
  const buscar = async (url, opts) => {
    pedidos.push({ url, opts });
    if (/PreDownload/.test(url)) {
      return new Response(JSON.stringify({ success: true, urlDowload: '/PortalCf/Licitacoes/DownloadArquivo' }),
        { status: 200, headers: { 'Set-Cookie': 'ASP.NET_SessionId=abc; path=/; HttpOnly' } });
    }
    return new Response(Buffer.from('%PDF-1.4 x'), { status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename*=UTF-8''Edital%20X.pdf" } });
  };
  const r = await sebrae.baixarArquivo(147737, { buscar });
  assert.strictEqual(r.nome, 'Edital X.pdf');
  assert.ok(r.buf.toString().startsWith('%PDF'));
  assert.strictEqual(pedidos[1].opts.headers.Cookie, 'ASP.NET_SessionId=abc');
});

test('Paradigma: normaliza e ignora órgãos que vêm por outra fonte', async () => {
  const dppe = PROC.find((x) => x.nCdProcesso === 1438);
  const n = paradigma.normalizar(dppe, FP);
  assert.strictEqual(n.uf, 'PE');
  assert.strictEqual(n.esfera, 'Estadual');
  assert.strictEqual(n.plataforma, 'Rede Empresas');
  assert.strictEqual(n.link, 'https://www.redeempresas.com.br/Portal/Mural.aspx?nCdModulo=18&nCdProcesso=1438');
  assert.ok(n.data_abertura instanceof Date);
  assert.strictEqual(n.unidade_nome, null); // "\u0013\u0012\u0012\u0013" = vazio

  const http = require('../src/sources/http');
  const orig = http.getText;
  const agora = Date.now();
  http.getText = async () => JSON.stringify({ d: PROC.map((x) => ({ ...x, tDtInicial: `/Date(${agora})/` })) });
  delete require.cache[require.resolve('../src/sources/paradigma')];
  const p = require('../src/sources/paradigma');
  const urlS = require('../src/sources/url-segura');
  const origU = urlS.urlSegura;
  urlS.urlSegura = async () => {};
  const itens = [];
  try {
    for await (const l of p.fetchAll({ fonte: FP, log: () => {} })) itens.push(...l);
  } finally { http.getText = orig; urlS.urlSegura = origU; }
  assert.ok(itens.length >= 2);
  assert.ok(!itens.some((x) => /APOIO AS MICRO/i.test(x.orgao_nome)));
});

test('Rede Empresas sempre sai pela saída no Brasil', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/sources/proxy-br.js'), 'utf8');
  assert.match(src, /HOSTS_BR_PADRAO = \['redeempresas\.com\.br'\]/);
});

test('plataformas: Rede Empresas e Canal do Fornecedor Sebrae', () => {
  const pl = require('../src/plataformas');
  assert.strictEqual(pl.porTexto('no endereço www.redeempresas.com.br .'), 'Rede Empresas');
  assert.strictEqual(pl.porTexto('https://www.scf3.sebrae.com.br/PortalCf'), 'Canal do Fornecedor Sebrae');
});
