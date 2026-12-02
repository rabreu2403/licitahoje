'use strict';
/**
 * Diário Oficial do Estado do Rio de Janeiro (IOERJ, https://www.ioerj.com.br). Conferido em 02/12/2026:
 *   1. GET /portal/modules/conteudoonline/do_seleciona_edicao.php?data=<base64("AAAAMMDD")>
 *      -> lista de cadernos com links mostra_edicao.php?session=<base64(base64(base64(GUID + timestamp)))>.
 *      Licitações do Estado: "Parte I (Poder Executivo)".
 *   2. GET mostra_edicao.php?session=... (abre o visualizador e registra a edição na sessão PHP)
 *   3. GET mostra_edicao.php?k=<GUID com um "P" depois do 12º caractere> -> PDF do caderno (~8 MB)
 * Os três passos precisam do mesmo cookie PHPSESSID.
 */
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://www.ioerj.com.br';
const BASE = '/portal/modules/conteudoonline/';
const UA = 'Mozilla/5.0 (compatible; licitaok-sync/1.0)';

const pad = (n) => String(n).padStart(2, '0');
const b64 = (s) => Buffer.from(s).toString('base64');
const unb64 = (s) => Buffer.from(s, 'base64').toString('latin1');

// session da lista -> GUID do caderno
function guidDaSessao(session) {
  let x = decodeURIComponent(session);
  for (let i = 0; i < 3; i++) x = unb64(x);
  const m = x.match(/[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}/i);
  if (!m) throw new Error('não foi possível ler o código da edição do IOERJ');
  return m[0];
}
const chaveDoPdf = (guid) => `${guid.slice(0, 12)}P${guid.slice(12)}`;

// HTML da lista -> [{ nome, session }]
function cadernos(html) {
  const out = [];
  const re = /<a[^>]+href=["'][^"']*mostra_edicao\.php\?session=([^"'&]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) out.push({ session: m[1], nome: m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() });
  return out;
}

// fetch com cookie de sessão (o site amarra o PDF à sessão PHP)
function navegador() {
  let cookie = '';
  return async (url, { binario = false, timeoutMs = 120000 } = {}) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await require('../rede').buscar(url, { headers: { 'User-Agent': UA, ...(cookie ? { Cookie: cookie } : {}) }, signal: ctrl.signal });
      const sc = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      for (const c of sc) { const par = String(c).split(';')[0]; if (/^PHPSESSID=/i.test(par)) cookie = par; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return binario ? Buffer.from(await res.arrayBuffer()) : await res.text();
    } catch (e) {
      throw e.name === 'AbortError' ? new Error(`tempo esgotado: ioerj.com.br não respondeu em ${timeoutMs / 1000} s (timeout)`) : e;
    } finally { clearTimeout(t); }
  };
}

const rj = criarDiarioPdf({
  uf: 'RJ',
  nome: 'Diário Oficial do Estado do Rio de Janeiro',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = (cfg.site || SITE) + BASE;
    const nav = navegador();
    const data = `${dia.getFullYear()}${pad(dia.getMonth() + 1)}${pad(dia.getDate())}`;
    const html = await nav(`${site}do_seleciona_edicao.php?data=${encodeURIComponent(b64(data))}`, { timeoutMs: 60000 });
    const lista = cadernos(html).filter((c) => /parte i\b.*executivo/i.test(c.nome));
    return lista.map((c) => {
      const guid = guidDaSessao(c.session);
      return {
        url: `${site}mostra_edicao.php?session=${c.session}`,
        rotulo: c.nome,
        async baixar() {
          await nav(`${site}mostra_edicao.php?session=${c.session}`, { timeoutMs: 60000 });
          const buf = await nav(`${site}mostra_edicao.php?k=${chaveDoPdf(guid)}`, { binario: true, timeoutMs: 5 * 60 * 1000 });
          if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('o IOERJ não devolveu o PDF da edição');
          return buf;
        },
      };
    });
  },
});

module.exports = { ...rj, guidDaSessao, chaveDoPdf, cadernos };
