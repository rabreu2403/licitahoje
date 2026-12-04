'use strict';
/**
 * Portal de compras feito no WBC da Paradigma (tipo 'paradigma'). Primeiro caso: Rede Empresas
 * (www.redeempresas.com.br), portal compartilhado onde compram Sebrae AC/PR/SC/PB/PI, Sesc e Senac do Acre, a
 * Defensoria Pública de Pernambuco e a FAMESP (hospitais de Bauru e região). Os processos do Sebrae já vêm pela
 * fonte do Canal do Fornecedor Sebrae (src/sources/sebrae.js), por isso a fonte ignora esses órgãos ("ignorar").
 *
 * Acesso: o site só abre por IP do Brasil (de fora, redireciona para /core/erro.aspx com HTTP 200, então a saída
 * pelo Brasil automática não percebe) → config.proxy_br = true. A lista é um WebService ASP.NET público (JSON):
 *   POST {site}/Portal/WebService/Servicos.asmx/PesquisarProcessos
 *   { "dtoProcesso": { "tmpTipoMuralProcesso": 0, "tmpTipoMuralVisao": 0, "nCdModulo": 0, "nCdTipoProcesso": 0,
 *     "dtoPaginacao": { "nPaginaDe": 1, "nPaginaAte": 50 }, "dtoIdioma": { "nCdIdioma": 1 },
 *     "sOrdenarPor": "TDTINICIAL", "sOrdenarPorDirecao": "DESC" } }        → { d: [ processos ] }
 * A lista traz abertos e encerrados, dos mais novos para os mais antigos; a coleta lê as primeiras páginas.
 * Página do processo: {site}/Portal/Mural.aspx?nCdModulo={m}&nCdProcesso={p}.
 * Anexos: o portal exige cadastro de fornecedor para baixar (bFlCadastroParaEfetuarDownloadAnexoAreaPublica = 1);
 * não baixamos. O usuário abre a página do processo e envia o edital/TR, se quiser o parecer.
 *
 * config: {
 *   "site": "https://www.redeempresas.com.br", "nome_plataforma": "Rede Empresas", "proxy_br": true,
 *   "paginas": 6, "dias": 120,                       (páginas de 50; só processos iniciados nos últimos N dias)
 *   "ignorar": ["sebrae", "servico de apoio as micro"],
 *   "ufs": { "acre": "AC", "pernambuco": "PE", "famesp": "SP" }     (UF pelo nome do órgão)
 * }
 */
const { getText } = require('./http');
const { detectarModalidade, sem } = require('./text');

const POR_PAGINA = 50;
const VAZIO = /^[\u0012\u0013]*$/; // o WBC usa "\u0013\u0012\u0012\u0013" para campo sem valor

const semBarra = (u) => String(u || '').replace(/\/+$/, '');
const limpar = (v) => { const s = String(v == null ? '' : v); return VAZIO.test(s) ? '' : s.replace(/\s+/g, ' ').trim(); };

function dataNet(v) {
  const m = /Date\((-?\d+)/.exec(String(v || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]));
  return d.getFullYear() < 1990 ? null : d;
}

function esferaDe(nome) {
  const t = sem(nome);
  if (/\b(sebrae|sesc|senac|sesi|senai|senar|sest|senat)\b|servico social d|aprendizagem|servico de apoio as micro/.test(t)) return 'Paraestatal';
  if (/defensoria|tribunal|secretaria de estado|governo do estado|estado d[eo]/.test(t)) return 'Estadual';
  if (/prefeitura|municipio/.test(t)) return 'Municipal';
  return null;
}

function ufDe(nome, cfg) {
  const t = sem(nome);
  for (const [k, v] of Object.entries(cfg.ufs || {})) if (t.includes(sem(k))) return v;
  return cfg.uf || null;
}

function normalizar(it, fonte) {
  const cfg = fonte.config || {};
  const objeto = limpar(it.sDsObjeto);
  if (!it.nCdProcesso || !objeto) return null;
  const site = semBarra(cfg.site);
  const empresa = limpar(it.sNmEmpresa);
  const modNome = limpar(it.sNmModalidade);
  const mod = detectarModalidade(`${modNome} ${objeto}`);
  const link = `${site}/Portal/Mural.aspx?nCdModulo=${Number(it.nCdModulo) || 0}&nCdProcesso=${Number(it.nCdProcesso)}`;
  const edital = limpar(it.sNrEdital);
  const processo = limpar(it.sNrProcessoDisplay);
  const nomePlat = cfg.nome_plataforma || fonte.nome;
  return {
    chave: `${fonte.slug}:${Number(it.nCdModulo) || 0}:${it.nCdProcesso}`,
    numero: edital || processo || String(it.nCdProcesso),
    processo: processo || null,
    objeto: objeto.slice(0, 4000),
    informacao_complementar: `Disputa e anexos no portal ${nomePlat} (${link}); o portal pede cadastro de fornecedor para baixar o edital.`,
    modalidade_id: mod.modalidade_id,
    modalidade: modNome || mod.modalidade || null,
    situacao: limpar(it.sDsSituacao) || null,
    orgao_cnpj: null,
    orgao_nome: empresa || fonte.nome,
    unidade_nome: limpar(it.sNmEntidade) || null,
    esfera: esferaDe(empresa) || cfg.esfera || null,
    uf: ufDe(empresa, cfg),
    municipio: null,
    data_publicacao: dataNet(it.tDtInicial) || new Date(),
    data_abertura: dataNet(it.tDtFinal),
    data_encerramento: dataNet(it.tDtFinal),
    link,
    link_origem: link,
    plataforma: nomePlat,
    raw: {
      _origem: 'paradigma', nCdProcesso: it.nCdProcesso, nCdModulo: it.nCdModulo, nCdEdital: it.nCdEdital,
      sNrEdital: edital || null, sNrProcessoDisplay: processo || null, sNmEmpresa: empresa || null,
      sNmModalidade: modNome || null, sDsSituacao: limpar(it.sDsSituacao) || null, tDtInicial: it.tDtInicial, tDtFinal: it.tDtFinal,
    },
  };
}

function corpo(pagina) {
  return JSON.stringify({ dtoProcesso: {
    tmpTipoMuralProcesso: 0, tmpTipoMuralVisao: 0, nCdModulo: 0, nCdTipoProcesso: 0,
    dtoPaginacao: { nPaginaDe: pagina * POR_PAGINA + 1, nPaginaAte: (pagina + 1) * POR_PAGINA },
    dtoIdioma: { nCdIdioma: 1 }, sOrdenarPor: 'TDTINICIAL', sOrdenarPorDirecao: 'DESC',
  } });
}

function validar(cfg) {
  if (!cfg || !/^https:\/\//i.test(cfg.site || '')) return 'informe "site" (https://www....)';
  return null;
}

async function pagina(cfg, p) {
  const url = `${semBarra(cfg.site)}/Portal/WebService/Servicos.asmx/PesquisarProcessos`;
  await require('./url-segura').urlSegura(url);
  const txt = await getText(url, {
    method: 'POST', body: corpo(p), accept: 'application/json', timeoutMs: 60_000, retries: 1,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Requested-With': 'XMLHttpRequest', Origin: semBarra(cfg.site), Referer: `${semBarra(cfg.site)}/Default.aspx` },
  });
  let j;
  try { j = JSON.parse(txt || 'null'); } catch {
    throw new Error(/erro\.aspx|<html/i.test(String(txt)) ? 'o portal respondeu a página de erro (só abre por IP do Brasil: confira a saída pelo Brasil)' : `a lista do portal não veio em JSON: ${String(txt).slice(0, 120)}`);
  }
  if (!j || !Array.isArray(j.d)) throw new Error('a lista do portal mudou o formato (sem "d")');
  return j.d;
}

async function* fetchAll({ fonte, testar = false, log = console.log }) {
  const cfg = (fonte && fonte.config) || {};
  const erro = validar(cfg);
  if (erro) throw new Error(`configuração inválida: ${erro}`);
  const paginas = testar ? 1 : Math.max(1, Math.min(20, Number(cfg.paginas) || 6));
  const desde = Date.now() - Math.max(7, Number(cfg.dias) || 120) * 86400_000;
  const ignorar = (Array.isArray(cfg.ignorar) ? cfg.ignorar : []).map(sem).filter(Boolean);
  let lidos = 0;
  let ignorados = 0;
  let gravados = 0;
  const vistos = new Set();
  for (let p = 0; p < paginas; p++) {
    const lista = await pagina(cfg, p);
    lidos += lista.length;
    const itens = [];
    let antigos = 0;
    for (const it of lista) {
      const ini = dataNet(it.tDtInicial);
      if (ini && ini.getTime() < desde) { antigos++; continue; }
      const nome = sem(limpar(it.sNmEmpresa));
      if (ignorar.some((x) => nome.includes(x))) { ignorados++; continue; }
      const n = normalizar(it, fonte);
      if (!n || vistos.has(n.chave)) continue;
      vistos.add(n.chave);
      itens.push(n);
    }
    if (itens.length) { gravados += itens.length; yield itens; }
    if (lista.length < POR_PAGINA || antigos === lista.length) break;
  }
  if (!lidos) throw new Error('o portal devolveu a lista vazia');
  log(`  [${fonte.slug}] ${cfg.nome_plataforma || fonte.nome}: ${lidos} processos lidos, ${gravados} gravados${ignorados ? ` (${ignorados} de órgãos que vêm por outra fonte)` : ''}`);
}

function alvoSondagem(fonte) {
  const cfg = fonte.config || {};
  if (validar(cfg)) return [];
  return [{
    componente: 'api', nome: 'Lista de processos do portal', url: `${semBarra(cfg.site)}/Portal/WebService/Servicos.asmx/PesquisarProcessos`,
    metodo: 'POST', corpo: corpo(0), cabecalhos: { 'Content-Type': 'application/json; charset=utf-8' },
  }];
}

module.exports = { tipo: 'paradigma', nome: 'Portal de compras WBC (Paradigma)', fetchAll, normalizar, validar, esferaDe, ufDe, dataNet, alvoSondagem };
