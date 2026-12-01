'use strict';
// Fluxo monitorado das licitações selecionadas: definição das etapas, checklists padrão e progresso.
const db = require('./db');

// A chave é o código guardado no banco; o número mostrado na tela é chave + 1.
// A Análise Inicial entrou depois como primeira etapa (chave 0), para não mexer nos dados já gravados nas etapas 1 a 6.
const ETAPAS = {
  0: { nome: 'Análise Inicial (parecer da equipe)', curto: 'Análise Inicial' },
  1: { nome: 'Análise do termo de referência', curto: 'Termo de referência' },
  2: { nome: 'Habilitação econômico-financeira', curto: 'Hab. econ.-financeira' },
  3: { nome: 'Habilitação técnica', curto: 'Hab. técnica' },
  4: { nome: 'Questionamentos próprios e de terceiros', curto: 'Questionamentos' },
  5: { nome: 'Precificação dos itens', curto: 'Precificação' },
  6: { nome: 'Contestações e defesas jurídicas', curto: 'Contestações' },
};

const STATUS_ETAPA = { pendente: 'Não iniciada', andamento: 'Em andamento', concluida: 'Concluída', nao_aplica: 'Não se aplica' };
const SITUACAO_ITEM = { pendente: 'Pendente', atendido: 'Atendido', nao_atendido: 'Não atendido', nao_aplica: 'Não se aplica' };
const STATUS_QUEST = { rascunho: 'Rascunho', enviado: 'Enviado', respondido: 'Respondido', sem_resposta: 'Sem resposta no prazo' };
const STATUS_CONT = { em_elaboracao: 'Em elaboração', protocolado: 'Protocolado', deferido: 'Deferido', indeferido: 'Indeferido', parcial: 'Parcialmente deferido', arquivado: 'Arquivado' };
const TIPOS_CONT = ['Impugnação ao edital', 'Recurso administrativo', 'Contrarrazões', 'Intenção de recurso', 'Representação ao Tribunal de Contas', 'Mandado de segurança', 'Defesa em processo sancionador', 'Outro'];

// Checklists sugeridos (o usuário pode incluir, editar e apagar itens).
const CHECKLIST_PADRAO = {
  1: [
    'Objeto e especificações técnicas entendidos',
    'Quantitativos, locais e condições de entrega/execução',
    'Prazos de entrega/execução e vigência do contrato',
    'Critério de julgamento, modo de disputa e lotes/itens',
    'Exclusividade ME/EPP, cota reservada, consórcio e subcontratação',
    'Exigência de amostra ou prova de conceito',
    'Visita técnica (obrigatória ou facultativa)',
    'Garantia de proposta e de contrato',
    'Condições de pagamento, reajuste e repactuação',
    'Penalidades, multas e riscos contratuais',
  ],
  2: [
    'Balanço patrimonial e demonstrações contábeis do último exercício',
    'Índices de liquidez (LG, SG e LC) iguais ou superiores ao exigido',
    'Capital social ou patrimônio líquido mínimo exigido',
    'Certidão negativa de falência e recuperação judicial',
    'Garantia de proposta (se exigida)',
    'Regularidade fiscal federal (CND RFB/PGFN)',
    'Regularidade com o FGTS (CRF)',
    'Certidão negativa de débitos trabalhistas (CNDT)',
    'Regularidade fiscal estadual e municipal',
    'SICAF atualizado',
  ],
  3: [
    'Atestados de capacidade técnico-operacional (empresa)',
    'Atestados de capacidade técnico-profissional / CAT (responsável técnico)',
    'Registro no conselho profissional (CREA, CRA, CRQ etc.)',
    'Indicação da equipe técnica e vínculo do responsável técnico',
    'Declaração de visita técnica ou de conhecimento do local',
    'Certificações e registros exigidos (ISO, ANVISA, INMETRO etc.)',
    'Catálogos, fichas técnicas e manuais dos produtos',
    'Amostras ou prova de conceito preparadas',
  ],
};

const numero = (etapa) => Number(etapa) + 1;

// Etapa a destacar no card do acompanhamento: a primeira em andamento; se nenhuma, a próxima não iniciada.
// Fluxo nunca aberto (sem etapas gravadas) = Análise Inicial não iniciada; tudo resolvido = null.
function etapaAtual({ etapa_andamento: andamento, etapa_pendente: pendente, total_etapas: total }) {
  const fazendo = andamento !== null && andamento !== undefined;
  const e = fazendo ? Number(andamento) : (pendente !== null && pendente !== undefined ? Number(pendente) : (total ? null : 0));
  if (e === null || !ETAPAS[e]) return null;
  return { etapa: e, numero: numero(e), nome: ETAPAS[e].curto, status: fazendo ? 'andamento' : 'pendente', texto: fazendo ? 'em andamento' : 'próxima, não iniciada' };
}
const PRIMEIRA = 0;
const ULTIMA = 6;
// Lê o número da etapa da URL/formulário; inválido = primeira etapa.
function etapaValida(v) {
  const n = parseInt(v, 10);
  return Number.isInteger(n) && ETAPAS[n] ? n : PRIMEIRA;
}

// Cria as etapas e os checklists padrão na primeira vez que o fluxo é aberto.
// Fluxos antigos (de 6 etapas) ganham só a etapa que falta; nada do que já existe é alterado.
async function garantirFluxo(companyId, licitacaoId) {
  const { rows } = await db.query('SELECT etapa FROM processo_etapas WHERE company_id=$1 AND licitacao_id=$2', [companyId, licitacaoId]);
  if (rows.length) {
    for (const e of Object.keys(ETAPAS)) {
      if (!rows.some((r) => r.etapa === Number(e))) {
        await db.query('INSERT INTO processo_etapas (company_id, licitacao_id, etapa) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, licitacaoId, e]);
      }
    }
    return;
  }
  await db.tx(async (c) => {
    for (const e of Object.keys(ETAPAS)) {
      await c.query('INSERT INTO processo_etapas (company_id, licitacao_id, etapa) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [companyId, licitacaoId, e]);
    }
    for (const [e, itens] of Object.entries(CHECKLIST_PADRAO)) {
      for (let i = 0; i < itens.length; i++) {
        await c.query('INSERT INTO processo_checklist (company_id, licitacao_id, etapa, descricao, ordem) VALUES ($1,$2,$3,$4,$5)',
          [companyId, licitacaoId, e, itens[i], i]);
      }
    }
  });
}

// A situação da etapa Análise Inicial acompanha o pedido de parecer:
// pedido feito = Em andamento; todos responderam = Concluída. "Não se aplica" escolhido à mão é respeitado.
async function sincronizarAnalise(companyId, licitacaoId, { novoPedido = false } = {}) {
  const { rows: [a] } = await db.query(
    `SELECT a.id, count(p.*)::int AS total, count(p.respondido_em)::int AS resp
       FROM analises a LEFT JOIN analise_pareceres p ON p.analise_id = a.id
      WHERE a.company_id = $1 AND a.licitacao_id = $2 GROUP BY a.id, a.criado_em ORDER BY a.criado_em DESC LIMIT 1`, [companyId, licitacaoId]);
  if (!a) return;
  const alvo = a.total && a.resp === a.total ? 'concluida' : 'andamento';
  const podeMudar = novoPedido ? ['pendente', 'andamento', 'concluida'] : ['pendente', 'andamento'];
  await db.query(
    `UPDATE processo_etapas SET status = $3, updated_at = now()
      WHERE company_id = $1 AND licitacao_id = $2 AND etapa = 0 AND status <> $3 AND status = ANY($4)`,
    [companyId, licitacaoId, alvo, podeMudar]);
}

// Progresso: etapas concluídas / etapas aplicáveis.
function progresso(etapas) {
  const aplic = etapas.filter((e) => e.status !== 'nao_aplica');
  const feitas = aplic.filter((e) => e.status === 'concluida').length;
  return { feitas, total: aplic.length, pct: aplic.length ? Math.round((feitas / aplic.length) * 100) : 0 };
}

module.exports = { ETAPAS, STATUS_ETAPA, SITUACAO_ITEM, STATUS_QUEST, STATUS_CONT, TIPOS_CONT, CHECKLIST_PADRAO, garantirFluxo, progresso,
  numero, etapaAtual, etapaValida, sincronizarAnalise, PRIMEIRA, ULTIMA };
