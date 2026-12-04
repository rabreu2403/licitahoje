'use strict';
/**
 * Canal do Fornecedor do Sebrae (tipo 'sebrae'): www.scf3.sebrae.com.br/PortalCf/Licitacoes.
 *
 * O Sebrae é do Sistema S (paraestatal, regulamento próprio) e não é obrigado a publicar no PNCP: em dez/2026 só
 * alguns estaduais (MA, PE, MG, SP, PR...) apareciam lá, e quase nenhum dos processos em andamento do portal estava
 * na base. O portal reúne as licitações de todos os Sebrae estaduais e do Nacional ("NA"), com o local da disputa
 * (Licitanet, Portal de Compras Públicas, Licitações-e, Compras.gov.br, Rede Empresas, presencial...).
 *
 * Acesso (público, sem login, sem CAPTCHA):
 *   LISTA    GET /PortalCf/Licitacoes/GetLicitacoesGrid   → { aaData: [...] } com TODOS os processos "Em Andamento"
 *            (o filtro padrão do portal; ~290 em dez/2026, ~1 MB).
 *   DETALHE  GET /PortalCf/Licitacoes/Detalhe/{Id}        → página com a tabela "Arquivos da Licitação".
 *   ARQUIVO  GET /PortalCf/Licitacoes/PreDownloadArquivo?idArquivo={id} (guarda o arquivo na sessão) e, com o mesmo
 *            cookie de sessão, GET /PortalCf/Licitacoes/DownloadArquivo (devolve o PDF/ZIP).
 *
 * Duplicados: processos que o Sebrae também publicou no PNCP/Compras.gov.br (mesmo CNPJ e mesmo número/ano) são
 * pulados; o registro do PNCP já tem os arquivos.
 *
 * config: { "pular_duplicados": true }
 */
const { getText } = require('./http');
const { stripHtml, decodeEntities, detectarModalidade, sem } = require('./text');

const BASE = 'https://www.scf3.sebrae.com.br';
const LISTA = `${BASE}/PortalCf/Licitacoes/GetLicitacoesGrid`;
const PORTAL = `${BASE}/PortalCf/Licitacoes`;
const DETALHE = (id) => `${BASE}/PortalCf/Licitacoes/Detalhe/${id}`;
const PLATAFORMA_PADRAO = 'Canal do Fornecedor Sebrae';

const limpar = (v) => decodeEntities(String(v == null ? '' : v)).replace(/\s+/g, ' ').trim();

/** "/Date(1792551600000)/" -> Date. */
function dataNet(v) {
  const m = /Date\((-?\d+)/.exec(String(v || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]));
  return d.getFullYear() < 1990 ? null : d;
}

/** "21/10/2026 09:00" (horário de Brasília) -> Date. */
function dataHoraBr(s) {
  const m = /(\d{2})\/(\d{2})\/(\d{4})(?:\D+(\d{2}):(\d{2}))?/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4] || '12'}:${m[5] || '00'}:00-03:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "PE/14-SEBRAE-PR-2026" -> { n: 14, ano: 2026 }. */
function numeroAno(numero) {
  const s = String(numero || '');
  const n = /(\d+)/.exec(/^[A-Za-z]+\s*\//.test(s) ? s.replace(/^[A-Za-z]+\s*\//, '') : s);
  const ano = /(20\d{2})(?!.*20\d{2})/.exec(s);
  return n && ano ? { n: Number(n[1]), ano: Number(ano[1]) } : null;
}

function normalizar(it, fonte) {
  const objeto = limpar(it.Objeto);
  if (!it.Id || !objeto) return null;
  const sb = it.ZSebrae || {};
  const modNome = limpar(it.LicitacaoModalidade && it.LicitacaoModalidade.Descricao);
  const mod = detectarModalidade(`${modNome} ${objeto}`);
  const local = limpar(it.Local).replace(/[;,.\s]+$/, '');
  const plataforma = require('../plataformas').porTexto(local) || PLATAFORMA_PADRAO;
  const uf = /^[A-Z]{2}$/.test(sb.Uf || '') && sb.Uf !== 'NA' ? sb.Uf : (sb.Uf === 'NA' ? 'DF' : null);
  const abertura = it.IsSineDine ? null : (dataHoraBr(it.DataHoraAberturaNotAsString) || dataNet(it.DataAbertura));
  const partes = [];
  if (local) partes.push(`Local da licitação: ${local}.`);
  if (it.NumeroProcesso) partes.push(`Processo ${limpar(it.NumeroProcesso)}.`);
  if (it.TipoJulgamentoDescricao && !/^nenhum$/i.test(it.TipoJulgamentoDescricao)) partes.push(`Julgamento: ${limpar(it.TipoJulgamentoDescricao)}.`);
  partes.push(`Edital e anexos no Canal do Fornecedor Sebrae (${DETALHE(it.Id)}).`);
  return {
    chave: `${fonte.slug}:${it.Id}`,
    numero: limpar(it.Numero) || null,
    processo: limpar(it.NumeroProcesso) || null,
    objeto: objeto.slice(0, 4000),
    informacao_complementar: partes.join(' ').slice(0, 2000),
    modalidade_id: mod.modalidade_id,
    modalidade: modNome || mod.modalidade || null,
    situacao: limpar(it.StatusDescricao) || limpar(it.SituacaoDescricao) || null,
    orgao_cnpj: String(sb.Cnpj || '').replace(/\D/g, '') || null,
    orgao_nome: limpar(sb.Descricao) || 'SEBRAE',
    unidade_nome: limpar(sb.Descricao) || null,
    esfera: 'Paraestatal',
    uf,
    municipio: limpar(sb.Cidade) || null,
    data_publicacao: dataNet(it.DataPublicacao) || dataNet(it.DataCriacao) || new Date(),
    data_abertura: abertura,
    data_encerramento: abertura,
    link: DETALHE(it.Id),
    link_origem: DETALHE(it.Id),
    plataforma,
    raw: {
      _origem: 'sebrae', Id: it.Id, Numero: it.Numero, NumeroProcesso: it.NumeroProcesso, Local: it.Local,
      Modalidade: modNome, Status: it.StatusDescricao, Situacao: it.SituacaoDescricao, Sebrae: sb.Abreviacao || sb.Uf || null,
      DataHoraAbertura: it.DataHoraAberturaNotAsString || null, SineDie: !!it.IsSineDine,
    },
  };
}

async function lista() {
  const txt = await getText(LISTA, { accept: 'application/json', timeoutMs: 90_000, retries: 2, headers: { 'X-Requested-With': 'XMLHttpRequest', Referer: PORTAL } });
  let j;
  try { j = JSON.parse(txt || 'null'); } catch { throw new Error(`a lista do Sebrae não veio em JSON (o portal mudou?): ${String(txt).slice(0, 120)}`); }
  if (!j || !Array.isArray(j.aaData)) throw new Error('a lista do Sebrae veio sem "aaData" (o portal mudou?)');
  return j.aaData;
}

const DUP_SQL = `
  SELECT orgao_cnpj, numero FROM licitacoes
   WHERE orgao_cnpj = ANY($1::text[]) AND NOT (fontes && $2::text[])
     AND data_publicacao >= now() - interval '2 years'`;

/** Chaves (cnpj|n|ano) dos processos já trazidos por outra fonte. */
async function jaTemOutraFonte(db, itens, slug) {
  const cnpjs = [...new Set(itens.map((i) => i.orgao_cnpj).filter(Boolean))];
  if (!cnpjs.length) return new Set();
  const { rows } = await db.query(DUP_SQL, [cnpjs, [slug]]);
  const s = new Set();
  for (const r of rows) {
    const na = numeroAno(r.numero);
    if (na) s.add(`${r.orgao_cnpj}|${na.n}|${na.ano}`);
  }
  return s;
}

function ehDuplicado(it, ja) {
  const na = numeroAno(it.numero);
  return !!(na && ja.has(`${it.orgao_cnpj}|${na.n}|${na.ano}`));
}

async function* fetchAll({ fonte, testar = false, log = console.log, db = require('../db') }) {
  const cfg = (fonte && fonte.config) || {};
  const brutos = await lista();
  if (!brutos.length) throw new Error('o Canal do Fornecedor Sebrae devolveu a lista vazia');
  let itens = brutos.map((x) => normalizar(x, fonte)).filter(Boolean);
  let pulados = 0;
  if (cfg.pular_duplicados !== false && !testar) {
    try {
      const ja = await jaTemOutraFonte(db, itens, fonte.slug);
      const antes = itens.length;
      itens = itens.filter((i) => !ehDuplicado(i, ja));
      pulados = antes - itens.length;
    } catch (e) { log(`  [${fonte.slug}] não consegui conferir duplicados: ${e.message}`); }
  }
  if (testar) itens = itens.slice(0, 20);
  log(`  [${fonte.slug}] Sebrae: ${brutos.length} processos em andamento, ${itens.length} gravados${pulados ? ` (${pulados} já vêm do PNCP/Compras.gov.br)` : ''}`);
  for (let i = 0; i < itens.length; i += 50) yield itens.slice(i, i + 50);
}

// ---------------------------------------------------------------------------------------------------------------
// Documentos (src/fontes-documentos.js e src/arquivos-licitacao.js)
// ---------------------------------------------------------------------------------------------------------------

const ehSebrae = (l) => !!(l && l.raw && l.raw._origem === 'sebrae');

/** Linhas da tabela "Arquivos da Licitação": [{ idArquivo, nome, arquivo, tipo, data }]. */
function arquivosDaPagina(html) {
  const out = [];
  const re = /<tr\s+id="[^"]*">([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const tr = m[1];
    const id = /PreDownloadArquivo\?idArquivo=(\d+)/i.exec(tr);
    if (!id) continue;
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
    const nome = limpar(stripHtml((tds[0] || '').replace(/<input[^>]*>/gi, '')));
    const orig = /NomeOriginalArquivo"\s+value="([^"]*)"/i.exec(tr);
    out.push({
      idArquivo: Number(id[1]),
      nome: nome || (orig ? limpar(orig[1]) : `Arquivo ${id[1]}`),
      arquivo: orig ? limpar(orig[1]) : null,
      tipo: limpar(stripHtml(tds[2] || '')) || null,
      data: limpar(stripHtml(tds[3] || '')) || null,
    });
  }
  return out;
}

/** Cookies de uma resposta (Set-Cookie) como "a=1; b=2". */
function cookiesDe(res) {
  const h = res.headers;
  const lista = typeof h.getSetCookie === 'function' ? h.getSetCookie() : (h.get('set-cookie') ? [h.get('set-cookie')] : []);
  return lista.map((c) => String(c).split(';')[0].trim()).filter(Boolean);
}

/**
 * Baixa um arquivo do portal: PreDownloadArquivo guarda o arquivo na sessão, e DownloadArquivo o devolve com o
 * mesmo cookie de sessão. Devolve { buf, tipo, nome }.
 */
async function baixarArquivo(idArquivo, { timeoutMs = 90_000, maxBytes = 50 * 1024 * 1024, buscar = require('./rede').buscar } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const ua = { 'User-Agent': 'Mozilla/5.0 (compatible; licitaok/1.0)' };
  try {
    const r1 = await buscar(`${BASE}/PortalCf/Licitacoes/PreDownloadArquivo?idArquivo=${Number(idArquivo)}`,
      { headers: { ...ua, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, signal: ctrl.signal, redirect: 'manual' });
    const cookies = cookiesDe(r1);
    const j = await r1.json().catch(() => null);
    if (!j || !j.success) throw new Error((j && (j.mensagem || j.aErro)) || `o portal do Sebrae recusou o arquivo (HTTP ${r1.status})`);
    if (!cookies.length) throw new Error('o portal do Sebrae não abriu sessão para o download');
    const caminho = String(j.urlDowload || j.urlDownload || '/PortalCf/Licitacoes/DownloadArquivo');
    const r2 = await buscar(new URL(caminho, BASE).toString(), { headers: { ...ua, Cookie: cookies.join('; ') }, signal: ctrl.signal, redirect: 'follow' });
    if (!r2.ok) throw new Error(`HTTP ${r2.status}`);
    const tipo = String(r2.headers.get('content-type') || '');
    if (/text\/html/i.test(tipo)) throw new Error('o portal do Sebrae devolveu uma página em vez do arquivo');
    const buf = Buffer.from(await r2.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('arquivo grande demais');
    const cd = r2.headers.get('content-disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
    let nome = null;
    try { nome = m ? decodeURIComponent(m[1]) : null; } catch { nome = m ? m[1] : null; }
    return { buf, tipo, nome };
  } finally {
    clearTimeout(timer);
  }
}

/** Documentos da licitação: lista da página de detalhe, cada um com o próprio download (sessão do portal). */
async function documentos(l, { lerPagina = (u) => getText(u, { retries: 1, timeoutMs: 45_000, accept: 'text/html,*/*' }) } = {}) {
  if (!ehSebrae(l)) return [];
  const id = l.raw.Id;
  const html = await lerPagina(DETALHE(id));
  return arquivosDaPagina(html).map((a, i) => ({
    titulo: (a.arquivo && a.arquivo.toLowerCase() !== a.nome.toLowerCase() ? `${a.nome} (${a.arquivo})` : a.nome).slice(0, 300),
    tipoInformado: a.tipo && /edital/i.test(a.tipo) && /termo de refer|\btr\b|projeto b[aá]sico/i.test(sem(a.nome)) ? a.nome : (a.tipo || null),
    tipoId: null,
    url: `${DETALHE(id)}#arquivo-${a.idArquivo}`,
    seq: i + 1,
    baixar: (opts) => baixarArquivo(a.idArquivo, opts),
  }));
}

/** Sondagem (src/sondagem.js). */
function alvoSondagem() {
  return [{ componente: 'api', nome: 'Lista de licitações do Sebrae', url: LISTA, metodo: 'GET' }];
}

module.exports = { tipo: 'sebrae', nome: 'Canal do Fornecedor Sebrae', fetchAll, normalizar, numeroAno, ehDuplicado, dataNet, dataHoraBr,
  arquivosDaPagina, documentos, baixarArquivo, ehSebrae, alvoSondagem, LISTA, PORTAL, DETALHE, PLATAFORMA_PADRAO };
