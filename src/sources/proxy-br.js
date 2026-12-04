'use strict';
/**
 * Saída pelo Brasil para sites que recusam acesso de fora do país.
 *
 * Pedido do Roberto (03/12/2026): o Replit sai por endereços dos EUA, e alguns portais do governo (Licitações CAIXA,
 * firewall Azion; Diário Oficial do Ceará, HTTP 403) recusam quem não está no Brasil. Aqui o robô passa a ter uma
 * segunda saída, por um endereço brasileiro, usada só quando precisa.
 *
 * Duas formas de configurar (Secrets do Replit):
 *  - WIREGUARD_BR_CONF: o arquivo de configuração WireGuard de um servidor da VPN no Brasil (ex.: Proton VPN Plus,
 *    servidor BR em São Paulo), colado inteiro. O app baixa o wireproxy (WireGuard sem precisar de permissão de
 *    administrador, coisa que o Replit não dá) e abre um proxy SOCKS5 só para ele, em 127.0.0.1.
 *  - PROXY_BR_URL: um proxy comprado no Brasil, no formato http://usuario:senha@host:porta ou socks5://usuario:senha@host:porta.
 *    Se os dois existirem, vale o PROXY_BR_URL.
 *
 * Quando a saída pelo Brasil é usada (src/sources/rede.js):
 *  1) fonte marcada com "Acessar pelo Brasil" (config.proxy_br = true), durante a coleta dela;
 *  2) sites listados no secret opcional PROXY_BR_HOSTS (separados por vírgula);
 *  3) automaticamente: um site respondeu 403/451 ou derrubou a conexão; o robô tenta de novo pelo Brasil e, se der
 *     certo, guarda o site na lista "aprendidos" (vale até o app reiniciar). PROXY_BR_AUTO=0 desliga essa tentativa.
 * Sem nenhum dos dois secrets, nada muda: tudo sai direto, como antes.
 */
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const WIREPROXY = {
  versao: 'v1.1.3',
  url: 'https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_linux_amd64.tar.gz',
  sha256: 'e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c',
};
const PORTA_LOCAL = Number(process.env.PROXY_BR_PORTA_LOCAL) || 25344;
const PASTA = path.join(__dirname, '..', '..', '.cache', 'wireproxy');

const estado = {
  modo: null, // 'proxy' | 'wireguard' | null
  pronto: false,
  erro: null,
  desde: null,
  teste: null, // { ok, ip, pais, cidade, org, em, erro }
  usos: 0,
  falhas: 0,
};
const aprendidos = new Map(); // host -> { desde, motivo, usos }

// ------------------------------------------------------------------------------------------------
// Configuração
// ------------------------------------------------------------------------------------------------
function lerUrl(txt) {
  if (!txt) return null;
  let u;
  try { u = new URL(String(txt).trim()); } catch { return null; }
  const prot = u.protocol.replace(':', '').toLowerCase();
  if (!['http', 'https', 'socks5', 'socks5h', 'socks'].includes(prot)) return null;
  return {
    tipo: prot.startsWith('socks') ? 'socks5' : prot,
    host: u.hostname.replace(/^\[|\]$/g, ''),
    porta: Number(u.port) || (prot === 'https' ? 443 : prot === 'http' ? 80 : 1080),
    usuario: decodeURIComponent(u.username || ''),
    senha: decodeURIComponent(u.password || ''),
  };
}

let proxy = null; // { tipo, host, porta, usuario, senha }

function configurar() {
  const doSecret = lerUrl(process.env.PROXY_BR_URL);
  if (process.env.PROXY_BR_URL && !doSecret) {
    estado.erro = 'PROXY_BR_URL inválido: use http://usuario:senha@host:porta ou socks5://usuario:senha@host:porta';
  }
  if (doSecret) {
    proxy = doSecret;
    estado.modo = 'proxy';
    estado.pronto = true;
    estado.desde = new Date();
    return;
  }
  if (confWireguard()) {
    estado.modo = 'wireguard';
    proxy = { tipo: 'socks5', host: '127.0.0.1', porta: PORTA_LOCAL, usuario: '', senha: '' };
  }
}

const CHAVES_WG = ['PrivateKey', 'Address', 'DNS', 'MTU', 'ListenPort', 'PublicKey', 'PresharedKey', 'AllowedIPs', 'Endpoint', 'PersistentKeepalive'];
/**
 * Arruma o texto do arquivo WireGuard como ele chega do Secret: com quebras de linha, com "\n" literal ou tudo numa
 * linha só (o campo de Secrets do Replit pode juntar as linhas com espaço, e o wireproxy recusava com código 1).
 * Devolve só [Interface], [Peer] e as linhas "Chave = valor" conhecidas, sem comentários.
 */
function normalizarConf(bruto) {
  let t = String(bruto || '').replace(/\r/g, '').trim();
  if (!t.includes('\n') && t.includes('\\n')) t = t.replace(/\\n/g, '\n');
  // Separa seções, comentários e chaves que vieram na mesma linha.
  t = t.replace(/\s*(\[(?:Interface|Peer)\])\s*/gi, '\n$1\n')
    .replace(new RegExp(`\\s+(?=(?:${CHAVES_WG.join('|')})\\s*=)`, 'g'), '\n')
    .replace(/\s+(?=#)/g, '\n');
  const linhas = [];
  for (const l of t.split('\n').map((x) => x.trim()).filter(Boolean)) {
    const sec = l.match(/^\[(Interface|Peer)\]$/i);
    if (sec) { linhas.push(`[${sec[1][0].toUpperCase()}${sec[1].slice(1).toLowerCase()}]`); continue; }
    const kv = l.match(/^([A-Za-z]+)\s*=\s*(.+)$/);
    const chave = kv && CHAVES_WG.find((c) => c.toLowerCase() === kv[1].toLowerCase());
    if (chave) linhas.push(`${chave} = ${kv[2].trim()}`);
  }
  return linhas.join('\n');
}

/** Servidor e endereço do arquivo WireGuard (para conferir o país): { servidor: "BR#15", endpoint: "146.70.1.2:51820" }. */
function servidorWireguard(bruto = process.env.WIREGUARD_BR_CONF) {
  const t = String(bruto || '').replace(/\\n/g, '\n');
  const servidor = (t.match(/#\s*([A-Z]{2}(?:-[A-Z]{2})?#\d+)/) || [])[1] || null;
  const endpoint = (normalizarConf(t).match(/^Endpoint = (.+)$/m) || [])[1] || null;
  return { servidor, endpoint };
}

/** Texto do arquivo WireGuard do secret, já arrumado; null se não houver ou não parecer WireGuard. */
function confWireguard() {
  if (!String(process.env.WIREGUARD_BR_CONF || '').trim()) return null;
  const t = normalizarConf(process.env.WIREGUARD_BR_CONF);
  const falta = ['[Interface]', '[Peer]', 'PrivateKey', 'PublicKey', 'Endpoint'].filter((x) => !t.includes(x));
  if (falta.length) {
    estado.erro = `WIREGUARD_BR_CONF não parece um arquivo WireGuard completo (falta: ${falta.join(', ')}). Cole o arquivo inteiro baixado do Proton.`;
    return null;
  }
  return t;
}

const configurada = () => !!estado.modo;
const disponivel = () => !!(estado.modo && estado.pronto && proxy);
const automatico = () => process.env.PROXY_BR_AUTO !== '0';
// Sites que só abrem por IP do Brasil e não avisam com 403 (redirecionam para uma página de erro com HTTP 200), então
// a tentativa automática não percebe: sempre pela saída no Brasil, quando ela existe.
const HOSTS_BR_PADRAO = ['redeempresas.com.br'];
const hostsFixos = () => [...HOSTS_BR_PADRAO, ...String(process.env.PROXY_BR_HOSTS || '').split(/[\s,;]+/).map((h) => h.trim().toLowerCase()).filter(Boolean)];

// Fonte em coleta: config.proxy_br vale para todos os pedidos dela.
const contexto = new AsyncLocalStorage();
function comFonte(fonte, fn) {
  return contexto.run({ sempre: !!(fonte && fonte.config && fonte.config.proxy_br) }, fn);
}

function casaHost(host, lista) {
  const h = String(host || '').toLowerCase();
  return lista.some((x) => h === x || h.endsWith(`.${x}`));
}

/** Este pedido já deve sair pelo Brasil? */
function deveUsar(host) {
  if (!disponivel()) return false;
  if ((contexto.getStore() || {}).sempre) return true;
  if (casaHost(host, hostsFixos())) return true;
  return aprendidos.has(String(host).toLowerCase());
}

const ERROS_REDE = /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|other side closed|socket hang up/i;
/** Vale tentar de novo pelo Brasil? (403/451 ou conexão derrubada, com a saída pronta e a tentativa automática ligada) */
function vale(host, { status, erro } = {}) {
  if (!disponivel() || !automatico() || deveUsar(host)) return false;
  if (status) return status === 403 || status === 451;
  if (!erro || erro.name === 'AbortError') return false;
  return ERROS_REDE.test(`${erro.code || ''} ${erro.message || ''} ${(erro.cause && erro.cause.code) || ''}`);
}

function aprender(host, motivo) {
  const h = String(host).toLowerCase();
  const a = aprendidos.get(h);
  if (a) { a.usos++; return; }
  aprendidos.set(h, { desde: new Date(), motivo: String(motivo || '').slice(0, 200), usos: 1 });
  console.log(`[proxy-br] ${h} só respondeu pela saída no Brasil (${motivo}); próximos pedidos já saem por ela`);
}

/**
 * O site só saía pelo Brasil porque foi "aprendido" (não porque a fonte ou o secret pedem)? Usado para voltar atrás
 * quando o Brasil também passa a ser recusado: ex.: a API da Licitar Digital (Cloudflare) deu 403 uma vez direto,
 * respondeu pela VPN e ficou marcada; depois o Cloudflare passou a barrar a VPN e a coleta parou (04/12/2026).
 */
function soAprendido(host) {
  const h = String(host).toLowerCase();
  return aprendidos.has(h) && !(contexto.getStore() || {}).sempre && !casaHost(h, hostsFixos());
}

function esquecer(host, motivo) {
  const h = String(host).toLowerCase();
  if (aprendidos.delete(h)) console.log(`[proxy-br] ${h} recusou também pela saída no Brasil (${motivo}); volta a sair direto`);
}

// ------------------------------------------------------------------------------------------------
// Túnel até o site (CONNECT do proxy HTTP ou SOCKS5)
// ------------------------------------------------------------------------------------------------
// Lê do socket até completo(buf) dizer quantos bytes formam a resposta do proxy. Depois devolve o socket ao normal
// (o site só fala depois do nosso pedido, então não sobra nada para trás).
function lerAte(sock, completo, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const fim = (err, val) => {
      clearTimeout(t);
      sock.removeListener('data', onData); sock.removeListener('error', onErr); sock.removeListener('close', onClose);
      if (err) reject(err); else resolve(val);
    };
    const onData = (d) => {
      buf = Buffer.concat([buf, d]);
      const n = completo(buf);
      if (n > 0) fim(null, buf.subarray(0, n));
    };
    const onErr = (e) => fim(e);
    const onClose = () => fim(new Error('a saída pelo Brasil fechou a conexão'));
    const t = setTimeout(() => fim(new Error('a saída pelo Brasil não respondeu (tempo esgotado)')), timeoutMs);
    sock.on('data', onData); sock.on('error', onErr); sock.on('close', onClose);
  });
}

function abrirSocket(timeoutMs) {
  return new Promise((resolve, reject) => {
    const op = { host: proxy.host, port: proxy.porta };
    const s = proxy.tipo === 'https' ? tls.connect({ ...op, servername: proxy.host }) : net.connect(op);
    const t = setTimeout(() => { s.destroy(); reject(new Error('a saída pelo Brasil não respondeu (tempo esgotado)')); }, timeoutMs);
    s.once(proxy.tipo === 'https' ? 'secureConnect' : 'connect', () => { clearTimeout(t); resolve(s); });
    s.once('error', (e) => { clearTimeout(t); reject(new Error(`não conectou na saída pelo Brasil: ${e.code || e.message}`)); });
  });
}

const autorizacao = () => (proxy.usuario || proxy.senha ? `Basic ${Buffer.from(`${proxy.usuario}:${proxy.senha}`).toString('base64')}` : null);

async function tunelHttp(s, host, porta, timeoutMs) {
  const auth = autorizacao();
  s.write(`CONNECT ${host}:${porta} HTTP/1.1\r\nHost: ${host}:${porta}\r\n${auth ? `Proxy-Authorization: ${auth}\r\n` : ''}\r\n`);
  const resp = await lerAte(s, (b) => { const i = b.indexOf('\r\n\r\n'); return i >= 0 ? i + 4 : 0; }, timeoutMs);
  const linha = resp.toString('latin1').split('\r\n')[0];
  const st = Number((linha.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})/) || [])[1]);
  if (st !== 200) throw new Error(st === 407 ? 'a saída pelo Brasil recusou usuário/senha (407)' : `a saída pelo Brasil recusou o túnel: ${linha.slice(0, 120)}`);
}

async function tunelSocks(s, host, porta, timeoutMs) {
  const comSenha = !!(proxy.usuario || proxy.senha);
  s.write(Buffer.from(comSenha ? [5, 2, 0, 2] : [5, 1, 0]));
  const [, metodo] = await lerAte(s, (b) => (b.length >= 2 ? 2 : 0), timeoutMs);
  if (metodo === 2) {
    const u = Buffer.from(proxy.usuario); const p = Buffer.from(proxy.senha);
    s.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
    const [, ok] = await lerAte(s, (b) => (b.length >= 2 ? 2 : 0), timeoutMs);
    if (ok !== 0) throw new Error('a saída pelo Brasil recusou usuário/senha (SOCKS5)');
  } else if (metodo !== 0) throw new Error('a saída pelo Brasil não aceitou o método de acesso (SOCKS5)');
  const nome = Buffer.from(host);
  const pedido = Buffer.concat([Buffer.from([5, 1, 0, 3, nome.length]), nome, Buffer.from([porta >> 8, porta & 255])]);
  s.write(pedido);
  const resp = await lerAte(s, (b) => {
    if (b.length < 5) return 0;
    const tam = b[3] === 1 ? 4 : b[3] === 4 ? 16 : b[3] === 3 ? 1 + b[4] : 0;
    return b.length >= 4 + tam + 2 ? 4 + tam + 2 : 0;
  }, timeoutMs);
  if (resp[1] !== 0) {
    const MOTIVOS = { 1: 'falha geral', 2: 'não permitido', 3: 'rede inalcançável', 4: 'site inalcançável', 5: 'conexão recusada', 6: 'tempo esgotado' };
    const err = new Error(`pela saída no Brasil: ${MOTIVOS[resp[1]] || `erro ${resp[1]}`} ao conectar em ${host}`);
    err.code = resp[1] === 5 ? 'ECONNREFUSED' : resp[1] === 6 ? 'ETIMEDOUT' : 'EHOSTUNREACH';
    throw err;
  }
}

/** Abre um túnel TCP até host:porta pela saída no Brasil. Devolve o socket já ligado ao site. */
async function conectar(host, porta, { timeoutMs = 20000, signal } = {}) {
  if (!disponivel()) throw new Error('saída pelo Brasil não configurada');
  if (signal && signal.aborted) { const e = new Error('This operation was aborted'); e.name = 'AbortError'; throw e; }
  const s = await abrirSocket(timeoutMs);
  const aoAbortar = () => s.destroy();
  if (signal) signal.addEventListener('abort', aoAbortar, { once: true });
  try {
    if (proxy.tipo === 'socks5') await tunelSocks(s, host, porta, timeoutMs);
    else await tunelHttp(s, host, porta, timeoutMs);
    estado.usos++;
    return s;
  } catch (e) {
    estado.falhas++;
    s.destroy();
    throw e;
  } finally {
    if (signal) signal.removeEventListener('abort', aoAbortar);
  }
}

// ------------------------------------------------------------------------------------------------
// WireGuard (Proton VPN e afins) pelo wireproxy
// ------------------------------------------------------------------------------------------------
let filho = null;
let tentativas = 0;

async function baixarWireproxy() {
  const bin = path.join(PASTA, WIREPROXY.versao, 'wireproxy');
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  console.log(`[proxy-br] baixando o wireproxy ${WIREPROXY.versao}`);
  const res = await fetch(WIREPROXY.url, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`download do wireproxy: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  if (hash !== WIREPROXY.sha256) throw new Error('o wireproxy baixado não confere com a assinatura esperada (sha256); não foi usado');
  const tgz = path.join(path.dirname(bin), 'wireproxy.tar.gz');
  fs.writeFileSync(tgz, buf);
  require('child_process').execFileSync('tar', ['xzf', tgz, '-C', path.dirname(bin), 'wireproxy']);
  fs.unlinkSync(tgz);
  fs.chmodSync(bin, 0o755);
  return bin;
}

function escreverConfig(conf) {
  // conf já vem de normalizarConf: só [Interface] e [Peer]. A seção do proxy local vai no fim.
  const arq = path.join(PASTA, 'wg-br.conf');
  fs.mkdirSync(PASTA, { recursive: true });
  fs.writeFileSync(arq, `${conf.trim()}\n\n[Socks5]\nBindAddress = 127.0.0.1:${PORTA_LOCAL}\n`, { mode: 0o600 });
  fs.chmodSync(arq, 0o600);
  return arq;
}

function portaAberta(timeoutMs = 1000) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port: PORTA_LOCAL });
    const t = setTimeout(() => { s.destroy(); resolve(false); }, timeoutMs);
    s.once('connect', () => { clearTimeout(t); s.end(); resolve(true); });
    s.once('error', () => { clearTimeout(t); resolve(false); });
  });
}

async function subirWireguard() {
  const conf = confWireguard();
  if (!conf) return;
  try {
    const bin = await baixarWireproxy();
    const arq = escreverConfig(conf);
    filho = require('child_process').spawn(bin, ['-c', arq], { stdio: ['ignore', 'pipe', 'pipe'] });
    // Guarda as últimas linhas do wireproxy (sem nada que pareça chave) para mostrar o motivo quando ele para.
    const saida = [];
    const log = (d) => String(d).split('\n').filter(Boolean).slice(0, 10).forEach((l) => {
      const limpa = l.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '[chave]').slice(0, 300);
      saida.push(limpa); if (saida.length > 10) saida.shift();
      console.log(`[proxy-br] wireproxy: ${limpa}`);
    });
    filho.stdout.on('data', log);
    filho.stderr.on('data', log);
    filho.on('exit', (cod) => {
      estado.pronto = false;
      filho = null;
      const motivo = saida.filter((l) => /error|erro|fail|invalid|unable|cannot|denied|refused|timeout/i.test(l)).slice(-1)[0] || saida.slice(-1)[0];
      estado.erro = `o wireproxy parou (código ${cod})${motivo ? `: ${motivo}` : ''}`;
      tentativas++;
      const espera = Math.min(10 * 60000, 5000 * 2 ** Math.min(tentativas, 7));
      console.log(`[proxy-br] wireproxy parou (código ${cod}); tentando de novo em ${Math.round(espera / 1000)} s`);
      setTimeout(() => subirWireguard().catch(() => {}), espera).unref();
    });
    for (let i = 0; i < 30 && filho; i++) {
      if (await portaAberta()) {
        estado.pronto = true; estado.erro = null; estado.desde = new Date(); tentativas = 0;
        console.log(`[proxy-br] saída pelo Brasil pronta (WireGuard, SOCKS5 em 127.0.0.1:${PORTA_LOCAL})`);
        return;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (filho) estado.erro = 'o wireproxy não abriu a porta local a tempo';
  } catch (e) {
    estado.erro = e.message;
    console.log(`[proxy-br] não foi possível ligar a saída pelo Brasil: ${e.message}`);
  }
}

// ------------------------------------------------------------------------------------------------
// Teste: de onde sai o robô (IP e país)
// ------------------------------------------------------------------------------------------------
async function testar() {
  const em = new Date();
  if (!disponivel()) {
    estado.teste = { ok: false, em, erro: estado.erro || 'saída pelo Brasil não configurada' };
    return estado.teste;
  }
  try {
    const s = await conectar('ipinfo.io', 443, { timeoutMs: 15000 });
    const t = tls.connect({ socket: s, servername: 'ipinfo.io' });
    const corpo = await new Promise((resolve, reject) => {
      let dados = '';
      const timer = setTimeout(() => { t.destroy(); reject(new Error('tempo esgotado')); }, 15000);
      t.on('secureConnect', () => t.write('GET /json HTTP/1.1\r\nHost: ipinfo.io\r\nAccept: application/json\r\nUser-Agent: licitaok/1.0\r\nConnection: close\r\n\r\n'));
      t.on('data', (d) => { dados += d; });
      t.on('end', () => { clearTimeout(timer); resolve(dados); });
      t.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
    const json = JSON.parse(corpo.slice(corpo.indexOf('{'), corpo.lastIndexOf('}') + 1));
    estado.teste = { ok: json.country === 'BR', ip: json.ip, pais: json.country, cidade: json.city, org: json.org, em };
    if (json.country !== 'BR') {
      const w = estado.modo === 'wireguard' ? servidorWireguard() : {};
      const onde = [json.ip, json.city, json.country, json.org].filter(Boolean).join(', ');
      estado.teste.erro = `a saída está fora do Brasil (${onde})${w.servidor ? `; o arquivo do Secret é do servidor ${w.servidor}` : ''}. `
        + (estado.modo === 'wireguard' ? 'Baixe no Proton um arquivo WireGuard de um servidor do Brasil (nome começando com BR#) e troque o WIREGUARD_BR_CONF.' : 'Use um proxy com IP no Brasil.');
    }
  } catch (e) {
    estado.teste = { ok: false, em, erro: e.message };
  }
  return estado.teste;
}

/** Situação para a tela de Fontes e para /diag (sem senhas). */
function situacao() {
  return {
    configurada: configurada(),
    modo: estado.modo,
    descricao: estado.modo === 'wireguard' ? (() => { const w = servidorWireguard(); return `VPN WireGuard (secret WIREGUARD_BR_CONF${w.servidor ? `, servidor ${w.servidor}` : ''}${w.endpoint ? `, ${w.endpoint}` : ''})`; })() : estado.modo === 'proxy' ? `proxy ${proxy.tipo} em ${proxy.host}:${proxy.porta} (secret PROXY_BR_URL)` : null,
    pronta: disponivel(),
    erro: estado.erro,
    desde: estado.desde,
    teste: estado.teste,
    automatico: automatico(),
    hosts_fixos: hostsFixos(),
    aprendidos: [...aprendidos].map(([host, a]) => ({ host, ...a })),
    tuneis_abertos: estado.usos,
    falhas: estado.falhas,
  };
}

/** Ao iniciar o servidor. Não bloqueia: o WireGuard sobe em segundo plano e o teste roda depois. */
function iniciar() {
  configurar();
  if (!estado.modo) return;
  const depois = () => testar().then((t) => console.log(`[proxy-br] teste: ${t.ok ? `saindo pelo Brasil (${t.ip}, ${t.cidade || ''})` : t.erro}`)).catch(() => {});
  if (estado.modo === 'wireguard') subirWireguard().then(depois);
  else depois();
}

/**
 * No processo da coleta (src/coletor.js): usa a saída que o processo do site já abriu, sem subir outro wireproxy.
 * Antes disso o coletor não ligava a saída pelo Brasil, e as fontes coletadas lá nunca saíam por ela (achado em
 * 04/12/2026: a Licitar Digital dava 403 na coleta e respondia normal pelo /diag/buscar, que roda no site).
 */
function iniciarNoColetor() {
  configurar();
  if (estado.modo !== 'wireguard') return;
  const conferir = () => portaAberta().then((ok) => {
    if (ok && !estado.pronto) estado.desde = new Date();
    estado.pronto = ok;
    estado.erro = ok ? null : 'a saída pelo Brasil do processo do site ainda não está aberta';
  }).catch(() => {});
  conferir();
  setInterval(conferir, 30_000).unref();
}

function parar() { if (filho) filho.kill(); }
process.once('exit', parar);

module.exports = {
  iniciar, iniciarNoColetor, testar, situacao, comFonte, deveUsar, vale, aprender, soAprendido, esquecer, conectar, disponivel, configurada,
  // para os testes
  _lerUrl: lerUrl,
  _normalizarConf: normalizarConf,
  _servidorWireguard: servidorWireguard,
  _definir(p) { proxy = p; estado.modo = p ? 'proxy' : null; estado.pronto = !!p; aprendidos.clear(); },
  _aprendidos: aprendidos,
};
