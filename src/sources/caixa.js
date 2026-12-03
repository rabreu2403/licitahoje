'use strict';
/**
 * Licitações CAIXA (tipo 'caixa'): os pregões e licitações da Caixa Econômica Federal.
 *
 * A Caixa é estatal (Lei 13.303) e disputa no portal próprio, o Licitações CAIXA (licitacoes.caixa.gov.br). No PNCP
 * ela só publica dispensas e inexigibilidades (conferido em dez/2026), então os pregões dela não chegam pelo PNCP.
 * O portal tem barreira anti-robô (Radware Bot Manager, que manda todo acesso automático para uma tela de
 * verificação) e não deve ser contornado. O que dá para ler são os avisos que a Caixa publica no DOU (seção 3),
 * que a fonte do DOU já guarda em avisos_diario.
 *
 * Regra do Roberto (2026-12-03): EXCEÇÃO à regra de que aviso de diário não vira licitação. Os avisos da Caixa no
 * DOU viram licitação desta fonte, com link para o portal. O Termo de Referência e o edital ficam no portal, e o
 * usuário envia o TR manualmente depois de acompanhar o edital (src/arquivos-licitacao.js, enviar()).
 *
 * Uma matéria do DOU pode trazer várias licitações ("LICITAÇÃO CAIXA Nº 293/2026 ... LICITAÇÃO CAIXA Nº 327/2026").
 * Cada bloco vira uma licitação. Avisos de venda de imóveis (leilão, "disputa aberta" de alienação) ficam de fora.
 *
 * Não acessa a internet: lê o banco. Por isso pega os avisos que a coleta do DOU gravou até a coleta anterior.
 * Para não duplicar: se o PNCP (ou outra fonte) já tem o mesmo número da Caixa, o bloco é pulado.
 *
 * config: { "dias": 45 }   (quantos dias de avisos do DOU reler a cada coleta)
 */

const { sem, dataBr } = require('./text');

const CNPJ_CAIXA = '00360305000104';
const ORGAO = 'CAIXA ECONÔMICA FEDERAL';
const PORTAL = 'https://www.licitacoes.caixa.gov.br';
const PLATAFORMA = 'Licitações CAIXA';

const RE_INICIO = /(?=LICITA[ÇC][ÃA]O\s+CAIXA\s+N[º°o.]*\s*\d)|(?=PREG[ÃA]O\s+ELETR[ÔO]NICO\s+N[º°o.]*\s*\d)/gi;
const RE_VENDA = /aviso de venda|leilao|disputa aberta|alienacao|maior oferta/;

const UF_POR_NOME = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF',
  'espirito santo': 'ES', goias: 'GO', maranhao: 'MA', 'mato grosso do sul': 'MS', 'mato grosso': 'MT', 'minas gerais': 'MG',
  para: 'PA', paraiba: 'PB', parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ', 'rio grande do norte': 'RN',
  'rio grande do sul': 'RS', rondonia: 'RO', roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};

/** Separa o texto da matéria em blocos, um por licitação. */
function separar(texto) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim();
  return t.split(RE_INICIO).map((b) => b.trim()).filter((b) => /^(LICITA|PREG)/i.test(b) && !RE_VENDA.test(sem(b)));
}

/** "dd/mm/aaaa" + a primeira hora antes dela no trecho que começa na palavra-chave. */
function dataHora(bloco, re) {
  const m = re.exec(bloco);
  if (!m) return null;
  const trecho = bloco.slice(m.index, m.index + 260);
  const d = /(\d{2})\/(\d{2})\/(\d{4})/.exec(trecho);
  if (!d) return null;
  const antes = trecho.slice(0, d.index);
  const h = /(\d{1,2})\s*(?::|h|horas?)\s*(\d{2})?/i.exec(antes.replace(/n[º°o]\s*\d+/gi, ''));
  const hh = h ? String(Math.min(23, Number(h[1]))).padStart(2, '0') : '12';
  const mm = h && h[2] ? h[2] : '00';
  const r = new Date(`${d[3]}-${d[2]}-${d[1]}T${hh}:${mm}:00-03:00`);
  return Number.isNaN(r.getTime()) ? null : r;
}

function ufDe(bloco) {
  const t = sem(bloco);
  const m = /(?:estado|estados) d[oae]s? ([a-z ]+?)(?:,|;|\.| e |\b(?:regiao|item)\b|$)/.exec(t);
  if (m) {
    const nome = Object.keys(UF_POR_NOME).sort((a, b) => b.length - a.length).find((n) => m[1].trim().startsWith(n));
    if (nome) return UF_POR_NOME[nome];
  }
  if (/distrito federal|\(df\)|brasilia\/df/.test(t)) return 'DF';
  return null;
}

function objetoDe(bloco) {
  const m = /objeto\s*:\s*(.+?)(?=\s*;?\s*(?:vig[êe]ncia\s*:|cred(?:\.|enciamento)\s*(?::|at[ée])|data e hor[áa]rio|recebimento d|propostas\s+at[ée]|processo(?: administrativo)?\s*(?:n[º°o.]*\s*)?:|disponibiliza|$))/i.exec(bloco);
  return m ? m[1].replace(/[;.\s]+$/, '').trim() : null;
}

/** Um bloco do aviso -> licitação no formato da coleta (veja pncp.js -> normalize). */
function normalizar(bloco, aviso) {
  const num = /N[º°o.]*\s*(\d{1,6})\s*\/\s*(\d{4})/i.exec(bloco);
  if (!num) return null;
  const numero = `${Number(num[1])}/${num[2]}`;
  const objeto = objetoDe(bloco);
  if (!objeto) return null;
  const raw = aviso.raw || {};
  const unidade = String(raw.categoria || '').split('/').pop().trim() || aviso.unidade_nome || null;
  const proc = /processo(?: administrativo)?\s*(?:n[º°o.]*\s*)?:?\s*(\d[\d./-]*\d)/i.exec(bloco);
  const email = /[\w.+-]+@caixa\.gov\.br/i.exec(bloco);
  const pregao = /preg[ãa]o/i.test(bloco);
  const encerramento = dataHora(bloco, /propostas/i);
  let abertura = dataHora(bloco, /lances?\b/i) || dataHora(bloco, /sess[ãa]o/i);
  // Erro de digitação no aviso (ex.: lances em 18/11 e propostas até 17/12): vale o fim das propostas.
  if (abertura && encerramento && abertura < encerramento) abertura = encerramento;
  return {
    chave: `caixa:${sem(unidade || 'caixa').replace(/[^a-z0-9]+/g, '-')}:${numero}`,
    numero,
    processo: proc ? proc[1] : null,
    objeto,
    informacao_complementar: `Licitação da Caixa (Lei 13.303) publicada no DOU. Edital, Termo de Referência e disputa no portal Licitações CAIXA (${PORTAL}).${email ? ` Contato: ${email[0]}.` : ''}`,
    modalidade_id: pregao ? 6 : null,
    modalidade: pregao ? 'Pregão - Eletrônico' : 'Licitação CAIXA (eletrônica, Lei 13.303)',
    situacao: 'Publicado',
    orgao_cnpj: CNPJ_CAIXA,
    orgao_nome: ORGAO,
    esfera: 'Federal',
    unidade_nome: unidade,
    uf: ufDe(bloco),
    data_publicacao: aviso.data_publicacao ? new Date(aviso.data_publicacao) : (dataBr(raw.data) || new Date()),
    data_abertura: abertura,
    data_encerramento: encerramento,
    link: aviso.link || null,
    link_origem: PORTAL,
    plataforma: PLATAFORMA,
    raw: { origem: 'dou', aviso_id: aviso.id, aviso_chave: aviso.chave, categoria: raw.categoria || null, texto: bloco.slice(0, 4000), envio_manual_tr: true },
  };
}

/** Licitações de um aviso do DOU da Caixa. */
function doAviso(aviso) {
  const texto = (aviso.raw && aviso.raw.texto) || aviso.objeto || '';
  const vistos = new Set();
  const out = [];
  for (const b of separar(texto)) {
    const it = normalizar(b, aviso);
    if (it && !vistos.has(it.chave)) { vistos.add(it.chave); out.push(it); }
  }
  return out;
}

const AVISOS_SQL = `
  SELECT id, chave, link, data_publicacao, unidade_nome, objeto, raw
    FROM avisos_diario
   WHERE data_publicacao >= now() - make_interval(days => $1::int)
     AND (raw->>'categoria' ILIKE '%Caixa Econ%mica Federal%' OR link_origem ILIKE '%licitacoes.caixa.gov.br%')
   ORDER BY id`;

// Mesma licitação já trazida por outra fonte (PNCP, Compras.gov.br...): número igual, da Caixa, sem esta fonte.
const JA_TEM_SQL = `
  SELECT numero FROM licitacoes
   WHERE orgao_cnpj = $1 AND numero = ANY($2::text[]) AND NOT (fontes && $3::text[])`;

async function* fetchAll({ fonte, maxPages, log = console.log, db = require('../db') }) {
  const cfg = (fonte && fonte.config) || {};
  const dias = Math.max(1, Math.min(365, Number(cfg.dias) || 45));
  const { rows: avisos } = await db.query(AVISOS_SQL, [maxPages && maxPages <= 2 ? Math.min(dias, 15) : dias]);
  const itens = avisos.flatMap(doAviso);
  const numeros = [...new Set(itens.map((i) => i.numero))];
  const { rows: outros } = numeros.length ? await db.query(JA_TEM_SQL, [CNPJ_CAIXA, numeros, [fonte.slug]]) : { rows: [] };
  const pular = new Set(outros.map((r) => r.numero));
  const novos = itens.filter((i) => !pular.has(i.numero));
  log(`  [${fonte.slug}] ${avisos.length} avisos da Caixa no DOU: ${itens.length} licitações${pular.size ? ` (${itens.length - novos.length} já vêm de outra fonte)` : ''}`);
  for (let i = 0; i < novos.length; i += 50) yield novos.slice(i, i + 50);
}

/** A licitação veio desta fonte (o TR é enviado manualmente)? */
const ehCaixa = (l) => !!l && (((l.fontes || []).some((f) => /^caixa/.test(f))) || !!(l.raw && l.raw.envio_manual_tr));

module.exports = { tipo: 'caixa', nome: 'Licitações CAIXA', fetchAll, separar, normalizar, doAviso, dataHora, ufDe, objetoDe, ehCaixa, PORTAL, CNPJ_CAIXA };
