'use strict';
/**
 * Comunicados oficiais do PNCP e do Portal de Compras (Compras.gov.br, Contratos.gov.br, Sicaf...).
 *
 * O governo anuncia ali as indisponibilidades programadas, as instabilidades e as mudanças técnicas nas APIs.
 * Lemos as duas listas algumas vezes por dia, guardamos número, título, data e um trecho do texto, e mostramos
 * os recentes no aviso da fonte (PNCP e Compras.gov.br) e em Plataforma > Fontes. Assim dá para saber se uma
 * queda foi anunciada.
 *
 * O PNCP não tem RSS. O RSS do Portal de Compras traz só 15 itens fora de ordem. Por isso lemos a lista em HTML.
 */
const db = { query: (...a) => require('./db').query(...a) };
const { stripHtml, sem } = require('./sources/text');

const ORGAOS = {
  pncp: { nome: 'PNCP', url: 'https://www.gov.br/pncp/pt-br/central-de-conteudo/comunicados' },
  compras: { nome: 'Portal de Compras', url: 'https://www.gov.br/compras/pt-br/acesso-a-informacao/comunicados' },
};
const HORAS = Number(process.env.COMUNICADOS_HORAS || 3);
const DETALHES_POR_RODADA = 15;
const TIMEOUT_MS = 45_000;

const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };

/** Lê a página da lista: [{ numero, titulo, url }] na ordem da página (mais novos primeiro). */
function lerLista(html, orgao) {
  const base = new URL(ORGAOS[orgao].url);
  const prefixo = base.pathname;
  const vistos = new Set();
  const out = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    let url;
    try { url = new URL(m[1].replace(/&amp;/g, '&'), base); } catch { continue; }
    if (url.hostname !== base.hostname || !url.pathname.startsWith(`${prefixo}/`)) continue;
    const titulo = stripHtml(m[2]);
    const num = titulo.match(/N\s*[ºo°.]+\s*(\d{1,3}\s*\/\s*\d{2,4})/i);
    if (!num) continue;
    const chave = url.origin + url.pathname.replace(/\/$/, '');
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push({ numero: num[1].replace(/\s+/g, ''), titulo: titulo.slice(0, 400), url: chave });
  }
  return out;
}

/** Lê a página de um comunicado: { publicado_em, texto }. */
function lerDetalhe(html) {
  const s = String(html || '');
  const pub = s.match(/Publicado em\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2})h?:?(\d{2}))?/);
  const publicado_em = pub ? new Date(`${pub[3]}-${pub[2]}-${pub[1]}T${pub[4] || '12'}:${pub[5] || '00'}:00-03:00`) : null;
  let corpo = '';
  const h = s.indexOf('documentFirstHeading');
  if (h >= 0) {
    const fim = s.slice(h).search(/<\/main>|route-announcer|Links de compartilhamento/);
    let trecho = fim >= 0 ? s.slice(h, h + fim) : s.slice(h, h + 20000);
    const div = trecho.lastIndexOf('br-divider');
    if (div >= 0) trecho = trecho.slice(div);
    corpo = stripHtml(trecho.replace(/^[^>]*>/, ''));
  }
  return { publicado_em, texto: corpo.replace(/^Compartilhe\s*:?\s*/, '').slice(0, 4000) };
}

/** Classifica pelo título e texto. */
function categoria(titulo, texto = '') {
  const t = sem(`${titulo} ${texto.slice(0, 600)}`);
  if (/indisponib|instabilid|manutenc|fora do ar|suspens|falha|interrup|lentid/.test(t)) return 'indisponibilidade';
  if (/atualizacao tecnica|\bapi\b|\bapis\b|url|implantac|nova versao|integrac/.test(t)) return 'tecnica';
  return 'outro';
}

/**
 * Datas citadas no título e no texto (dd/mm/aaaa, dd/mm/aa, dd/mm, "23 e 26/10/26", "17 de junho de 2026").
 * Ano ausente = o da publicação (ou o seguinte, se o mês já passou há mais de 6 meses).
 */
function datasCitadas(titulo, texto = '', publicado = new Date()) {
  const anoPub = new Date(publicado).getFullYear();
  const mesPub = new Date(publicado).getMonth() + 1;
  const fixo = (a) => (a < 100 ? 2000 + a : a);
  const out = new Set();
  const add = (d, m, a) => {
    if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return;
    let ano = a ? fixo(a) : anoPub;
    if (!a && m < mesPub - 6) ano += 1;
    out.add(`${ano}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  };
  const s = sem(`${titulo} ${texto}`);
  for (const m of s.matchAll(/\b(\d{1,2})\s*(?:,|e|a)\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/g)) {
    add(+m[1], +m[3], m[4] && +m[4]); add(+m[2], +m[3], m[4] && +m[4]);
  }
  for (const m of s.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) add(+m[1], +m[2], m[3] && +m[3]);
  const nomes = Object.keys(MESES).join('|');
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?:\\s*(?:e|a|,)\\s*(\\d{1,2}))?\\s+de\\s+(${nomes})(?:\\s+de\\s+(\\d{4}))?`, 'g'))) {
    add(+m[1], MESES[m[3]], m[4] && +m[4]);
    if (m[2]) add(+m[2], MESES[m[3]], m[4] && +m[4]);
  }
  return [...out].sort();
}

async function baixar(url, fetchFn = fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(url, { headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; licitaok/1.0)' }, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (e) {
    throw e.name === 'AbortError' ? new Error(`tempo esgotado (${TIMEOUT_MS / 1000} s)`) : e;
  } finally { clearTimeout(timer); }
}

const estado = { pncp: null, compras: null }; // { em, ok, erro, novos }

/** Lê as listas, grava os novos e busca o texto dos que ainda não têm. */
async function atualizar({ log = () => {}, fetchFn = fetch } = {}) {
  const resumo = {};
  for (const [orgao, o] of Object.entries(ORGAOS)) {
    try {
      const itens = lerLista(await baixar(o.url, fetchFn), orgao);
      if (!itens.length) throw new Error('nenhum comunicado encontrado na página (o site pode ter mudado)');
      let novos = 0;
      for (const it of itens) {
        const { rowCount } = await db.query(
          'INSERT INTO comunicados_oficiais (orgao, numero, titulo, url, categoria) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (url) DO NOTHING',
          [orgao, it.numero, it.titulo, it.url, categoria(it.titulo)]);
        novos += rowCount;
      }
      // Texto e data: só dos que aparecem primeiro na lista (os mais novos) e ainda não foram lidos.
      const urls = itens.slice(0, 40).map((i) => i.url);
      const { rows: falta } = await db.query(
        'SELECT id, titulo, url FROM comunicados_oficiais WHERE url = ANY($1) AND detalhe_em IS NULL LIMIT $2', [urls, DETALHES_POR_RODADA]);
      falta.sort((a, b) => urls.indexOf(a.url) - urls.indexOf(b.url));
      for (const c of falta) {
        try {
          const d = lerDetalhe(await baixar(c.url, fetchFn));
          await db.query('UPDATE comunicados_oficiais SET publicado_em = $2, texto = $3, categoria = $4, datas = $5::date[], detalhe_em = now() WHERE id = $1',
            [c.id, d.publicado_em, d.texto, categoria(c.titulo, d.texto), datasCitadas(c.titulo, d.texto, d.publicado_em || new Date())]);
        } catch (e) { log(`[comunicados] ${c.url}: ${e.message}`); }
      }
      estado[orgao] = { em: new Date(), ok: true, erro: null, novos, total: itens.length };
      resumo[orgao] = novos;
    } catch (e) {
      estado[orgao] = { em: new Date(), ok: false, erro: e.message };
      log(`[comunicados] ${o.nome}: ${e.message}`);
    }
  }
  return resumo;
}

// Quais comunicados interessam a cada tipo de fonte.
function interessa(c, tipo) {
  const t = sem(`${c.titulo} ${c.texto || ''}`);
  if (tipo === 'pncp') return c.orgao === 'pncp' || /\bpncp\b/.test(t);
  if (tipo === 'comprasgov') return (c.orgao === 'compras' && !/^.{0,80}contratos\.?gov/.test(sem(c.titulo))) || /compras\.gov\.br/.test(t);
  return false;
}

/**
 * Comunicados relevantes agora: de indisponibilidade ou técnicos publicados nos últimos `dias` dias,
 * ou que citam uma data de hoje em diante. Cada um ganha `futuras` (datas citadas >= hoje).
 */
async function recentes({ dias = 15, agora = new Date() } = {}) {
  const { rows } = await db.query(`
    SELECT id, orgao, numero, titulo, url, publicado_em, categoria, datas, left(texto, 600) AS texto
      FROM comunicados_oficiais
     WHERE publicado_em > now() - make_interval(days => $1) OR EXISTS (SELECT 1 FROM unnest(datas) d WHERE d >= current_date)
     ORDER BY publicado_em DESC NULLS LAST LIMIT 40`, [dias]);
  return filtrarRecentes(rows, { agora });
}

function filtrarRecentes(rows, { agora = new Date() } = {}) {
  const hoje = new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  return rows
    .map((c) => ({ ...c, futuras: (c.datas || []).map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))).filter((d) => d >= hoje) }))
    .filter((c) => c.categoria !== 'outro' || c.futuras.length);
}

const paraFonte = (lista, tipo) => (lista || []).filter((c) => interessa(c, tipo));

function iniciar() {
  if (!HORAS || HORAS <= 0) return;
  const tick = () => atualizar({ log: console.log }).catch((e) => console.error('[comunicados]', e.message));
  setTimeout(tick, 60_000);
  setInterval(tick, HORAS * 3600_000);
}

module.exports = { ORGAOS, lerLista, lerDetalhe, categoria, datasCitadas, atualizar, recentes, filtrarRecentes, paraFonte, interessa, iniciar, estado };
