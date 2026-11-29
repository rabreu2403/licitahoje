'use strict';
/**
 * Redefinição de senha pelo próprio usuário ("Esqueci minha senha").
 * - Token = "<id>.<verificador>"; o verificador tem 32 bytes aleatórios (256 bits) e só o seu SHA-256 fica no banco.
 * - A busca é pelo id (número); o verificador é comparado em tempo constante (crypto.timingSafeEqual).
 * - Vale 30 minutos e uma única vez; pedir de novo invalida os links anteriores.
 */
const crypto = require('crypto');

const VALIDADE_MIN = 30;
const BCRYPT_CUSTO = 12;

const hashVerificador = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

function novoVerificador() {
  const verificador = crypto.randomBytes(32).toString('base64url');
  return { verificador, hash: hashVerificador(verificador) };
}

/** "123.abc" → { id: 123, verificador: 'abc' } ou null se o formato for inválido. */
function lerToken(t) {
  const m = /^(\d{1,10})\.([A-Za-z0-9_-]{43})$/.exec(String(t || ''));
  return m ? { id: parseInt(m[1], 10), verificador: m[2] } : null;
}

/** Compara o verificador recebido com o hash salvo, em tempo constante. */
function confere(verificador, hashSalvo) {
  const a = Buffer.from(hashVerificador(verificador), 'hex');
  const b = Buffer.from(String(hashSalvo || ''), 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Regras de senha forte. Retorna a mensagem de erro ou null. */
function erroSenha(senha, email = '') {
  const s = String(senha || '');
  if (s.length < 10) return 'A senha deve ter pelo menos 10 caracteres.';
  if (Buffer.byteLength(s) > 72) return 'A senha é longa demais (máximo de 72 bytes; acentos contam 2).';
  const tipos = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  if (tipos < 3) return 'Use pelo menos 3 destes: letra minúscula, letra maiúscula, número e símbolo.';
  if (/^(.)\1+$/.test(s)) return 'A senha não pode ser um caractere repetido.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && s.toLowerCase().includes(local)) return 'A senha não pode conter o seu e-mail.';
  return null;
}

// Limite de pedidos em memória: por IP e por e-mail, em janelas de tempo.
function limitador(max, janelaMs) {
  const mapa = new Map();
  return (chave) => {
    const agora = Date.now();
    if (mapa.size > 10000) for (const [k, t] of mapa) if (agora - t.desde > janelaMs) mapa.delete(k);
    const t = mapa.get(chave) || { n: 0, desde: agora };
    if (agora - t.desde > janelaMs) { t.n = 0; t.desde = agora; }
    t.n++;
    mapa.set(chave, t);
    return t.n <= max; // true = permitido
  };
}

module.exports = { VALIDADE_MIN, BCRYPT_CUSTO, novoVerificador, hashVerificador, lerToken, confere, erroSenha, limitador };
