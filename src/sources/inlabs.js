'use strict';
/**
 * Acesso ao INLABS (https://inlabs.in.gov.br), o portal de dados abertos da Imprensa Nacional.
 * O www.in.gov.br bloqueia acessos automáticos (firewall: "The requested URL was rejected");
 * o INLABS publica cada edição do DOU como um .zip de XMLs (um por matéria), mediante login.
 *
 * Credenciais: variáveis de ambiente INLABS_EMAIL e INLABS_SENHA (Secrets do Replit).
 * Cadastro gratuito em https://inlabs.in.gov.br/acessar.php ("Registrar").
 */
const zlib = require('zlib');
const { sleep } = require('./http');

const BASE = 'https://inlabs.in.gov.br';
const UA = 'Mozilla/5.0 (compatible; licitaok-sync/1.0)';

function credenciais() {
  const email = process.env.INLABS_EMAIL;
  const senha = process.env.INLABS_SENHA;
  return email && senha ? { email, senha } : null;
}

// Junta os cookies "nome=valor" recebidos (Set-Cookie) num mapa.
function guardarCookies(jar, res) {
  const lista = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
  for (const c of lista) {
    const par = String(c).split(';')[0];
    const i = par.indexOf('=');
    if (i > 0) jar.set(par.slice(0, i).trim(), par.slice(i + 1).trim());
  }
}
const cookieHeader = (jar) => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

/** Faz login e devolve uma sessão { baixar(nome, dia) }. */
async function entrar({ email, senha } = credenciais() || {}, { timeoutMs = 45000 } = {}) {
  if (!email || !senha) {
    throw Object.assign(new Error('INLABS sem credenciais: defina INLABS_EMAIL e INLABS_SENHA nos Secrets'), { fatal: true });
  }
  const jar = new Map();
  // Abre a página de login antes (o firewall do portal entrega cookies próprios).
  const r0 = await fetch(`${BASE}/acessar.php`, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
  guardarCookies(jar, r0);
  await r0.arrayBuffer().catch(() => null);
  const res = await fetch(`${BASE}/logar.php`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookieHeader(jar) },
    body: new URLSearchParams({ email, password: senha }).toString(),
    signal: AbortSignal.timeout(timeoutMs),
  });
  guardarCookies(jar, res);
  await res.arrayBuffer().catch(() => null);
  if (!jar.get('inlabs_session_cookie')) {
    throw Object.assign(new Error(`login no INLABS falhou (HTTP ${res.status}); confira INLABS_EMAIL e INLABS_SENHA`), { fatal: true });
  }

  /** Baixa um arquivo de um dia ("2026-12-01", "2026-12-01-DO3.zip"). Devolve Buffer, ou null se não existe. */
  async function baixar(dia, nome, { tentativas = 3 } = {}) {
    let ultimo;
    for (let t = 0; t < tentativas; t++) {
      try {
        const r = await fetch(`${BASE}/index.php?p=${encodeURIComponent(dia)}&dl=${encodeURIComponent(nome)}`, {
          headers: { 'User-Agent': UA, Cookie: cookieHeader(jar), origem: '736372697074' },
          signal: AbortSignal.timeout(timeoutMs * 4),
        });
        guardarCookies(jar, r);
        if (r.status === 404) return null;
        if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
        const buf = Buffer.from(await r.arrayBuffer());
        // Arquivo inexistente: o portal devolve a página HTML da listagem em vez do arquivo.
        const tipo = String(r.headers.get('content-type') || '');
        if (!r.ok || /text\/html/i.test(tipo) || buf.length < 4) return null;
        return buf;
      } catch (e) {
        ultimo = e;
        await sleep(1500 * 2 ** t);
      }
    }
    throw ultimo;
  }
  return { baixar };
}

/** Lê um .zip (sem dependências): devolve [{ nome, dados: Buffer }]. */
function lerZip(buf) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('zip inválido');
  const total = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip inválido (diretório)');
    const metodo = buf.readUInt16LE(p + 10);
    const tamComp = buf.readUInt32LE(p + 20);
    const lenNome = buf.readUInt16LE(p + 28);
    const lenExtra = buf.readUInt16LE(p + 30);
    const lenComent = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.slice(p + 46, p + 46 + lenNome).toString('utf8');
    p += 46 + lenNome + lenExtra + lenComent;
    const ini = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const comp = buf.slice(ini, ini + tamComp);
    if (metodo !== 0 && metodo !== 8) continue;
    out.push({ nome, get dados() { return metodo === 0 ? comp : zlib.inflateRawSync(comp); } });
  }
  return out;
}

const CDATA = (s) => String(s || '').replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '');
function tag(xml, nome) {
  const m = xml.match(new RegExp(`<${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</${nome}>`));
  return m ? CDATA(m[1]).trim() : '';
}
function atributos(xml) {
  const m = xml.match(/<article\s([^>]*)>/);
  const out = {};
  if (!m) return out;
  const re = /([\w:-]+)="([^"]*)"/g;
  let a;
  while ((a = re.exec(m[1]))) out[a[1]] = a[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return out;
}

/** Converte o XML de uma matéria do INLABS em objeto simples. */
function lerMateria(xml) {
  const a = atributos(xml);
  if (!a.id) return null;
  return {
    id: a.id,
    idMateria: a.idMateria || null,
    secao: a.pubName || null,
    tipo: a.artType || '',
    categoria: a.artCategory || '',
    data: a.pubDate || null,
    pagina: a.numberPage || null,
    edicao: a.editionNumber || null,
    pdfPage: a.pdfPage || null,
    identifica: tag(xml, 'Identifica'),
    ementa: tag(xml, 'Ementa'),
    titulo: tag(xml, 'Titulo'),
    texto: tag(xml, 'Texto'),
  };
}

module.exports = { BASE, credenciais, entrar, lerZip, lerMateria };
