'use strict';
/**
 * Proteção dos dados nas atualizações.
 *
 * O schema.sql roda a cada vez que o app inicia (e depois de cada "npm run atualizar").
 * Por isso ele só pode CRIAR coisas que ainda não existem: nunca apagar, esvaziar ou
 * reescrever dados. Esta função lista os comandos perigosos encontrados no SQL; o app
 * se recusa a migrar se houver algum, e o teste test/protecao-dados.test.js também falha.
 *
 * Precisa mesmo mudar um dado existente? Faça uma migração de dados em src/migracoes.js
 * (roda uma única vez, com backup antes) e nunca use DELETE/TRUNCATE/DROP nela.
 */

// Remove comentários e textos entre aspas para não confundir palavras dentro deles com comandos.
function limpar(sql) {
  return String(sql)
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

function comandos(sql) {
  return limpar(sql).split(';').map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const REGRAS = [
  [/\bDROP\s+(TABLE|SCHEMA|DATABASE|COLUMN|VIEW|MATERIALIZED|SEQUENCE|TYPE|OWNED)\b/i, 'DROP apaga tabela/coluna e os dados dela'],
  [/\bDROP\s+(?!INDEX|CONSTRAINT|DEFAULT|NOT\s+NULL|TRIGGER|FUNCTION|EXPRESSION|IDENTITY)\w/i, 'DROP pode apagar dados'],
  [/\bTRUNCATE\b/i, 'TRUNCATE esvazia a tabela'],
  [/\bDELETE\s+FROM\b/i, 'DELETE apaga linhas existentes'],
  [/\bUPDATE\s+(ONLY\s+)?\w+(\.\w+)?\s+((AS\s+)?\w+\s+)?SET\b/i, 'UPDATE reescreve dados existentes a cada inicialização'],
  [/\bALTER\s+COLUMN\s+\w+\s+(SET\s+DATA\s+)?TYPE\b/i, 'mudar o tipo da coluna pode perder dados'],
  [/\bRENAME\b/i, 'renomear tabela/coluna quebra os dados já guardados'],
  [/\bCREATE\s+(UNLOGGED\s+)?TABLE\s+(?!IF\s+NOT\s+EXISTS)/i, 'CREATE TABLE sem IF NOT EXISTS'],
  [/\bADD\s+COLUMN\s+(?!IF\s+NOT\s+EXISTS)/i, 'ADD COLUMN sem IF NOT EXISTS'],
  [/\bCREATE\s+(UNIQUE\s+)?INDEX\s+(CONCURRENTLY\s+)?(?!IF\s+NOT\s+EXISTS)/i, 'CREATE INDEX sem IF NOT EXISTS'],
];

/** Lista de problemas [{ comando, motivo }]; vazia = seguro. */
function comandosDestrutivos(sql) {
  const problemas = [];
  for (const cmd of comandos(sql)) {
    for (const [re, motivo] of REGRAS) {
      if (re.test(cmd)) { problemas.push({ comando: cmd.slice(0, 160), motivo }); break; }
    }
    // INSERT de dados iniciais precisa ser idempotente (não duplicar nem sobrescrever).
    if (/^INSERT\b/i.test(cmd) && !/\bON\s+CONFLICT\b[\s\S]*\bDO\s+NOTHING\b/i.test(cmd)) {
      problemas.push({ comando: cmd.slice(0, 160), motivo: 'INSERT sem ON CONFLICT ... DO NOTHING' });
    }
  }
  return problemas;
}

/** Lança erro (e não deixa o app migrar) se o SQL tiver algo que apague ou reescreva dados. */
function exigirSeguro(sql, origem = 'schema.sql') {
  const p = comandosDestrutivos(sql);
  if (p.length) {
    const lista = p.map((x) => `  - ${x.motivo}: ${x.comando}`).join('\n');
    throw new Error(`[proteção de dados] ${origem} tem comando(s) que podem apagar dados. Migração cancelada, nada foi alterado.\n${lista}`);
  }
}

module.exports = { comandosDestrutivos, exigirSeguro, limpar };
