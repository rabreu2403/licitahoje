'use strict';
// Cliente HTTP com timeout e novas tentativas (as APIs públicas oscilam bastante).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, opts) {
  const text = await getText(url, { ...opts, accept: 'application/json' });
  return text ? JSON.parse(text) : null;
}

async function getText(url, { retries = 3, timeoutMs = 45000, accept = '*/*' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; licitahoje-sync/1.0)' },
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
      lastErr = e;
      if (e.fatal || attempt === retries) break;
      await sleep(1500 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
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

module.exports = { getJson, getText, sleep, ymd, addDays, toDate, toNum, pick };
