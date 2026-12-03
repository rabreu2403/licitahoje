'use strict';
/**
 * Requisições a endereços escolhidos pela IA (mapeamento de fontes) ou por fontes do tipo 'api'.
 * Só http/https para endereços públicos: bloqueia localhost, rede interna e metadados da nuvem
 * (o servidor não pode ser usado para ler a si mesmo). Redirecionamentos também são conferidos.
 */
const dns = require('dns').promises;
const net = require('net');
const { tempoEsgotado } = require('./http');

function ipPrivado(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const x = ip.toLowerCase();
  if (x.startsWith('::ffff:')) return ipPrivado(x.slice(7));
  return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80');
}

/** Lança erro se a URL não for http/https para um endereço público. */
async function urlSegura(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`endereço inválido: ${url}`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('só endereços http/https');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.local$|\.internal$/i.test(host)) throw new Error('endereço interno não permitido');
  const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => { throw new Error(`não achei o endereço ${host}`); })).map((r) => r.address);
  if (ips.some(ipPrivado)) throw new Error('endereço interno não permitido');
  return u;
}

/**
 * GET/POST com limite de tempo e de tamanho. Segue até 5 redirecionamentos, conferindo cada um.
 * Devolve { status, tipo, texto, url } (não lança erro por status HTTP).
 */
async function requisitar(url, { metodo = 'GET', corpo, cabecalhos = {}, accept = '*/*', timeoutMs = 30000, maxBytes = 5 * 1024 * 1024 } = {}) {
  let atual = url;
  let m = metodo;
  let b = corpo;
  for (let i = 0; i <= 5; i++) {
    await urlSegura(atual);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const h = { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; licitaok-sync/1.0)', ...(cabecalhos || {}) };
      let body;
      if (b !== undefined && b !== null && m !== 'GET') {
        if (typeof b === 'string') body = b;
        else { body = JSON.stringify(b); if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json'; }
      }
      // Pelo rede.buscar: mesmas correções de TLS da coleta e a saída pelo Brasil quando o site recusa quem está fora.
      const res = await require('./rede').buscar(atual, { method: m, headers: h, body, redirect: 'manual', signal: ctrl.signal });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        atual = new URL(res.headers.get('location'), atual).toString();
        if (res.status !== 307 && res.status !== 308) { m = 'GET'; b = undefined; }
        continue;
      }
      const leitor = res.body ? res.body.getReader() : null;
      const partes = [];
      let tam = 0;
      while (leitor) {
        const { done, value } = await leitor.read();
        if (done) break;
        tam += value.length;
        if (tam > maxBytes) { await leitor.cancel().catch(() => {}); throw new Error(`resposta maior que ${Math.round(maxBytes / 1048576)} MB`); }
        partes.push(value);
      }
      return { status: res.status, tipo: String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), texto: Buffer.concat(partes).toString('utf8'), url: atual };
    } catch (e) {
      if (e.name === 'AbortError') throw tempoEsgotado(atual, timeoutMs);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('redirecionamentos demais');
}

module.exports = { urlSegura, requisitar, ipPrivado };
