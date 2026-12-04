'use strict';
// Time de Licitação: página dos agentes de IA, job description, ativo/pausado e pessoa parceira.
const express = require('express');
const T = require('../time-licitacao');
const Alana = require('../agente-alana');
const parecerIA = require('../parecer');
const db = require('../db');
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
    const numeros = { alana: await Alana.numeros(req.user.company_id) };
    res.render('time', { agentes, usuarios, numeros, podeEditar: ehAdmin(req), iaLigada: parecerIA.configurado() });
  } catch (e) { next(e); }
});

// ---------- Agente Alana: pareceres para revisão ----------
async function podeRevisar(req) {
  if (ehAdmin(req)) return true;
  const { agente } = await T.obter(req.user.company_id, 'alana');
  return !!(agente && agente.parceiro && agente.parceiro.id === req.user.id);
}
const FILTROS = { aguardando: 'Aguardando revisão', aprovado: 'Aprovados', descartado: 'Descartados', andamento: 'Lendo ou com erro' };

router.get('/time/alana/pareceres', async (req, res, next) => {
  try {
    const filtro = FILTROS[req.query.f] ? req.query.f : 'aguardando';
    const [{ agente }, lista, numeros, pode] = await Promise.all([
      T.obter(req.user.company_id, 'alana'), Alana.listar(req.user.company_id, filtro), Alana.numeros(req.user.company_id), podeRevisar(req)]);
    const { rows: [cont] } = await db.query(
      `SELECT count(*) FILTER (WHERE revisao = 'aprovado')::int AS aprovado, count(*) FILTER (WHERE revisao = 'descartado')::int AS descartado,
              count(*) FILTER (WHERE status IN ('gerando', 'erro'))::int AS andamento
         FROM pareceres_ia WHERE company_id = $1 AND origem = 'alana'`, [req.user.company_id]);
    res.render('time-alana', { agente, lista, filtro, FILTROS, contagem: { aguardando: numeros.aguardando, ...cont }, podeRevisar: pode, podeEditar: ehAdmin(req), VEREDITOS: parecerIA.VEREDITOS, iaLigada: parecerIA.configurado() });
  } catch (e) { next(e); }
});

router.get('/time/alana/parecer/:lid', async (req, res, next) => {
  try {
    const lid = Number(req.params.lid) || 0;
    const parecer = await parecerIA.obter(req.user.company_id, lid);
    const { rows: [l] } = await db.query('SELECT id, objeto, orgao_nome, numero, uf, data_encerramento FROM licitacoes WHERE id = $1', [lid]);
    if (!parecer || !l) return res.status(404).render('erro', { titulo: 'Parecer não encontrado', mensagem: 'A Agente Alana ainda não analisou este edital.' });
    const { rows: [fav] } = await db.query('SELECT 1 FROM favoritos WHERE company_id = $1 AND licitacao_id = $2', [req.user.company_id, lid]);
    res.render('time-alana-parecer', { l, parecer, parecerIA, acompanhado: !!fav, podeRevisar: await podeRevisar(req), base: `/time/alana/parecer/${lid}` });
  } catch (e) { next(e); }
});

// "Gerar de novo" do parecer (mesmo formulário do fluxo).
router.post('/time/alana/parecer/:lid/parecer', async (req, res, next) => {
  try {
    const lid = Number(req.params.lid) || 0;
    if (!(await podeRevisar(req))) { flash(req, 'erro', 'Somente a pessoa parceira da Alana ou o administrador.'); return res.redirect(`/time/alana/parecer/${lid}`); }
    const r = await parecerIA.iniciar(req.user.company_id, lid, req.user.id, { origem: 'alana' });
    flash(req, r.ok ? 'ok' : 'erro', r.ok ? 'A Alana está lendo o edital de novo. Fica pronto em 1 a 3 minutos; atualize a página.' : r.erro);
    res.redirect(`/time/alana/parecer/${lid}#parecer`);
  } catch (e) { next(e); }
});

router.post('/time/alana/parecer/:lid/revisao', async (req, res, next) => {
  try {
    const lid = Number(req.params.lid) || 0;
    if (!(await podeRevisar(req))) { flash(req, 'erro', 'Somente a pessoa parceira da Alana ou o administrador.'); return res.redirect('/time/alana/pareceres'); }
    const decisao = String(req.body.decisao || '');
    const ok = await Alana.revisar(req.user.company_id, lid, decisao, req.body.nota, req.user);
    if (ok) flash(req, 'ok', { aprovado: 'Parecer aprovado.', descartado: 'Parecer descartado.', aguardando: 'Parecer voltou para revisão.' }[decisao]);
    const v = String(req.body.voltar || '');
    res.redirect(v.startsWith('/time/alana/') ? v : '/time/alana/pareceres');
  } catch (e) {
    if (/Decisão inválida/.test(e.message)) { flash(req, 'erro', e.message); return res.redirect('/time/alana/pareceres'); }
    next(e);
  }
});

router.post('/time/alana/rodar', soAdmin, async (req, res, next) => {
  try {
    if (!parecerIA.configurado()) { flash(req, 'erro', 'A IA está desligada: falta a chave ANTHROPIC_API_KEY nos Secrets.'); return res.redirect('/time/alana/pareceres'); }
    const ci = req.user.company_id;
    Alana.rodarEmpresa(ci, { maximo: 5 }).catch((e) => console.error('[alana] analisar agora:', e.message));
    flash(req, 'ok', 'A Alana começou a analisar os próximos editais (até 5 agora). Cada parecer leva de 1 a 3 minutos.');
    res.redirect('/time/alana/pareceres?f=andamento');
  } catch (e) { next(e); }
});

router.post('/time/:codigo/ajustes', agenteValido, soAdmin, async (req, res, next) => {
  try {
    const mudou = await T.salvarConfig(req.user.company_id, req.params.codigo, req.body, req.user);
    flash(req, 'ok', mudou ? 'Ajustes salvos.' : 'Nada mudou.');
    res.redirect(`/time/${req.params.codigo}#ajustes`);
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
