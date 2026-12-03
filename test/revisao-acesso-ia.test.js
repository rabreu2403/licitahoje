'use strict';
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
const test = require('node:test');
const assert = require('node:assert');
const httpServer = require('node:http');
const rev = require('../src/revisao-acesso-ia');
const http = require('../src/sources/http');
const { avaliar } = require('../src/saude-fontes');

const H = 3600 * 1000;
const agora = Date.UTC(2026, 11, 3, 11, 0);
const em = (h) => new Date(agora - h * H).toISOString();
const run = (h, status, mensagem = null) => ({ status, started_at: em(h), finished_at: em(h - 0.1), recebidos: status === 'ok' ? 5 : 0, mensagem });
const HTTP403 = 'nenhuma edição pôde ser lida (4 falha(s)): HTTP 403: <html><head><title>Error Page</title></head><body>The requested URL was rejected.';

test('série de falhas conta só as coletas seguidas com erro, ignorando as interrompidas', () => {
  const s = rev.serieDeFalhas([run(1, 'erro', HTTP403), run(2, 'interrompida'), run(3, 'erro'), run(4, 'erro'), run(5, 'ok'), run(6, 'erro')]);
  assert.strictEqual(s.n, 3);
  assert.strictEqual(s.desde, em(4));
  assert.match(s.mensagem, /403/);
  assert.strictEqual(rev.serieDeFalhas([run(1, 'ok')]).n, 0);
});

test('o aviso de fonte com problema informa quantas falhas seguidas', () => {
  const runs = [1, 2, 3, 4, 5].map((h) => run(h, 'erro', HTTP403));
  const p = avaliar({ slug: 'doe-ce', nome: 'DOE CE', tipo: 'doe', ativo: true, config: { uf: 'CE' }, created_at: em(500), ult_com_itens: em(30) }, runs, { agora, intervaloMin: 60 });
  assert.strictEqual(p.falhas, 5);
  assert.match(p.dica, /bloqueio/);
});

test('com 4 falhas o aviso ganha a linha "será revisado automaticamente pela AI"', () => {
  assert.strictEqual(rev.linhaAviso(3, null, { ligada: true }), null);
  const l = rev.linhaAviso(4, null, { ligada: true });
  assert.strictEqual(l.texto, 'Modelo de Acesso será revisado automaticamente pela AI.');
  assert.match(rev.linhaAviso(4, null, { ligada: false }).texto, /ANTHROPIC_API_KEY/);
});

test('revisão na fila ou rodando mantém a linha; concluída mostra a Nª vez', () => {
  const aberta = { status: 'revisando', solicitado_em: em(0.5) };
  assert.match(rev.linhaAviso(5, { vezes: 1, ultima: aberta, aberta }, { ligada: true }).texto, /será revisado automaticamente pela AI \(revisando agora\)/);
  const feita = { status: 'sem_correcao', solicitado_em: em(0.5), erro: 'O site bloqueia endereços de fora do Brasil.' };
  const l = rev.linhaAviso(6, { vezes: 2, ultima: feita, aberta: null }, { ligada: true, ultimoOk: em(30) });
  assert.match(l.texto, /^Modelo de Acesso revisado por AI pela 2ª vez, sem correção possível: O site bloqueia/);
  const ok = { status: 'corrigida', solicitado_em: em(0.5), resumo: 'Troquei o User-Agent.' };
  assert.match(rev.linhaAviso(6, { vezes: 3, ultima: ok, aberta: null }, { ligada: true }).texto, /pela 3ª vez: Troquei o User-Agent/);
});

test('revisão de uma série antiga (antes do último sucesso) não vale para a série nova', () => {
  const antiga = { status: 'sem_correcao', solicitado_em: em(48), erro: 'x' };
  const l = rev.linhaAviso(4, { vezes: 1, ultima: antiga, aberta: null }, { ligada: true, ultimoOk: em(24) });
  assert.strictEqual(l.estado, 'pendente');
});

test('alterações da IA: uf/diario protegidos nos diários, null apaga, cabeçalhos limpos', () => {
  const cfg = rev.juntar({ uf: 'CE', site: 'https://a' }, { uf: 'SP', site: null, cabecalhos: { 'User-Agent': 'Mozilla/5.0', 'bad header': 'x' } }, 'doe');
  assert.deepStrictEqual(cfg, { uf: 'CE', cabecalhos: { 'User-Agent': 'Mozilla/5.0' } });
  const api = rev.juntar({ url: 'https://a', gerada_por_ia: true }, { url: 'https://b', gerada_por_ia: false }, 'api');
  assert.deepStrictEqual(api, { url: 'https://b', gerada_por_ia: true });
});

test('teste funcionou: sem erro e com itens ou sem falhas no registro', () => {
  assert.strictEqual(rev.funcionou({ itens: [{}], logs: [], total: 1 }), true);
  assert.strictEqual(rev.funcionou({ itens: [], logs: ['  02/12/2026: sem edição'], total: 0 }), true);
  assert.strictEqual(rev.funcionou({ itens: [], logs: ['  02/12/2026: falhou (HTTP 403)'], total: 0 }), false);
  assert.strictEqual(rev.funcionou({ itens: [], logs: [], total: 0, erro: 'HTTP 403' }), false);
});

test('código do adaptador do diário vai para a IA', () => {
  const c = rev.codigoAdaptador({ tipo: 'doe', config: { uf: 'CE' } });
  assert.match(c, /estados\/ce\.js/);
  assert.match(c, /OCRDOE/);
});

test('cabeçalhos da fonte valem para os pedidos do adaptador durante a coleta', async () => {
  const srv = httpServer.createServer((req, res) => res.end(String(req.headers['user-agent'])));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  try {
    assert.match(await http.getText(url, { retries: 0 }), /licitaok-sync/);
    const fonte = { config: { cabecalhos: { 'User-Agent': 'Mozilla/5.0 Navegador' } } };
    assert.strictEqual(await http.comFonte(fonte, () => http.getText(url, { retries: 0 })), 'Mozilla/5.0 Navegador');
    // Vale também dentro de um gerador assíncrono, como nos adaptadores.
    async function* gerador() { yield await http.getText(url, { retries: 0 }); }
    const lidos = await http.comFonte(fonte, async () => { const out = []; for await (const x of gerador()) out.push(x); return out; });
    assert.deepStrictEqual(lidos, ['Mozilla/5.0 Navegador']);
  } finally { srv.close(); }
});

test('aposColeta pede a revisão uma vez só por série de falhas', async () => {
  const db = require('../src/db');
  const original = db.query;
  const chave = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'teste';
  const pedidas = new Set();
  const fila = [];
  db.query = async (sql, params) => {
    if (/FROM sync_runs WHERE fonte = \$1 AND status IN/.test(sql)) return { rows: [1, 2, 3, 4, 5].map((h) => run(h, 'erro', HTTP403)) };
    if (/min\(started_at\)/.test(sql)) return { rows: [{ desde: em(20) }] };
    if (/INSERT INTO revisoes_acesso_ia/.test(sql)) {
      const k = `${params[0]}|${params[1]}`;
      if (pedidas.has(k)) return { rows: [] };
      pedidas.add(k);
      return { rows: [{ id: pedidas.size }] };
    }
    if (/UPDATE revisoes_acesso_ia SET status = 'revisando'/.test(sql)) { fila.push(1); return { rows: [] }; }
    return { rows: [] };
  };
  try {
    const fonte = { id: 964, slug: 'doe-ce', nome: 'DOE CE', tipo: 'doe', ativo: true, config: { uf: 'CE' } };
    assert.strictEqual(await rev.aposColeta(fonte), true);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(await rev.aposColeta(fonte), false, 'mesma série: não pede de novo');
    assert.strictEqual(pedidas.size, 1);
  } finally {
    db.query = original;
    if (chave === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = chave;
  }
});
