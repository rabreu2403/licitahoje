'use strict';
const express = require('express');
const db = require('../db');
const { requireLogin, flash } = require('../middleware');
const { limparParams, montarWhere, ORDENS, toQuery } = require('../busca');
const { MODALIDADES, UFS } = require('../sources/modalidades');
const perfil = require('../perfil');

const router = express.Router();
const POR_PAGINA = 25;

const STATUS = {
  em_analise: 'Em análise', vai_participar: 'Vai participar', proposta_enviada: 'Proposta enviada',
  ganhou: 'Ganhou', perdeu: 'Perdeu', descartada: 'Descartada',
};

async function temPerfil(companyId) {
  const { rows: [r] } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM empresa_cnpjs WHERE company_id=$1 AND cardinality(palavras_chave) > 0)
         OR EXISTS (SELECT 1 FROM companies WHERE id=$1 AND cardinality(palavras_chave) > 0) AS ok`, [companyId]);
  return r.ok;
}
async function listaFontes() {
  const { rows } = await db.query('SELECT slug, nome FROM fontes ORDER BY id');
  return rows;
}

/**
 * WHERE completo: filtros da tela + (opcional) "compatíveis" = aderência mínima para algum CNPJ da empresa.
 * Também devolve o índice do parâmetro company_id (usado nos JOINs de nota e favoritos).
 */
function whereCompleto(p, companyId, values = []) {
  const { where, values: v } = montarWhere(p, values);
  if (!p.compat) return { where, values: v };
  v.push(companyId);
  const ci = v.length;
  const min = Math.min(5, Math.max(2, parseInt(p.aderencia_min, 10) || 3));
  v.push(min);
  const extra = `EXISTS (SELECT 1 FROM aderencias a WHERE a.licitacao_id = l.id AND a.company_id = $${ci} AND a.nota >= $${v.length})`;
  return { where: where ? `${where} AND ${extra}` : `WHERE ${extra}`, values: v };
}

const NOTA_SQL = (ci) => `(SELECT max(a.nota) FROM aderencias a WHERE a.licitacao_id = l.id AND a.company_id = $${ci})`;

router.get('/licitacoes', requireLogin, async (req, res, next) => {
  try {
    const perfilOk = await temPerfil(req.user.company_id);
    const p = limparParams(req.query);
    // Por padrão mostra os editais compatíveis com o perfil (quando há perfil) e só os abertos.
    if (!Object.keys(req.query).length) {
      p.abertas = '1';
      if (perfilOk) { p.compat = '1'; p.ordem = 'aderencia'; }
    }
    if (p.compat && !p.aderencia_min) p.aderencia_min = '3';
    const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const ordem = ORDENS[p.ordem] ? p.ordem : 'recentes';

    const { where, values } = whereCompleto(p, req.user.company_id);
    const total = (await db.query(`SELECT count(*)::int AS n FROM licitacoes l ${where}`, values)).rows[0].n;
    values.push(req.user.company_id);
    const ci = values.length;
    const { rows } = await db.query(
      `SELECT * FROM (
         SELECT l.id, l.objeto, l.modalidade, l.situacao, l.orgao_nome, l.unidade_nome, l.uf, l.municipio, l.valor_estimado,
                l.data_publicacao, l.data_abertura, l.data_encerramento, l.fontes, l.link, l.numero,
                f.status AS fav_status, ${NOTA_SQL(ci)} AS nota
           FROM licitacoes l
           LEFT JOIN favoritos f ON f.licitacao_id = l.id AND f.company_id = $${ci}
           ${where}) l
         ORDER BY ${ORDENS[ordem]}
         LIMIT ${POR_PAGINA} OFFSET ${(pagina - 1) * POR_PAGINA}`,
      values,
    );
    const ultimaSync = (await db.query("SELECT max(finished_at) AS t FROM sync_runs WHERE status='ok'")).rows[0].t;
    res.render('licitacoes', {
      itens: rows, total, pagina, paginas: Math.max(1, Math.ceil(total / POR_PAGINA)), p: { ...p, ordem },
      qs: (extra) => toQuery({ ...p, ordem }, extra), MODALIDADES, UFS, fontes: await listaFontes(), ultimaSync, temPerfil: perfilOk, STATUS,
    });
  } catch (e) { next(e); }
});

router.get('/licitacoes/:id', requireLogin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id)) return res.status(404).render('erro', { titulo: 'Não encontrada', mensagem: 'Licitação não encontrada.' });
    const { rows: [l] } = await db.query('SELECT * FROM licitacoes WHERE id=$1', [id]);
    if (!l) return res.status(404).render('erro', { titulo: 'Não encontrada', mensagem: 'Licitação não encontrada.' });
    const { rows: [fav] } = await db.query(
      `SELECT f.*, u.name AS autor FROM favoritos f LEFT JOIN users u ON u.id = f.created_by
        WHERE f.company_id=$1 AND f.licitacao_id=$2`, [req.user.company_id, id]);
    // Nota de aderência para cada CNPJ da empresa (sem registro = nota 1).
    const { rows: notas } = await db.query(
      `SELECT e.cnpj, e.razao_social, coalesce(a.nota, 1) AS nota, coalesce(a.termos, '{}') AS termos
         FROM empresa_cnpjs e LEFT JOIN aderencias a ON a.cnpj_id = e.id AND a.licitacao_id = $2
        WHERE e.company_id = $1 ORDER BY nota DESC, e.id`, [req.user.company_id, id]);
    const nomes = Object.fromEntries((await listaFontes()).map((f) => [f.slug, f.nome]));
    res.render('licitacao', { l, fav, STATUS, nomesFontes: nomes, notas, formatarCnpj: perfil.formatarCnpj });
  } catch (e) { next(e); }
});

// ---------- Favoritos (acompanhamento da empresa) ----------
router.post('/licitacoes/:id/favorito', requireLogin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const { rowCount } = await db.query('DELETE FROM favoritos WHERE company_id=$1 AND licitacao_id=$2', [req.user.company_id, id]);
    if (!rowCount) {
      await db.query('INSERT INTO favoritos (company_id, licitacao_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [req.user.company_id, id, req.user.id]);
    }
    const back = req.get('referer');
    res.redirect(back && new URL(back, 'http://x').pathname.startsWith('/') ? back : `/licitacoes/${id}`);
  } catch (e) { next(e); }
});

router.get('/favoritos', requireLogin, async (req, res, next) => {
  try {
    const status = STATUS[req.query.status] ? req.query.status : null;
    const values = [req.user.company_id];
    if (status) values.push(status);
    const { rows } = await db.query(
      `SELECT f.status, f.notas, f.updated_at, u.name AS autor, l.id, l.objeto, l.orgao_nome, l.uf, l.municipio,
              l.valor_estimado, l.data_encerramento, l.modalidade,
              (SELECT count(*) FILTER (WHERE e.status = 'concluida') FROM processo_etapas e WHERE e.company_id = f.company_id AND e.licitacao_id = l.id)::int AS feitas,
              (SELECT nullif(count(*) FILTER (WHERE e.status <> 'nao_aplica'), 0) FROM processo_etapas e WHERE e.company_id = f.company_id AND e.licitacao_id = l.id)::int AS total_etapas,
              (SELECT min(e.etapa) FILTER (WHERE e.status IN ('pendente', 'andamento')) FROM processo_etapas e WHERE e.company_id = f.company_id AND e.licitacao_id = l.id) AS prox_etapa
         FROM favoritos f JOIN licitacoes l ON l.id = f.licitacao_id LEFT JOIN users u ON u.id = f.created_by
        WHERE f.company_id = $1 ${status ? 'AND f.status = $2' : ''}
        ORDER BY l.data_encerramento ASC NULLS LAST`, values);
    const { ETAPAS } = require('../processo');
    for (const r of rows) {
      r.pct = r.total_etapas ? Math.round((r.feitas / r.total_etapas) * 100) : 0;
      r.proxima = r.prox_etapa ? ETAPAS[r.prox_etapa].nome : null;
    }
    res.render('favoritos', { itens: rows, STATUS, status });
  } catch (e) { next(e); }
});

router.post('/favoritos/:id', requireLogin, async (req, res, next) => {
  try {
    const status = STATUS[req.body.status] ? req.body.status : 'em_analise';
    await db.query('UPDATE favoritos SET status=$3, notas=$4, updated_at=now() WHERE company_id=$1 AND licitacao_id=$2',
      [req.user.company_id, Number(req.params.id), status, String(req.body.notas || '').slice(0, 5000)]);
    flash(req, 'ok', 'Acompanhamento atualizado.');
    res.redirect(`/licitacoes/${Number(req.params.id)}`);
  } catch (e) { next(e); }
});

// ---------- Buscas salvas (alertas) ----------
router.get('/filtros', requireLogin, async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT f.*, u.name AS autor FROM filtros_salvos f LEFT JOIN users u ON u.id = f.user_id
        WHERE f.company_id=$1 ORDER BY f.nome`, [req.user.company_id]);
    for (const f of rows) {
      const { where, values } = whereCompleto(f.params, req.user.company_id);
      values.push(f.last_seen_at);
      const cond = `${where ? `${where} AND` : 'WHERE'} l.created_at > $${values.length}`;
      f.novos = (await db.query(`SELECT count(*)::int AS n FROM licitacoes l ${cond}`, values)).rows[0].n;
      f.query = toQuery(f.params);
    }
    res.render('filtros', { filtros: rows });
  } catch (e) { next(e); }
});

router.post('/filtros', requireLogin, async (req, res, next) => {
  try {
    const nome = String(req.body.nome || '').trim().slice(0, 100) || 'Minha busca';
    const sp = new URLSearchParams(String(req.body.query || ''));
    const bruto = {};
    for (const k of new Set(sp.keys())) { const all = sp.getAll(k); bruto[k] = all.length > 1 ? all : all[0]; }
    const params = limparParams(bruto);
    await db.query('INSERT INTO filtros_salvos (company_id, user_id, nome, params) VALUES ($1, $2, $3, $4)',
      [req.user.company_id, req.user.id, nome, params]);
    flash(req, 'ok', `Busca "${nome}" salva. Ela fica disponível para todos da empresa em "Buscas salvas".`);
    res.redirect('/filtros');
  } catch (e) { next(e); }
});

router.get('/filtros/:id/abrir', requireLogin, async (req, res, next) => {
  try {
    const { rows: [f] } = await db.query(
      'UPDATE filtros_salvos SET last_seen_at=now() WHERE id=$1 AND company_id=$2 RETURNING params',
      [Number(req.params.id), req.user.company_id]);
    if (!f) return res.redirect('/filtros');
    res.redirect(`/licitacoes?${toQuery(f.params) || 'q='}`);
  } catch (e) { next(e); }
});

router.post('/filtros/:id/excluir', requireLogin, async (req, res, next) => {
  try {
    await db.query('DELETE FROM filtros_salvos WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.user.company_id]);
    res.redirect('/filtros');
  } catch (e) { next(e); }
});

module.exports = router;
