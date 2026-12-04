'use strict';
// Time de Licitação: página dos agentes de IA, job description, ativo/pausado e pessoa parceira.
const express = require('express');
const T = require('../time-licitacao');
const { requireLogin, flash } = require('../middleware');

const router = express.Router();
router.use('/time', requireLogin);

const ehAdmin = (req) => req.user && req.user.role === 'admin';
function soAdmin(req, res, next) {
  if (ehAdmin(req)) return next();
  flash(req, 'erro', 'Somente o administrador da empresa altera os agentes.');
  res.redirect(req.params.codigo ? `/time/${req.params.codigo}` : '/time');
}
function agenteValido(req, res, next) {
  if (T.ehCodigo(req.params.codigo)) return next();
  res.status(404).render('erro', { titulo: 'Agente não encontrado', mensagem: 'Este agente não existe no Time de Licitação.' });
}
const voltar = (req, padrao) => {
  const v = String((req.body && req.body.voltar) || '');
  return v.startsWith('/time') ? v : padrao;
};

router.get('/time', async (req, res, next) => {
  try {
    const { agentes, usuarios } = await T.listar(req.user.company_id);
    res.render('time', { agentes, usuarios, podeEditar: ehAdmin(req) });
  } catch (e) { next(e); }
});

router.get('/time/:codigo', agenteValido, async (req, res, next) => {
  try {
    const { agente, usuarios } = await T.obter(req.user.company_id, req.params.codigo);
    const historico = await T.historico(req.user.company_id, req.params.codigo);
    res.render('time-agente', { agente, usuarios, historico, GATILHOS: T.GATILHOS, ACOES: T.ACOES, podeEditar: ehAdmin(req) });
  } catch (e) { next(e); }
});

router.post('/time/:codigo/ativo', agenteValido, soAdmin, async (req, res, next) => {
  try {
    const ativo = String(req.body.ativo) === '1';
    await T.definirAtivo(req.user.company_id, req.params.codigo, ativo, req.user);
    const ag = T.AGENTES.find((a) => a.codigo === req.params.codigo);
    flash(req, 'ok', `${ag.nome} ${ativo ? 'ativado' : 'pausado'}.`);
    res.redirect(voltar(req, '/time'));
  } catch (e) { next(e); }
});

router.post('/time/:codigo/parceiro', agenteValido, soAdmin, async (req, res, next) => {
  try {
    const detalhe = await T.definirParceiro(req.user.company_id, req.params.codigo, req.body.parceiro, req.user);
    flash(req, 'ok', `Pessoa parceira: ${detalhe}.`);
  } catch (e) {
    if (!/Escolha uma pessoa/.test(e.message)) return next(e);
    flash(req, 'erro', e.message);
  }
  res.redirect(voltar(req, '/time'));
});

router.post('/time/:codigo', agenteValido, soAdmin, async (req, res, next) => {
  try {
    const versao = await T.salvarJob(req.user.company_id, req.params.codigo, req.body, req.user);
    flash(req, 'ok', `Job description salvo (versão ${versao}).`);
    res.redirect(`/time/${req.params.codigo}`);
  } catch (e) { next(e); }
});

router.post('/time/:codigo/padrao', agenteValido, soAdmin, async (req, res, next) => {
  try {
    const versao = await T.voltarAoPadrao(req.user.company_id, req.params.codigo, req.user);
    flash(req, 'ok', `Job description voltou ao padrão (versão ${versao}).`);
    res.redirect(`/time/${req.params.codigo}`);
  } catch (e) { next(e); }
});

module.exports = router;
