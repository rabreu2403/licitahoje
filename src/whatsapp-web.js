'use strict';
/**
 * Provedor PROVISÓRIO de WhatsApp: conecta um número comum como "aparelho conectado"
 * (igual ao WhatsApp Web), lendo um QR code na tela Plataforma → WhatsApp.
 *
 * ATENÇÃO: não é uma API oficial do WhatsApp. O uso automatizado de um número pessoal
 * pode levar ao bloqueio do número. Use com volume baixo e, quando possível, migre para
 * a API oficial (Meta), Twilio ou Z-API.
 *
 * A sessão fica salva no PostgreSQL (tabela whatsapp_auth), então sobrevive a reinícios
 * e novas publicações no Replit. Só UM processo pode usar a sessão por vez: publique como
 * Reserved VM (a sincronização roda dentro do próprio servidor).
 *
 * Usa @whiskeysockets/baileys 7 (sem dependências via Git, aceito pelo firewall de pacotes do Replit).
 * Se o pacote faltar (ex.: removido de package.json), o app segue funcionando sem este provedor.
 */
const QRCode = require('qrcode');
const db = require('./db');

let baileys; // carregado sob demanda
let sock = null;
let qrsGerados = 0; // QR codes gerados sem leitura (para não ficar gerando para sempre)
const estado = { status: 'desconectado', qr: null, numero: null, nome: null, erro: null, atualizado: null };
const set = (o) => Object.assign(estado, o, { atualizado: new Date() });

// ---------- Sessão salva no PostgreSQL ----------
async function ler(chave) {
  const { rows } = await db.query('SELECT valor FROM whatsapp_auth WHERE chave = $1', [chave]);
  return rows[0] ? JSON.parse(rows[0].valor, baileys.BufferJSON.reviver) : null;
}
async function gravar(chave, valor) {
  if (valor === null || valor === undefined) return db.query('DELETE FROM whatsapp_auth WHERE chave = $1', [chave]);
  return db.query(
    'INSERT INTO whatsapp_auth (chave, valor) VALUES ($1, $2) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor',
    [chave, JSON.stringify(valor, baileys.BufferJSON.replacer)]);
}
async function authState() {
  const creds = (await ler('creds')) || baileys.initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (tipo, ids) => {
          const out = {};
          for (const id of ids) {
            let v = await ler(`${tipo}-${id}`);
            if (v && tipo === 'app-state-sync-key') v = baileys.proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        set: async (dados) => {
          for (const tipo of Object.keys(dados)) {
            for (const id of Object.keys(dados[tipo])) await gravar(`${tipo}-${id}`, dados[tipo][id]);
          }
        },
      },
    },
    salvarCreds: () => gravar('creds', creds),
  };
}
async function temSessao() {
  const { rows } = await db.query("SELECT 1 FROM whatsapp_auth WHERE chave = 'creds'");
  return rows.length > 0;
}

// ---------- Conexão ----------
async function carregarBaileys() {
  if (baileys) return baileys;
  try {
    // Baileys é um pacote ESM: import() funciona em qualquer Node 20.
    baileys = await import('@whiskeysockets/baileys');
    return baileys;
  } catch (e) {
    if (e.code === 'ERR_MODULE_NOT_FOUND' || e.code === 'MODULE_NOT_FOUND') {
      set({ status: 'nao_instalado', qr: null, erro: null });
      const err = new Error('O pacote do WhatsApp Web não está instalado. No Shell do Replit, rode: npm ci');
      err.naoInstalado = true;
      throw err;
    }
    throw e;
  }
}

// O pacote opcional está instalado? (sem carregá-lo)
function instalado() {
  try { require.resolve('@whiskeysockets/baileys'); return true; } catch { return false; }
}

async function conectar() {
  if (sock && ['conectando', 'aguardando_qr', 'conectado'].includes(estado.status)) return estado;
  await carregarBaileys();
  const logger = require('pino')({ level: 'silent' });
  set({ status: 'conectando', qr: null, erro: null });
  const { state, salvarCreds } = await authState();
  sock = baileys.default({
    auth: { creds: state.creds, keys: baileys.makeCacheableSignalKeyStore(state.keys, logger) },
    logger,
    printQRInTerminal: false,
    browser: baileys.Browsers.ubuntu('licitahoje'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });
  const atual = sock;
  sock.ev.on('creds.update', salvarCreds);
  sock.ev.on('connection.update', async (u) => {
    if (atual !== sock) return;
    if (u.qr) { qrsGerados++; set({ status: 'aguardando_qr', qr: await QRCode.toDataURL(u.qr, { margin: 1, width: 300 }) }); }
    if (u.connection === 'open') {
      const id = (sock.user && sock.user.id) || '';
      qrsGerados = 0;
      set({ status: 'conectado', qr: null, numero: id.split(':')[0].split('@')[0], nome: sock.user && sock.user.name, erro: null });
      console.log(`[whatsapp-web] conectado como +${estado.numero}`);
    }
    if (u.connection === 'close') {
      const codigo = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output && u.lastDisconnect.error.output.statusCode;
      sock = null;
      if (codigo === baileys.DisconnectReason.loggedOut) {
        await db.query('DELETE FROM whatsapp_auth');
        set({ status: 'desconectado', qr: null, numero: null, erro: 'O aparelho foi desconectado pelo celular. Leia o QR code novamente.' });
      } else if (!state.creds.registered && qrsGerados >= 6) {
        // Ninguém leu o QR code por alguns minutos: para de tentar até alguém clicar em "Gerar QR code".
        qrsGerados = 0;
        set({ status: 'desconectado', qr: null, erro: 'O QR code expirou sem ser lido. Clique em "Gerar QR code" para tentar de novo.' });
      } else if (estado.status !== 'parado') {
        set({ status: 'reconectando', erro: u.lastDisconnect && u.lastDisconnect.error ? u.lastDisconnect.error.message : null });
        setTimeout(() => conectar().catch((e) => set({ status: 'erro', erro: e.message })), 5000);
      }
    }
  });
  return estado;
}

async function desconectar() {
  const s = sock;
  set({ status: 'parado' });
  sock = null;
  if (s) { try { await s.logout(); } catch { /* já desconectado */ } try { s.end(); } catch { /* ignore */ } }
  await db.query('DELETE FROM whatsapp_auth');
  set({ status: 'desconectado', qr: null, numero: null, nome: null, erro: null });
}

// Reconecta automaticamente ao subir o servidor, se já houver sessão salva.
async function iniciarSeHouverSessao() {
  if (!instalado()) { set({ status: 'nao_instalado' }); return; }
  try { if (await temSessao()) await conectar(); } catch (e) { if (!e.naoInstalado) set({ status: 'erro', erro: e.message }); }
}

// ---------- Envio (fila com intervalo, para parecer uso humano e reduzir risco de bloqueio) ----------
let fila = Promise.resolve();
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
function enviar(telefone, texto) {
  const run = fila.then(async () => {
    if (!sock || estado.status !== 'conectado') throw new Error('WhatsApp Web não está conectado (Plataforma → WhatsApp)');
    let jid = `${telefone}@s.whatsapp.net`;
    try {
      const [r] = await sock.onWhatsApp(jid);
      if (!r || !r.exists) throw new Error('Número não tem WhatsApp');
      jid = r.jid;
    } catch (e) { if (/não tem/.test(e.message)) throw e; }
    await sock.sendMessage(jid, { text: texto });
    await espera(2500 + Math.random() * 3000);
    return 'ok';
  });
  fila = run.catch(() => {});
  return run;
}

const conectado = () => estado.status === 'conectado';

module.exports = { conectar, desconectar, iniciarSeHouverSessao, enviar, estado, conectado, instalado };
