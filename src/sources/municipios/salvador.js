'use strict';
/**
 * Diário Oficial do Município de Salvador (https://dom.salvador.ba.gov.br). Site em Laravel/Inertia, conferido
 * em 02/12/2026: a página /diario?data=AAAA-MM-DD traz no atributo data-page (JSON) a lista "publicacoes" do dia
 * ({ id, titulo, tipo_ato, secao_dom, secretaria_exibicao, numero_edicao, ... }), e /diario/<id> traz o texto
 * do ato em "conteudoHtml". Lemos só a seção de licitações e os tipos aviso/edital/convocação.
 */
const http = require('../http');
const { addDays, sleep } = http;
const { textoDoHtml } = require('./belo-horizonte');

const SITE = 'https://dom.salvador.ba.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function propsDaPagina(html) {
  const m = String(html || '').match(/data-page=(["'])([\s\S]*?)\1/);
  if (!m) throw new Error('a página do DOM de Salvador veio sem os dados (data-page)');
  const json = m[2].replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return JSON.parse(json).props || {};
}

const eLicitacao = (p) => p.secao_dom === 'licitacoes' || /^(aviso|edital|convocacao)$/.test(p.tipo_ato || '');

async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const site = cfg.site || SITE;
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const props = propsDaPagina(await http.getText(`${site}/diario?data=${d}`, { timeoutMs: 60000 }));
    const lista = (props.publicacoes || []).filter((p) => String(p.data_publicacao || '').startsWith(d) && eLicitacao(p));
    const lote = [];
    let falhas = 0;
    for (const p of lista) {
      try {
        const det = propsDaPagina(await http.getText(`${site}/diario/${p.id}`, { timeoutMs: 60000, retries: 2 }));
        lote.push({
          id: `ssa-${p.id}`,
          title: p.titulo,
          excerpt: textoDoHtml(det.conteudoHtml).slice(0, 4000),
          date: `${d}T12:00:00-03:00`,
          orgao: p.secretaria_exibicao,
          ato: p.id,
        });
      } catch (e) {
        falhas++;
      }
      await sleep(200);
    }
    log(`  ${d}: ${(props.publicacoes || []).length} atos no dia, ${lote.length} de licitação${falhas ? `, ${falhas} falharam` : ''}`);
    if (lista.length && !lote.length && falhas) throw new Error(`nenhum ato do DOM de Salvador pôde ser lido (${falhas} falha(s))`);
    if (lote.length) yield lote;
  }
}

module.exports = {
  uf: 'BA',
  municipio: 'Salvador',
  esfera: 'Municipal',
  nome: 'Diário Oficial do Município de Salvador',
  site: SITE,
  publicacoes,
  propsDaPagina,
  link: (it, cfg = {}) => (it.ato ? `${cfg.site || SITE}/diario/${it.ato}` : null),
  orgaos: (it) => ({ orgao: it.orgao || 'Prefeitura de Salvador', unidade: null }),
};
