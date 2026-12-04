'use strict';
/**
 * Portal de compras próprio feito na plataforma Licitar Digital ("white label"), tipo 'licitar'.
 *
 * Primeiro caso: a Cemig (estatal de MG, Lei 13.303 e regulamento próprio, o RILC). Ela não publica no PNCP
 * (conferido na base em dez/2026: nenhum registro da Cemig, Cemig D ou Cemig GT), e as licitações dela ficam
 * no "Portal de Compras - Cemig" (app2-compras.cemig.com.br), que é o sistema da Licitar Digital com a marca
 * da Cemig. O registro "Licitar Digital" do tipo 'plataforma' não pega esses processos, porque eles não passam
 * pelo PNCP.
 *
 * A página de pesquisa é pública e usa uma API JSON pública:
 *   POST {api}/auction-notice/doSearchAuctionNotice
 *   { "filter": { "biddingStageId": 8, "isMarketplace": 0 }, "offset": 0 }   → { data: [...], meta: { count, limit: 20 } }
 * Etapas (biddingStageId): 8 publicado (recebendo propostas), 9 disputa, 10 decisão, 11 contrato.
 * Página do processo: {site}/pesquisa/{id}. Edital: o ZIP de "auctionFile" em {arquivos}/{auctionFile}.
 *
 * Coleta: todos os processos recebendo propostas (etapa 8) e as primeiras páginas da lista geral (as
 * mudanças recentes de etapa). Tempo limite por coleta, para a fonte com problema não segurar as outras.
 *
 * config: {
 *   "api": "https://api-manager-compras.cemig.com.br",
 *   "site": "https://app2-compras.cemig.com.br",
 *   "arquivos": "https://arquivos-compras.cemig.com.br",
 *   "plataforma": "cemig",                 (campo "platform" dos processos; o que vier de outra é descartado)
 *   "uf": "MG", "municipio": "Belo Horizonte", "codigo_ibge": "3106200", "esfera": "Estadual",
 *   "cnpjs": { "Cemig Distribuição S/A": "06981180000116" },   (CNPJ por unidade, quando se sabe)
 *   "paginas_abertas": 15, "paginas_recentes": 3,
 *   "filtro": { "state": "MG" },           (opcional: somado às buscas sem "orgaos"/"buscas"; "state" = UF do órgão)
 *   "orgaos": ["gasmig", "codemge"],       (opcional: só guarda processos cujo órgão/unidade contém um destes nomes)
 *   "buscas": ["gasmig"], "paginas_busca": 3   (opcional: termos da busca; sem isso, usa "orgaos")
 * }
 *
 * Plataforma geral da Licitar Digital (app2.licitardigital.com.br): a maioria dos clientes são prefeituras que já
 * publicam no PNCP (vêm pela fonte "Licitar Digital" do tipo 'plataforma'). Por isso a fonte de lá usa "orgaos":
 * só as estatais que ficam fora do PNCP (Gasmig e Codemge, dez/2026), sem duplicar o resto.
 */
const { getText } = require('./http');
const { urlSegura } = require('./url-segura');
const { detectarModalidade, stripHtml } = require('./text');

const TEMPO_MAX_MS = 4 * 60_000;
const TIMEOUT_MS = 60_000; // a busca por nome na plataforma geral às vezes leva 20-30 s
const POR_PAGINA = 20;
const ETAPAS = { 8: 'Recebendo propostas', 9: 'Em disputa', 10: 'Em julgamento', 11: 'Em contratação' };
const TIPOS_PROCESSO = { E: 'Pregão Eletrônico', C: 'Concorrência', D: 'Dispensa', L: 'Leilão', R: 'Licitação (regulamento próprio)' };

const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const semBarra = (u) => String(u || '').replace(/\/+$/, '');
const data = (v) => { if (!v) return null; const d = new Date(v); return isNaN(d) ? null : d; };

function situacao(it) {
  if (it.auctionCanceled || it.typeCancel) {
    const t = sem(it.typeCancel);
    if (/revog|revok/.test(t)) return 'Revogada';
    if (/anul/.test(t)) return 'Anulada';
    if (/suspen/.test(t)) return 'Suspensa';
    if (/fail|desert|fracass/.test(t)) return 'Fracassada/Deserta';
    return 'Cancelada';
  }
  if (it.auctionFinished) return 'Encerrada';
  return ETAPAS[it.biddingStageId] || 'Publicada';
}

function cnpjDaUnidade(cfg, nome) {
  const mapa = cfg.cnpjs || {};
  const alvo = sem(nome);
  for (const [k, v] of Object.entries(mapa)) if (sem(k) === alvo) return String(v).replace(/\D/g, '') || null;
  return null;
}

function normalizar(it, fonte) {
  const cfg = fonte.config || {};
  const objeto = stripHtml(String(it.simpleDescription || '')).trim();
  if (!it.id || !objeto) return null;
  const tipo = TIPOS_PROCESSO[it.auctionType] || null;
  const mod = detectarModalidade(`${tipo || ''} ${objeto}`);
  const unidade = it.organizationUnitName || null;
  const site = semBarra(cfg.site);
  const link = site ? `${site}/pesquisa/${it.id}` : null;
  const edital = it.auctionFile && cfg.arquivos ? `${semBarra(cfg.arquivos)}/${encodeURIComponent(it.auctionFile)}` : null;
  return {
    chave: `${fonte.slug}:${it.id}`,
    numero: it.auctionNumber || it.accreditationNumber || it.unenforceableNumber || null,
    processo: it.accreditationNumber || it.auctionNumber || null,
    objeto: objeto.slice(0, 4000),
    modalidade_id: mod.modalidade_id,
    modalidade: tipo || mod.modalidade || null,
    modo_disputa: ({ 1: 'Aberto', 2: 'Aberto e fechado', 3: 'Fechado e aberto', 4: 'Fechado' })[it.methodDispute] || null,
    situacao: situacao(it),
    orgao_cnpj: cnpjDaUnidade(cfg, unidade) || cnpjDaUnidade(cfg, it.organizationName),
    orgao_nome: it.organizationName || fonte.nome,
    unidade_nome: unidade,
    esfera: cfg.esfera || null,
    uf: cfg.uf || null,
    municipio: cfg.municipio || null,
    codigo_ibge: cfg.codigo_ibge || null,
    data_publicacao: data(it.auctionStartDate) || data(it.dateTimeInsert) || new Date(),
    data_abertura: data(it.startDateTimeDispute) || data(it.auctionStartDate),
    data_encerramento: data(it.auctionEndDate) || data(it.startDateTimeDispute),
    link,
    link_origem: link,
    plataforma: cfg.nome_plataforma || fonte.nome,
    // _edital: endereço do ZIP do edital, usado por src/fontes-documentos.js (a página do processo é um app
    // JavaScript, sem os links no HTML).
    // _api e _site: para listar os documentos do processo depois (documentos(), abaixo).
    raw: { ...it, _origem: 'licitar', _edital: edital, _api: semBarra(cfg.api) || null, _site: site || null },
  };
}

/** Corpo da busca. */
function corpo(filtro, offset, cfg = {}) {
  return JSON.stringify({ filter: { isMarketplace: 0, ...(cfg.filtro || {}), ...filtro }, offset });
}

/** Cabeçalhos: a API identifica o portal pela origem (getPlatformByOrigin), então mandamos a do site. */
function cabecalhos(cfg) {
  const site = semBarra(cfg.site);
  return { 'Content-Type': 'application/json', ...(site ? { Origin: site, Referer: `${site}/pesquisa` } : {}) };
}

// Ritmo: a plataforma geral da Licitar Digital fica atrás do Cloudflare, que responde 403 "Just a moment..." quando
// recebe muitos pedidos seguidos (04/12/2026: a coleta da Gasmig/Codemge caía com 403, enquanto um pedido avulso
// respondia normal). Um pedido por vez, com intervalo mínimo por API; no 403 do Cloudflare espera e tenta uma vez.
const ULTIMO = new Map();
const INTERVALO_MS = Number(process.env.LICITAR_INTERVALO_MS ?? 1500);
const ESPERA_403_MS = Number(process.env.LICITAR_ESPERA_403_MS ?? 20_000);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ehCloudflare = (e) => /HTTP 403/.test(String(e && e.message)) && /just a moment|cloudflare|cf-/i.test(String(e && e.message));

async function comRitmo(cfg, fn, { espera = ESPERA_403_MS } = {}) {
  const chave = semBarra(cfg.api);
  const intervalo = Number(cfg.intervalo_ms ?? INTERVALO_MS);
  for (let tentativa = 0; ; tentativa++) {
    const falta = (ULTIMO.get(chave) || 0) + intervalo - Date.now();
    if (falta > 0) await dormir(falta);
    ULTIMO.set(chave, Date.now());
    try {
      return await fn();
    } catch (e) {
      if (tentativa === 0 && ehCloudflare(e)) {
        await dormir(espera);
        // Segunda tentativa pela saída no Brasil, se houver: em 04/12/2026 a coleta (processo separado) levava 403
        // do Cloudflare nas duas tentativas, enquanto o mesmo pedido pela VPN respondia normal.
        const br = require('./proxy-br');
        if (br.disponivel()) {
          try { return await br.comFonte({ config: { proxy_br: true } }, fn); } catch (e2) {
            e2.message = `${e2.message} (tentou também pela saída no Brasil)`;
            throw e2;
          }
        }
        continue;
      }
      throw e;
    }
  }
}

async function buscar(cfg, filtro, offset, { retries = 1 } = {}) {
  const url = `${semBarra(cfg.api)}/auction-notice/doSearchAuctionNotice`;
  await urlSegura(url);
  const txt = await comRitmo(cfg, () => getText(url, { method: 'POST', body: corpo(filtro, offset, cfg), headers: cabecalhos(cfg), accept: 'application/json', timeoutMs: TIMEOUT_MS, retries }));
  let j;
  try { j = JSON.parse(txt || 'null'); } catch { throw new Error(`a busca do portal não respondeu JSON (formato mudou?): ${String(txt).slice(0, 120)}`); }
  if (!j || !Array.isArray(j.data)) throw new Error(`a busca do portal mudou o formato (sem "data"): ${String(txt).slice(0, 120)}`);
  return { lista: j.data, total: Number(j.meta && j.meta.count) || 0 };
}

function validar(cfg) {
  if (!cfg || !/^https:\/\//i.test(cfg.api || '')) return 'informe "api" (https://api-manager-...)';
  if (!/^https:\/\//i.test(cfg.site || '')) return 'informe "site" (https://..., a página de pesquisa fica em /pesquisa)';
  return null;
}

async function* fetchAll({ fonte, testar = false, log = console.log }) {
  const cfg = fonte.config || {};
  const erro = validar(cfg);
  if (erro) throw new Error(`configuração inválida: ${erro}`);
  const ate = Date.now() + TEMPO_MAX_MS;
  const vistos = new Set();
  let recebidos = 0;
  let outraPlataforma = 0;
  let lidos = 0;
  const orgaos = (Array.isArray(cfg.orgaos) ? cfg.orgaos : []).map(sem).filter(Boolean);
  const doOrgao = (it) => !orgaos.length || orgaos.some((o) => sem(`${it.organizationName || ''} | ${it.organizationUnitName || ''}`).includes(o));
  // Com lista de órgãos (plataforma geral, milhares de processos de prefeituras): busca pelo nome de cada órgão
  // (o campo "search" da API acha pelo nome do órgão; dez/2026: Gasmig 445 processos, Codemge 72) e lê as
  // primeiras páginas, que são as mais recentes. Sem lista: todos os abertos + as mudanças recentes.
  const termos = [...new Set((Array.isArray(cfg.buscas) && cfg.buscas.length ? cfg.buscas : cfg.orgaos || []).map((x) => String(x).trim()).filter(Boolean))];
  const passos = termos.length
    ? termos.map((t) => ({ nome: `busca "${t}"`, filtro: { search: t }, semFiltroFixo: true, paginas: testar ? 1 : Number(cfg.paginas_busca) || 3 }))
    : [
      { nome: 'recebendo propostas', filtro: { biddingStageId: 8 }, paginas: testar ? 1 : Number(cfg.paginas_abertas) || 15 },
      { nome: 'mais recentes', filtro: {}, paginas: testar ? 0 : Number(cfg.paginas_recentes) || 3 },
    ];
  for (const passo of passos) {
    for (let p = 0; p < passo.paginas; p++) {
      if (Date.now() > ate) { log(`  [${fonte.slug}] tempo limite da coleta atingido (${passo.nome}, página ${p + 1})`); break; }
      let resp;
      try {
        resp = await buscar(passo.semFiltroFixo ? { ...cfg, filtro: {} } : cfg, passo.filtro, p * POR_PAGINA);
      } catch (e) {
        // Já trouxe processos nesta coleta: guarda o que veio e segue (a próxima coleta completa). Sem nada, é erro.
        if (!recebidos) throw e;
        log(`  [${fonte.slug}] ${passo.nome}, página ${p + 1}: ${String(e.message).slice(0, 120)} (seguindo com o que já veio)`);
        break;
      }
      const { lista, total } = resp;
      const itens = [];
      lidos += lista.length;
      for (const it of lista) {
        if (cfg.plataforma && it.platform && it.platform !== cfg.plataforma) { outraPlataforma++; continue; }
        if (!doOrgao(it)) continue;
        if (vistos.has(it.id)) continue;
        vistos.add(it.id);
        const n = normalizar(it, fonte);
        if (!n) continue;
        // Detalhe do processo: segmentos de fornecimento e regra. A lista só traz o objeto resumido
        // (ex.: "Plataforma de Comercialização Varejista de Baixa Tensão"), sem nada que diga que é de TI;
        // os segmentos ("INF- SOFTWARE", "INF- DESENVOLVIMENTO SISTEMA DE INFORMÁTICA") vão para a
        // informação complementar, que a nota de aderência e a busca leem.
        if (!testar) n.informacao_complementar = await complemento(cfg, it.id);
        itens.push(n);
      }
      if (itens.length) { recebidos += itens.length; yield itens; }
      if (lista.length < POR_PAGINA || (p + 1) * POR_PAGINA >= total) break;
    }
  }
  if (!recebidos && outraPlataforma) {
    throw new Error(`a API devolveu só processos de outra plataforma (${outraPlataforma}); o portal pode ter mudado o endereço da API`);
  }
  log(orgaos.length
    ? `  [${fonte.slug}] plataforma respondeu: ${lidos} processos lidos, ${recebidos} de ${cfg.orgaos.join(', ')}${recebidos ? '' : ' (nenhum aberto agora nas páginas lidas)'}`
    : `  [${fonte.slug}] portal: ${recebidos} processos`);
}

// Detalhe por processo, guardado na memória (muda pouco): uma chamada por processo novo, não por coleta.
const DETALHES = new Map();
const DETALHE_MAX = 5000;
const DETALHE_VALIDADE_MS = 24 * 3600_000;

/** Texto da informação complementar a partir do detalhe do processo (getAuctionNoticeById). */
function textoComplemento(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const segs = [...new Set((Array.isArray(d.segments) ? d.segments : []).map((x) => x && String(x.categoryName || '').replace(/^\s*[A-Z]{2,4}\s*-\s*/, '').trim()).filter(Boolean))];
  const partes = [];
  if (segs.length) partes.push(`Segmentos de fornecimento: ${segs.join('; ')}.`);
  if (d.rule && d.rule.description) partes.push(`${String(d.rule.description).trim()}.`);
  if (d.legalSupport && d.legalSupport.description) partes.push(`Amparo legal: ${String(d.legalSupport.description).trim()}.`);
  return partes.length ? partes.join(' ').slice(0, 2000) : null;
}

async function complemento(cfg, id, { postJson = postarJson } = {}) {
  const chave = `${semBarra(cfg.api)}#${id}`;
  const c = DETALHES.get(chave);
  if (c && Date.now() - c.em < DETALHE_VALIDADE_MS) return c.texto;
  let texto = null;
  try {
    const chamar = () => postJson(`${semBarra(cfg.api)}/auction-notice/getAuctionNoticeById`, { auctionId: Number(id) }, cabecalhos(cfg));
    const j = await (postJson === postarJson ? comRitmo(cfg, chamar) : chamar());
    texto = textoComplemento(j && j.data);
  } catch {
    return c ? c.texto : null; // detalhe fora do ar: grava o processo sem ele (a próxima coleta tenta de novo)
  }
  if (DETALHES.size >= DETALHE_MAX) DETALHES.delete(DETALHES.keys().next().value);
  DETALHES.set(chave, { texto, em: Date.now() });
  return texto;
}

/**
 * Documentos do processo para src/fontes-documentos.js. A página do processo é um app JavaScript, então os
 * arquivos vêm da API pública que ela mesma usa:
 *   POST {api}/documents/generated/listPublicGeneratedDocuments  { "params": { "auctionId": id } }
 *     → { data: [{ fileDescription: "Edital / Projeto básico", url, type }] }   (na plataforma geral, PDFs no S3)
 *   POST {api}/auction-notice-files/listAuctionNoticeFiles  { "auctionNoticeId": id }   → anexos avulsos
 * Se a API falhar, usa o ZIP de "auctionFile" (portais com "arquivos" na configuração, como o da Cemig).
 */
async function documentos(l, { postJson = postarJson } = {}) {
  const raw = (l && l.raw) || {};
  if (raw._origem !== 'licitar') return [];
  const lista = [];
  const vistos = new Set();
  const add = (titulo, url) => {
    if (!url || !/^https?:\/\//i.test(url) || vistos.has(url)) return;
    vistos.add(url);
    lista.push({ titulo: String(titulo || 'Documento').slice(0, 300), tipoInformado: titulo || null, tipoId: null, url, seq: lista.length + 1 });
  };
  if (raw._api && raw.id) {
    const cfg = { site: raw._site };
    const chamadas = [
      ['/documents/generated/listPublicGeneratedDocuments', { params: { auctionId: Number(raw.id) } }],
      ['/auction-notice-files/listAuctionNoticeFiles', { auctionNoticeId: Number(raw.id) }],
    ];
    for (const [caminho, corpoDoc] of chamadas) {
      try {
        const j = await postJson(`${raw._api}${caminho}`, corpoDoc, cabecalhos(cfg));
        for (const d of (j && Array.isArray(j.data) ? j.data : [])) {
          add(d.fileDescription || d.description || d.descriptionFile || d.name || d.originalName, d.url || d.urlFile || d.fileUrl || d.link);
        }
      } catch { /* usa o que tiver (ZIP do edital) */ }
    }
  }
  if (raw._edital) add('Edital / Projeto básico e anexos (ZIP)', raw._edital);
  return lista;
}

async function postarJson(url, corpoDoc, headers) {
  await urlSegura(url);
  const txt = await getText(url, { method: 'POST', body: JSON.stringify(corpoDoc), headers, accept: 'application/json', timeoutMs: TIMEOUT_MS, retries: 1 });
  return JSON.parse(txt || 'null');
}

/** Sondagem (src/sondagem.js): uma busca pequena na API. */
function alvoSondagem(fonte) {
  const cfg = fonte.config || {};
  if (validar(cfg)) return [];
  return [{
    componente: 'api', nome: 'Busca do portal', url: `${semBarra(cfg.api)}/auction-notice/doSearchAuctionNotice`,
    metodo: 'POST', corpo: corpo({ biddingStageId: 8 }, 0, cfg), cabecalhos: cabecalhos(cfg),
  }];
}

module.exports = { comRitmo, textoComplemento, complemento, tipo: 'licitar', nome: 'Portal de compras próprio (Licitar Digital)', fetchAll, normalizar, documentos, alvoSondagem, validar, situacao };
