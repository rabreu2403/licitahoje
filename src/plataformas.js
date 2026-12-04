'use strict';
/**
 * Plataforma onde a licitação é divulgada e disputada (Compras.gov.br, BEC/SP, BLL, Licitações-e...).
 * Todo edital informa a plataforma; aqui ela é identificada pelo texto do aviso (DOU, diários estaduais
 * e municipais), pelo link do sistema de origem (PNCP) ou pelo nome do sistema que publicou no PNCP.
 */
const { sem } = require('./sources/text');

// Da mais específica para a mais genérica: a primeira que casar vence.
const PLATAFORMAS = [
  { nome: 'BEC/SP', re: /bec\.sp\.gov\.br|bolsa eletronica de compras|\bbec\s*\/\s*sp\b|\bbec-sp\b|sistema bec\b|\bna bec\b|oferta de compra/ },
  { nome: 'e-Negócios Cidade de SP', re: /e-?negocioscidadesp|e-?negocios cidade/ },
  { nome: 'BLL Compras', re: /bll\.org\.br|bllcompras|bll compras|bolsa de licitacoes e leiloes|\bbll\b/ },
  { nome: 'Licitações-e (Banco do Brasil)', re: /licitacoes-e|licitacoes e do banco do brasil/ },
  // Portal próprio da Cemig (Licitar Digital com a marca da Cemig): antes de 'Licitar Digital', que é mais genérica.
  { nome: 'Portal de Compras da Cemig', re: /compras\.cemig\.com\.br|portal de compras (da |- )?cemig/ },
  { nome: 'Licitar Digital', re: /licitardigital|licitar digital/ },
  { nome: 'BNC', re: /bnc\.org\.br|bolsa nacional de compras/ },
  { nome: 'Portal de Compras Públicas', re: /portaldecompraspublicas|portal de compras publicas/ },
  { nome: 'BBMNET', re: /bbmnet/ },
  { nome: 'Licitanet', re: /licitanet/ },
  { nome: 'ComprasBR', re: /comprasbr/ },
  { nome: 'Petronect', re: /petronect/ },
  { nome: 'Rede Empresas', re: /redeempresas|rede empresas/ },
  { nome: 'Canal do Fornecedor Sebrae', re: /scf3\.sebrae|canal do fornecedor sebrae/ },
  // Portal próprio da Caixa (estatal, Lei 13.303): os pregões dela não vão para o Compras.gov.br nem para o PNCP.
  { nome: 'Licitações CAIXA', re: /licitacoes\.caixa\.gov\.br|licitacoes caixa\b/ },
  { nome: 'Compras.gov.br', re: /compras\.gov\.br|comprasnet|gov\.br\/compras|comprasgovernamentais|sistema de compras do governo federal|\bsiasg\b|\buasg\b/ },
];

const NOMES = PLATAFORMAS.map((p) => p.nome);

function porTexto(texto) {
  const t = sem(texto);
  if (!t) return null;
  const p = PLATAFORMAS.find((x) => x.re.test(t));
  return p ? p.nome : null;
}

/** Identifica a plataforma de uma licitação (objeto normalizado ou linha do banco). */
function detectar(l) {
  if (!l) return null;
  const raw = l.raw && typeof l.raw === 'object' ? l.raw : {};
  return porTexto(l.link_origem)
    || porTexto(raw.usuarioNome)
    || porTexto([l.objeto, l.informacao_complementar, raw.excerpt, raw.content].filter(Boolean).join(' '))
    || ((l.fontes || []).includes('comprasgov') ? 'Compras.gov.br' : null);
}

module.exports = { PLATAFORMAS, NOMES, porTexto, detectar };
