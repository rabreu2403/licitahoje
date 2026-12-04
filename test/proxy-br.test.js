'use strict';
// Saída pelo Brasil (src/sources/proxy-br.js + rede.buscar): túnel por proxy HTTP (CONNECT) e SOCKS5, uso por fonte
// e tentativa automática quando o site responde 403 a quem está fora do Brasil.
const test = require('node:test');
const assert = require('node:assert');
const net = require('net');
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const rede = require('../src/sources/rede');
const br = require('../src/sources/proxy-br');

// Guarda as conexões para fechar tudo no fim (túneis não entram no closeAllConnections do http).
function escutar(srv) {
  srv.conexoes = new Set();
  srv.on(srv instanceof https.Server ? 'secureConnection' : 'connection', (s) => { srv.conexoes.add(s); s.on('close', () => srv.conexoes.delete(s)); });
  if (srv instanceof https.Server) srv.on('connection', (s) => { srv.conexoes.add(s); s.on('close', () => srv.conexoes.delete(s)); });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv.address().port)));
}
const fechar = (srv) => new Promise((ok) => { srv.close(() => ok()); for (const s of srv.conexoes || []) s.destroy(); });

// "Site": responde 403 para quem chega direto (fora do Brasil). O proxy de teste desvia o túnel para o "site no Brasil".
function site(status, texto) {
  return http.createServer((req, res) => { res.writeHead(status, { 'content-type': 'text/plain' }); res.end(texto); });
}

/** Proxy HTTP com CONNECT; redireciona qualquer destino para `destino` (porta local). Conta os túneis e confere a senha. */
function proxyHttp(destino, { usuario = 'u', senha = 's' } = {}) {
  const srv = http.createServer((req, res) => { res.writeHead(405); res.end(); });
  srv.tuneis = [];
  srv.on('connect', (req, sock, head) => {
    const esperado = `Basic ${Buffer.from(`${usuario}:${senha}`).toString('base64')}`;
    if (req.headers['proxy-authorization'] !== esperado) { sock.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); return; }
    srv.tuneis.push(req.url);
    const alvo = net.connect(destino, '127.0.0.1', () => {
      sock.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) alvo.write(head);
      alvo.pipe(sock); sock.pipe(alvo);
    });
    alvo.on('error', () => sock.destroy());
    sock.on('error', () => alvo.destroy());
  });
  return srv;
}

/** Proxy SOCKS5 mínimo com usuário/senha; também desvia para `destino`. */
function proxySocks(destino) {
  const pedidos = [];
  const srv = net.createServer((sock) => {
    let etapa = 0;
    let buf = Buffer.alloc(0);
    sock.on('data', function onData(d) {
      buf = Buffer.concat([buf, d]);
      if (etapa === 0 && buf.length >= 2 + buf[1]) { buf = buf.subarray(2 + buf[1]); sock.write(Buffer.from([5, 2])); etapa = 1; }
      if (etapa === 1 && buf.length >= 2 && buf.length >= 3 + buf[1] && buf.length >= 3 + buf[1] + buf[2 + buf[1]]) {
        const u = buf.subarray(2, 2 + buf[1]).toString(); const pl = buf[2 + buf[1]]; const p = buf.subarray(3 + buf[1], 3 + buf[1] + pl).toString();
        buf = buf.subarray(3 + buf[1] + pl);
        if (u !== 'u' || p !== 's') { sock.end(Buffer.from([1, 1])); return; }
        sock.write(Buffer.from([1, 0])); etapa = 2;
      }
      if (etapa === 2 && buf.length >= 5 && buf.length >= 5 + buf[4] + 2) {
        const host = buf.subarray(5, 5 + buf[4]).toString(); const porta = buf.readUInt16BE(5 + buf[4]);
        pedidos.push(`${host}:${porta}`);
        sock.removeListener('data', onData);
        const alvo = net.connect(destino, '127.0.0.1', () => {
          sock.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
          alvo.pipe(sock); sock.pipe(alvo);
        });
        alvo.on('error', () => sock.destroy());
        etapa = 3;
      }
    });
    sock.on('error', () => {});
  });
  srv.pedidos = pedidos;
  return srv;
}

test.afterEach(() => br._definir(null));

test('lê PROXY_BR_URL nos formatos http e socks5', () => {
  assert.deepStrictEqual(br._lerUrl('http://joao:s%40nha@br.exemplo.com:8080'), { tipo: 'http', host: 'br.exemplo.com', porta: 8080, usuario: 'joao', senha: 's@nha' });
  assert.strictEqual(br._lerUrl('socks5://u:p@1.2.3.4:1080').tipo, 'socks5');
  assert.strictEqual(br._lerUrl('ftp://x'), null);
  assert.strictEqual(br._lerUrl('lixo'), null);
});

test('sem saída configurada, um 403 continua 403 (nada muda)', async () => {
  const fora = site(403, 'bloqueado');
  const pf = await escutar(fora);
  try {
    const r = await rede.buscar(`http://127.0.0.1:${pf}/edital`);
    assert.strictEqual(r.status, 403);
  } finally { await fechar(fora); }
});

test('403 direto: tenta pelo Brasil (proxy HTTP), funciona e passa a usar a saída para o site', async () => {
  const fora = site(403, 'bloqueado'); const noBrasil = site(200, 'edital ok');
  const pf = await escutar(fora); const pb = await escutar(noBrasil);
  const px = proxyHttp(pb); const pp = await escutar(px);
  br._definir({ tipo: 'http', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  try {
    const r = await rede.buscar(`http://127.0.0.1:${pf}/edital`);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(await r.text(), 'edital ok');
    assert.deepStrictEqual(px.tuneis, [`127.0.0.1:${pf}`]);
    assert.ok(br._aprendidos.has('127.0.0.1'));
    // o próximo pedido já vai direto pelo Brasil
    const r2 = await rede.buscar(`http://127.0.0.1:${pf}/outro`);
    assert.strictEqual(await r2.text(), 'edital ok');
    assert.strictEqual(px.tuneis.length, 2);
    assert.strictEqual(br.situacao().aprendidos[0].host, '127.0.0.1');
  } finally { await Promise.all([fechar(fora), fechar(noBrasil), fechar(px)]); }
});

test('site aprendido que passa a dar 403 pelo Brasil: tenta direto e desmarca (Licitar Digital, 04/12/2026)', async () => {
  const direto = site(200, 'direto ok'); const noBrasil = site(403, 'Just a moment...');
  const pd = await escutar(direto); const pb = await escutar(noBrasil);
  const px = proxyHttp(pb); const pp = await escutar(px);
  br._definir({ tipo: 'http', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  br.aprender('127.0.0.1', 'HTTP 403');
  try {
    const r = await rede.buscar(`http://127.0.0.1:${pd}/api`, { method: 'POST', body: '{}' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(await r.text(), 'direto ok');
    assert.strictEqual(br._aprendidos.size, 0, 'o site volta a sair direto');
  } finally { await Promise.all([fechar(direto), fechar(noBrasil), fechar(px)]); }
});

test('se pelo Brasil também der 403, devolve a resposta e não marca o site', async () => {
  const fora = site(403, 'bloqueado'); const tambem = site(403, 'bloqueado aqui também');
  const pf = await escutar(fora); const pt = await escutar(tambem);
  const px = proxyHttp(pt); const pp = await escutar(px);
  br._definir({ tipo: 'http', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  try {
    const r = await rede.buscar(`http://127.0.0.1:${pf}/x`);
    assert.strictEqual(r.status, 403);
    assert.strictEqual(br._aprendidos.size, 0);
  } finally { await Promise.all([fechar(fora), fechar(tambem), fechar(px)]); }
});

test('fonte com proxy_br: todos os pedidos saem pelo Brasil (SOCKS5 com senha)', async () => {
  const noBrasil = site(200, 'via socks');
  const pb = await escutar(noBrasil);
  const px = proxySocks(pb); const pp = await escutar(px);
  br._definir({ tipo: 'socks5', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  try {
    const { getText, comFonte } = require('../src/sources/http');
    const txt = await comFonte({ config: { proxy_br: true } }, () => getText('http://diario.exemplo.gov.br/lista', { retries: 0 }));
    assert.strictEqual(txt, 'via socks');
    assert.deepStrictEqual(px.pedidos, ['diario.exemplo.gov.br:80']);
  } finally { await Promise.all([fechar(noBrasil), fechar(px)]); }
});

test('senha errada no proxy: erro legível, não fica pendurado', async () => {
  const noBrasil = site(200, 'x'); const pb = await escutar(noBrasil);
  const px = proxyHttp(pb, { senha: 'outra' }); const pp = await escutar(px);
  br._definir({ tipo: 'http', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  try {
    await assert.rejects(br.conectar('exemplo.gov.br', 443, { timeoutMs: 3000 }), /407/);
  } finally { await Promise.all([fechar(noBrasil), fechar(px)]); }
});

function temOpenssl() { try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } }

test('HTTPS pelo túnel: o certificado do site continua sendo verificado', { skip: !temOpenssl() && 'sem openssl' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'br-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'k.pem', '-out', 'c.pem', '-days', '2',
    '-subj', '/CN=portal.exemplo.gov.br', '-addext', 'subjectAltName=DNS:portal.exemplo.gov.br'], { cwd: dir, stdio: 'ignore' });
  const cert = fs.readFileSync(path.join(dir, 'c.pem'), 'utf8');
  const srv = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert }, (req, res) => res.end('seguro'));
  const ps = await escutar(srv);
  const px = proxyHttp(ps); const pp = await escutar(px);
  br._definir({ tipo: 'http', host: '127.0.0.1', porta: pp, usuario: 'u', senha: 's' });
  try {
    const { comFonte, getText } = require('../src/sources/http');
    // sem confiar no certificado: recusa
    await assert.rejects(comFonte({ config: { proxy_br: true } }, () => getText('https://portal.exemplo.gov.br/', { retries: 0 })), /DEPTH_ZERO_SELF_SIGNED_CERT|self-signed/);
    rede._ajustes.set('portal.exemplo.gov.br', { ca: [cert] });
    const txt = await comFonte({ config: { proxy_br: true } }, () => getText('https://portal.exemplo.gov.br/', { retries: 0 }));
    assert.strictEqual(txt, 'seguro');
  } finally {
    rede._ajustes.delete('portal.exemplo.gov.br');
    await Promise.all([fechar(srv), fechar(px)]);
  }
});

// Proton VPN: arquivo como sai do site e como chega do Secret do Replit (linhas juntadas por espaço).
const PROTON = `# Key for licitaok
# Bouncing = 3
# NetShield = 1
# Moderate NAT = off
# VPN Accelerator = on
[Interface]
PrivateKey = aGVsbG8taGVsbG8taGVsbG8taGVsbG8taGVsbG8taGU=
Address = 10.2.0.2/32
DNS = 10.2.0.1

[Peer]
# BR#15
PublicKey = d29ybGQtd29ybGQtd29ybGQtd29ybGQtd29ybGQtd28=
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = 146.70.1.2:51820`;
const ESPERADO = [
  '[Interface]', 'PrivateKey = aGVsbG8taGVsbG8taGVsbG8taGVsbG8taGVsbG8taGU=', 'Address = 10.2.0.2/32', 'DNS = 10.2.0.1',
  '[Peer]', 'PublicKey = d29ybGQtd29ybGQtd29ybGQtd29ybGQtd29ybGQtd28=', 'AllowedIPs = 0.0.0.0/0, ::/0', 'Endpoint = 146.70.1.2:51820',
].join('\n');

test('WireGuard do Proton: arquivo normal vira config limpa (sem comentários)', () => {
  assert.strictEqual(br._normalizarConf(PROTON), ESPERADO);
  assert.strictEqual(br._normalizarConf(PROTON.replace(/\n/g, '\r\n')), ESPERADO);
});

test('WireGuard do Proton colado numa linha só (Secret do Replit) ou com \\n literal', () => {
  assert.strictEqual(br._normalizarConf(PROTON.replace(/\n+/g, ' ')), ESPERADO);
  assert.strictEqual(br._normalizarConf(PROTON.replace(/\n/g, '\\n')), ESPERADO);
});

test('mostra o servidor e o endereço do arquivo do Proton (para conferir o país)', () => {
  assert.deepStrictEqual(br._servidorWireguard(PROTON), { servidor: 'BR#15', endpoint: '146.70.1.2:51820' });
  assert.deepStrictEqual(br._servidorWireguard(PROTON.replace('BR#15', 'US-FL#110').replace(/\n+/g, ' ')), { servidor: 'US-FL#110', endpoint: '146.70.1.2:51820' });
});

test('proxy-br: o coletor usa a saída já aberta pelo site, sem subir outro wireproxy', async () => {
  const net = require('net');
  const srv = net.createServer((s) => s.end());
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const porta = srv.address().port;
  const codigo = `
    const br = require(${JSON.stringify(require.resolve('../src/sources/proxy-br'))});
    br.iniciarNoColetor();
    setTimeout(() => { console.log(JSON.stringify({ pronta: br.disponivel() })); process.exit(0); }, 1500);`;
  const out = await new Promise((resolve, reject) => {
    require('child_process').execFile(process.execPath, ['-e', codigo], {
      env: { ...process.env, PROXY_BR_URL: '', WIREGUARD_BR_CONF: '[Interface]\nPrivateKey = abc\nAddress = 10.0.0.2/32\n[Peer]\nPublicKey = def\nEndpoint = 1.2.3.4:51820\nAllowedIPs = 0.0.0.0/0', PROXY_BR_PORTA_LOCAL: String(porta) },
    }, (e, so) => (e ? reject(e) : resolve(so)));
  });
  srv.close();
  assert.deepStrictEqual(JSON.parse(out.trim().split('\n').pop()), { pronta: true });
});
