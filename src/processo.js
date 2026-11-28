'use strict';
// Fluxo monitorado das licitações selecionadas: definição das etapas, checklists padrão e progresso.
const db = require('./db');

const ETAPAS = {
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

// Cria as etapas e os checklists padrão na primeira vez que o fluxo é aberto.
async function garantirFluxo(companyId, licitacaoId) {
  const { rows } = await db.query('SELECT 1 FROM processo_etapas WHERE company_id=$1 AND licitacao_id=$2 LIMIT 1', [companyId, licitacaoId]);
  if (rows.length) return;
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

// Progresso: etapas concluídas / etapas aplicáveis.
function progresso(etapas) {
  const aplic = etapas.filter((e) => e.status !== 'nao_aplica');
  const feitas = aplic.filter((e) => e.status === 'concluida').length;
  return { feitas, total: aplic.length, pct: aplic.length ? Math.round((feitas / aplic.length) * 100) : 0 };
}

module.exports = { ETAPAS, STATUS_ETAPA, SITUACAO_ITEM, STATUS_QUEST, STATUS_CONT, TIPOS_CONT, CHECKLIST_PADRAO, garantirFluxo, progresso };
