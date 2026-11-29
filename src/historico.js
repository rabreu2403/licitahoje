'use strict';
// Histórico de modificação do Perfil: o que foi incluído, excluído ou modificado, quando e por quem.
const db = require('./db');
const { sem } = require('./sources/text');

// Seções do Perfil que têm botão "Histórico de modificação". "palavras" mostra também as UFs.
const SECOES = {
  cnpjs: 'CNPJs participantes',
  especiais: 'Palavras especiais',
  combinacoes: 'Combinações de palavras',
  excluidas: 'Palavras excluídas',
  marcados: 'Editais marcados como "sem relevância"',
  licitante: 'Perfil do licitante',
  palavras: 'Palavras comuns a todos os CNPJs e UFs',
};
const AGRUPADAS = { palavras: ['palavras', 'ufs'] };
const ACOES = { incluido: 'Incluído', excluido: 'Excluído', modificado: 'Modificado' };

/** Compara duas listas (sem diferenciar maiúsculas/acentos) e devolve as entradas do histórico. */
function diferencas(antes, depois, prefixo = '') {
  const a = new Map((antes || []).map((x) => [sem(String(x)), String(x)]));
  const d = new Map((depois || []).map((x) => [sem(String(x)), String(x)]));
  const out = [];
  for (const [k, v] of d) {
    if (!a.has(k)) out.push({ acao: 'incluido', item: prefixo + v });
    else if (a.get(k) !== v) out.push({ acao: 'modificado', item: prefixo + v, detalhe: `antes: ${a.get(k)}` });
  }
  for (const [k, v] of a) if (!d.has(k)) out.push({ acao: 'excluido', item: prefixo + v });
  return out;
}

/**
 * Grava entradas no histórico. `q` é o db ou o cliente de uma transação; `user` = { id, name }.
 * Cada entrada: { acao, item, detalhe?, licitacaoId? }. Uma falha aqui nunca impede a alteração.
 */
async function registrar(q, companyId, user, secao, entradas) {
  const lista = (entradas || []).filter((e) => e && e.item);
  if (!lista.length) return;
  try {
    await q.query(
      `INSERT INTO perfil_historico (company_id, secao, acao, item, detalhe, licitacao_id, user_id, user_nome)
       SELECT $1, $2, e.acao, e.item, e.detalhe, e.lic, $5, $6
         FROM unnest($3::text[], $4::text[], $7::text[], $8::bigint[]) AS e(acao, item, detalhe, lic)`,
      [companyId, secao, lista.map((e) => e.acao), lista.map((e) => String(e.item).slice(0, 500)),
        user ? user.id : null, user ? user.name : null,
        lista.map((e) => (e.detalhe ? String(e.detalhe).slice(0, 500) : null)), lista.map((e) => e.licitacaoId || null)]);
  } catch (e) {
    console.error('[historico]', e.message);
  }
}

/** Entradas de uma seção (mais recentes primeiro). */
async function listar(companyId, secao, limite = 300) {
  const secoes = AGRUPADAS[secao] || [secao];
  const { rows } = await db.query(
    `SELECT h.*, coalesce(u.name, h.user_nome) AS quem FROM perfil_historico h LEFT JOIN users u ON u.id = h.user_id
      WHERE h.company_id = $1 AND h.secao = ANY($2::text[]) ORDER BY h.criado_em DESC, h.id DESC LIMIT $3`,
    [companyId, secoes, limite]);
  return rows;
}

/** Registros que já existiam antes do histórico (palavras excluídas, editais marcados e CNPJs). */
async function importarAnteriores() {
  const r1 = await db.query(
    `INSERT INTO perfil_historico (company_id, secao, acao, item, detalhe, licitacao_id, user_id, user_nome, criado_em)
     SELECT a.company_id, 'excluidas', 'incluido', a.palavra,
            CASE WHEN a.licitacao_id IS NOT NULL THEN 'ao marcar edital como "sem relevância"' END,
            a.licitacao_id, a.user_id, u.name, a.criado_em
       FROM palavras_excluidas_autoria a LEFT JOIN users u ON u.id = a.user_id`);
  // Palavras excluídas antigas sem registro próprio: usa a marcação "sem relevância" mais antiga que a trouxe.
  const r2 = await db.query(
    `INSERT INTO perfil_historico (company_id, secao, acao, item, detalhe, licitacao_id, user_id, user_nome, criado_em)
     SELECT DISTINCT ON (i.company_id, lower(x)) i.company_id, 'excluidas', 'incluido', lower(x),
            'ao marcar edital como "sem relevância"', i.licitacao_id, i.user_id, u.name, i.criado_em
       FROM irrelevantes i CROSS JOIN unnest(i.excluir) AS x LEFT JOIN users u ON u.id = i.user_id
       JOIN companies c ON c.id = i.company_id AND lower(x) = ANY (SELECT lower(y) FROM unnest(c.palavras_excluir) y)
      WHERE NOT EXISTS (SELECT 1 FROM palavras_excluidas_autoria a WHERE a.company_id = i.company_id AND a.palavra = lower(x))
      ORDER BY i.company_id, lower(x), i.criado_em`);
  const r3 = await db.query(
    `INSERT INTO perfil_historico (company_id, secao, acao, item, detalhe, licitacao_id, user_id, user_nome, criado_em)
     SELECT i.company_id, 'marcados', 'incluido', left(coalesce(i.objeto, 'Edital ' || i.licitacao_id), 300),
            'CNPJ: ' || coalesce(e.razao_social, regexp_replace(e.cnpj, '^(\\d{2})(\\d{3})(\\d{3})(\\d{4})(\\d{2})$', '\\1.\\2.\\3/\\4-\\5'))
              || CASE WHEN cardinality(i.excluir) > 0 THEN ' · palavras excluídas: ' || array_to_string(i.excluir, ', ') ELSE '' END,
            i.licitacao_id, i.user_id, u.name, i.criado_em
       FROM irrelevantes i JOIN empresa_cnpjs e ON e.id = i.cnpj_id LEFT JOIN users u ON u.id = i.user_id`);
  const r4 = await db.query(
    `INSERT INTO perfil_historico (company_id, secao, acao, item, detalhe, criado_em)
     SELECT company_id, 'cnpjs', 'incluido', regexp_replace(cnpj, '^(\\d{2})(\\d{3})(\\d{3})(\\d{4})(\\d{2})$', '\\1.\\2.\\3/\\4-\\5'),
            razao_social, created_at FROM empresa_cnpjs`);
  return `${r1.rowCount + r2.rowCount} palavra(s) excluída(s), ${r3.rowCount} marcação(ões) e ${r4.rowCount} CNPJ(s) importados`;
}

module.exports = { SECOES, ACOES, diferencas, registrar, listar, importarAnteriores };
