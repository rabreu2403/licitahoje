'use strict';
/**
 * Conector: Diário Oficial da União (Imprensa Nacional), Seção 3 (avisos de licitação e contratos).
 *
 * Caminho principal: INLABS (https://inlabs.in.gov.br), que publica a edição inteira do dia
 * como .zip de XMLs. Usado sempre que INLABS_EMAIL e INLABS_SENHA estiverem definidos.
 * O www.in.gov.br bloqueia acessos automáticos com um firewall, então a busca antiga
 * (abaixo, fetchBusca) só fica como alternativa para quando não houver credenciais.
 *
 * config: {
 *   "secao": "do3",
 *   "dias": 7,                                                    // quantos dias para trás (padrão: a semana)
 *   "tipos": ["aviso de licitação", "aviso de dispensa", ...],   // tipos de matéria aceitos (início do nome)
 *   "termos": ["pregão eletrônico", ...]                          // também aceita matérias cujo título tenha um termo
 * }
 */
const { getText, sleep, addDays, pick } = require('./http');
const { sem, stripHtml, detectarModalidade, detectarValor, dataBr, hash } = require('./text');
const { UFS } = require('./modalidades');
const inlabs = require('./inlabs');

const BASE = 'https://www.in.gov.br';
const pad = (n) => String(n).padStart(2, '0');
const dmy = (d) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;

function extrairResultados(html) {
  const m = html.match(/<script[^>]*id="_br_com_seatecnologia_in_buscadou_BuscaDouPortlet_params"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return [];
  try {
    const data = JSON.parse(m[1]);
    return data.jsonArray || [];
  } catch {
    return [];
  }
}

function normalize(it, slug) {
  const titulo = stripHtml(pick(it, 'title', 'titulo') || '');
  const conteudo = stripHtml(pick(it, 'content', 'abstract') || '');
  const orgao = (pick(it, 'hierarchyStr') || '').split('/').map((s) => s.trim()).filter(Boolean);
  const link = it.urlTitle ? `${BASE}/web/dou/-/${it.urlTitle}` : null;
  const texto = `${titulo} ${conteudo}`;
  return {
    chave: `${slug}:${it.urlTitle || hash(texto)}`,
    numero: (titulo.match(/n[ºo°.]\s*([\d./-]+)/i) || [])[1] || null,
    objeto: conteudo ? `${titulo} — ${conteudo}` : titulo,
    ...detectarModalidade(texto),
    situacao: 'Publicado no DOU',
    orgao_nome: orgao[0] || null,
    unidade_nome: orgao.length > 1 ? orgao[orgao.length - 1] : null,
    esfera: 'Federal',
    valor_estimado: detectarValor(conteudo),
    data_publicacao: dataBr(pick(it, 'pubDate')),
    link,
    link_origem: link,
    raw: it,
  };
}

async function* fetchBusca({ fonte, daysBack = 3, maxPages = 20, log = console.log }) {
  const cfg = fonte.config || {};
  const termos = cfg.termos && cfg.termos.length ? cfg.termos : ['aviso de licitação'];
  const hoje = new Date();
  for (const termo of termos) {
    const vistos = new Set();
    for (let page = 1; page <= Math.min(maxPages, 20); page++) {
      const qs = new URLSearchParams({
        q: `"${termo}"`,
        s: cfg.secao || 'do3',
        exactDate: 'personalizado',
        publishFrom: dmy(addDays(hoje, -daysBack)),
        publishTo: dmy(hoje),
        sortType: '0',
        delta: '75',
        currentPage: String(page),
      });
      let html;
      try {
        html = await getText(`${BASE}/consulta/-/buscar/dou?${qs}`);
      } catch (e) {
        log(`  [${fonte.slug}] "${termo}" falhou: ${e.message}`);
        break;
      }
      const itens = extrairResultados(html || '').filter((it) => !vistos.has(it.urlTitle));
      if (!itens.length) break;
      itens.forEach((it) => vistos.add(it.urlTitle));
      if (page === 1) log(`  [${fonte.slug}] "${termo}": coletando`);
      yield itens.map((it) => normalize(it, fonte.slug));
      if (itens.length < 75) break;
      await sleep(800);
    }
  }
}


// ---------------------------------------------------------------- INLABS

// Tipos de matéria (atributo artType) que interessam por padrão: avisos que abrem disputa.
const TIPOS_PADRAO = [
  'aviso de licitacao', 'aviso de dispensa', 'aviso de inexigibilidade', 'aviso de chamamento',
  'aviso de credenciamento', 'aviso de registro de precos', 'aviso de reabertura', 'aviso de alteracao',
  'aviso de adiamento', 'aviso de prorrogacao', 'edital de credenciamento', 'extrato de instrumento convocatorio',
];
// Avisos sem disputa aberta (resultado, revogação...), mesmo se começarem como os tipos acima.
const TIPOS_FORA = ['aviso de licitacao fracassada', 'aviso de licitacao deserta'];

const ESTADOS = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF',
  'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS',
  'minas gerais': 'MG', para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI',
  'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR',
  'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};
function ufDaCategoria(partes) {
  for (const p of partes) {
    const m = sem(p).match(/^(?:estado|governo do estado) d[eoa]s? (.+)$/);
    if (m && ESTADOS[m[1].trim()]) return ESTADOS[m[1].trim()];
  }
  const m = partes.join(' ').match(/\b([A-Z]{2})\s*$/);
  return m && UFS.includes(m[1]) ? m[1] : null;
}

function aceita(m, cfg) {
  const tipo = sem(m.tipo);
  if (TIPOS_FORA.some((t) => tipo.startsWith(t))) return false;
  const tipos = (cfg.tipos && cfg.tipos.length ? cfg.tipos : TIPOS_PADRAO).map(sem);
  if (tipos.some((t) => tipo.startsWith(t))) return true;
  // Matérias de tipo genérico ("Aviso", "Edital"...): aceita se o título citar um dos termos.
  if (!/^(aviso|edital|comunicado|)$/.test(tipo)) return false;
  const titulo = sem(`${m.identifica} ${m.titulo}`);
  return (cfg.termos || []).some((t) => titulo.includes(sem(t)));
}

// "OBJETO: Contratação de ... ." -> trecho do objeto, se o aviso tiver.
function extrairObjeto(texto) {
  const m = texto.match(/\bObjeto\s*:\s*(.{10,600}?)(?:\.\s+(?=[A-ZÀ-Ú][A-Za-zÀ-ú ]{2,40}:)|$)/i);
  return m ? m[1].trim() : null;
}

function normalizeInlabs(m, slug) {
  const texto = stripHtml(m.texto);
  const titulo = stripHtml(m.identifica || m.titulo) || m.tipo;
  const partes = m.categoria.split('/').map((s) => s.trim()).filter(Boolean);
  const raiz = sem(partes[0] || '');
  const municipal = /^prefeituras?$|^municipios?$/.test(raiz);
  const estadual = /^(estados|governos? (do )?estad)/.test(raiz) || (!municipal && /^estado d/.test(raiz));
  const outros = /^ineditoriais/.test(raiz); // associações, entidades privadas etc.
  const orgao = municipal || estadual || outros ? partes[partes.length - 1] : partes[0];
  const objeto = extrairObjeto(texto);
  const corpo = `${titulo} ${texto}`;
  const enderecos = (texto.match(/\b(?:https?:\/\/|www\.)[^\s<>"')]+/gi) || []).map((u) => u.replace(/[.,;:]+$/, ''));
  const externo = enderecos.find((u) => !/in\.gov\.br/i.test(u));
  return {
    chave: `${slug}:inlabs:${m.idMateria || m.id}`,
    numero: (corpo.match(/n[ºo°.]\s*([\d./-]+\d)/i) || [])[1] || null,
    objeto: objeto ? `${titulo} — ${objeto}` : `${titulo} — ${texto.slice(0, 600)}`,
    ...detectarModalidade(`${m.tipo} ${corpo}`),
    situacao: 'Publicado no DOU',
    orgao_nome: orgao || null,
    unidade_nome: !municipal && !estadual && !outros && partes.length > 1 ? partes[partes.length - 1] : null,
    esfera: municipal ? 'Municipal' : estadual ? 'Estadual' : outros ? null : 'Federal',
    uf: municipal || estadual ? ufDaCategoria(partes) : null,
    municipio: municipal ? (orgao.match(/^(?:prefeitura|c[aâ]mara)(?: municipal)? d[eoa]s? (.+)$/i) || [])[1] || null : null,
    valor_estimado: detectarValor(texto),
    data_publicacao: dataBr(m.data),
    link: m.pdfPage || null,
    link_origem: externo ? (/^https?:/i.test(externo) ? externo : `https://${externo}`) : m.pdfPage || null,
    raw: {
      origem: 'inlabs', id: m.id, idMateria: m.idMateria, secao: m.secao, tipo: m.tipo, categoria: m.categoria,
      data: m.data, pagina: m.pagina, edicao: m.edicao, pdfPage: m.pdfPage, identifica: titulo, texto: texto.slice(0, 20000),
    },
  };
}

const ymdTraco = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Edições de dias anteriores já lidas nesta execução do servidor (não mudam mais; o dia de hoje
// sempre é lido de novo, porque pode ganhar edição extra).
const lidos = new Set();

async function* fetchInlabs({ fonte, daysBack = 3, log = console.log, sessao, testar = false }) {
  const cfg = fonte.config || {};
  const secao = String(cfg.secao || 'do3').toUpperCase();
  // Cobre sempre a semana inteira (config "dias", padrão 7), mesmo se SYNC_DAYS_BACK for menor.
  const dias = testar ? daysBack : Math.max(daysBack, Number(cfg.dias) || 7);
  const s = sessao || (await inlabs.entrar());
  const hoje = ymdTraco(new Date());
  for (let i = dias; i >= 0; i--) {
    const dia = ymdTraco(addDays(new Date(), -i));
    // Edição normal e extra (ex.: 2026-12-01-DO3.zip e 2026-12-01-DO3E.zip).
    for (const arq of [`${dia}-${secao}.zip`, `${dia}-${secao}E.zip`]) {
      if (!testar && dia !== hoje && lidos.has(arq)) continue;
      let zip;
      try {
        zip = await s.baixar(dia, arq);
      } catch (e) {
        log(`  [${fonte.slug}] ${arq} falhou: ${e.message}`);
        continue;
      }
      if (dia !== hoje) lidos.add(arq);
      if (!zip) continue;
      const lote = [];
      let total = 0;
      for (const ent of inlabs.lerZip(zip)) {
        if (!/\.xml$/i.test(ent.nome)) continue;
        total++;
        const m = inlabs.lerMateria(ent.dados.toString('utf8'));
        if (m && aceita(m, cfg)) lote.push(normalizeInlabs(m, fonte.slug));
      }
      log(`  [${fonte.slug}] ${arq}: ${lote.length} avisos de ${total} matérias`);
      for (let j = 0; j < lote.length; j += 200) yield lote.slice(j, j + 200);
    }
  }
}

async function* fetchAll(opts) {
  if (inlabs.credenciais()) {
    yield* fetchInlabs(opts);
    return;
  }
  (opts.log || console.log)(`  [${opts.fonte.slug}] INLABS_EMAIL/INLABS_SENHA não definidos; tentando a busca do in.gov.br (costuma ser bloqueada)`);
  yield* fetchBusca(opts);
}

module.exports = {
  tipo: 'dou', nome: 'Diário Oficial da União', fetchAll, fetchInlabs, fetchBusca,
  normalize, extrairResultados, normalizeInlabs, aceita, extrairObjeto,
};
