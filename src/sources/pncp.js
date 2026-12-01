'use strict';
/**
 * Fonte: PNCP - Portal Nacional de Contratações Públicas (https://pncp.gov.br)
 * API pública de consulta: https://pncp.gov.br/api/consulta/swagger-ui/index.html
 *
 * O PNCP é obrigatório pela Lei 14.133/2021 para União, estados, DF e municípios,
 * então cobre também a maioria das licitações estaduais e municipais.
 */
const { getJson, sleep, ymd, addDays, toDate, toNum, pick } = require('./http');
const { MODALIDADES } = require('./modalidades');

const BASE = 'https://pncp.gov.br/api/consulta/v1';
const PAGE_SIZE = 50;

function normalize(it) {
  const cnpj = pick(it, 'orgaoEntidade.cnpj');
  const ano = pick(it, 'anoCompra');
  const seq = pick(it, 'sequencialCompra');
  const ncp = pick(it, 'numeroControlePNCP');
  const modId = toNum(pick(it, 'modalidadeId'));
  return {
    chave: ncp || `pncp:${cnpj}-${ano}-${seq}`,
    fonte: 'pncp',
    numero_controle_pncp: ncp,
    numero: [pick(it, 'numeroCompra'), ano].filter(Boolean).join('/') || null,
    processo: pick(it, 'processo'),
    objeto: pick(it, 'objetoCompra'),
    informacao_complementar: pick(it, 'informacaoComplementar'),
    modalidade_id: modId,
    modalidade: pick(it, 'modalidadeNome') || MODALIDADES[modId] || null,
    modo_disputa: pick(it, 'modoDisputaNome'),
    situacao: pick(it, 'situacaoCompraNome'),
    srp: typeof it.srp === 'boolean' ? it.srp : null,
    orgao_cnpj: cnpj,
    orgao_nome: pick(it, 'orgaoEntidade.razaoSocial'),
    esfera: ({ F: 'Federal', E: 'Estadual', M: 'Municipal', D: 'Distrital' })[pick(it, 'orgaoEntidade.esferaId')] || null,
    unidade_nome: pick(it, 'unidadeOrgao.nomeUnidade'),
    uf: pick(it, 'unidadeOrgao.ufSigla'),
    municipio: pick(it, 'unidadeOrgao.municipioNome'),
    codigo_ibge: pick(it, 'unidadeOrgao.codigoIbge'),
    valor_estimado: toNum(pick(it, 'valorTotalEstimado')),
    data_publicacao: toDate(pick(it, 'dataPublicacaoPncp', 'dataInclusao')),
    data_abertura: toDate(pick(it, 'dataAberturaProposta')),
    data_encerramento: toDate(pick(it, 'dataEncerramentoProposta')),
    link: cnpj && ano && seq ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}` : null,
    link_origem: pick(it, 'linkSistemaOrigem'),
    raw: it,
  };
}

// O PNCP às vezes leva mais de um minuto por página (dez/2026: 20 a 80 s). Limite folgado por página,
// e uma página que não vem é pulada em vez de derrubar a coleta inteira.
const TIMEOUT_MS = 150_000;
const RETRIES = 2;
const FALHAS_SEGUIDAS = 3; // desiste da consulta depois de 3 páginas seguidas sem resposta

async function* paginate(path, params, maxPages, log, estado, getPagina = getJson) {
  let total = maxPages;
  let seguidas = 0;
  let soube = false; // já sabe o total de páginas
  for (let pagina = 1; pagina <= Math.min(maxPages, total); pagina++) {
    const qs = new URLSearchParams({ ...params, pagina: String(pagina), tamanhoPagina: String(PAGE_SIZE) });
    let data;
    try {
      data = await getPagina(`${BASE}${path}?${qs}`, { timeoutMs: TIMEOUT_MS, retries: RETRIES });
      seguidas = 0;
    } catch (e) {
      estado.falhas++;
      estado.ultimoErro = e;
      log(`  [pncp] ${path} página ${pagina} falhou: ${e.message}`);
      if (++seguidas >= FALHAS_SEGUIDAS) {
        log(`  [pncp] ${path}: ${seguidas} páginas seguidas falharam; seguindo para a próxima consulta`);
        return;
      }
      continue;
    }
    const items = (data && data.data) || [];
    if (!items.length) return;
    estado.itens += items.length;
    yield items.map(normalize);
    if (!soube) {
      soube = true;
      total = data.totalPaginas || 0;
      log(`  ${path} ${JSON.stringify(params)}: ${data.totalRegistros ?? '?'} registros, ${total} páginas`);
    }
    if (pagina >= total) return;
    await sleep(250);
  }
}

/**
 * Coleta:
 *  1) Contratações com recebimento de propostas em aberto (/contratacoes/proposta);
 *  2) Publicações dos últimos N dias, por modalidade (/contratacoes/publicacao).
 * Falhas de páginas ou modalidades ficam no log (aviso parcial); a coleta só termina em erro
 * se o PNCP não devolveu nada.
 */
async function* fetchAll({ daysBack = 3, maxPages = 100, log = console.log, getPagina } = {}) {
  const hoje = new Date();
  const estado = { itens: 0, falhas: 0, ultimoErro: null };

  yield* paginate('/contratacoes/proposta', { dataFinal: ymd(addDays(hoje, 60)) }, maxPages, log, estado, getPagina);

  for (const mod of Object.keys(MODALIDADES)) {
    yield* paginate(
      '/contratacoes/publicacao',
      { dataInicial: ymd(addDays(hoje, -daysBack)), dataFinal: ymd(hoje), codigoModalidadeContratacao: mod },
      maxPages,
      log,
      estado,
      getPagina,
    );
  }

  if (!estado.itens && estado.falhas) throw estado.ultimoErro;
}

module.exports = { tipo: 'pncp', nome: 'PNCP', fetchAll, normalize };
