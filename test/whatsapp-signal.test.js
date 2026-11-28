'use strict';
// Garante que a biblioteca de criptografia do WhatsApp (libsignal, do registro npm) funciona com o Baileys:
// dois aparelhos fictícios trocam uma mensagem cifrada, sem rede.
const test = require('node:test');
const assert = require('node:assert');

function memoria() {
  const dados = {};
  return {
    get: async (tipo, ids) => Object.fromEntries(ids.map((id) => [id, dados[`${tipo}-${id}`]]).filter(([, v]) => v !== undefined)),
    set: async (d) => { for (const t in d) for (const id in d[t]) { if (d[t][id]) dados[`${t}-${id}`] = d[t][id]; else delete dados[`${t}-${id}`]; } },
  };
}

test('WhatsApp: libsignal do npm cifra e decifra com o Baileys', async () => {
  const b = await import('@whiskeysockets/baileys');
  const { makeLibSignalRepository } = await import('@whiskeysockets/baileys/lib/Signal/libsignal.js');
  const aparelho = () => { const creds = b.initAuthCreds(); const keys = memoria(); return { creds, keys, repo: makeLibSignalRepository({ creds, keys }) }; };
  const ana = aparelho();
  const bia = aparelho();
  // Bia publica um pre-key; Ana inicia a sessão com o "bundle" dela.
  const preKey = b.Curve.generateKeyPair();
  await bia.keys.set({ 'pre-key': { 1: preKey } });
  await ana.repo.injectE2ESession({
    jid: 'bia@s.whatsapp.net',
    session: {
      registrationId: bia.creds.registrationId,
      identityKey: b.generateSignalPubKey(bia.creds.signedIdentityKey.public),
      signedPreKey: { keyId: bia.creds.signedPreKey.keyId, publicKey: b.generateSignalPubKey(bia.creds.signedPreKey.keyPair.public), signature: bia.creds.signedPreKey.signature },
      preKey: { keyId: 1, publicKey: b.generateSignalPubKey(preKey.public) },
    },
  });
  const { type, ciphertext } = await ana.repo.encryptMessage({ jid: 'bia@s.whatsapp.net', data: Buffer.from('nova licitação') });
  assert.strictEqual(type, 'pkmsg');
  const claro = await bia.repo.decryptMessage({ jid: 'ana@s.whatsapp.net', type, ciphertext });
  assert.strictEqual(Buffer.from(claro).toString(), 'nova licitação');
});
