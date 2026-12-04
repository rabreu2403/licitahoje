'use strict';
/**
 * Time de Licitação: os agentes de IA que trabalham nos editais junto com pessoas da empresa.
 *
 * Etapa 1 (esta): página com os agentes, job description editável (com histórico e "voltar ao padrão"),
 * chave Ativo/Pausado e pessoa parceira trocável a qualquer hora. O trabalho automático de cada
 * agente chega nas próximas etapas; os agentes só preparam e sugerem, nunca enviam nada ao órgão.
 *
 * A definição padrão fica aqui (AGENTES). A tabela agentes_time só guarda o que a empresa mudou;
 * agentes_time_historico guarda cada mudança (com a cópia do job description de cada versão).
 */
const db = require('./db');
const { AVATARES } = require('./avatares');
const POR_AVATAR = new Map(AVATARES.map((a) => [a.id, a]));

const GATILHOS = {
  filtro_perfil: 'Quando um edital novo passa no filtro do Perfil (nota 4 ou 5)',
  parecer_alana: 'Quando a Alana conclui um parecer "vale a pena"',
  acompanhamento: 'Quando um edital entra em Acompanhamento',
  estrategia_aprovada: 'Quando a estratégia de preço é aprovada',
  resultado_pregao: 'Quando sai o resultado do pregão',
  documento_vencendo: 'Quando um documento da empresa está para vencer',
  pedido: 'Só quando alguém pedir',
};

const AGENTES = [
  {
    codigo: 'gerente', icone: 'gerente', nome: 'Agente Gerente do Bid', cargo: 'Coordenação de cada edital',
    resumo: ['Acompanha cada edital do início ao resultado: prazo, etapa do fluxo e o que cada agente já entregou', 'Aponta o próximo passo e quem precisa agir', 'Manda ao Gestor do Bid um resumo diário do que vence e do que está parado'],
    missao: 'Coordenar o Time de Licitação em cada edital acompanhado: conferir prazos, a etapa do fluxo e as entregas da Alana, do Machado, do Vinicius, do Precificador e do Jurídico, apontar o próximo passo e avisar o Gestor do Bid do que está atrasado ou perto do prazo.',
    gatilhos: ['acompanhamento'], gestorBid: true,
    le: 'Editais acompanhados, etapas do fluxo, pareceres, revisões, documentos, propostas e minutas dos outros agentes.',
    entrega: 'Painel do bid com o próximo passo de cada edital e e-mail diário ao Gestor do Bid. Não usa IA: não gasta créditos.',
    etapa: 0,
  },
  {
    codigo: 'alana', icone: 'alana', nome: 'Agente Alana', cargo: 'Analista de Licitação',
    resumo: ['Lê os editais que passam no filtro do Perfil', 'Baixa Edital, Termo de Referência e Especificação Técnica', 'Escreve o parecer: vale a pena, exigências, prazos e riscos'],
    missao: 'Analisar os editais filtrados no Perfil, baixando todos os documentos que o edital tiver, principalmente o Edital, o Termo de Referência e a Especificação Técnica, e fazer um parecer: se vale a pena participar, exigências de habilitação, prazos, riscos e perguntas a esclarecer.',
    gatilhos: ['filtro_perfil', 'acompanhamento'], parceiroEmail: 'alana.oliveira@kron.digital',
    le: 'Documentos do edital publicados na fonte (PNCP, portais, Diários), arquivos anexados na Análise Inicial e o Perfil da empresa.',
    entrega: 'Parecer do edital com veredito, resumo, exigências, prazos, riscos e perguntas.',
    etapa: 2, config: { nota_minima: 4, limite_dia: 20 },
  },
  {
    codigo: 'machado', icone: 'machado', nome: 'Agente Machado', cargo: 'Especialista de Licitação',
    resumo: ['Revisa a recomendação da Alana: riscos e estratégia de preço', 'Confere nossa documentação e aponta fragilidades dos atestados', 'Depois do pregão: defesa se ganharmos, ou pontos para desclassificar quem ofertou melhor'],
    missao: 'Analisar os riscos e as melhores estratégias de precificação, revendo a recomendação da Agente Alana. Revisar a nossa documentação e verificar as fragilidades dos nossos atestados, recomendando ajustes. Após o pregão, garantir a revisão da nossa defesa se formos vitoriosos, ou buscar desclassificar quem fez ofertas melhores que a nossa.',
    gatilhos: ['parecer_alana', 'acompanhamento', 'resultado_pregao'], parceiroEmail: 'carlos.machado@blendit.com',
    le: 'Parecer da Alana, documentos do edital, nossos atestados e certidões (etapas de habilitação do fluxo), atas e propostas dos concorrentes.',
    entrega: 'Revisão de riscos, estratégia de preço sugerida, lista de fragilidades com ajustes e, após o pregão, pontos de defesa ou de recurso para o Jurídico.',
    etapa: 3, config: { limite_dia: 10 },
  },
  {
    codigo: 'precificador', icone: 'precificador', nome: 'Agente Precificador', cargo: 'Preço e proposta comercial',
    resumo: ['Monta a planilha de preços item a item', 'Gera a proposta comercial no modelo pedido pelo edital', 'Usa a estratégia de preço aprovada pelo Machado'],
    missao: 'Elaborar o preço da nossa proposta e gerar a proposta comercial conforme solicitado pelo edital, seguindo a estratégia de preço aprovada.',
    gatilhos: ['estrategia_aprovada'], gestorBid: true,
    le: 'Itens e modelo de proposta do edital, estratégia aprovada pelo Machado e preços de contratos anteriores do órgão.',
    entrega: 'Planilha de preços e proposta comercial em rascunho para o Gestor do Bid aprovar.',
    etapa: 4, config: { limite_dia: 10 },
  },
  {
    codigo: 'juridico', icone: 'juridico', nome: 'Agente Jurídico', cargo: 'Defesa, recursos e impugnações',
    resumo: ['Minutas de defesa da nossa documentação e do nosso preço', 'Recursos para desclassificar ofertas melhores que a nossa', 'Base: Lei 14.133, normas e políticas de cada órgão e decisões do TCU'],
    missao: 'Preparar minutas de defesa da nossa documentação e precificação conforme a legislação aplicável, observando as normas e políticas de contratação de cada órgão licitante e as decisões prévias do TCU. Buscar desclassificar quem fez ofertas melhores que a nossa, com a mesma base legal.',
    gatilhos: ['resultado_pregao', 'pedido'],
    le: 'Edital, atas, propostas e documentos dos concorrentes, pontos levantados pelo Machado, Lei 14.133, normas do órgão e jurisprudência do TCU.',
    entrega: 'Minutas de impugnação, contrarrazões, recursos e defesa, em rascunho.',
    etapa: 5, config: { limite_dia: 5 },
  },
  {
    codigo: 'vinicius', icone: 'vinicius', nome: 'Agente Vinicius', cargo: 'Documentação da empresa',
    resumo: ['Mantém em dia a documentação padrão de edital: certidões, balanço, contrato social, atestados', 'Avisa antes de cada documento vencer', 'Organiza o que cada edital pede e solicita o que estiver faltando'],
    missao: 'Manter em dia a documentação padrão de edital da empresa, organizar os documentos e solicitar os documentos faltantes.',
    gatilhos: ['documento_vencendo', 'acompanhamento'],
    le: 'Documentos da empresa por CNPJ (certidões, balanço, contrato social, atestados) e as exigências de cada edital acompanhado.',
    entrega: 'Avisos de vencimento, lista do que falta em cada edital e pedidos à pessoa responsável.',
    etapa: 6,
  },
];
const POR_CODIGO = new Map(AGENTES.map((a) => [a.codigo, a]));

// Ícones de traço (verde-limão sobre o círculo verde-mata).
const S = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
const ICONES = {
  gerente: `${S}<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/><path d="M3 21h6"/></svg>`,
  alana: `${S}<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5"/><path d="M14 3l5 5v3"/><path d="M14 3v5h5"/><path d="M8 12h4M8 16h2"/><circle cx="16.5" cy="16.5" r="3"/><path d="M18.7 18.7 21 21"/></svg>`,
  machado: `${S}<path d="M8 21h8"/><path d="M7 18h10"/><path d="M9 18c0-3 .5-5 1.5-7l-2-1.5L11 4l2.5 1 2 3.5-1.5 1.5c1 2 1.5 4 1.5 8"/></svg>`,
  precificador: `${S}<rect x="5" y="2.5" width="14" height="19" rx="2"/><rect x="8" y="5.5" width="8" height="4" rx=".6"/><path d="M8.5 13h.01M12 13h.01M15.5 13h.01M8.5 16.5h.01M12 16.5h.01M15.5 16.5v2"/></svg>`,
  juridico: `${S}<path d="M12 3v18M7 21h10M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0z"/><path d="M19 7l-3 7a3 3 0 0 0 6 0z"/></svg>`,
  vinicius: `${S}<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M8 14l2.5 2.5L16 11"/></svg>`,
};

const ehCodigo = (c) => POR_CODIGO.has(String(c));
const limpar = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').trim().slice(0, max);

/** Junta a definição padrão com o que a empresa mudou e com a pessoa parceira. */
function montar(padrao, linha, usuarios) {
  const l = linha || {};
  const ag = {
    ...padrao,
    nome: l.nome || padrao.nome,
    cargo: l.cargo || padrao.cargo,
    missao: l.missao || padrao.missao,
    regras: l.regras || '',
    gatilhos: Array.isArray(l.gatilhos) ? l.gatilhos.filter((g) => GATILHOS[g]) : padrao.gatilhos,
    ativo: linha ? l.ativo === true : false, // começa pausado (pedido do Roberto, 2026-12-04)
    versao: l.versao || 1,
    alteradoEm: linha ? l.alterado_em : null,
    alteradoPor: l.alterado_por_nome || null,
    personalizado: !!(l.nome || l.cargo || l.missao || l.regras || Array.isArray(l.gatilhos)),
    svg: ICONES[padrao.icone],
    avatar: (l.avatar && POR_AVATAR.get(l.avatar)) || null, // pessoa escolhida para o agente (20 opções); null = só o ícone
    config: { ...(padrao.config || {}), ...(l.config || {}) },
  };
  // Pessoa parceira: a escolhida pela empresa; enquanto ninguém escolheu, o padrão (e-mail sugerido ou Gestor do Bid).
  let parceiro = null; let gestorBid = false;
  if (l.parceiro_definido) {
    gestorBid = !!l.parceiro_gestor_bid;
    parceiro = l.parceiro_id ? usuarios.find((u) => u.id === l.parceiro_id) || null : null;
  } else if (padrao.gestorBid) {
    gestorBid = true;
  } else if (padrao.parceiroEmail) {
    parceiro = usuarios.find((u) => String(u.email).toLowerCase() === padrao.parceiroEmail) || null;
  }
  ag.parceiro = parceiro; ag.parceiroGestorBid = gestorBid;
  ag.parceiroSugerido = !l.parceiro_definido && !parceiro && padrao.parceiroEmail ? padrao.parceiroEmail : null;
  return ag;
}

async function usuariosDaEmpresa(companyId) {
  const { rows } = await db.query('SELECT id, name, email FROM users WHERE company_id = $1 AND active ORDER BY name', [companyId]);
  return rows;
}

/** Todos os agentes da empresa, na ordem do fluxo. */
async function listar(companyId) {
  const [usuarios, { rows }] = await Promise.all([
    usuariosDaEmpresa(companyId),
    db.query(`SELECT a.*, u.name AS alterado_por_nome FROM agentes_time a LEFT JOIN users u ON u.id = a.alterado_por WHERE a.company_id = $1`, [companyId]),
  ]);
  const linhas = new Map(rows.map((r) => [r.codigo, r]));
  return { agentes: AGENTES.map((p) => montar(p, linhas.get(p.codigo), usuarios)), usuarios };
}

async function obter(companyId, codigo) {
  const { agentes, usuarios } = await listar(companyId);
  return { agente: agentes.find((a) => a.codigo === codigo) || null, usuarios };
}

async function garantirLinha(q, companyId, codigo) {
  await q.query('INSERT INTO agentes_time (company_id, codigo) VALUES ($1, $2) ON CONFLICT DO NOTHING', [companyId, codigo]);
}

async function registrar(q, companyId, codigo, user, acao, detalhe, extra = {}) {
  await q.query(
    `INSERT INTO agentes_time_historico (company_id, codigo, acao, detalhe, versao, copia, user_id, user_nome)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [companyId, codigo, acao, detalhe || null, extra.versao || null, extra.copia ? JSON.stringify(extra.copia) : null, user ? user.id : null, user ? user.name : null]);
}

async function transacao(fn) {
  const c = await db.pool.connect();
  try {
    await c.query('BEGIN');
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { c.release(); }
}

/** Escolhe o avatar de pessoa do agente ('' ou id desconhecido = só o ícone). */
async function definirAvatar(companyId, codigo, avatarId, user) {
  if (!ehCodigo(codigo)) throw new Error('Agente desconhecido.');
  const av = POR_AVATAR.get(String(avatarId || '')) || null;
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    const { rows: [antes] } = await q.query('SELECT avatar FROM agentes_time WHERE company_id = $1 AND codigo = $2 FOR UPDATE', [companyId, codigo]);
    if ((antes.avatar || null) === (av ? av.id : null)) return false;
    await q.query('UPDATE agentes_time SET avatar = $3, alterado_por = $4, alterado_em = now() WHERE company_id = $1 AND codigo = $2', [companyId, codigo, av ? av.id : null, user ? user.id : null]);
    await registrar(q, companyId, codigo, user, 'avatar', av ? `${av.grupo}: ${av.nome}` : 'só o ícone');
    return true;
  });
}

/** Liga ou pausa o agente. */
async function definirAtivo(companyId, codigo, ativo, user) {
  if (!ehCodigo(codigo)) throw new Error('Agente desconhecido.');
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    const { rows: [antes] } = await q.query('SELECT ativo FROM agentes_time WHERE company_id = $1 AND codigo = $2 FOR UPDATE', [companyId, codigo]);
    if (antes.ativo === !!ativo) return false;
    await q.query('UPDATE agentes_time SET ativo = $3, alterado_por = $4, alterado_em = now() WHERE company_id = $1 AND codigo = $2', [companyId, codigo, !!ativo, user ? user.id : null]);
    await registrar(q, companyId, codigo, user, ativo ? 'ativado' : 'pausado');
    return true;
  });
}

/**
 * Troca a pessoa parceira. `valor`: id de um usuário da empresa, 'gestor_bid' (Gestor do Bid de cada
 * edital) ou vazio (sem pessoa parceira).
 */
async function definirParceiro(companyId, codigo, valor, user) {
  if (!ehCodigo(codigo)) throw new Error('Agente desconhecido.');
  const v = String(valor == null ? '' : valor).trim();
  let parceiroId = null; let gestor = false; let detalhe = 'sem pessoa parceira';
  if (v === 'gestor_bid') { gestor = true; detalhe = 'Gestor do Bid de cada edital'; } else if (v) {
    const { rows: [u] } = await db.query('SELECT id, name, email FROM users WHERE id = $1 AND company_id = $2 AND active', [Number(v) || 0, companyId]);
    if (!u) throw new Error('Escolha uma pessoa da sua empresa.');
    parceiroId = u.id; detalhe = `${u.name} (${u.email})`;
  }
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    await q.query(`UPDATE agentes_time SET parceiro_id = $3, parceiro_gestor_bid = $4, parceiro_definido = true, alterado_por = $5, alterado_em = now()
                    WHERE company_id = $1 AND codigo = $2`, [companyId, codigo, parceiroId, gestor, user ? user.id : null]);
    await registrar(q, companyId, codigo, user, 'parceiro', detalhe);
    return detalhe;
  });
}

/** Salva o job description (nova versão). Campos vazios voltam ao texto padrão. */
async function salvarJob(companyId, codigo, dados, user) {
  const padrao = POR_CODIGO.get(codigo);
  if (!padrao) throw new Error('Agente desconhecido.');
  const nome = limpar(dados.nome, 80); const cargo = limpar(dados.cargo, 120);
  const missao = limpar(dados.missao, 4000); const regras = limpar(dados.regras, 4000);
  const lista = [].concat(dados.gatilhos || []).map(String).filter((g) => GATILHOS[g]);
  const gatilhos = [...new Set(lista)];
  const nulo = (v, p) => (v && v !== p ? v : null);
  const mesmosGatilhos = gatilhos.length === padrao.gatilhos.length && gatilhos.every((g) => padrao.gatilhos.includes(g));
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    const { rows: [r] } = await q.query(
      `UPDATE agentes_time SET nome = $3, cargo = $4, missao = $5, regras = $6, gatilhos = $7, versao = versao + 1, alterado_por = $8, alterado_em = now()
        WHERE company_id = $1 AND codigo = $2 RETURNING versao`,
      [companyId, codigo, nulo(nome, padrao.nome), nulo(cargo, padrao.cargo), nulo(missao, padrao.missao), regras || null,
        mesmosGatilhos ? null : gatilhos, user ? user.id : null]);
    const copia = { nome: nome || padrao.nome, cargo: cargo || padrao.cargo, missao: missao || padrao.missao, regras, gatilhos };
    await registrar(q, companyId, codigo, user, 'job', null, { versao: r.versao, copia });
    return r.versao;
  });
}

/** Volta o job description ao texto padrão (mantém ativo/pausado e a pessoa parceira). */
async function voltarAoPadrao(companyId, codigo, user) {
  const padrao = POR_CODIGO.get(codigo);
  if (!padrao) throw new Error('Agente desconhecido.');
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    const { rows: [r] } = await q.query(
      `UPDATE agentes_time SET nome = NULL, cargo = NULL, missao = NULL, regras = NULL, gatilhos = NULL, versao = versao + 1, alterado_por = $3, alterado_em = now()
        WHERE company_id = $1 AND codigo = $2 RETURNING versao`, [companyId, codigo, user ? user.id : null]);
    const copia = { nome: padrao.nome, cargo: padrao.cargo, missao: padrao.missao, regras: '', gatilhos: padrao.gatilhos };
    await registrar(q, companyId, codigo, user, 'padrao', null, { versao: r.versao, copia });
    return r.versao;
  });
}

async function historico(companyId, codigo, limite = 100) {
  const { rows } = await db.query(
    `SELECT h.*, coalesce(u.name, h.user_nome) AS quem FROM agentes_time_historico h LEFT JOIN users u ON u.id = h.user_id
      WHERE h.company_id = $1 AND h.codigo = $2 ORDER BY h.criado_em DESC, h.id DESC LIMIT $3`, [companyId, codigo, limite]);
  return rows;
}

/** Instrução do agente para a IA (usada pelas próximas etapas): job description + regras da empresa. */
function instrucao(ag) {
  const partes = [`Você é o ${ag.nome}, ${ag.cargo}, do Time de Licitação da empresa.`, `Missão: ${ag.missao}`];
  if (ag.regras) partes.push(`Regras e observações da empresa (siga sempre):\n${ag.regras}`);
  partes.push('Você só prepara e sugere: nada é enviado ao órgão nem aplicado sem a aprovação da pessoa parceira.');
  return partes.join('\n\n');
}

/** Ajustes de trabalho do agente (ex.: Alana: nota mínima e limite de pareceres por dia). */
async function salvarConfig(companyId, codigo, dados, user) {
  const padrao = POR_CODIGO.get(codigo);
  if (!padrao || !padrao.config) throw new Error('Este agente não tem ajustes.');
  const cfg = {};
  if ('nota_minima' in padrao.config) cfg.nota_minima = Math.min(5, Math.max(3, parseInt(dados.nota_minima, 10) || padrao.config.nota_minima));
  if ('limite_dia' in padrao.config) cfg.limite_dia = Math.min(200, Math.max(1, parseInt(dados.limite_dia, 10) || padrao.config.limite_dia));
  return transacao(async (q) => {
    await garantirLinha(q, companyId, codigo);
    const { rows: [a] } = await q.query('SELECT config FROM agentes_time WHERE company_id = $1 AND codigo = $2 FOR UPDATE', [companyId, codigo]);
    const antes = { ...padrao.config, ...(a.config || {}) };
    const mudou = Object.keys(cfg).filter((k) => antes[k] !== cfg[k]);
    if (!mudou.length) return false;
    await q.query('UPDATE agentes_time SET config = config || $3::jsonb, alterado_por = $4, alterado_em = now() WHERE company_id = $1 AND codigo = $2',
      [companyId, codigo, JSON.stringify(cfg), user ? user.id : null]);
    const nomes = { nota_minima: 'nota mínima', limite_dia: 'limite por dia' };
    await registrar(q, companyId, codigo, user, 'ajustes', mudou.map((k) => `${nomes[k]}: ${antes[k]} → ${cfg[k]}`).join('; '));
    return true;
  });
}

const ACOES = { ajustes: 'Ajustes de trabalho', job: 'Job description alterado', padrao: 'Voltou ao padrão', ativado: 'Ativado', pausado: 'Pausado', parceiro: 'Pessoa parceira', avatar: 'Avatar' };

module.exports = { definirAvatar, AVATARES, salvarConfig, AGENTES, GATILHOS, ACOES, ICONES, ehCodigo, listar, obter, definirAtivo, definirParceiro, salvarJob, voltarAoPadrao, historico, instrucao, montar };
