'use strict';
/**
 * Sondagem leve das fontes, a cada 5 minutos e separada da coleta.
 *
 * A coleta roda de hora em hora e pode levar até 90 min. Por isso, sem a sondagem, a queda de uma fonte
 * só aparecia horas depois. Aqui cada fonte ativa recebe uma chamada pequena (uma página, poucos itens,
 * limite de 30 s, sem novas tentativas). O resultado fica em fonte_sondagens: status, código HTTP e tempo
 * de resposta. Monitores como o Status Licitações e o LicitaCerta fazem o mesmo.
 *
 * Status: ok | lento (respondeu, mas acima de LENTO_MS) | fora (sem resposta, tempo esgotado, HTTP 5xx ou 429)
 *         | erro (HTTP 4xx numa API: endereço ou parâmetros recusados).
 * Para a página inicial de um site (componente "site"), um 4xx (ex.: 403 para robôs) conta como "respondeu".
 *
 * O PNCP tem dois componentes: a API de consulta (que a coleta usa) e a busca do portal (o site). Eles
 * falham de forma independente.
 */
const db = { query: (...a) => require('./db').query(...a) };
const { ymd, addDays } = require('./sources/http');
const { urlSegura } = require('./sources/url-segura');
const { buscar } = require('./sources/rede');

const INTERVALO_MIN = Number(process.env.SONDAGEM_MINUTOS || 5);
const TIMEOUT_MS = 30_000;
const LENTO_MS = 10_000;
const DIAS_GUARDADOS = 15;
const CONCORRENCIA = 4;

const ymdHifen = (d) => ymd(d, '-');

/**
 * O que sondar em cada fonte: [{ componente, nome, url, metodo?, corpo?, cabecalhos?, site?, livre? }].
 * site = true: só a página do site (4xx conta como "respondeu"). livre = true: endereço vindo da configuração
 * (conferido por urlSegura, sem seguir redirecionamentos).
 */
function alvos(fonte, hoje = new Date()) {
  const cfg = fonte.config || {};
  const site = fonte.site ? [{ componente: 'site', nome: 'Site', url: fonte.site, site: true, livre: true, cabecalhos: cfg.cabecalhos }] : [];
  switch (fonte.tipo) {
    case 'pncp':
      return [
        { componente: 'api', nome: 'API de consulta', url: `https://pncp.gov.br/api/consulta/v1/contratacoes/proposta?dataFinal=${ymd(addDays(hoje, 1))}&pagina=1&tamanhoPagina=10` },
        { componente: 'busca', nome: 'Busca do portal', url: 'https://pncp.gov.br/api/search?tipos_documento=edital&ordenacao=-data&pagina=1&tam_pagina=1&status=recebendo_proposta' },
      ];
    case 'comprasgov':
      return [{
        componente: 'api', nome: 'API de dados abertos',
        url: `https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133?pagina=1&tamanhoPagina=10&dataPublicacaoPncpInicial=${ymdHifen(addDays(hoje, -1))}&dataPublicacaoPncpFinal=${ymdHifen(hoje)}&codigoModalidade=6`,
      }];
    case 'dou':
      return [{ componente: 'site', nome: 'INLABS', url: 'https://inlabs.in.gov.br/', site: true }];
    case 'doe': {
      const chave = cfg.diario || cfg.uf;
      if (chave === 'SP') return [{ componente: 'api', nome: 'API do diário', url: `https://do-api-web-search.doe.sp.gov.br/v2/journals?date=${hoje.getFullYear()}-${hoje.getMonth() + 1}-${hoje.getDate()}` }];
      let adaptador = null;
      try { adaptador = require('./sources/doe').ESTADOS[chave]; } catch { /* sem adaptador */ }
      if (adaptador && adaptador.ibge) {
        return [{ componente: 'api', nome: 'Querido Diário', url: `https://api.queridodiario.org.br/gazettes?territory_ids=${adaptador.ibge}&size=1` }];
      }
      return site;
    }
    case 'api': {
      if (!cfg.url) return site;
      const { preencher, formatarData } = require('./sources/api');
      const vars = {
        data_inicio: formatarData(addDays(hoje, -1), cfg.formato_data), data_fim: formatarData(hoje, cfg.formato_data),
        hoje: formatarData(hoje, cfg.formato_data), pagina: Number(cfg.pagina_inicial ?? 1),
      };
      return [{
        componente: 'api', nome: 'API da plataforma', url: preencher(cfg.url, vars), livre: true,
        metodo: String(cfg.metodo || 'GET').toUpperCase(), corpo: cfg.corpo ? preencher(cfg.corpo, vars) : undefined, cabecalhos: cfg.cabecalhos,
      }];
    }
    case 'licitar':
      return require('./sources/licitar').alvoSondagem(fonte);
    case 'sebrae':
      return require('./sources/sebrae').alvoSondagem(fonte);
    case 'paradigma':
      return require('./sources/paradigma').alvoSondagem(fonte);
    case 'web':
      return cfg.url ? [{ componente: 'site', nome: 'Página', url: cfg.url, site: true, livre: true, cabecalhos: cfg.cabecalhos }] : site;
    default:
      return [];
  }
}

/** Classifica uma resposta (ou erro) em ok | lento | fora | erro. */
function classificar({ http, ms, erro, site }) {
  if (erro || !http) return 'fora';
  if (http === 429 || http >= 500) return 'fora';
  if (http >= 400 && !site) return 'erro';
  return ms > LENTO_MS ? 'lento' : 'ok';
}

/** Faz uma sondagem. Não lê o corpo inteiro: só o começo (o tempo medido vai até o primeiro pedaço). */
async function sondar(alvo, { fetchFn = buscar, timeoutMs = TIMEOUT_MS } = {}) {
  const inicio = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let http = null;
  let erro = null;
  try {
    if (alvo.livre) await urlSegura(alvo.url);
    const h = { Accept: alvo.site ? 'text/html,*/*' : 'application/json, */*', 'User-Agent': 'Mozilla/5.0 (compatible; licitaok-sondagem/1.0)', ...(alvo.cabecalhos || {}) };
    let body;
    if (alvo.corpo !== undefined && alvo.metodo && alvo.metodo !== 'GET') {
      body = typeof alvo.corpo === 'string' ? alvo.corpo : JSON.stringify(alvo.corpo);
      if (typeof alvo.corpo !== 'string' && !Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
    }
    const res = await fetchFn(alvo.url, { method: alvo.metodo || 'GET', headers: h, body, signal: ctrl.signal, redirect: alvo.livre ? 'manual' : 'follow' });
    http = res.status;
    if (res.body && res.body.getReader) {
      const leitor = res.body.getReader();
      await leitor.read();
      leitor.cancel().catch(() => {});
    }
  } catch (e) {
    erro = e.name === 'AbortError' ? `tempo esgotado (${Math.round(timeoutMs / 1000)} s)` : String(e.message || e).slice(0, 300);
  } finally {
    clearTimeout(timer);
  }
  const ms = Date.now() - inicio;
  if (!erro && http === 429) erro = 'HTTP 429 (limite de acessos)';
  else if (!erro && http >= 400) erro = `HTTP ${http}`;
  return { http, ms, erro, status: classificar({ http, ms, erro, site: alvo.site }) };
}

let rodando = false;
let ultimaRodada = null;

/** Sonda todas as fontes ativas (menos 'plataforma') e grava. */
async function rodada({ log = () => {} } = {}) {
  if (rodando) return null;
  rodando = true;
  try {
    const { rows: fontes } = await db.query("SELECT id, slug, nome, tipo, config, site FROM fontes WHERE ativo AND tipo <> 'plataforma' ORDER BY id");
    const fila = [];
    for (const f of fontes) for (const a of alvos(f)) fila.push({ f, a });
    const trabalhador = async () => {
      for (let x = fila.shift(); x; x = fila.shift()) {
        const r = await sondar(x.a);
        await db.query('INSERT INTO fonte_sondagens (fonte, componente, status, http, ms, erro) VALUES ($1, $2, $3, $4, $5, $6)',
          [x.f.slug, x.a.componente, r.status, r.http, r.ms, r.erro]);
        if (r.status !== 'ok') log(`[sondagem] ${x.f.nome} / ${x.a.nome}: ${r.status} ${r.erro || ''} (${r.ms} ms)`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCORRENCIA, fila.length) }, trabalhador));
    ultimaRodada = new Date();
    require('./saude-fontes').limpar();
    return { sondas: fila.length };
  } finally {
    rodando = false;
  }
}

async function limparAntigas() {
  await db.query(`DELETE FROM fonte_sondagens WHERE em < now() - interval '${DIAS_GUARDADOS} days'`);
}

const FAIXAS = 48; // faixa de 24 h em blocos de 30 min
const PIOR = { erro: 4, fora: 3, lento: 2, ok: 1 };

/**
 * Resumo por fonte para a tela e o aviso: { [slug]: [{ componente, nome, ultimas: [...], faixa: [...], mediaMs }] }.
 * ultimas = as 6 últimas sondagens (mais nova primeiro); faixa = 48 blocos de 30 min com o pior status e o tempo médio.
 */
async function resumo({ agora = Date.now() } = {}) {
  const { rows } = await db.query(`
    SELECT fonte, componente, em, status, http, ms, erro FROM fonte_sondagens
     WHERE em > now() - interval '24 hours' ORDER BY fonte, componente, em DESC`);
  const { rows: fontes } = await db.query("SELECT slug, tipo, config, site FROM fontes WHERE ativo AND tipo <> 'plataforma'");
  const nomes = {};
  for (const f of fontes) for (const a of alvos(f)) nomes[`${f.slug}|${a.componente}`] = a.nome;
  return montarResumo(rows, nomes, agora);
}

function montarResumo(rows, nomes = {}, agora = Date.now()) {
  const out = {};
  const grupos = new Map();
  for (const r of rows) {
    const k = `${r.fonte}|${r.componente}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  for (const [k, lista] of grupos) {
    const [fonte, componente] = k.split('|');
    const faixa = Array.from({ length: FAIXAS }, () => null);
    for (const r of lista) {
      const i = FAIXAS - 1 - Math.floor((agora - new Date(r.em).getTime()) / (30 * 60000));
      if (i < 0 || i >= FAIXAS) continue;
      const b = faixa[i] || (faixa[i] = { status: 'ok', soma: 0, n: 0 });
      if (PIOR[r.status] > PIOR[b.status]) b.status = r.status;
      b.soma += Number(r.ms) || 0; b.n++;
    }
    const ok = lista.filter((r) => r.status === 'ok' || r.status === 'lento');
    (out[fonte] || (out[fonte] = [])).push({
      componente, nome: nomes[k] || componente,
      ultimas: lista.slice(0, 6),
      faixa: faixa.map((b) => (b ? { status: b.status, ms: Math.round(b.soma / b.n) } : null)),
      disponibilidade: lista.length ? Math.round((100 * ok.length) / lista.length) : null,
      mediaMs: ok.length ? Math.round(ok.reduce((s, r) => s + Number(r.ms || 0), 0) / ok.length) : null,
    });
  }
  return out;
}

const seg = (ms) => `${Math.round(Number(ms) / 1000)} s`;
const fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', timeStyle: 'short' });

/**
 * Avalia os componentes de uma fonte pela sondagem. Null se tudo bem ou se a sondagem não tem dados recentes.
 * Fora: as 2 últimas sondagens falharam. Lento: as 3 últimas foram lentas (ou lentas e falhas misturadas).
 */
function avaliar(componentes, { agora = Date.now(), intervaloMin = INTERVALO_MIN } = {}) {
  let pior = null;
  for (const c of componentes || []) {
    const u = c.ultimas || [];
    if (!u.length || agora - new Date(u[0].em).getTime() > Math.max(4 * intervaloMin, 20) * 60000) continue;
    const ruim = (r) => r.status === 'fora' || r.status === 'erro';
    let n = 0;
    while (n < u.length && ruim(u[n])) n++;
    let p = null;
    if (n >= 2) {
      const recusa = u[0].status === 'erro';
      p = {
        nivel: 'erro',
        titulo: `${c.nome}: ${recusa ? 'recusando as consultas' : 'fora do ar agora'}`,
        detalhe: `As últimas ${n >= u.length ? `${n}+` : n} sondagens falharam (desde ${fmt.format(new Date(u[n - 1].em))}). Última: ${u[0].erro || u[0].status}.`,
        desde: u[n - 1].em, componente: c.componente, sondagem: true,
      };
    } else if (u.length >= 3 && u.slice(0, 3).every((r) => r.status === 'lento' || ruim(r)) && u.slice(0, 3).some((r) => r.status === 'lento')) {
      const lentas = u.slice(0, 3).filter((r) => r.status === 'lento');
      p = {
        nivel: 'aviso',
        titulo: `${c.nome}: lento agora`,
        detalhe: `Respondeu em ${lentas.map((r) => seg(r.ms)).join(', ')} nas últimas sondagens (normal: menos de ${seg(LENTO_MS)}).`,
        desde: u[2].em, componente: c.componente, sondagem: true,
      };
    }
    if (p && (!pior || (p.nivel === 'erro' && pior.nivel !== 'erro'))) pior = p;
  }
  return pior;
}

function iniciar() {
  if (!INTERVALO_MIN || INTERVALO_MIN <= 0) return;
  const tick = () => rodada({ log: console.log }).catch((e) => console.error('[sondagem]', e.message));
  setTimeout(tick, 30_000);
  setInterval(tick, INTERVALO_MIN * 60_000);
  setInterval(() => limparAntigas().catch((e) => console.error('[sondagem] limpeza:', e.message)), 6 * 3600_000);
  console.log(`[sondagem] fontes sondadas a cada ${INTERVALO_MIN} min`);
}

const situacao = () => ({ intervaloMin: INTERVALO_MIN, ultimaRodada, rodando, lentoMs: LENTO_MS, timeoutMs: TIMEOUT_MS });

module.exports = { alvos, classificar, sondar, rodada, resumo, montarResumo, avaliar, iniciar, situacao, limparAntigas, LENTO_MS, TIMEOUT_MS, FAIXAS };
