'use strict';
/**
 * Separa os avisos de licitação do TEXTO CORRIDO de um diário oficial (texto extraído do PDF,
 * como o do Querido Diário ou o dos diários estaduais que só publicam PDF).
 *
 * Um aviso começa numa linha de título ("AVISO DE LICITAÇÃO", "AVISO DE ABERTURA", "AVISO DE PREGÃO
 * ELETRÔNICO", "AVISO DE DISPENSA", "EDITAL DE CHAMAMENTO PÚBLICO"...) e vai até o próximo título de
 * matéria (EXTRATO, PORTARIA, RESULTADO, outro AVISO...) ou até TAMANHO_MAXIMO caracteres.
 * Cabeçalhos e rodapés de página (linhas que se repetem muitas vezes) são retirados antes.
 * O órgão é o último título de órgão (SECRETARIA..., FUNDAÇÃO..., PREFEITURA...) visto antes do aviso.
 */
const { sem, hash } = require('./text');

const TAMANHO_MAXIMO = 4000;

// Título que abre um aviso de licitação (comparado sem acento, em minúsculas, no começo da linha).
const INICIO = /^(aviso\s+de\s+(licitacao|abertura|reabertura|republicacao|pregao|concorrencia|tomada de precos|convite|leilao|dispensa|contratacao direta|chamamento|chamada publica|credenciamento|edital|selecao)|edital\s+de\s+(chamamento|credenciamento|licitacao)|chamamento\s+publico\s+n|chamada\s+publica\s+n|aviso\s*[-–:]\s*(pregao|concorrencia|licitacao))/;

// Título de qualquer matéria (fecha o aviso anterior).
const MATERIA = /^(aviso|extrato|portaria|decreto|resolucao|resultado|homologacao|adjudicacao|termo\s|ata\s|ata$|lei\s|errata|retificacao|despacho|contrato\s|convenio|edital|instrucao normativa|deliberacao|comunicado|julgamento|ratificacao|revogacao|anulacao|notificacao|intimacao|apostilamento|aditivo|ordem de|parecer|acordo|sumula|ato\s|atos\s|nomea|exonera|designa|dispensa\s+de\s+licitacao|inexigibilidade|chamamento|chamada publica)/;

// Linha que nomeia um órgão (para preencher orgao_nome).
const ORGAO = /^(secretaria|fundacao|instituto|companhia|agencia|empresa|servico|departamento|universidade|hospital|policia|corpo de bombeiros|procuradoria|controladoria|gabinete|camara|tribunal|defensoria|ministerio publico|assembleia|autarquia|superintendencia|coordenadoria|fundo|prefeitura|conselho|subprefeitura|administracao regional|guarda|consorcio|junta|loteria|imprensa oficial|casa civil|casa militar|vice-governadoria|governadoria)\b/;

function ehMaiuscula(l) {
  const letras = l.replace(/[^A-Za-zÀ-ÿ]/g, '');
  if (letras.length < 6) return false;
  const maius = letras.replace(/[^A-ZÀ-Þ]/g, '').length;
  return maius / letras.length >= 0.8;
}

// Tira cabeçalho/rodapé de página: linhas que se repetem 4+ vezes ("DIÁRIO OFICIAL ... Nº 221"), "Página 5".
function limparCabecalhos(linhas) {
  const conta = new Map();
  for (const l of linhas) { const k = l.trim(); if (k.length >= 6) conta.set(k, (conta.get(k) || 0) + 1); }
  return linhas.filter((l) => {
    const k = l.trim();
    if (/^p[aá]gina\s+\d+(\s+de\s+\d+)?$/i.test(k) || /^\d{1,4}$/.test(k)) return false;
    return !(k.length >= 6 && conta.get(k) >= 4 && !INICIO.test(sem(k)));
  });
}

const compacta = (s) => s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();

/**
 * texto -> [{ id, titulo, texto, orgao }]
 * opcoes.base: identificador estável do documento (ex.: data), entra no id junto com o conteúdo.
 */
function separarAvisos(texto, { base = '' } = {}) {
  const linhas = limparCabecalhos(String(texto || '').replace(/\r/g, '').split('\n'));
  const avisos = [];
  let orgao = null;
  let atual = null;
  const fechar = () => {
    if (!atual) return;
    const corpo = compacta(atual.linhas.join('\n')).slice(0, TAMANHO_MAXIMO);
    if (corpo.replace(/\s/g, '').length >= 40) {
      avisos.push({ id: hash(`${base}|${atual.titulo}|${corpo.slice(0, 600)}`), titulo: atual.titulo, texto: corpo, orgao: atual.orgao });
    }
    atual = null;
  };
  for (const bruta of linhas) {
    const l = bruta.trim();
    if (!l) continue;
    const s = sem(l);
    const curta = l.length <= 160;
    if (curta && INICIO.test(s)) {
      fechar();
      atual = { titulo: l.replace(/\s+/g, ' '), linhas: [], orgao, tam: 0 };
      continue;
    }
    if (curta && ehMaiuscula(l)) {
      if (atual && atual.tam > 80 && MATERIA.test(s)) fechar();
      if (ORGAO.test(s) && l.length <= 140 && (!atual || atual.tam > 200)) { fechar(); orgao = l.replace(/\s+/g, ' '); continue; }
    }
    if (atual) {
      atual.linhas.push(l);
      atual.tam += l.length;
      if (atual.tam >= TAMANHO_MAXIMO) fechar();
    }
  }
  fechar();
  return avisos;
}

module.exports = { separarAvisos, limparCabecalhos, ehMaiuscula, INICIO, TAMANHO_MAXIMO };
