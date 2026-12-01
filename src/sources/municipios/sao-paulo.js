'use strict';
/**
 * Diário Oficial da Cidade de São Paulo (DOC-SP, https://diariooficial.prefeitura.sp.gov.br).
 *
 * O "Diário Aberto" oferece a edição inteira do dia em JSON (conferido em 01/12/2026):
 *   GET /md_epubli_controlador.php?acao=edicao_download&dta=01%2F12%2F2026&formato=json
 *   -> {"edicao":[{ veiculo, orgao, unidade, serie, processo, documento, link, conteudo (HTML) }]};
 *      (o arquivo termina com ";" depois do JSON e tem ~40 MB)
 * As licitações saem no veículo "Negócios" (Painel de Negócios); os avisos de abertura têm a
 * série "Abertura (NP)", com os campos "Número", "Objeto da licitação", "Processo", "Texto do despacho".
 * Obs.: em 01/12/2026 o site recusava (403) alguns acessos automatizados; se isso acontecer no
 * servidor, a fonte registra o erro e as demais seguem normalmente.
 */
const { getText, addDays, sleep } = require('../http');
const { stripHtml, sem } = require('../text');

const SITE = 'https://diariooficial.prefeitura.sp.gov.br';

const pad = (n) => String(n).padStart(2, '0');
const dataBr = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;

// "<strong>Número</strong></p><p>07/2026</p>..." -> { numero: '07/2026', ... }
function campos(html) {
  const out = {};
  const re = /<strong[^>]*>([\s\S]*?)<\/strong>([\s\S]*?)(?=<strong[^>]*>|$)/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const rotulo = sem(stripHtml(m[1])).trim();
    const valor = stripHtml(m[2]);
    if (rotulo && valor && !(rotulo in out)) out[rotulo] = valor;
  }
  return out;
}

function parseEdicao(texto) {
  const t = String(texto || '').trim().replace(/;\s*$/, '');
  if (!t.startsWith('{')) return [];
  const j = JSON.parse(t);
  return Array.isArray(j.edicao) ? j.edicao : [];
}

function ehAbertura(m) {
  const veiculo = sem(m.veiculo);
  const serie = sem(m.serie);
  return (veiculo === 'negocios' && /abertura/.test(serie)) || /^aviso de licitacao/.test(serie);
}

// Matéria do diário -> item no formato que o conector "doe" entende.
function paraItem(m) {
  const c = campos(m.conteudo);
  const numero = c.numero || null;
  const objeto = c['objeto da licitacao'] || c.objeto || '';
  const despacho = c['texto do despacho'] || stripHtml(m.conteudo);
  return {
    id: m.documento || null,
    numero,
    title: `AVISO DE ABERTURA${numero ? ` Nº ${numero}` : ''} — ${m.serie || ''}`.trim(),
    excerpt: [objeto && `Objeto: ${objeto}.`, despacho].filter(Boolean).join(' ').slice(0, 3500),
    date: c['data da publicacao'] || null,
    processo: m.processo || c.processo || null,
    orgao: m.orgao || null,
    unidade: m.unidade || null,
    link: m.link || null,
    aviso: true,
  };
}

async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
  const site = cfg.site || SITE;
  let lidos = 0;
  let falhas = 0;
  for (let dia = new Date(de); dia <= ate; dia = addDays(dia, 1)) {
    const url = `${site}/md_epubli_controlador.php?acao=edicao_download&dta=${encodeURIComponent(dataBr(dia))}&formato=json`;
    let texto;
    try {
      texto = await getText(url, { timeoutMs: 180000, retries: 2 });
    } catch (e) {
      // Dia sem edição (domingo, sábado, feriado ou o dia seguinte ainda não publicado): o site responde
      // HTTP 500 com corpo vazio (conferido no navegador em 01/12/2026). Não é falha da fonte.
      if (/^HTTP 500\b/.test(e.message)) { log(`  ${dataBr(dia)}: sem edição`); continue; }
      falhas++;
      log(`  ${dataBr(dia)}: falhou (${e.message})`);
      continue;
    }
    lidos++;
    const materias = parseEdicao(texto);
    if (!materias.length) continue; // sem edição (fim de semana/feriado)
    const avisos = materias.filter(ehAbertura).map(paraItem);
    log(`  ${dataBr(dia)}: ${materias.length} matérias, ${avisos.length} avisos de abertura`);
    if (avisos.length) yield avisos;
    await sleep(500);
  }
  // Só é erro da fonte se nenhum dia pôde ser lido por falha de acesso.
  if (falhas && !lidos) throw new Error(`nenhuma edição pôde ser baixada (${falhas} dia(s) com falha)`);
}

module.exports = {
  uf: 'SP',
  municipio: 'São Paulo',
  esfera: 'Municipal',
  nome: 'Diário Oficial da Cidade de São Paulo',
  site: SITE,
  publicacoes,
  ehAviso: (it) => it.aviso === true,
  link: (it) => it.link || null,
  orgaos: (it) => ({ orgao: it.orgao || null, unidade: it.unidade || null }),
  campos,
  parseEdicao,
  ehAbertura,
  paraItem,
};
