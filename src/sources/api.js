'use strict';
/**
 * Conector genérico de API JSON (tipo 'api'). Usado principalmente pelas fontes que a IA mapeia
 * (src/mapeamento-ia.js): a IA descobre a API pública/busca da plataforma e descreve aqui como ler.
 *
 * config: {
 *   "url": "https://exemplo.com/api/processos?inicio={data_inicio}&fim={data_fim}&pagina={pagina}",
 *   "metodo": "GET" | "POST",                    (padrão GET)
 *   "corpo": { ... } | "texto",                  (opcional, POST; aceita os mesmos marcadores)
 *   "cabecalhos": { "Accept": "application/json" },
 *   "formato_data": "AAAA-MM-DD" | "DD/MM/AAAA" | "AAAAMMDD" | "ISO",   (padrão AAAA-MM-DD)
 *   "pagina_inicial": 1, "max_paginas": 5,       (só se a url/corpo tiver {pagina}; até 20)
 *   "itens": "dados.lista",                      (caminho até a lista de processos; "" = a resposta é a lista)
 *   "campos": {                                  (caminho de cada campo dentro do item; pode ser lista de caminhos)
 *     "id", "objeto", "numero", "processo", "orgao_nome", "unidade_nome", "orgao_cnpj", "uf", "municipio",
 *     "modalidade", "situacao", "valor_estimado", "data_publicacao", "data_abertura", "data_encerramento", "link",
 *     "informacao_complementar"   (aqui uma lista de caminhos JUNTA todos os valores, ex.: itens do edital)
 *   },
 *   Caminho com "*" percorre todos os elementos de uma lista: "ITEMS.*.FAMILY_DESCR".
 *   "link": "https://exemplo.com/processo/{id}", (opcional: modelo do link com campos do item entre chaves)
 *   "uf": "SP", "esfera": "Federal"              (opcionais: valores fixos; a esfera vira "Federal",
 *                                                 "Estadual"... como no Perfil do licitante, mesmo se vier "federal")
 * }
 *
 * Marcadores: {data_inicio} {data_fim} {pagina} {hoje}.
 * Segurança: só http/https para endereços públicos (src/sources/url-segura.js); cada coleta tem limite de tempo,
 * para uma fonte com problema não segurar a sincronização das outras.
 */
const { urlSegura, requisitar } = require('./url-segura');
const { stripHtml, detectarModalidade, detectarValor, detectarUf, hash } = require('./text');
const { addDays, toNum } = require('./http');

const CAMPOS = ['id', 'objeto', 'numero', 'processo', 'orgao_nome', 'unidade_nome', 'orgao_cnpj', 'uf', 'municipio',
  'modalidade', 'situacao', 'valor_estimado', 'data_publicacao', 'data_abertura', 'data_encerramento', 'link',
  'informacao_complementar'];
// Mesma grafia das esferas do Perfil do licitante (src/licitante.js). Antes a fonte da Petronect gravava
// "federal" e os editais dela ficavam fora do perfil de quem escolheu "Federal" (nota 1, sumiam da lista).
const ESFERAS = ['Federal', 'Estadual', 'Distrital', 'Municipal', 'Paraestatal'];
function esferaPadrao(v) {
  if (!v) return null;
  const s = String(v).trim().toLowerCase();
  return ESFERAS.find((e) => e.toLowerCase() === s) || String(v).trim();
}
const MAX_PAGINAS = 20;
const TEMPO_MAX_MS = 5 * 60_000; // por coleta

const pad = (n) => String(n).padStart(2, '0');
function formatarData(d, formato) {
  const a = d.getFullYear(); const m = pad(d.getMonth() + 1); const dia = pad(d.getDate());
  switch (String(formato || 'AAAA-MM-DD').toUpperCase()) {
    case 'DD/MM/AAAA': return `${dia}/${m}/${a}`;
    case 'AAAAMMDD': return `${a}${m}${dia}`;
    case 'ISO': return `${a}-${m}-${dia}T00:00:00`;
    default: return `${a}-${m}-${dia}`;
  }
}

/** Troca {marcadores} em textos (e recursivamente em objetos/listas). */
function preencher(v, vars) {
  if (typeof v === 'string') return v.replace(/\{(data_inicio|data_fim|pagina|hoje)\}/g, (_, k) => String(vars[k]));
  if (Array.isArray(v)) return v.map((x) => preencher(x, vars));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, preencher(x, vars)]));
  return v;
}

/** Valor por caminho "a.b.0.c" (ou o primeiro não vazio de uma lista de caminhos). */
function caminho(obj, p) {
  if (Array.isArray(p)) {
    for (const x of p) { const v = caminho(obj, x); if (v !== undefined && v !== null && v !== '') return v; }
    return null;
  }
  if (p === '' || p === undefined || p === null) return obj;
  const partes = String(p).split('.');
  const i = partes.indexOf('*');
  if (i >= 0) {
    // "lista.*.campo": valores de todos os elementos da lista (sem vazios).
    const lista = caminho(obj, partes.slice(0, i).join('.'));
    if (!Array.isArray(lista)) return undefined;
    const resto = partes.slice(i + 1).join('.');
    return lista.map((x) => caminho(x, resto)).flat().filter((v) => v !== undefined && v !== null && v !== '');
  }
  return partes.reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Junta todos os valores de uma lista de caminhos (sem repetir), para informações complementares. */
function juntar(obj, p) {
  const vistos = new Set();
  const out = [];
  for (const x of [].concat(p)) {
    for (const v of [].concat(caminho(obj, x) ?? [])) {
      const t = texto(v);
      if (t && !vistos.has(t.toLowerCase())) { vistos.add(t.toLowerCase()); out.push(t); }
    }
  }
  return out.length ? out.join('; ') : null;
}

/** Datas em ISO, "dd/mm/aaaa [hh:mm]" ou milissegundos. */
function lerData(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') { const d = new Date(v > 1e12 ? v : v * 1000); return isNaN(d) ? null : d; }
  const s = String(v).trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T,]+(\d{2}):(\d{2}))?/);
  if (br) return new Date(`${br[3]}-${br[2]}-${br[1]}T${br[4] || '12'}:${br[5] || '00'}:00-03:00`);
  // Só a data ("2026-12-11"): meio-dia de Brasília. new Date() leria meia-noite UTC e a tela mostraria o dia anterior.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T12:00:00-03:00`);
  // Data e hora sem fuso ("2026-12-23T08:30:00"): é hora de Brasília. new Date() leria no fuso do servidor (UTC).
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) return new Date(`${s.replace(' ', 'T')}-03:00`);
  const d = new Date(s);
  return isNaN(d) ? null : d;
}

function texto(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return [...new Set(v.map(texto).filter(Boolean))].join('; ') || null;
  return (typeof v === 'object' ? JSON.stringify(v) : stripHtml(String(v))) || null;
}

function normalizar(item, fonte) {
  const cfg = fonte.config || {};
  const c = cfg.campos || {};
  const get = (k) => (c[k] === undefined ? null : caminho(item, c[k]));
  const objeto = texto(get('objeto'));
  if (!objeto) return null;
  const id = get('id');
  const numero = texto(get('numero'));
  const orgao = texto(get('orgao_nome'));
  let link = texto(get('link'));
  if (cfg.link) link = String(cfg.link).replace(/\{([\w.]+)\}/g, (_, p) => encodeURIComponent(String(caminho(item, p) ?? '')));
  if (link && !/^https?:\/\//i.test(link)) { try { link = new URL(link, cfg.url).toString(); } catch { link = null; } }
  const modTexto = texto(get('modalidade')) || '';
  const mod = detectarModalidade(`${modTexto} ${objeto}`);
  let uf = texto(get('uf')) || cfg.uf || null;
  if (uf && uf.length !== 2) uf = detectarUf(` ${uf}`) || null;
  const valor = get('valor_estimado');
  const abertura = lerData(get('data_abertura'));
  const chaveBase = id !== null && id !== undefined && id !== '' ? String(id) : `${numero || ''}|${orgao || ''}|${objeto.slice(0, 200)}`;
  return {
    chave: `${fonte.slug}:${hash(chaveBase)}`,
    numero,
    processo: texto(get('processo')),
    objeto: objeto.slice(0, 4000),
    informacao_complementar: c.informacao_complementar === undefined ? null
      : (juntar(item, c.informacao_complementar) || '').slice(0, 4000) || null,
    modalidade_id: mod.modalidade_id,
    modalidade: mod.modalidade || (modTexto ? modTexto.slice(0, 120) : null),
    situacao: texto(get('situacao')) || 'Publicado',
    orgao_cnpj: (texto(get('orgao_cnpj')) || '').replace(/\D/g, '') || null,
    orgao_nome: orgao,
    unidade_nome: texto(get('unidade_nome')),
    esfera: esferaPadrao(cfg.esfera),
    uf: uf ? uf.toUpperCase() : null,
    municipio: texto(get('municipio')),
    valor_estimado: typeof valor === 'number' ? valor : (toNum(valor) ?? detectarValor(String(valor || ''))),
    data_publicacao: lerData(get('data_publicacao')) || new Date(),
    data_abertura: abertura,
    // Sem fim do recebimento de propostas: as propostas vão até a abertura da sessão.
    data_encerramento: lerData(get('data_encerramento')) || abertura,
    link,
    link_origem: link,
    plataforma: cfg.plataforma || null,
    raw: item,
  };
}

/** Valida a configuração. Devolve uma mensagem de erro ou null. */
function validar(cfg) {
  if (!cfg || typeof cfg !== 'object') return 'configuração vazia';
  if (!/^https?:\/\//i.test(cfg.url || '')) return 'informe "url" (http/https)';
  if (cfg.metodo && !['GET', 'POST'].includes(String(cfg.metodo).toUpperCase())) return '"metodo" deve ser GET ou POST';
  if (!cfg.campos || typeof cfg.campos !== 'object' || !cfg.campos.objeto) return 'informe "campos" com pelo menos "objeto"';
  const desconhecidos = Object.keys(cfg.campos).filter((k) => !CAMPOS.includes(k));
  if (desconhecidos.length) return `campos desconhecidos: ${desconhecidos.join(', ')} (use: ${CAMPOS.join(', ')})`;
  return null;
}

async function* fetchAll({ fonte, daysBack = 3, maxPages, testar = false, log = console.log }) {
  const cfg = fonte.config || {};
  const erro = validar(cfg);
  if (erro) throw new Error(`configuração inválida: ${erro}`);
  const fim = new Date();
  const vars = {
    data_inicio: formatarData(addDays(fim, -Math.max(1, daysBack)), cfg.formato_data),
    data_fim: formatarData(fim, cfg.formato_data),
    hoje: formatarData(fim, cfg.formato_data),
    pagina: Number(cfg.pagina_inicial ?? 1),
  };
  const paginado = /\{pagina\}/.test(JSON.stringify([cfg.url, cfg.corpo ?? null]));
  const limite = testar ? 1 : Math.min(MAX_PAGINAS, Number(cfg.max_paginas) || 5, maxPages || MAX_PAGINAS);
  const ate = Date.now() + TEMPO_MAX_MS;
  let total = 0;
  let anterior = null;
  for (let p = 0; p < (paginado ? limite : 1); p++) {
    if (Date.now() > ate) { log(`  [${fonte.slug}] tempo limite da coleta atingido; parando na página ${p + 1}`); break; }
    const url = preencher(cfg.url, vars);
    await urlSegura(url);
    const corpo = cfg.corpo === undefined || cfg.corpo === null ? undefined : preencher(cfg.corpo, vars);
    const r = await requisitar(url, { metodo: String(cfg.metodo || 'GET').toUpperCase(), corpo, cabecalhos: cfg.cabecalhos, accept: 'application/json' });
    if (r.status >= 400) throw new Error(`HTTP ${r.status} em ${url}: ${r.texto.slice(0, 200)}`);
    let dados;
    try { dados = JSON.parse(r.texto); } catch { throw new Error(`a resposta de ${url} não é JSON (${r.tipo || 'sem tipo'})`); }
    const lista = caminho(dados, cfg.itens || '');
    if (!Array.isArray(lista)) throw new Error(`"itens" (${cfg.itens || 'raiz'}) não é uma lista na resposta`);
    const itens = lista.map((x) => normalizar(x, fonte)).filter(Boolean);
    if (!itens.length) break;
    if (anterior && itens[0].chave === anterior) break; // a API ignorou a página: evita repetir
    anterior = itens[0].chave;
    total += itens.length;
    yield itens;
    vars.pagina += 1;
  }
  log(`  [${fonte.slug}] API: ${total} itens`);
}

module.exports = { tipo: 'api', nome: 'API JSON (mapeada pela IA)', fetchAll, normalizar, validar, preencher, caminho, lerData, formatarData, esferaPadrao, CAMPOS };
