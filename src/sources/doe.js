'use strict';
/**
 * Conector: Diários Oficiais dos Estados (licitações de secretarias, autarquias e empresas estaduais).
 * Cada estado tem seu próprio jeito de publicar; o adaptador de cada um fica em ./estados/<uf>.js
 * e exporta { uf, nome, site, buscar({ termo, de, ate, pagina, cfg }), link(item, cfg), orgaos(item) }.
 * Para incluir um novo estado: crie ./estados/<uf>.js, registre em ESTADOS abaixo e cadastre a fonte
 * na tela "Fontes" com o tipo "Diário Oficial do Estado" e config { "uf": "<UF>" }.
 *
 * config: {
 *   "uf": "SP",                                       (obrigatório: qual diário estadual)
 *   "termos": ["aviso de licitação", "pregão eletrônico"]  (opcional: o que buscar no diário)
 * }
 */
const { sleep, addDays, pick, toDate } = require('./http');
const { stripHtml, detectarModalidade, detectarValor, dataBr, hash, sem } = require('./text');

const ESTADOS = {
  SP: require('./estados/sp'),
};

const TERMOS_PADRAO = ['aviso de licitação', 'pregão eletrônico', 'concorrência', 'dispensa de licitação', 'chamamento público'];

// Só entram publicações que de fato anunciam uma contratação (a busca do diário também traz
// homologações, extratos de contrato, nomeações etc. que citam as mesmas palavras).
const SINAIS = [/aviso de (licitacao|abertura|pregao|dispensa|chamamento|concorrencia)/, /pregao (eletronico|presencial)/,
  /concorrencia/, /dispensa (de licitacao|eletronica)/, /chamamento publico/, /edital/, /credenciamento/, /leilao/,
  /convite/, /tomada de precos/, /licitacao/];
const DESCARTE = /(homologacao|adjudicacao|extrato (de|do) contrato|termo aditivo|resultado (final|de julgamento)|ratificacao|revogacao|anulacao|nomeacao|exoneracao)/;

function anunciaLicitacao(titulo, texto) {
  const t = sem(titulo);
  const tudo = sem(`${titulo} ${texto}`);
  if (DESCARTE.test(t) && !/aviso de licitacao|abertura/.test(t)) return false;
  return SINAIS.some((re) => re.test(tudo));
}

function dataItem(v) {
  if (!v) return null;
  return /^\d{2}\/\d{2}\/\d{4}/.test(String(v)) ? dataBr(v) : toDate(v);
}

function normalize(it, fonte, estado) {
  const cfg = fonte.config || {};
  const titulo = stripHtml(pick(it, 'title', 'titulo') || '');
  const resumo = stripHtml(pick(it, 'excerpt', 'content', 'abstract', 'resumo') || '');
  const texto = `${titulo} ${resumo}`;
  const { orgao, unidade } = estado.orgaos(it);
  const link = estado.link(it, cfg);
  const id = pick(it, 'id', 'slug') || hash(link || texto);
  return {
    chave: `${fonte.slug}:${id}`,
    numero: (titulo.match(/n[ºo°.]\s*([\d./-]+)/i) || resumo.match(/n[ºo°.]\s*([\d./-]+)/i) || [])[1] || null,
    objeto: resumo ? `${titulo} — ${resumo}`.slice(0, 4000) : titulo,
    ...detectarModalidade(texto),
    situacao: `Publicado no Diário Oficial (${estado.uf})`,
    orgao_nome: orgao,
    unidade_nome: unidade,
    esfera: 'Estadual',
    uf: estado.uf,
    valor_estimado: detectarValor(resumo),
    data_publicacao: dataItem(pick(it, 'date', 'publicationDate', 'pubDate')) || new Date(),
    link,
    link_origem: link,
    raw: it,
  };
}

async function* fetchAll({ fonte, daysBack = 3, maxPages = 20, log = console.log }) {
  const cfg = fonte.config || {};
  const uf = String(cfg.uf || '').toUpperCase();
  const estado = ESTADOS[uf];
  if (!estado) throw new Error(`config.uf "${cfg.uf || ''}" sem adaptador. Estados disponíveis: ${Object.keys(ESTADOS).join(', ')}`);
  const termos = cfg.termos && cfg.termos.length ? cfg.termos : TERMOS_PADRAO;
  const ate = new Date();
  const de = addDays(ate, -daysBack);
  const vistos = new Set();
  for (const termo of termos) {
    let recebidos = 0;
    let aproveitados = 0;
    for (let pagina = 1; pagina <= maxPages; pagina++) {
      let r;
      try {
        r = await estado.buscar({ termo, de, ate, pagina, cfg });
      } catch (e) {
        log(`  [${fonte.slug}] "${termo}" falhou: ${e.message}`);
        break;
      }
      recebidos += r.itens.length;
      const lote = [];
      for (const it of r.itens) {
        const n = normalize(it, fonte, estado);
        if (vistos.has(n.chave)) continue;
        vistos.add(n.chave);
        if (!anunciaLicitacao(stripHtml(pick(it, 'title', 'titulo') || ''), n.objeto)) continue;
        lote.push(n);
      }
      aproveitados += lote.length;
      if (lote.length) yield lote;
      if (!r.temMais || !r.itens.length) break;
      await sleep(600);
    }
    log(`  [${fonte.slug}] "${termo}": ${recebidos} publicações, ${aproveitados} avisos de licitação`);
  }
}

module.exports = { tipo: 'doe', nome: 'Diário Oficial do Estado', ESTADOS, fetchAll, normalize, anunciaLicitacao };
