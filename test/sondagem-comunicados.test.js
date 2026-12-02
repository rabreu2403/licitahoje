'use strict';
// Sondagem das fontes a cada 5 min (src/sondagem.js) e comunicados oficiais do PNCP/Portal de Compras (src/comunicados.js).
const test = require('node:test');
const assert = require('node:assert');
const sondagem = require('../src/sondagem');
const comunicados = require('../src/comunicados');
const { combinar, dica } = require('../src/saude-fontes');

const MIN = 60000;
const agora = Date.UTC(2026, 11, 2, 13, 0);
const am = (min, status, ms = 300, erro = null) => ({ em: new Date(agora - min * MIN).toISOString(), status, ms, erro, http: status === 'ok' ? 200 : null });

test('alvos: PNCP tem API de consulta e busca do portal; Compras.gov.br, diário de SP e API da IA têm o seu', () => {
  const hoje = new Date(2026, 11, 2);
  const pncp = sondagem.alvos({ tipo: 'pncp', config: {} }, hoje);
  assert.deepStrictEqual(pncp.map((a) => a.componente), ['api', 'busca']);
  assert.match(pncp[0].url, /\/api\/consulta\/v1\/contratacoes\/proposta\?dataFinal=20261203&pagina=1/);
  assert.doesNotMatch(pncp[1].url, /search\/\?/, 'sem barra no fim (comunicado PNCP nº 11/26)');
  assert.match(sondagem.alvos({ tipo: 'comprasgov', config: {} }, hoje)[0].url, /dataPublicacaoPncpFinal=2026-12-02/);
  assert.match(sondagem.alvos({ tipo: 'doe', config: { uf: 'SP' } }, hoje)[0].url, /journals\?date=2026-12-2$/);
  const api = sondagem.alvos({ tipo: 'api', config: { url: 'https://x.com.br/p?pagina={pagina}&ini={data_inicio}', pagina_inicial: 1 } }, hoje)[0];
  assert.strictEqual(api.url, 'https://x.com.br/p?pagina=1&ini=2026-12-01');
  assert.ok(api.livre, 'endereço vindo da configuração passa pelo urlSegura');
  assert.deepStrictEqual(sondagem.alvos({ tipo: 'plataforma', config: {} }), []);
});

test('classificar: lento, fora (timeout, 5xx, 429) e 4xx de site conta como "respondeu"', () => {
  const c = sondagem.classificar;
  assert.strictEqual(c({ http: 200, ms: 800 }), 'ok');
  assert.strictEqual(c({ http: 200, ms: 25000 }), 'lento');
  assert.strictEqual(c({ http: null, ms: 30000, erro: 'tempo esgotado' }), 'fora');
  assert.strictEqual(c({ http: 504, ms: 100 }), 'fora');
  assert.strictEqual(c({ http: 429, ms: 100 }), 'fora');
  assert.strictEqual(c({ http: 404, ms: 100 }), 'erro');
  assert.strictEqual(c({ http: 403, ms: 100, site: true }), 'ok');
});

test('sondar mede o tempo e transforma o abort em "tempo esgotado"', async () => {
  const lento = (url, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))));
  const r = await sondagem.sondar({ url: 'https://pncp.gov.br/x' }, { fetchFn: lento, timeoutMs: 50 });
  assert.strictEqual(r.status, 'fora');
  assert.match(r.erro, /tempo esgotado/);
  const ok = await sondagem.sondar({ url: 'https://pncp.gov.br/x' }, { fetchFn: async () => ({ status: 200, body: null }) });
  assert.strictEqual(ok.status, 'ok');
  const lim = await sondagem.sondar({ url: 'https://pncp.gov.br/x' }, { fetchFn: async () => ({ status: 429, body: null }) });
  assert.strictEqual(lim.status, 'fora');
  assert.match(lim.erro, /429/);
});

test('avaliar: duas falhas seguidas = fora do ar; três lentas = lento; uma falha só não acende', () => {
  const comp = (ultimas) => [{ componente: 'api', nome: 'API de consulta', ultimas }];
  const op = { agora, intervaloMin: 5 };
  assert.strictEqual(sondagem.avaliar(comp([am(1, 'fora'), am(6, 'ok')]), op), null);
  const fora = sondagem.avaliar(comp([am(1, 'fora', 30000, 'tempo esgotado (30 s)'), am(6, 'fora'), am(11, 'ok')]), op);
  assert.strictEqual(fora.nivel, 'erro');
  assert.match(fora.titulo, /API de consulta: fora do ar agora/);
  assert.match(fora.detalhe, /últimas 2 sondagens.*tempo esgotado/);
  const lento = sondagem.avaliar(comp([am(1, 'lento', 22000), am(6, 'lento', 18000), am(11, 'fora')]), op);
  assert.strictEqual(lento.nivel, 'aviso');
  assert.match(lento.detalhe, /22 s, 18 s/);
  // Sondagem parada (última há 1 h): não opina.
  assert.strictEqual(sondagem.avaliar(comp([am(60, 'fora'), am(65, 'fora')]), op), null);
});

test('montarResumo: faixa de 48 blocos com o pior status de cada meia hora', () => {
  const rows = [am(1, 'ok', 200), am(6, 'fora'), am(40, 'lento', 20000)].map((r) => ({ ...r, fonte: 'pncp', componente: 'api' }));
  const r = sondagem.montarResumo(rows, { 'pncp|api': 'API de consulta' }, agora).pncp[0];
  assert.strictEqual(r.nome, 'API de consulta');
  assert.strictEqual(r.faixa.length, 48);
  assert.strictEqual(r.faixa[47].status, 'fora');
  assert.strictEqual(r.faixa[46].status, 'lento');
  assert.strictEqual(r.disponibilidade, 67);
});

test('combinar: sondagem sozinha vira aviso; com coleta, o mais grave vai no título e o outro em "agora"', () => {
  const sonda = { nivel: 'erro', titulo: 'API de consulta: fora do ar agora', detalhe: 'Última: tempo esgotado (30 s).', desde: 'x' };
  assert.match(combinar(null, sonda).dica, /fora do ar ou lento/);
  const coleta = { nivel: 'aviso', titulo: 'Sem licitações novas', detalhe: 'há 30 horas', dica: 'y', desde: 'z' };
  const c = combinar(coleta, sonda);
  assert.strictEqual(c.titulo, sonda.titulo);
  assert.strictEqual(c.agora.titulo, 'Sem licitações novas');
  assert.strictEqual(combinar(coleta, null), coleta);
  assert.match(dica('HTTP 429 (limite de acessos)'), /limitando/);
});

const LISTA_PNCP = `<ul>
<li><a href="/pncp/pt-br/central-de-conteudo/comunicados/2026/no-12-26-novidade-no-pncp-paginas-de-busca-serao-atualizadas-na-quarta-feira-25-11">Nº 12/26 - Novidade no PNCP: páginas de busca serão atualizadas na quarta-feira (25/11)</a></li>
<li><a href="/pncp/pt-br/central-de-conteudo/comunicados/2026/no-11-26-atualizacao-tecnica">Nº 11/26 - Atualização técnica: Plataformas, adaptem as URLs usadas para acessar as APIs do PNCP</a></li>
<li><a href="/pncp/pt-br/central-de-conteudo/comunicados/2026/no-11-26-atualizacao-tecnica/">Nº 11/26 - repetido</a></li>
<li><a href="https://www.gov.br/patrimonio/pt-br/acesso-a-informacao/comunicados/02-2024">Comunicado Nº 02/2024 - outro órgão</a></li>
<li><a href="/pncp/pt-br/central-de-conteudo/noticias">Notícias</a></li>
</ul>`;

test('lerLista: só os comunicados do próprio órgão, sem repetir', () => {
  const l = comunicados.lerLista(LISTA_PNCP, 'pncp');
  assert.deepStrictEqual(l.map((i) => i.numero), ['12/26', '11/26']);
  assert.match(l[0].url, /^https:\/\/www\.gov\.br\/pncp\/pt-br\/central-de-conteudo\/comunicados\/2026\/no-12-26/);
});

test('lerDetalhe: data de publicação e texto do corpo', () => {
  const html = `<h1 class="documentFirstHeading">Nº 10/26 - Manutenção preventiva</h1><div><span>Publicado em 22/10/2026 17:55</span>
    <span class="mr-half">Compartilhe<!-- -->:</span><a href="x">wa</a></div><span class="br-divider my-2"></span></div>
    <p>Prezados usuários,</p><p>Informamos que a API de consulta estará <strong>indisponível entre 23 e 26 de outubro de 2026</strong>, das 4h às 5h30.</p></div></main>
    <h2>Links de compartilhamento</h2>`;
  const d = comunicados.lerDetalhe(html);
  assert.strictEqual(d.publicado_em.toISOString(), '2026-10-22T20:55:00.000Z');
  assert.match(d.texto, /^Prezados usuários, Informamos que a API de consulta estará indisponível/);
  assert.doesNotMatch(d.texto, /Compartilhe|wa/);
});

test('categoria e datas citadas (com e sem ano, "23 e 26/10/26", por extenso)', () => {
  assert.strictEqual(comunicados.categoria('Nº 08/26 - Indisponibilidade programada no PNCP dia 31/8/26'), 'indisponibilidade');
  assert.strictEqual(comunicados.categoria('Nº 11/26 - Atualização técnica: Plataformas, adaptem as URLs'), 'tecnica');
  assert.strictEqual(comunicados.categoria('Nº 38/26 - Alerta! Não realize pagamentos para cadastro no Sicaf!'), 'outro');
  const pub = new Date('2026-10-22T12:00:00-03:00');
  assert.deepStrictEqual(comunicados.datasCitadas('Nº 10/26 - Manutenção entre os dias 23 e 26/10/26', '', pub), ['2026-10-23', '2026-10-26']);
  assert.deepStrictEqual(comunicados.datasCitadas('Nº 12/26 - quarta-feira (25/11)', '', new Date('2026-11-23')), ['2026-11-25']);
  assert.deepStrictEqual(comunicados.datasCitadas('Nº 11/26 - URLs', 'A mudança será disponibilizada no ambiente de produção dia 17/12/2026.', new Date('2026-11-17')), ['2026-12-17']);
  assert.deepStrictEqual(comunicados.datasCitadas('', 'indisponível entre 23 e 26 de outubro de 2026', pub), ['2026-10-23', '2026-10-26']);
  // Mês já passado há muito = ano seguinte; "Nº 11/26" não é data.
  assert.deepStrictEqual(comunicados.datasCitadas('Nº 11/26 - dia 05/01', '', new Date('2026-11-20')), ['2027-01-05']);
});

test('recentes e por fonte: indisponibilidade recente ou data futura; Contratos.gov.br não entra no Compras.gov.br', () => {
  const rows = [
    { orgao: 'pncp', titulo: 'Nº 11/26 - Atualização técnica', texto: 'produção dia 17/12/2026', categoria: 'tecnica', datas: ['2026-12-17'] },
    { orgao: 'compras', titulo: 'Nº 38/26 - Alerta Sicaf', texto: '', categoria: 'outro', datas: [] },
    { orgao: 'compras', titulo: 'Nº 55/26 - Manutenção do Contratos.gov.br é prorrogada', texto: 'Contratos.gov.br fora do ar', categoria: 'indisponibilidade', datas: ['2026-11-24'] },
    { orgao: 'compras', titulo: 'Nº 52/26 - Instabilidade nos sistemas Compras.gov.br e Contratos.gov.br', texto: '', categoria: 'indisponibilidade', datas: ['2026-11-16'] },
    { orgao: 'compras', titulo: 'Nº 30/26 - Indisponibilidade programada dos sistemas Compras.gov.br, Sicaf, PNCP', texto: '', categoria: 'indisponibilidade', datas: [] },
  ];
  const r = comunicados.filtrarRecentes(rows, { agora: new Date('2026-12-02T13:00:00Z') });
  assert.strictEqual(r.length, 4);
  assert.deepStrictEqual(r[0].futuras, ['2026-12-17']);
  assert.deepStrictEqual(comunicados.paraFonte(r, 'pncp').map((c) => c.titulo.slice(0, 8)), ['Nº 11/26', 'Nº 30/26']);
  assert.deepStrictEqual(comunicados.paraFonte(r, 'comprasgov').map((c) => c.titulo.slice(0, 8)), ['Nº 52/26', 'Nº 30/26']);
  assert.deepStrictEqual(comunicados.paraFonte(r, 'dou'), []);
});
