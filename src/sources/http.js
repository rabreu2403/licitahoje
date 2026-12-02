'use strict';
// Cliente HTTP com timeout e novas tentativas (as APIs públicas oscilam bastante).
const { buscar } = require('./rede');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, opts) {
  const text = await getText(url, { ...opts, accept: 'application/json' });
  return text ? JSON.parse(text) : null;
}

// POST de formulário (application/x-www-form-urlencoded) com resposta JSON. Usado por diários que só
// entregam a lista de matérias assim (ex.: DODF).
async function postForm(url, campos, opts = {}) {
  const text = await getText(url, {
    ...opts,
    accept: 'application/json',
    method: 'POST',
    body: new URLSearchParams(campos).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', ...(opts.headers || {}) },
  });
  return text ? JSON.parse(text) : null;
}

// "This operation was aborted" não diz nada: troca pelo motivo real (o site demorou mais que o limite).
function tempoEsgotado(url, ms) {
  let host = url;
  try { host = new URL(url).hostname; } catch { /* mantém a URL */ }
  return new Error(`tempo esgotado: ${host} não respondeu em ${Math.round(ms / 1000)} s (timeout)`);
}

async function getText(url, { retries = 3, timeoutMs = 45000, accept = '*/*', method = 'GET', body = undefined, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await buscar(url, {
        method,
        body,
        headers: { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; licitaok-sync/1.0)', ...headers },
        signal: ctrl.signal,
      });
      if (res.status === 204) return null; // sem conteúdo
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status}: ${body.slice(0, 300)}`);
        err.fatal = true;
        throw err;
      }
      return await res.text();
    } catch (e) {
      lastErr = e.name === 'AbortError' ? tempoEsgotado(url, timeoutMs) : e;
      if (e.fatal || attempt === retries) break;
      await sleep(1500 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

// Baixa um arquivo (PDF, página...) como bytes. Retorna { buf, tipo } (tipo = content-type sem parâmetros).
async function getBuffer(url, { timeoutMs = 45000, maxBytes = 25 * 1024 * 1024 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await buscar(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; licitaok/1.0)' }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tam = Number(res.headers.get('content-length') || 0);
    if (tam > maxBytes) throw new Error(`arquivo maior que ${Math.round(maxBytes / 1048576)} MB`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error(`arquivo maior que ${Math.round(maxBytes / 1048576)} MB`);
    return { buf, tipo: String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
  } finally {
    clearTimeout(timer);
  }
}

const pad = (n) => String(n).padStart(2, '0');
function ymd(d, sep = '') {
  return `${d.getFullYear()}${sep}${pad(d.getMonth() + 1)}${sep}${pad(d.getDate())}`;
}
function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function toDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
function toNum(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}
// Retorna o primeiro valor não vazio entre vários caminhos ("a.b.c").
function pick(obj, ...paths) {
  for (const p of paths) {
    const v = p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return null;
}

module.exports = { postForm, tempoEsgotado, getBuffer, getJson, getText, sleep, ymd, addDays, toDate, toNum, pick };
