'use strict';
// Planos de assinatura do LicitaOK.
// Por enquanto só o plano Grátis está ativo (teste da plataforma). Os planos pagos aparecem
// na página de planos com o aviso "em breve" e ainda não podem ser contratados.

const PLANOS = [
  {
    id: 'gratis', nome: 'Grátis', precoMensal: 0, disponivel: true,
    resumo: 'Para testar a plataforma com a sua empresa, sem custo.',
    recursos: ['Busca de licitações com nota de aderência', 'Alertas por e-mail e WhatsApp', 'Fluxo de análise das licitações acompanhadas', 'Sem cartão de crédito'],
  },
  {
    id: 'essencial', nome: 'Essencial', precoMensal: 197, disponivel: false,
    resumo: 'Para quem está começando a disputar licitações.',
    recursos: ['1 CNPJ', '2 usuários', 'Busca, nota de aderência e aprendizado', 'Alertas por e-mail e WhatsApp', 'Até 5 licitações no fluxo de 6 etapas', 'Suporte por e-mail'],
  },
  {
    id: 'profissional', nome: 'Profissional', precoMensal: 397, disponivel: false, destaque: true,
    resumo: 'Para empresas que disputam licitações todo mês.',
    recursos: ['Até 3 CNPJs', '5 usuários e equipes', 'Busca, nota de aderência e aprendizado', 'Alertas por e-mail e WhatsApp', 'Até 30 licitações no fluxo de 6 etapas', 'Suporte por e-mail e WhatsApp'],
  },
  {
    id: 'empresarial', nome: 'Empresarial', precoMensal: 797, disponivel: false,
    resumo: 'Para grupos com vários CNPJs e equipes maiores.',
    recursos: ['Até 10 CNPJs', '15 usuários e equipes', 'Busca, nota de aderência e aprendizado', 'Alertas por e-mail e WhatsApp', 'Licitações ilimitadas no fluxo de 6 etapas', 'Suporte prioritário'],
  },
];

const PLANO_PADRAO = 'gratis';

function plano(id) {
  return PLANOS.find((p) => p.id === id) || PLANOS.find((p) => p.id === PLANO_PADRAO);
}

function precoBRL(valor) {
  return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

module.exports = { PLANOS, PLANO_PADRAO, plano, precoBRL };
