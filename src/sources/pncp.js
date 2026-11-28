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

async function* paginate(path, params, maxPages, log) {
  for (let pagina = 1; pagina <= maxPages; pagina++) {
    const qs = new URLSearchParams({ ...params, pagina: String(pagina), tamanhoPagina: String(PAGE_SIZE) });
    const data = await getJson(`${BASE}${path}?${qs}`);
    const items = (data && data.data) || [];
    if (!items.length) return;
    yield items.map(normalize);
    const total = data.totalPaginas || 0;
    if (log && pagina === 1) log(`  ${path} ${JSON.stringify(params)}: ${data.totalRegistros ?? '?'} registros, ${total} páginas`);
    if (pagina >= total) return;
    await sleep(250);
  }
}

/**
 * Coleta:
 *  1) Contratações com recebimento de propostas em aberto (/contratacoes/proposta);
 *  2) Publicações dos últimos N dias, por modalidade (/contratacoes/publicacao).
 */
async function* fetchAll({ daysBack = 3, maxPages = 100, log = console.log } = {}) {
  const hoje = new Date();

  yield* paginate('/contratacoes/proposta', { dataFinal: ymd(addDays(hoje, 60)) }, maxPages, log);

  for (const mod of Object.keys(MODALIDADES)) {
    try {
      yield* paginate(
        '/contratacoes/publicacao',
        { dataInicial: ymd(addDays(hoje, -daysBack)), dataFinal: ymd(hoje), codigoModalidadeContratacao: mod },
        maxPages,
        log,
      );
    } catch (e) {
      log(`  [pncp] modalidade ${mod} falhou: ${e.message}`);
    }
  }
}

module.exports = { tipo: 'pncp', nome: 'PNCP', fetchAll, normalize };
