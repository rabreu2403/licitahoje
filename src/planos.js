'use strict';
// Planos de assinatura do LicitaOK.
// Por enquanto só o plano Grátis está ativo (teste da plataforma). Os planos pagos aparecem
// na página de planos com o aviso "em breve" e ainda não podem ser contratados.

const PLANOS = [
  {
    id: 'gratis', nome: 'Grátis', precoMensal: 0, disponivel: true,
    resumo: 'Para testar a plataforma com a sua empresa, sem custo.',
    alertaWhatsapp: false,
    recursos: ['Busca de licitações com nota de aderência', 'Ajuste de filtro por IA', 'Parecer do edital por IA', 'Alertas por e-mail (sem WhatsApp)', 'Fluxo de análise das licitações acompanhadas', 'Sem cartão de crédito'],
  },
  {
    id: 'essencial', nome: 'Essencial', precoMensal: 49, disponivel: false,
    resumo: 'Para quem está começando a disputar licitações.',
    recursos: ['1 CNPJ', '2 usuários', 'Busca, nota de aderência e aprendizado', 'Ajuste de filtro e parecer do edital por IA', 'Alertas por e-mail e WhatsApp', 'Até 5 licitações no fluxo de 6 etapas', 'Suporte por e-mail'],
  },
  {
    id: 'profissional', nome: 'Profissional', precoMensal: 99, disponivel: false, destaque: true,
    resumo: 'Para empresas que disputam licitações todo mês.',
    recursos: ['Até 3 CNPJs', '5 usuários e equipes', 'Busca, nota de aderência e aprendizado', 'Ajuste de filtro e parecer do edital por IA', 'Alertas por e-mail e WhatsApp', 'Até 30 licitações no fluxo de 6 etapas', 'Suporte por e-mail e WhatsApp'],
  },
  {
    id: 'empresarial', nome: 'Empresarial', precoMensal: 199, disponivel: false,
    resumo: 'Para grupos com vários CNPJs e equipes maiores.',
    recursos: ['Até 10 CNPJs', '15 usuários e equipes', 'Busca, nota de aderência e aprendizado', 'Ajuste de filtro e parecer do edital por IA', 'Alertas por e-mail e WhatsApp', 'Licitações ilimitadas no fluxo de 6 etapas', 'Suporte prioritário'],
  },
];

const PLANO_PADRAO = 'gratis';

// Pacotes de horas de suporte com especialista em licitação e equipe jurídica, por videochamada.
// Quanto maior o pacote, menor o preço por hora (R$ 400/h no de 3h até R$ 200/h no de 50h).
const PACOTES_HORAS = [
  { horas: 3, precoHora: 400 },
  { horas: 5, precoHora: 350 },
  { horas: 10, precoHora: 300 },
  { horas: 20, precoHora: 250 },
  { horas: 50, precoHora: 200 },
].map((p) => ({ ...p, total: p.horas * p.precoHora, disponivel: false }));

// O plano dá direito a alertas por WhatsApp? (o Grátis não dá)
function temAlertaWhatsapp(id) {
  return plano(id).alertaWhatsapp !== false;
}

function plano(id) {
  return PLANOS.find((p) => p.id === id) || PLANOS.find((p) => p.id === PLANO_PADRAO);
}

function precoBRL(valor) {
  return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

module.exports = { PLANOS, PLANO_PADRAO, PACOTES_HORAS, plano, precoBRL, temAlertaWhatsapp };
