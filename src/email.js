'use strict';
/**
 * Envio de e-mail pela API da Resend (https://resend.com), sem dependências extras.
 * Configure nos Secrets do Replit:
 *   RESEND_API_KEY  chave da API (começa com "re_")
 *   EMAIL_FROM      remetente, ex.: "licitahoje <avisos@seudominio.com.br>" (domínio verificado na Resend)
 * Sem configuração, o e-mail não sai: fica registrado em emails_enviados como "nao_configurado"
 * e o conteúdo aparece no console (útil para testes).
 */
const db = require('./db');

const configurado = () => !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Layout simples e legível em qualquer cliente de e-mail.
function html({ titulo, paragrafos = [], botao = null, rodape = '' }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6fa;font-family:Arial,Helvetica,sans-serif;color:#1d2433">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:10px;border:1px solid #e2e6ee">
<tr><td style="background:#0f2240;color:#fff;padding:16px 24px;font-size:20px;font-weight:bold;border-radius:10px 10px 0 0">Licita<span style="color:#7fb3ff">OK</span></td></tr>
<tr><td style="padding:24px">
<h1 style="font-size:19px;margin:0 0 14px">${esc(titulo)}</h1>
${paragrafos.map((p) => `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${p}</p>`).join('\n')}
${botao ? `<p style="margin:22px 0"><a href="${esc(botao.href)}" style="background:#1556c0;color:#fff;text-decoration:none;padding:12px 20px;border-radius:7px;font-weight:bold;display:inline-block">${esc(botao.texto)}</a></p>
<p style="font-size:12px;color:#667085;margin:0">Se o botão não abrir, copie este endereço: ${esc(botao.href)}</p>` : ''}
${rodape ? `<p style="font-size:12px;color:#667085;margin:18px 0 0">${rodape}</p>` : ''}
</td></tr></table></td></tr></table></body></html>`;
}

async function registrar(para, assunto, tipo, status, erro = null) {
  try {
    await db.query('INSERT INTO emails_enviados (para, assunto, tipo, status, erro) VALUES ($1, $2, $3, $4, $5)',
      [para, assunto, tipo, status, erro ? String(erro).slice(0, 500) : null]);
  } catch (e) { console.error('[email] não registrou:', e.message); }
}

/** Envia um e-mail. Retorna { ok, status }. Nunca lança erro (o fluxo do app não para por causa do e-mail). */
async function enviar({ para, assunto, html: corpo, texto, tipo = null }) {
  if (!configurado()) {
    console.log(`[email] (não configurado) para ${para}: ${assunto}\n${texto || ''}`);
    await registrar(para, assunto, tipo, 'nao_configurado');
    return { ok: false, status: 'nao_configurado' };
  }
  try {
    const r = await fetch(process.env.EMAIL_API_URL || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [para], subject: assunto, html: corpo, text: texto }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      const msg = `${r.status} ${(await r.text()).slice(0, 300)}`;
      console.error('[email] falha:', msg);
      await registrar(para, assunto, tipo, 'erro', msg);
      return { ok: false, status: 'erro', erro: msg };
    }
    await registrar(para, assunto, tipo, 'enviado');
    return { ok: true, status: 'enviado' };
  } catch (e) {
    console.error('[email] falha:', e.message);
    await registrar(para, assunto, tipo, 'erro', e.message);
    return { ok: false, status: 'erro', erro: e.message };
  }
}

module.exports = { enviar, html, esc, configurado };
