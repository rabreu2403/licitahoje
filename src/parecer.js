'use strict';
/**
 * Parecer de IA do edital (Claude, da Anthropic).
 *
 * Só é gerado para licitações que a empresa ACOMPANHA (favoritos): ao clicar em "Acompanhar" ele
 * começa sozinho em segundo plano, e pode ser refeito no fluxo da licitação.
 *
 * O que a IA lê:
 *  - os arquivos do edital publicados no PNCP (PDFs: edital, termo de referência, anexos);
 *  - os PDFs que a empresa anexou na etapa 1 do fluxo (útil quando o edital não está no PNCP);
 *  - os dados da licitação (objeto, órgão, datas, valor) e o perfil da empresa (CNPJs e produtos).
 *
 * O resultado é um JSON (veredito vale/talvez/não, resumo, exigências, prazos, riscos, perguntas)
 * guardado em pareceres_ia. Os campos vazios da etapa 1 (resumo, pontos de atenção, riscos) são
 * preenchidos com o parecer; o que o usuário já escreveu nunca é sobrescrito.
 *
 * Configuração: ANTHROPIC_API_KEY (a mesma do assistente). Opcional: PARECER_MODELO (padrão
 * claude-opus-5-5) e PARECER_ESFORCO (low | medium | high; padrão medium).
 */
const db = require('./db');
const P = require('./processo');

const MODELO = process.env.PARECER_MODELO || process.env.ASSISTENTE_MODELO || 'claude-opus-5-5';
const ESFORCO = ['low', 'medium', 'high', 'xhigh', 'max'].includes(process.env.PARECER_ESFORCO) ? process.env.PARECER_ESFORCO : 'medium';
const MAX_ARQUIVOS = 6;
const MAX_BYTES_TOTAL = 20 * 1024 * 1024; // o pedido à API aceita até 32 MB (base64 aumenta ~33%)
const TRAVADO_MIN = 20; // um parecer "gerando" há mais tempo que isso é considerado perdido (ex.: reinício)

const configurado = () => !!process.env.ANTHROPIC_API_KEY;

let cliente = null;
function api() {
  if (!cliente) {
    const Anthropic = require('@anthropic-ai/sdk');
    cliente = new Anthropic({ timeout: 10 * 60_000, maxRetries: 2 });
  }
  return cliente;
}

const VEREDITOS = { vale: 'Vale a pena', talvez: 'Talvez', nao: 'Não vale a pena' };

const str = { type: 'string' };
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['veredito', 'motivo_veredito', 'resumo', 'condicoes', 'exigencias', 'prazos', 'riscos', 'pontos_atencao', 'perguntas', 'base'],
  properties: {
    veredito: { type: 'string', enum: ['vale', 'talvez', 'nao'] },
    motivo_veredito: str,
    resumo: str,
    condicoes: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['item', 'valor'], properties: { item: str, valor: str } },
    },
    exigencias: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['tipo', 'descricao', 'onde'],
        properties: {
          tipo: { type: 'string', enum: ['juridica', 'fiscal', 'economico_financeira', 'tecnica', 'proposta', 'outra'] },
          descricao: str,
          onde: str,
        },
      },
    },
    prazos: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['evento', 'quando'], properties: { evento: str, quando: str } },
    },
    riscos: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['descricao', 'gravidade'],
        properties: { descricao: str, gravidade: { type: 'string', enum: ['alta', 'media', 'baixa'] } },
      },
    },
    pontos_atencao: { type: 'array', items: str },
    perguntas: { type: 'array', items: str },
    base: str,
  },
};

const TIPOS_EXIGENCIA = {
  juridica: 'Habilitação jurídica', fiscal: 'Regularidade fiscal e trabalhista', economico_financeira: 'Econômico-financeira',
  tecnica: 'Técnica', proposta: 'Proposta', outra: 'Outras',
};

const SISTEMA = `Você é um analista sênior de licitações públicas brasileiras (Lei 14.133/2021, e Lei 8.666/93 quando o edital ainda a citar) e trabalha para o LicitaOK, uma plataforma usada por empresas fornecedoras do governo.

Sua tarefa: ler o edital e seus anexos e escrever um PARECER objetivo para a empresa decidir se participa e se preparar para não ser inabilitada nem desclassificada.

Regras:
- Escreva em português do Brasil, simples e direto, para quem não é advogado.
- Use só o que está nos documentos e nos dados fornecidos. Não invente números, datas, exigências ou artigos. Se algo não aparece, diga "não informado no edital".
- Em "exigencias", liste cada documento ou requisito de habilitação e de proposta exigido, um por item, e em "onde" indique a localização (ex.: "Edital, item 9.4.2" ou "TR, anexo I, item 5"). Inclua índices contábeis mínimos, capital/patrimônio mínimo, atestados (quantidades e percentuais), registros em conselho, certificações, amostras e visita técnica.
- Em "condicoes", traga as condições que mais pesam: critério de julgamento, modo de disputa, lotes/itens, exclusividade ou cota ME/EPP, consórcio, subcontratação, garantia de proposta e de contrato, prazo de entrega/execução, vigência, local, pagamento, reajuste, amostra e visita técnica.
- Em "prazos", traga as datas e prazos (sessão, limite de propostas, esclarecimentos, impugnação, entrega, vigência) como aparecem no edital.
- Em "riscos", aponte o que pode causar prejuízo, inabilitação ou desclassificação (multas altas, prazos curtos, exigências restritivas ou possivelmente ilegais, pagamento demorado, logística). Gravidade: alta, media ou baixa.
- Em "perguntas", sugira pedidos de esclarecimento ou pontos de impugnação que a empresa deveria enviar ao órgão, quando houver ambiguidade ou exigência restritiva.
- O veredito ("vale", "talvez" ou "nao") considera o perfil da empresa: se o objeto combina com o que ela vende e se as exigências parecem atingíveis. Explique em 1 a 3 frases em "motivo_veredito". Use "talvez" quando faltar informação sobre a empresa (ex.: atestados), dizendo o que ela precisa confirmar.
- "resumo": 3 a 6 frases sobre o que o órgão quer comprar ou contratar, quantidades, local e valor estimado.
- "base": diga em uma frase o que você leu (ex.: "Edital e termo de referência (PDF, 48 páginas)" ou "Somente o resumo publicado no PNCP; o edital completo não estava disponível").
- Listas curtas e úteis: até 25 exigências, 12 condições, 10 prazos, 10 riscos, 8 pontos de atenção e 8 perguntas.`;

// ---------------------------------------------------------------------------------------------
// Arquivos do edital
// ---------------------------------------------------------------------------------------------
async function baixar(url, { timeoutMs = 90_000, maxBytes = MAX_BYTES_TOTAL } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; licitaok/1.0)' }, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const tam = Number(res.headers.get('content-length') || 0);
    if (tam && tam > maxBytes) throw new Error('arquivo grande demais');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('arquivo grande demais');
    return { buf, tipo: res.headers.get('content-type') || '', nome: nomeDoCabecalho(res.headers.get('content-disposition')) };
  } finally {
    clearTimeout(timer);
  }
}

function nomeDoCabecalho(cd) {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd || '');
  try { return m ? decodeURIComponent(m[1]) : null; } catch { return m ? m[1] : null; }
}

const ehPdf = (buf) => buf && buf.length > 4 && buf.subarray(0, 5).toString('latin1') === '%PDF-';

// Arquivos publicados no PNCP para a compra (edital, TR, anexos). Retorna PDFs e o que ficou de fora.
async function arquivosPncp(raw) {
  const cnpj = raw && raw.orgaoEntidade && raw.orgaoEntidade.cnpj;
  if (!cnpj || !raw.anoCompra || !raw.sequencialCompra) return { pdfs: [], ignorados: [] };
  const url = `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${raw.anoCompra}/${raw.sequencialCompra}/arquivos`;
  const { getJson } = require('./sources/http');
  const lista = (await getJson(url, { retries: 2, timeoutMs: 30_000 }).catch(() => null)) || [];
  const ativos = (Array.isArray(lista) ? lista : []).filter((a) => a && a.url && a.statusAtivo !== false);
  // Edital e termo de referência primeiro.
  const peso = (a) => (/edital/i.test(a.tipoDocumentoNome || a.titulo || '') ? 0 : /refer[eê]ncia|projeto b[aá]sico/i.test(a.tipoDocumentoNome || a.titulo || '') ? 1 : 2);
  ativos.sort((a, b) => peso(a) - peso(b) || (a.sequencialDocumento || 0) - (b.sequencialDocumento || 0));
  const pdfs = [];
  const ignorados = [];
  let total = 0;
  for (const a of ativos) {
    const titulo = a.titulo || a.tipoDocumentoNome || `Arquivo ${a.sequencialDocumento || ''}`.trim();
    if (pdfs.length >= MAX_ARQUIVOS) { ignorados.push(`${titulo} (limite de arquivos)`); continue; }
    try {
      const r = await baixar(a.url, { maxBytes: MAX_BYTES_TOTAL - total });
      if (!ehPdf(r.buf)) { ignorados.push(`${titulo} (não é PDF${/zip/i.test(r.tipo) ? ': arquivo compactado' : ''})`); continue; }
      total += r.buf.length;
      pdfs.push({ titulo, buf: r.buf });
    } catch (e) {
      ignorados.push(`${titulo} (${e.message})`);
    }
  }
  return { pdfs, ignorados, total };
}

// PDFs anexados pela empresa na etapa 1 do fluxo.
async function arquivosEmpresa(companyId, licitacaoId, restante) {
  const { rows } = await db.query(
    `SELECT nome_arquivo, conteudo FROM documentos WHERE company_id=$1 AND licitacao_id=$2 AND etapa=1 ORDER BY created_at DESC`,
    [companyId, licitacaoId]);
  const pdfs = [];
  let total = 0;
  for (const d of rows) {
    if (!ehPdf(d.conteudo) || total + d.conteudo.length > restante) continue;
    total += d.conteudo.length;
    pdfs.push({ titulo: `${d.nome_arquivo} (anexado pela empresa)`, buf: d.conteudo });
  }
  return pdfs;
}

// ---------------------------------------------------------------------------------------------
// Contexto da empresa e da licitação
// ---------------------------------------------------------------------------------------------
async function contexto(companyId, l) {
  const [{ rows: [emp] }, { rows: cnpjs }, { rows: notas }, { rows: [fav] }] = await Promise.all([
    db.query('SELECT name, palavras_chave, ufs_interesse FROM companies WHERE id=$1', [companyId]),
    db.query('SELECT id, cnpj, razao_social, uf, municipio, cnaes, palavras_chave FROM empresa_cnpjs WHERE company_id=$1 ORDER BY id', [companyId]),
    db.query('SELECT a.cnpj_id, a.nota, a.motivo FROM aderencias a JOIN empresa_cnpjs e ON e.id = a.cnpj_id WHERE e.company_id=$1 AND a.licitacao_id=$2', [companyId, l.id]),
    db.query('SELECT cnpj_id FROM favoritos WHERE company_id=$1 AND licitacao_id=$2', [companyId, l.id]),
  ]);
  const participante = fav && fav.cnpj_id;
  const nota = new Map(notas.map((n) => [n.cnpj_id, n]));
  const linhas = [`Empresa: ${emp ? emp.name : '—'}`];
  if (emp && emp.palavras_chave && emp.palavras_chave.length) linhas.push(`Produtos/serviços da empresa: ${emp.palavras_chave.join(', ')}`);
  if (emp && emp.ufs_interesse && emp.ufs_interesse.length) linhas.push(`UFs onde atende: ${emp.ufs_interesse.join(', ')}`);
  for (const c of cnpjs) {
    const cn = (c.cnaes || []).slice(0, 6).map((x) => x.descricao).filter(Boolean).join('; ');
    const n = nota.get(c.id);
    linhas.push(`- ${c.id === participante ? '[CNPJ QUE VAI PARTICIPAR] ' : ''}CNPJ ${c.cnpj} ${c.razao_social || ''} (${[c.municipio, c.uf].filter(Boolean).join('/')})` +
      `${c.palavras_chave && c.palavras_chave.length ? ` · produtos/serviços: ${c.palavras_chave.join(', ')}` : ''}` +
      `${cn ? ` · atividades: ${cn}` : ''}${n ? ` · nota de aderência ${n.nota}/5 (${n.motivo || ''})` : ''}`);
  }
  const d = (v) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'não informado');
  const lic = [
    `Objeto: ${l.objeto || '—'}`,
    l.informacao_complementar ? `Informações complementares: ${l.informacao_complementar}` : null,
    `Órgão: ${l.orgao_nome || '—'}${l.unidade_nome ? ` · ${l.unidade_nome}` : ''} (${[l.municipio, l.uf].filter(Boolean).join('/')}${l.esfera ? `, ${l.esfera}` : ''})`,
    `Número: ${l.numero || '—'}${l.processo ? ` · Processo ${l.processo}` : ''}`,
    `Modalidade: ${l.modalidade || '—'}${l.modo_disputa ? ` · Disputa: ${l.modo_disputa}` : ''}${l.srp ? ' · Registro de preços' : ''}`,
    `Valor estimado: ${l.valor_estimado ? Number(l.valor_estimado).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : 'não informado'}`,
    `Publicação: ${d(l.data_publicacao)} · Abertura das propostas: ${d(l.data_abertura)} · Propostas até: ${d(l.data_encerramento)}`,
  ].filter(Boolean);
  return { empresa: linhas.join('\n'), licitacao: lic.join('\n') };
}

// ---------------------------------------------------------------------------------------------
// Geração
// ---------------------------------------------------------------------------------------------
const emAndamento = new Set();

async function obter(companyId, licitacaoId) {
  const { rows: [p] } = await db.query(
    `SELECT p.*, u.name AS autor FROM pareceres_ia p LEFT JOIN users u ON u.id = p.solicitado_por
      WHERE p.company_id=$1 AND p.licitacao_id=$2`, [companyId, licitacaoId]);
  if (p && p.status === 'gerando' && Date.now() - new Date(p.atualizado_em).getTime() > TRAVADO_MIN * 60_000 && !emAndamento.has(`${companyId}:${licitacaoId}`)) {
    p.status = 'erro';
    p.erro = 'A geração foi interrompida. Clique em "Gerar de novo".';
  }
  return p || null;
}

/**
 * Inicia o parecer em segundo plano. Retorna { ok, erro? } na hora; o resultado fica em pareceres_ia.
 * Só gera para licitação acompanhada pela empresa.
 */
async function iniciar(companyId, licitacaoId, userId) {
  if (!configurado()) return { ok: false, erro: 'O parecer de IA não está configurado (falta a chave ANTHROPIC_API_KEY nos Secrets).' };
  const chave = `${companyId}:${licitacaoId}`;
  if (emAndamento.has(chave)) return { ok: true, jaRodando: true };
  const { rows: [fav] } = await db.query('SELECT 1 FROM favoritos WHERE company_id=$1 AND licitacao_id=$2', [companyId, licitacaoId]);
  if (!fav) return { ok: false, erro: 'O parecer de IA é feito só para licitações acompanhadas. Clique em "Acompanhar" primeiro.' };
  emAndamento.add(chave);
  await db.query(
    `INSERT INTO pareceres_ia (company_id, licitacao_id, status, solicitado_por, erro, atualizado_em)
     VALUES ($1,$2,'gerando',$3,NULL,now())
     ON CONFLICT (company_id, licitacao_id) DO UPDATE SET status='gerando', solicitado_por=$3, erro=NULL, atualizado_em=now()`,
    [companyId, licitacaoId, userId || null]);
  gerar(companyId, licitacaoId)
    .catch(async (e) => {
      console.error('[parecer]', e.status || '', e.message);
      await db.query(`UPDATE pareceres_ia SET status='erro', erro=$3, atualizado_em=now() WHERE company_id=$1 AND licitacao_id=$2`,
        [companyId, licitacaoId, mensagemErro(e)]).catch(() => {});
    })
    .finally(() => emAndamento.delete(chave));
  return { ok: true };
}

function mensagemErro(e) {
  let Anthropic;
  try { Anthropic = require('@anthropic-ai/sdk'); } catch { return 'Não consegui gerar o parecer agora. Tente de novo em instantes.'; }
  if (e instanceof Anthropic.AuthenticationError) return 'A chave ANTHROPIC_API_KEY é inválida. O administrador da plataforma precisa corrigi-la nos Secrets do Replit.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'A chave da Anthropic não tem permissão para este modelo, ou acabou o crédito da conta.';
  if (e instanceof Anthropic.RateLimitError) return 'Muitos pedidos ao mesmo tempo. Aguarde um minuto e clique em "Gerar de novo".';
  if (e instanceof Anthropic.BadRequestError && /credit|billing|saldo/i.test(e.message)) return 'A conta da Anthropic está sem crédito. O administrador da plataforma precisa adicionar crédito em console.anthropic.com.';
  if (e instanceof Anthropic.BadRequestError && /pdf|document|page/i.test(e.message)) return 'Os arquivos do edital não puderam ser lidos (PDF protegido, escaneado ou grande demais).';
  return e.publico || 'Não consegui gerar o parecer agora. Tente de novo em instantes.';
}

let semFallback = false;
async function chamarModelo(content) {
  const pedido = {
    model: MODELO,
    max_tokens: 32000,
    system: SISTEMA,
    messages: [{ role: 'user', content }],
    output_config: { effort: ESFORCO, format: { type: 'json_schema', schema: SCHEMA } },
    // Se o modelo principal recusar por engano, a própria API tenta de novo com um modelo alternativo.
    ...(semFallback ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }),
  };
  try {
    return await api().beta.messages.stream(pedido).finalMessage();
  } catch (e) {
    const Anthropic = require('@anthropic-ai/sdk');
    if (!semFallback && e instanceof Anthropic.BadRequestError && /fallback/i.test(e.message)) {
      semFallback = true;
      return chamarModelo(content);
    }
    throw e;
  }
}

async function gerar(companyId, licitacaoId) {
  const { rows: [l] } = await db.query('SELECT * FROM licitacoes WHERE id=$1', [licitacaoId]);
  if (!l) throw Object.assign(new Error('licitação não encontrada'), { publico: 'Licitação não encontrada.' });
  const pncp = await arquivosPncp(l.raw);
  const daEmpresa = await arquivosEmpresa(companyId, licitacaoId, MAX_BYTES_TOTAL - (pncp.total || 0));
  const pdfs = [...pncp.pdfs, ...daEmpresa];
  const ctx = await contexto(companyId, l);

  const content = [];
  for (const p of pdfs) {
    content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.buf.toString('base64') }, title: p.titulo.slice(0, 200) });
  }
  content.push({
    type: 'text',
    text: [
      pdfs.length ? `Acima estão ${pdfs.length} arquivo(s) do edital: ${pdfs.map((p) => p.titulo).join('; ')}.`
        : 'O edital completo não estava disponível para leitura; use apenas os dados abaixo e deixe isso claro em "base" e no veredito.',
      pncp.ignorados.length ? `Arquivos que não puderam ser lidos: ${pncp.ignorados.join('; ')}.` : '',
      '', 'DADOS DA LICITAÇÃO', ctx.licitacao, '', 'PERFIL DA EMPRESA', ctx.empresa, '',
      'Escreva o parecer.',
    ].filter((x) => x !== null).join('\n'),
  });

  const r = await chamarModelo(content);
  if (r.stop_reason === 'refusal') throw Object.assign(new Error('refusal'), { publico: 'A IA não conseguiu analisar este edital.' });
  if (r.stop_reason === 'max_tokens') throw Object.assign(new Error('max_tokens'), { publico: 'O parecer ficou longo demais. Tente de novo.' });
  const texto = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let parecer;
  try { parecer = JSON.parse(texto); } catch { throw Object.assign(new Error('json inválido'), { publico: 'A resposta da IA veio incompleta. Tente de novo.' }); }

  const arquivos = pdfs.map((p) => p.titulo);
  await db.query(
    `UPDATE pareceres_ia SET status='pronto', veredito=$3, conteudo=$4, arquivos=$5, ignorados=$6, modelo=$7, erro=NULL, atualizado_em=now()
      WHERE company_id=$1 AND licitacao_id=$2`,
    [companyId, licitacaoId, parecer.veredito, JSON.stringify(parecer), arquivos, pncp.ignorados, r.model || MODELO]);
  await preencherEtapa1(companyId, licitacaoId, parecer);
  return parecer;
}

// Preenche só os campos VAZIOS da etapa 1 (o que o usuário escreveu nunca é sobrescrito).
async function preencherEtapa1(companyId, licitacaoId, p) {
  await P.garantirFluxo(companyId, licitacaoId);
  const { rows: [e] } = await db.query('SELECT dados FROM processo_etapas WHERE company_id=$1 AND licitacao_id=$2 AND etapa=1', [companyId, licitacaoId]);
  if (!e) return;
  const d = e.dados || {};
  const novo = {};
  if (!d.resumo && p.resumo) novo.resumo = p.resumo;
  if (!d.pontos_atencao && p.pontos_atencao.length) novo.pontos_atencao = p.pontos_atencao.map((x) => `- ${x}`).join('\n');
  if (!d.riscos && p.riscos.length) novo.riscos = p.riscos.map((x) => `- ${x.descricao} (${x.gravidade === 'media' ? 'média' : x.gravidade})`).join('\n');
  if (!Object.keys(novo).length) return;
  await db.query(`UPDATE processo_etapas SET dados = dados || $3::jsonb, updated_at=now() WHERE company_id=$1 AND licitacao_id=$2 AND etapa=1`,
    [companyId, licitacaoId, JSON.stringify(novo)]);
}

module.exports = { configurado, iniciar, obter, VEREDITOS, TIPOS_EXIGENCIA, SCHEMA, _internos: { ehPdf, nomeDoCabecalho, contexto } };
