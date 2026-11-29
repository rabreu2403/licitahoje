'use strict';
// Administração da PLATAFORMA (fontes de dados, sincronização, empresas cadastradas).
const express = require('express');
const db = require('../db');
const config = require('../config');
const { runSync } = require('../sync');
const { CONECTORES, TIPOS } = require('../sources');
const { requireLogin, requirePlatformAdmin, flash } = require('../middleware');

const router = express.Router();
router.use('/plataforma', requireLogin, requirePlatformAdmin);

const slugify = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

const EXEMPLOS = {
  plataforma: '{\n  "dominios": ["exemplo.com.br"]\n}',
  dou: '{\n  "termos": ["aviso de licitação", "pregão eletrônico"],\n  "secao": "do3"\n}',
  web: '{\n  "url": "https://www.exemplo.sp.gov.br/licitacoes/rss",\n  "uf": "SP",\n  "orgao": "Diário Oficial do Estado",\n  "palavras": ["licitação", "pregão", "edital"]\n}',
  pncp: '{}',
  comprasgov: '{}',
};

function lerFonte(body) {
  const tipo = TIPOS[body.tipo] ? body.tipo : null;
  let cfg;
  try { cfg = JSON.parse(String(body.config || '{}') || '{}'); } catch { return { erro: 'Configuração não é um JSON válido.' }; }
  if (typeof cfg !== 'object' || Array.isArray(cfg) || cfg === null) return { erro: 'Configuração deve ser um objeto JSON.' };
  const nome = String(body.nome || '').trim();
  if (!nome || !tipo) return { erro: 'Informe nome e tipo.' };
  if (tipo === 'web' && !/^https?:\/\//.test(cfg.url || '')) return { erro: 'Para o tipo "web", informe "url" (http/https) na configuração.' };
  if (tipo === 'plataforma' && !(Array.isArray(cfg.dominios) && cfg.dominios.length)) return { erro: 'Para o tipo "plataforma", informe "dominios" na configuração.' };
  return { nome, tipo, cfg, site: String(body.site || '').trim() || null };
}

router.get('/plataforma/fontes', async (req, res, next) => {
  try {
    const { rows: fontes } = await db.query(`
      SELECT f.*, (SELECT count(*)::int FROM licitacoes l WHERE f.slug = ANY(l.fontes)) AS total,
             r.status AS ult_status, r.finished_at AS ult_fim, r.recebidos AS ult_recebidos, r.novos AS ult_novos, r.mensagem AS ult_msg
        FROM fontes f
        LEFT JOIN LATERAL (SELECT * FROM sync_runs s WHERE s.fonte = f.slug ORDER BY s.id DESC LIMIT 1) r ON true
       ORDER BY f.id`);
    res.render('fontes', { fontes, TIPOS, EXEMPLOS, editar: null, previa: req.session.previa || null });
    delete req.session.previa;
  } catch (e) { next(e); }
});

router.get('/plataforma/fontes/:id', async (req, res, next) => {
  try {
    const { rows: [f] } = await db.query('SELECT * FROM fontes WHERE id=$1', [Number(req.params.id)]);
    if (!f) return res.redirect('/plataforma/fontes');
    res.render('fonte-editar', { f, TIPOS, EXEMPLOS });
  } catch (e) { next(e); }
});

router.post('/plataforma/fontes', async (req, res, next) => {
  try {
    const r = lerFonte(req.body);
    if (r.erro) { flash(req, 'erro', r.erro); return res.redirect('/plataforma/fontes'); }
    const slug = slugify(req.body.slug || r.nome);
    await db.query('INSERT INTO fontes (slug, nome, tipo, config, site) VALUES ($1, $2, $3, $4, $5)', [slug, r.nome, r.tipo, r.cfg, r.site]);
    flash(req, 'ok', `Fonte "${r.nome}" cadastrada. Use "Testar" para ver uma prévia antes da próxima sincronização.`);
    res.redirect('/plataforma/fontes');
  } catch (e) {
    if (e.code === '23505') { flash(req, 'erro', 'Já existe uma fonte com esse identificador.'); return res.redirect('/plataforma/fontes'); }
    next(e);
  }
});

router.post('/plataforma/fontes/:id', async (req, res, next) => {
  try {
    const r = lerFonte(req.body);
    if (r.erro) { flash(req, 'erro', r.erro); return res.redirect(`/plataforma/fontes/${Number(req.params.id)}`); }
    await db.query('UPDATE fontes SET nome=$2, tipo=$3, config=$4, site=$5 WHERE id=$1', [Number(req.params.id), r.nome, r.tipo, r.cfg, r.site]);
    flash(req, 'ok', 'Fonte atualizada.');
    res.redirect('/plataforma/fontes');
  } catch (e) { next(e); }
});

router.post('/plataforma/fontes/:id/ativo', async (req, res, next) => {
  try {
    await db.query('UPDATE fontes SET ativo = NOT ativo WHERE id=$1', [Number(req.params.id)]);
    res.redirect('/plataforma/fontes');
  } catch (e) { next(e); }
});

router.post('/plataforma/fontes/:id/excluir', async (req, res, next) => {
  try {
    await db.query('DELETE FROM fontes WHERE id=$1', [Number(req.params.id)]);
    flash(req, 'ok', 'Fonte excluída (as licitações já coletadas continuam na base).');
    res.redirect('/plataforma/fontes');
  } catch (e) { next(e); }
});

// Testa a fonte sem gravar: mostra os primeiros itens que o conector retornaria.
router.post('/plataforma/fontes/:id/testar', async (req, res, next) => {
  try {
    const { rows: [f] } = await db.query('SELECT * FROM fontes WHERE id=$1', [Number(req.params.id)]);
    if (!f) return res.redirect('/plataforma/fontes');
    const conector = CONECTORES[f.tipo];
    if (!conector) {
      flash(req, 'aviso', 'Fontes do tipo "plataforma" não coletam sozinhas: elas marcam registros do PNCP/Compras.gov.br na sincronização.');
      return res.redirect('/plataforma/fontes');
    }
    const logs = [];
    const itens = [];
    try {
      const it = conector.fetchAll({ fonte: f, daysBack: 1, maxPages: 1, log: (m) => logs.push(m) });
      for await (const lote of it) { itens.push(...lote); if (itens.length >= 5) break; }
    } catch (e) { logs.push(`ERRO: ${e.message}`); }
    req.session.previa = { fonte: f.nome, logs: logs.slice(0, 20), itens: itens.slice(0, 5).map((i) => ({ objeto: (i.objeto || '').slice(0, 300), orgao: i.orgao_nome, uf: i.uf, link: i.link })) };
    res.redirect('/plataforma/fontes');
  } catch (e) { next(e); }
});

// ---------- Sincronização ----------
let rodando = false;
router.get('/plataforma/sincronizacao', async (req, res, next) => {
  try {
    const { rows } = await db.query('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 50');
    const { rows: [tot] } = await db.query('SELECT count(*)::int AS n FROM licitacoes');
    res.render('sincronizacao', { runs: rows, total: tot.n, rodando, config: config.sync });
  } catch (e) { next(e); }
});

router.post('/plataforma/sincronizacao', (req, res) => {
  if (!rodando) {
    rodando = true;
    const fontes = req.body.fonte ? [String(req.body.fonte)] : undefined;
    runSync({ sources: fontes }).catch((e) => console.error('[sync]', e)).finally(() => { rodando = false; });
    flash(req, 'ok', 'Sincronização iniciada em segundo plano. Atualize a página para acompanhar.');
  } else flash(req, 'aviso', 'Já existe uma sincronização em andamento.');
  res.redirect('/plataforma/sincronizacao');
});

// ---------- Catálogo CATMAT/CATSER ----------
let importando = false;
router.get('/plataforma/catalogo', async (req, res, next) => {
  try {
    const { rows } = await db.query("SELECT tipo, count(*)::int AS n FROM catalogo GROUP BY tipo");
    const cont = Object.fromEntries(rows.map((r) => [r.tipo, r.n]));
    res.render('catalogo', { cont, importando });
  } catch (e) { next(e); }
});
router.post('/plataforma/catalogo', (req, res) => {
  if (!importando) {
    importando = true;
    require('../catalogo').importar().catch((e) => console.error('[catalogo]', e)).finally(() => { importando = false; });
    flash(req, 'ok', 'Importação do catálogo iniciada em segundo plano (pode levar alguns minutos).');
  }
  res.redirect('/plataforma/catalogo');
});

// ---------- WhatsApp (número conectado por QR code) ----------
router.get('/plataforma/whatsapp', (req, res) => {
  const wweb = require('../whatsapp-web');
  if (!wweb.instalado()) Object.assign(wweb.estado, { status: 'nao_instalado' });
  else if (wweb.estado.status === 'nao_instalado') Object.assign(wweb.estado, { status: 'desconectado' });
  res.render('whatsapp', { st: wweb.estado, provedor: require('../whatsapp').provedor(), envFixo: process.env.WHATSAPP_PROVIDER || null });
});
router.post('/plataforma/whatsapp/conectar', async (req, res) => {
  try { await require('../whatsapp-web').conectar(); } catch (e) { flash(req, 'erro', `Falha ao iniciar: ${e.message}`); }
  res.redirect('/plataforma/whatsapp');
});
router.post('/plataforma/whatsapp/desconectar', async (req, res) => {
  await require('../whatsapp-web').desconectar();
  flash(req, 'ok', 'WhatsApp desconectado e sessão apagada.');
  res.redirect('/plataforma/whatsapp');
});
router.post('/plataforma/whatsapp/teste', async (req, res) => {
  const w = require('../whatsapp');
  const tel = w.normalizarTelefone(req.body.telefone);
  if (!tel) { flash(req, 'erro', 'Número inválido.'); return res.redirect('/plataforma/whatsapp'); }
  try {
    await w.enviar(tel, { texto: '✅ LicitaOK: mensagem de teste. Os alertas de oportunidades chegarão por aqui.', params: ['5/5', 'teste', 'Mensagem de teste', '-', require('../alertas').appUrl()] });
    flash(req, 'ok', `Mensagem de teste enviada para +${tel} (provedor: ${w.provedor()}).`);
  } catch (e) { flash(req, 'erro', `Falha no envio: ${e.message}`); }
  res.redirect('/plataforma/whatsapp');
});

// ---------- Órgãos licitantes (perfil do licitante) ----------
router.get('/plataforma/orgaos', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim();
    const sem = req.query.sem === '1';
    const v = [];
    const w = [];
    if (q) { v.push(`%${q}%`, q.replace(/\D/g, '') || '-'); w.push(`(o.nome ILIKE $1 OR o.cnpj = $2)`); }
    if (sem) w.push('o.classificacao IS NULL');
    const { rows } = await db.query(
      `SELECT o.*, (SELECT count(*)::int FROM licitacoes l WHERE l.orgao_cnpj = o.cnpj) AS licitacoes
         FROM orgaos o ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY licitacoes DESC, o.nome LIMIT 200`, v);
    const { rows: [tot] } = await db.query(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE fonte = 'receita')::int AS receita,
              count(*) FILTER (WHERE fonte = 'manual')::int AS manual, count(*) FILTER (WHERE classificacao IS NULL)::int AS sem
         FROM orgaos`);
    res.render('orgaos', { orgaos: rows, q, sem, tot });
  } catch (e) { next(e); }
});

router.post('/plataforma/orgaos/:cnpj', async (req, res, next) => {
  try {
    const lic = require('../licitante');
    const val = (x, lista) => (lista.includes(x) ? x : null);
    const { rows: [o] } = await db.query('SELECT nome FROM orgaos WHERE cnpj = $1', [req.params.cnpj]);
    if (!o) return res.redirect('/plataforma/orgaos');
    await lic.salvar(req.params.cnpj, o.nome, {
      classificacao: val(req.body.classificacao, lic.CLASSIFICACOES), esfera: val(req.body.esfera, lic.ESFERAS),
      administracao: val(req.body.administracao, lic.ADMINISTRACOES), fonte: 'manual',
    });
    require('../aderencia').pontuar({}).catch((e) => console.error('[aderencia]', e.message));
    flash(req, 'ok', `Classificação de ${o.nome} salva.`);
    res.redirect(`/plataforma/orgaos?q=${encodeURIComponent(String(req.body.q || ''))}`);
  } catch (e) { next(e); }
});

router.post('/plataforma/orgaos-classificar', async (req, res, next) => {
  try {
    const lic = require('../licitante');
    const aderencia = require('../aderencia');
    // Pelo nome agora (rápido); a consulta à Receita continua em segundo plano.
    const r = await lic.enriquecer({ limite: 0 });
    lic.enriquecer({ limite: 40, log: console.log }).then(() => aderencia.pontuar({})).catch((e) => console.error('[licitante]', e.message));
    flash(req, 'ok', `${r.novos} órgão(s) novo(s) classificado(s) pelo nome. A consulta da natureza jurídica na Receita continua em segundo plano.`);
    res.redirect('/plataforma/orgaos');
  } catch (e) { next(e); }
});

// ---------- Empresas ----------
router.get('/plataforma/empresas', async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT c.id, c.name, c.created_at,
             (SELECT count(*)::int FROM users u WHERE u.company_id = c.id) AS usuarios,
             (SELECT u.email FROM users u WHERE u.company_id = c.id AND u.role = 'admin') AS admin_email,
             (SELECT count(*)::int FROM empresa_cnpjs e WHERE e.company_id = c.id) AS cnpjs,
             c.plano,
             (SELECT coalesce(sum(h.horas), 0)::float FROM horas_suporte h WHERE h.company_id = c.id) AS saldo_horas
        FROM companies c ORDER BY c.created_at DESC`);
    const { PLANOS } = require('../planos');
    res.render('empresas', { empresas: rows, PLANOS });
  } catch (e) { next(e); }
});

// Plano da empresa (por enquanto só o administrador da plataforma muda; ainda não há cobrança).
router.post('/plataforma/empresas/:id/plano', async (req, res, next) => {
  try {
    const { PLANOS } = require('../planos');
    const p = PLANOS.find((x) => x.id === req.body.plano);
    if (!p) { flash(req, 'erro', 'Plano inválido.'); return res.redirect('/plataforma/empresas'); }
    await db.query('UPDATE companies SET plano = $2, plano_desde = now() WHERE id = $1 AND plano IS DISTINCT FROM $2', [req.params.id, p.id]);
    flash(req, 'ok', `Plano alterado para ${p.nome}.`);
    res.redirect('/plataforma/empresas');
  } catch (e) { next(e); }
});

// Horas de suporte: lança um crédito (pacote comprado) ou um consumo (videochamada realizada).
router.post('/plataforma/empresas/:id/horas', async (req, res, next) => {
  try {
    const horas = Number(String(req.body.horas || '').replace(',', '.'));
    const tipo = req.body.tipo === 'consumo' ? 'consumo' : 'credito';
    const descricao = String(req.body.descricao || '').trim().slice(0, 300) || (tipo === 'consumo' ? 'Videochamada de suporte' : 'Pacote de horas');
    if (!(horas > 0) || horas > 1000 || Math.round(horas * 4) !== horas * 4) {
      flash(req, 'erro', 'Informe as horas em múltiplos de 15 minutos (ex.: 1 ou 1,5).');
      return res.redirect('/plataforma/empresas');
    }
    const { rows: [s] } = await db.query('SELECT coalesce(sum(horas), 0)::float AS saldo FROM horas_suporte WHERE company_id = $1', [req.params.id]);
    if (tipo === 'consumo' && horas > s.saldo) {
      flash(req, 'erro', `Saldo insuficiente: a empresa tem ${String(s.saldo).replace('.', ',')} h.`);
      return res.redirect('/plataforma/empresas');
    }
    await db.query('INSERT INTO horas_suporte (company_id, horas, descricao, created_by) VALUES ($1, $2, $3, $4)',
      [req.params.id, tipo === 'consumo' ? -horas : horas, descricao, req.user.id]);
    flash(req, 'ok', tipo === 'consumo' ? `${String(horas).replace('.', ',')} h descontadas do saldo.` : `${String(horas).replace('.', ',')} h creditadas.`);
    res.redirect('/plataforma/empresas');
  } catch (e) { next(e); }
});

module.exports = router;
