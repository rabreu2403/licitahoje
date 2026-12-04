'use strict';
/**
 * Plataforma > Fontes: opção "Não trazer Dispensa e Inexigibilidade" (Roberto, dez/2026). Começa DESLIGADA, ou seja,
 * a coleta continua trazendo essas modalidades. Ligada, a coleta (src/sync.js) pula os editais dessas duas
 * modalidades, de qualquer fonte. Ao ligar, a tela pergunta se exclui da base os que já estão lá e que nenhuma
 * empresa acompanha (mesma proteção da limpeza da Base de Dados: edital com qualquer registro de usuário fica).
 * Antes de apagar faz backup; se o backup falhar, nada é apagado. O registro vai para base_dados_limpezas.
 */
const db = require('./db');

const RE = /dispensa|inexigib/i;
// Condição SQL equivalente a ehDispensaInexig (modalidade 8 = Dispensa, 9 = Inexigibilidade no PNCP).
const SQL = `(l.modalidade_id IN (8, 9) OR l.modalidade ~* '(dispensa|inexigib)')`;

function ehDispensaInexig(it) {
  if (!it) return false;
  return it.modalidade_id === 8 || it.modalidade_id === 9 || RE.test(String(it.modalidade || ''));
}

async function ligada() {
  const { rows: [c] } = await db.query('SELECT sem_dispensa_inexig FROM coleta_config WHERE id = 1');
  return !!(c && c.sem_dispensa_inexig);
}

async function salvar(valor, userId) {
  await db.query(
    `INSERT INTO coleta_config (id, sem_dispensa_inexig, atualizado_em, atualizado_por) VALUES (1, $1, now(), $2)
     ON CONFLICT (id) DO UPDATE SET sem_dispensa_inexig = $1, atualizado_em = now(), atualizado_por = $2`,
    [!!valor, userId || null]);
}

async function selecao() {
  const base = require('./base-dados');
  const prot = base.sqlProtegida(await base.tabelasProtegidas(), 'l');
  return `FROM licitacoes l WHERE ${SQL} AND NOT ${prot}`;
}

/** Quantos editais de Dispensa/Inexigibilidade sem acompanhamento seriam excluídos agora. */
async function contar() {
  const { rows: [r] } = await db.query(`SELECT count(*)::int AS n ${await selecao()}`);
  return r.n;
}

const estado = { rodando: false, inicio: null, excluidos: 0, fim: null, erro: null, backup: null };

async function excluir({ log = console.log, backup = require('./backup') } = {}) {
  if (estado.rodando) return null;
  const base = require('./base-dados');
  const trava = await db.pool.connect();
  try {
    const { rows: [t] } = await trava.query('SELECT pg_try_advisory_lock($1) AS ok', [base.TRAVA]);
    if (!t.ok) { estado.erro = 'já existe uma limpeza da base em andamento; tente de novo depois'; return null; }
    Object.assign(estado, { rodando: true, inicio: new Date(), excluidos: 0, fim: null, erro: null, backup: null });
    const { rows: [reg] } = await db.query(
      `INSERT INTO base_dados_limpezas (motivo, opcoes, bytes_antes) VALUES ('dispensa e inexigibilidade', $1, pg_database_size(current_database())) RETURNING id`,
      [JSON.stringify({ excluir_dispensa_inexig: true })]);
    try {
      const sql = await selecao();
      const b = await backup.fazerAsync({ motivo: 'antes-excluir-dispensa-inexig' });
      if (!b.ok) throw new Error(`backup do banco falhou (${b.erro}); nada foi apagado`);
      estado.backup = require('path').basename(b.arquivo);
      for (;;) {
        const n = await db.tx(async (c) => {
          const { rows } = await c.query(`SELECT l.id ${sql} ORDER BY l.id LIMIT 500`);
          if (!rows.length) return 0;
          const ids = rows.map((r) => r.id);
          await c.query('DELETE FROM avisos_diario WHERE licitacao_id = ANY($1::bigint[])', [ids]);
          await c.query('DELETE FROM licitacoes WHERE id = ANY($1::bigint[])', [ids]);
          return ids.length;
        });
        estado.excluidos += n;
        if (n < 500) break;
      }
      for (const tab of ['licitacoes', 'aderencias', 'avisos_diario']) {
        await db.query(`VACUUM (ANALYZE) ${tab}`).catch((e) => log(`[dispensa] vacuum ${tab}: ${e.message}`));
      }
      log(`[dispensa] ${estado.excluidos} edital(is) de Dispensa/Inexigibilidade excluído(s)`);
    } catch (e) {
      estado.erro = e.message;
      log(`[dispensa] exclusão falhou: ${e.message}`);
    }
    await db.query(
      `UPDATE base_dados_limpezas SET fim = now(), editais = $2, backup = $3, erro = $4, bytes_depois = pg_database_size(current_database()) WHERE id = $1`,
      [reg.id, estado.excluidos, estado.backup, estado.erro]);
    return { ...estado };
  } finally {
    Object.assign(estado, { rodando: false, fim: new Date() });
    await trava.query('SELECT pg_advisory_unlock($1)', [base.TRAVA]).catch(() => {});
    trava.release();
  }
}

/** Começa em segundo plano (a tela não espera). */
function iniciar({ log = console.log } = {}) {
  if (estado.rodando) return false;
  excluir({ log }).catch((e) => log(`[dispensa] ${e.message}`));
  return true;
}

module.exports = { ehDispensaInexig, ligada, salvar, contar, excluir, iniciar, estado, SQL };
