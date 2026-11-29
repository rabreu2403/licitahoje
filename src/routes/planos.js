'use strict';
const express = require('express');
const { PLANOS, plano, precoBRL } = require('../planos');

const router = express.Router();

// Página de planos: aberta a visitantes e a usuários logados (mostra o plano atual da empresa).
router.get('/planos', (req, res) => {
  const atual = req.user ? plano(req.user.plano) : null;
  res.render('planos', { titulo: 'Planos', PLANOS, atual, precoBRL, planoDesde: req.user && req.user.plano_desde });
});

module.exports = router;
