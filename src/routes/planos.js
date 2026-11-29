'use strict';
const express = require('express');
const db = require('../db');
const { PLANOS, PACOTES_HORAS, plano, precoBRL } = require('../planos');

const router = express.Router();

// Página de planos: aberta a visitantes e a usuários logados (mostra o plano atual e o saldo de horas da empresa).
router.get('/planos', async (req, res, next) => {
  try {
    const atual = req.user ? plano(req.user.plano) : null;
    let saldoHoras = null;
    let extrato = [];
    if (req.user) {
      const { rows } = await db.query(
        `SELECT h.horas, h.descricao, h.created_at, u.name AS autor
           FROM horas_suporte h LEFT JOIN users u ON u.id = h.created_by
          WHERE h.company_id = $1 ORDER BY h.created_at DESC LIMIT 50`, [req.user.company_id]);
      extrato = rows;
      const { rows: [s] } = await db.query('SELECT coalesce(sum(horas), 0)::float AS saldo FROM horas_suporte WHERE company_id = $1', [req.user.company_id]);
      saldoHoras = s.saldo;
    }
    res.render('planos', { titulo: 'Planos', PLANOS, PACOTES_HORAS, atual, precoBRL, planoDesde: req.user && req.user.plano_desde, saldoHoras, extrato });
  } catch (e) { next(e); }
});

module.exports = router;
