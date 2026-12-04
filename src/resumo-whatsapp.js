'use strict';
/*
 * Resumo dos editais acompanhados em texto pronto para colar no WhatsApp.
 *   Como estamos com os editais:
 *   - Apelido, 15/12/2026 (faltam 11 dias) e R$ 120.000,00
 * Ordem: menos dias faltando primeiro; datas que já passaram e editais sem data vão para o fim.
 * Data da licitação = data da sessão informada na Etapa 2 (TR), senão "propostas até" (data_encerramento).
 */
const { moeda } = require('./format');
const { sugerirLocal } = require('./apelido');

const TZ = 'America/Sao_Paulo';
const diaBr = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const dataBr = new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, dateStyle: 'short' });

// Dias de calendário (horário de Brasília) entre hoje e a data.
function diasAte(d, agora = new Date()) {
  if (!d) return null;
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return null;
  const dia = (x) => Date.parse(`${diaBr.format(x)}T00:00:00Z`);
  return Math.round((dia(dt) - dia(agora)) / 86400000);
}

function textoDias(n) {
  if (n === null) return '';
  if (n === 0) return ' (é hoje)';
  if (n === 1) return ' (falta 1 dia)';
  if (n > 1) return ` (faltam ${n} dias)`;
  return n === -1 ? ' (foi ontem)' : ` (já passou há ${-n} dias)`;
}

// Data da licitação: a da sessão informada no fluxo (AAAA-MM-DD, dia de Brasília) vale mais que a do edital.
function dataLicitacao(it) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(it.data_sessao || ''))) return new Date(`${it.data_sessao}T12:00:00-03:00`);
  return it.data_edital || it.data_licitacao || null;
}

// itens: { apelido, data_sessao, data_edital, valor_estimado, orgao_nome, unidade_nome, orgao_sigla, municipio, objeto }
function montar(itens, agora = new Date()) {
  const linhas = itens.map((it) => {
    const quando = dataLicitacao(it);
    const dias = diasAte(quando, agora);
    const apelido = (it.apelido || sugerirLocal(it) || 'Edital').trim();
    const data = dias === null ? 'sem data' : `${dataBr.format(new Date(quando))}${textoDias(dias)}`;
    const valor = it.valor_estimado === null || it.valor_estimado === undefined || it.valor_estimado === '' ? 'valor não informado' : moeda(it.valor_estimado);
    // Chave de ordem: futuros/hoje primeiro (crescente), depois os que já passaram, por último sem data.
    const grupo = dias === null ? 2 : dias < 0 ? 1 : 0;
    return { grupo, dias: dias === null ? 0 : grupo === 1 ? -dias : dias, texto: `- ${apelido}, ${data} e ${valor}` };
  });
  linhas.sort((a, b) => a.grupo - b.grupo || a.dias - b.dias);
  const corpo = linhas.length ? linhas.map((l) => l.texto).join('\n') : '- Nenhum edital em análise no momento.';
  return `Como estamos com os editais:\n${corpo}`;
}

module.exports = { montar, diasAte, textoDias, dataLicitacao };
