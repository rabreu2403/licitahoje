'use strict';
// Portal de compras próprio feito na Licitar Digital (src/sources/licitar.js): primeiro caso, a Cemig.
const test = require('node:test');
const assert = require('node:assert');
const licitar = require('../src/sources/licitar');
const { localizar } = require('../src/fontes-documentos');
const sondagem = require('../src/sondagem');
const plataformas = require('../src/plataformas');
const { CONECTORES, TIPOS } = require('../src/sources');

// Item real da busca do portal da Cemig (dez/2026), com campos irrelevantes cortados.
const ITEM = {
  id: 22131, auctionType: 'E', auctionNumber: '500-H22131', accreditationNumber: '500-H22131', auctionFinished: 0,
  startDateTimeDispute: '2026-12-18T12:30:00.000Z', methodDispute: 1, auctionFile: '22131_42c5ce6c-1b51-4fd1-8bdf-3cc25cabe29e.zip',
  simpleDescription: 'Aquisição de firewall e serviços para projeto COI', auctionStartDate: '2026-12-02T11:00:00.000Z', auctionEndDate: null,
  biddingStageId: 8, dateTimeInsert: '2026-11-30T14:28:31.000Z', legalSupportId: 1000, typeCancel: null, auctionCanceled: 0,
  organizationUnitName: 'Cemig Distribuição S/A', organizationName: 'Cia Energética de Minas Gerais', platform: 'cemig',
};
// Endereço IP público de teste (sem DNS no teste).
const FONTE = {
  slug: 'cemig', nome: 'Portal de Compras da Cemig', tipo: 'licitar',
  config: {
    api: 'https://203.0.113.5', site: 'https://app2-compras.cemig.com.br', arquivos: 'https://arquivos-compras.cemig.com.br',
    plataforma: 'cemig', uf: 'MG', esfera: 'Estadual', cnpjs: { 'Cemig Distribuição S/A': '06981180000116' },
  },
};

test('o tipo licitar está registrado', () => {
  assert.strictEqual(CONECTORES.licitar, licitar);
  assert.ok(TIPOS.licitar);
});

test('normalizar: pregão da Cemig D com link, CNPJ da unidade, situação e ZIP do edital', () => {
  const n = licitar.normalizar(ITEM, FONTE);
  assert.strictEqual(n.chave, 'cemig:22131');
  assert.strictEqual(n.numero, '500-H22131');
  assert.strictEqual(n.modalidade, 'Pregão Eletrônico');
  assert.ok(n.modalidade_id, 'modalidade reconhecida');
  assert.strictEqual(n.situacao, 'Recebendo propostas');
  assert.strictEqual(n.orgao_cnpj, '06981180000116');
  assert.strictEqual(n.unidade_nome, 'Cemig Distribuição S/A');
  assert.strictEqual(n.uf, 'MG');
  assert.strictEqual(n.link, 'https://app2-compras.cemig.com.br/pesquisa/22131');
  assert.strictEqual(n.data_abertura.toISOString(), '2026-12-18T12:30:00.000Z');
  assert.strictEqual(n.raw._edital, 'https://arquivos-compras.cemig.com.br/22131_42c5ce6c-1b51-4fd1-8bdf-3cc25cabe29e.zip');
  assert.strictEqual(licitar.situacao({ ...ITEM, auctionCanceled: 1, typeCancel: 'revoked' }), 'Revogada');
  assert.strictEqual(licitar.situacao({ ...ITEM, biddingStageId: 10 }), 'Em julgamento');
});

test('fetchAll: abertos e recentes, sem repetir, descartando outra plataforma, com Origin do portal', async (t) => {
  const pedidos = [];
  const orig = global.fetch;
  t.after(() => { global.fetch = orig; });
  global.fetch = async (url, opts) => {
    const corpo = JSON.parse(opts.body);
    if (/getAuctionNoticeById/.test(url)) {
      return new Response(JSON.stringify({ status: 'success', data: { segments: [{ categoryName: 'INF- SOFTWARE' }], rule: { description: 'Pregão Eletrônico - Serviços' } } }), { status: 201 });
    }
    pedidos.push({ url, corpo, origin: opts.headers.Origin });
    const abertos = corpo.filter.biddingStageId === 8;
    const data = abertos
      ? [ITEM, { ...ITEM, id: 1, platform: 'outra' }]
      : [{ ...ITEM, biddingStageId: 9 }, { ...ITEM, id: 22000, biddingStageId: 11 }];
    return new Response(JSON.stringify({ data, meta: { count: data.length, limit: 20, offset: 0 } }), { status: 201 });
  };
  const lotes = [];
  for await (const l of licitar.fetchAll({ fonte: FONTE, log: () => {} })) lotes.push(l);
  const chaves = lotes.flat().map((x) => x.chave);
  assert.deepStrictEqual(chaves, ['cemig:22131', 'cemig:22000']);
  assert.strictEqual(lotes.flat()[0].informacao_complementar, 'Segmentos de fornecimento: SOFTWARE. Pregão Eletrônico - Serviços.');
  assert.strictEqual(pedidos.length, 2);
  assert.strictEqual(pedidos[0].url, 'https://203.0.113.5/auction-notice/doSearchAuctionNotice');
  assert.deepStrictEqual(pedidos[0].corpo, { filter: { isMarketplace: 0, biddingStageId: 8 }, offset: 0 });
  assert.strictEqual(pedidos[0].origin, 'https://app2-compras.cemig.com.br');
});

test('fetchAll: formato mudado vira erro claro (aviso de fonte com problema)', async (t) => {
  const orig = global.fetch;
  t.after(() => { global.fetch = orig; });
  global.fetch = async () => new Response('<html>manutenção</html>', { status: 200 });
  await assert.rejects(async () => { for await (const _ of licitar.fetchAll({ fonte: FONTE, log: () => {} })) { /* nada */ } }, /JSON/);
});

test('documentos: lista da API do processo (PDF gerado) e, por último, o ZIP do edital', async (t) => {
  const orig = global.fetch;
  t.after(() => { global.fetch = orig; });
  const pedidos = [];
  global.fetch = async (url, opts) => {
    pedidos.push({ url, corpo: JSON.parse(opts.body), origin: opts.headers.Origin });
    const data = /listPublicGeneratedDocuments/.test(url)
      ? [{ type: 1, fileDescription: 'Edital / Projeto básico', url: 'https://licitar-generated-documents.s3.sa-east-1.amazonaws.com/786/x.pdf' }]
      : [];
    return new Response(JSON.stringify({ status: 'success', data }), { status: 201 });
  };
  const n = licitar.normalizar(ITEM, FONTE);
  const r = await localizar({ ...n, fontes: ['cemig'] });
  assert.strictEqual(r.origem, 'portal de compras da fonte');
  assert.deepStrictEqual(r.lista.map((x) => x.url), ['https://licitar-generated-documents.s3.sa-east-1.amazonaws.com/786/x.pdf', n.raw._edital]);
  assert.strictEqual(r.lista[0].titulo, 'Edital / Projeto básico');
  assert.deepStrictEqual(pedidos[0].corpo, { params: { auctionId: 22131 } });
  assert.deepStrictEqual(pedidos[1].corpo, { auctionNoticeId: 22131 });
  assert.strictEqual(pedidos[0].origin, 'https://app2-compras.cemig.com.br');
  assert.deepStrictEqual(await licitar.documentos({ raw: { id: 1 } }), []);
});

test('documentos: API fora do ar ainda devolve o ZIP do edital', async () => {
  const n = licitar.normalizar(ITEM, FONTE);
  const lista = await licitar.documentos(n, { postJson: async () => { throw new Error('HTTP 503'); } });
  assert.deepStrictEqual(lista.map((x) => x.url), [n.raw._edital]);
});

test('sondagem: POST pequeno na busca do portal', () => {
  const [a] = sondagem.alvos(FONTE);
  assert.strictEqual(a.metodo, 'POST');
  assert.match(a.url, /doSearchAuctionNotice$/);
  assert.match(a.corpo, /"biddingStageId":8/);
});

test('plataforma: link do portal da Cemig não é confundido com Licitar Digital', () => {
  assert.strictEqual(plataformas.porTexto('https://app2-compras.cemig.com.br/pesquisa/22131'), 'Portal de Compras da Cemig');
});

test('plataforma geral: busca pelo nome de cada órgão e guarda só as estatais escolhidas', async (t) => {
  const pedidos = [];
  const orig = global.fetch;
  t.after(() => { global.fetch = orig; });
  global.fetch = async (url, opts) => {
    if (/getAuctionNoticeById/.test(url)) return new Response('{"status":"success","data":{}}', { status: 201 });
    pedidos.push(JSON.parse(opts.body));
    const data = [
      { ...ITEM, id: 5, platform: 'licitardigital', organizationName: 'COMPANHIA DE GÁS DE MINAS GERAIS - GASMIG', organizationUnitName: 'Gasmig' },
      { ...ITEM, id: 6, platform: 'licitardigital', organizationName: 'Prefeitura Municipal de Uberaba', organizationUnitName: 'Secretaria de Saúde' },
      { ...ITEM, id: 7, platform: 'licitardigital', organizationName: 'Codemge', organizationUnitName: 'Codemge' },
    ];
    return new Response(JSON.stringify({ data, meta: { count: 3, limit: 20, offset: 0 } }), { status: 201 });
  };
  const fonte = { slug: 'ld-estatais', nome: 'Licitar Digital', tipo: 'licitar',
    config: { api: 'https://203.0.113.5', site: 'https://app2.licitardigital.com.br', filtro: { state: 'MG' }, orgaos: ['gasmig', 'codemge'] } };
  const lotes = [];
  for await (const l of licitar.fetchAll({ fonte, log: () => {} })) lotes.push(l);
  assert.deepStrictEqual(lotes.flat().map((x) => x.chave), ['ld-estatais:5', 'ld-estatais:7']);
  assert.deepStrictEqual(pedidos.map((b) => b.filter.search), ['gasmig', 'codemge']);
  assert.ok(pedidos.every((b) => b.filter.state === undefined), 'a busca por nome não leva o filtro fixo');
  assert.strictEqual(lotes.flat()[0].link, 'https://app2.licitardigital.com.br/pesquisa/5');
});

test('complemento: segmentos de fornecimento entram no texto (edital da Cemig sem palavra de TI no objeto)', async () => {
  const d = { segments: [{ categoryName: 'INF- SOFTWARE' }, { categoryName: 'INF- DESENVOLVIMENTO SISTEMA DE INFORMÁTICA' }], rule: { description: 'Pregão Eletrônico - Serviços' }, legalSupport: { description: 'Lei 13.303/2016' } };
  assert.strictEqual(licitar.textoComplemento(d), 'Segmentos de fornecimento: SOFTWARE; DESENVOLVIMENTO SISTEMA DE INFORMÁTICA. Pregão Eletrônico - Serviços. Amparo legal: Lei 13.303/2016.');
  assert.strictEqual(licitar.textoComplemento([]), null);
  let chamadas = 0;
  const postJson = async () => { chamadas++; return { data: d }; };
  const cfg = { api: 'https://203.0.113.9', site: 'https://x.com.br' };
  await licitar.complemento(cfg, 22132, { postJson });
  const t = await licitar.complemento(cfg, 22132, { postJson });
  assert.match(t, /DESENVOLVIMENTO SISTEMA/);
  assert.strictEqual(chamadas, 1, 'guarda o detalhe na memória');
  assert.strictEqual(await licitar.complemento(cfg, 1, { postJson: async () => { throw new Error('503'); } }), null);
});

test('licitar: espaça os pedidos e tenta de novo uma vez no 403 do Cloudflare', async () => {
  const cfg = { api: 'https://api.exemplo.test', intervalo_ms: 50 };
  let n = 0;
  const t0 = Date.now();
  const r = await licitar.comRitmo(cfg, async () => {
    n++;
    if (n === 1) throw new Error('HTTP 403 em https://api.exemplo.test: <title>Just a moment...</title>');
    return 'ok';
  }, { espera: 10 });
  assert.strictEqual(r, 'ok');
  assert.strictEqual(n, 2);
  assert.ok(Date.now() - t0 >= 50, 'o segundo pedido respeita o intervalo');
  // 403 de novo: desiste (não fica em laço) e outro erro não é repetido
  await assert.rejects(licitar.comRitmo(cfg, async () => { throw new Error('HTTP 403 Just a moment'); }, { espera: 1 }), /403/);
  let m = 0;
  await assert.rejects(licitar.comRitmo(cfg, async () => { m++; throw new Error('HTTP 500'); }), /500/);
  assert.strictEqual(m, 1);
});
