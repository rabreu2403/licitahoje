'use strict';
// Link público da licitação, para compartilhar no WhatsApp (equipe, sócios, parceiros, grupos).
// A página pública mostra só dados públicos do edital; nunca a nota, o perfil ou o fluxo da empresa.
const { resumo, moeda, dataHora } = require('./format');

function slug(s) {
  const base = String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (base.length <= 70) return base || 'licitacao';
  const corte = base.slice(0, 71);
  // Corta na última palavra inteira.
  return (corte.slice(0, corte.lastIndexOf('-')) || base.slice(0, 70)).replace(/-+$/, '');
}

const caminho = (l) => `/edital/${l.id}-${slug(l.objeto)}`;

// Endereço público do app (APP_URL, ou o domínio do Replit).
function appUrl() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const dom = (process.env.REPLIT_DOMAINS || process.env.REPLIT_DEV_DOMAIN || '').split(',')[0];
  return dom ? `https://${dom}` : `http://localhost:${require('./config').port}`;
}

const url = (l) => `${appUrl()}${caminho(l)}`;

// Texto pronto para o WhatsApp (o link no fim gera a prévia com título e descrição).
function textoWhatsapp(l) {
  const local = [l.municipio, l.uf].filter(Boolean).join('/');
  return [
    `📢 *Licitação:* ${resumo(l.objeto, 220)}`,
    [l.orgao_nome, local].filter(Boolean).join(' · '),
    l.valor_estimado ? `Valor estimado: ${moeda(l.valor_estimado)}` : null,
    l.data_encerramento ? `Propostas até ${dataHora(l.data_encerramento)}` : null,
    '',
    url(l),
  ].filter((x) => x !== null).join('\n');
}

const linkWhatsapp = (l) => `https://wa.me/?text=${encodeURIComponent(textoWhatsapp(l))}`;

module.exports = { appUrl, slug, caminho, url, textoWhatsapp, linkWhatsapp };
