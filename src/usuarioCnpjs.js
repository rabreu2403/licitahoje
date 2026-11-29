'use strict';
// CNPJs em que cada usuário está habilitado. Limita a escolha do CNPJ ao acompanhar um edital.
const db = require('./db');

// Todos os CNPJs da empresa, com a marca "habilitado" para o usuário.
async function daEmpresa(companyId, userId, q = db) {
  const { rows } = await q.query(
    `SELECT e.id, e.cnpj, e.razao_social, e.nome_fantasia, (uc.user_id IS NOT NULL) AS habilitado
       FROM empresa_cnpjs e LEFT JOIN usuario_cnpjs uc ON uc.cnpj_id = e.id AND uc.user_id = $2
      WHERE e.company_id = $1 ORDER BY e.razao_social NULLS LAST, e.id`, [companyId, userId]);
  return rows;
}

const habilitados = async (companyId, userId, q = db) => (await daEmpresa(companyId, userId, q)).filter((c) => c.habilitado);

// Grava a lista de CNPJs habilitados do usuário (só aceita CNPJs da própria empresa).
async function definir(companyId, userId, ids, q = db) {
  const lista = [...new Set([].concat(ids || []).map(Number).filter(Number.isSafeInteger))];
  await q.query('DELETE FROM usuario_cnpjs WHERE user_id = $1 AND NOT (cnpj_id = ANY($2::int[]))', [userId, lista]);
  await q.query(
    `INSERT INTO usuario_cnpjs (user_id, cnpj_id)
     SELECT $1, e.id FROM empresa_cnpjs e WHERE e.company_id = $2 AND e.id = ANY($3::int[])
     ON CONFLICT DO NOTHING`, [userId, companyId, lista]);
}

// O usuário pode vincular um acompanhamento a este CNPJ?
async function pode(companyId, userId, cnpjId, q = db) {
  const { rows } = await q.query(
    `SELECT 1 FROM usuario_cnpjs uc JOIN empresa_cnpjs e ON e.id = uc.cnpj_id
      WHERE uc.user_id = $1 AND uc.cnpj_id = $2 AND e.company_id = $3`, [userId, Number(cnpjId) || 0, companyId]);
  return rows.length > 0;
}

module.exports = { daEmpresa, habilitados, definir, pode };
