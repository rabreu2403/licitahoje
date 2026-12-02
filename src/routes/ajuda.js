'use strict';
// Central de ajuda: o usuário abre chamados (dúvida, sugestão, erro) com texto e prints;
// a equipe de suporte da plataforma responde pela própria ferramenta.
const express = require('express');
const multer = require('multer');
const db = require('../db');
const { requireLogin, flash, ehPagina } = require('../middleware');

const router = express.Router();
const MAX_MB = 8;
const MAX_ARQ = 6;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: MAX_ARQ } });
const TIPOS = { duvida: 'Dúvida', sugestao: 'Sugestão', erro: 'Reporte de erro' };
const STATUS = { aberto: 'Aberto', em_andamento: 'Em andamento', respondido: 'Respondido', resolvido: 'Resolvido' };
// Só imagens comuns são mostradas na tela; o resto é baixado como arquivo.
const IMAGENS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const PERMITIDOS = [...IMAGENS, 'application/pdf', 'text/plain'];

const ehSuporte = (u) => !!(u && (u.is_suporte || u.is_platform_admin));
const id = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const txt = (v, max) => String(v ?? '').trim().slice(0, max);

function requireSuporte(req, res, next) {
  if (!ehSuporte(req.user)) return res.status(403).render('erro', { titulo: 'Acesso negado', mensagem: 'Somente a equipe de suporte pode acessar esta página.' });
  next();
}

// multer com mensagem amigável quando o arquivo passa do limite.
const receber = (req, res, next) => upload.array('anexos', MAX_ARQ)(req, res, (err) => {
  if (!err) return next();
  flash(req, 'erro', err.code === 'LIMIT_FILE_SIZE' ? `Cada arquivo pode ter até ${MAX_MB} MB.` : `Envie no máximo ${MAX_ARQ} arquivos.`);
  res.redirect(req.get('referer') || '/ajuda');
});

async function gravarMensagem(c, chamadoId, user, doSuporte, texto, arquivos) {
  const { rows: [m] } = await c.query(
    'INSERT INTO chamado_mensagens (chamado_id, user_id, do_suporte, texto) VALUES ($1, $2, $3, $4) RETURNING id',
    [chamadoId, user.id, doSuporte, texto]);
  for (const f of (arquivos || []).filter((a) => PERMITIDOS.includes(a.mimetype))) {
    await c.query('INSERT INTO chamado_anexos (chamado_id, mensagem_id, nome, tipo, tamanho, dados) VALUES ($1, $2, $3, $4, $5, $6)',
      [chamadoId, m.id, txt(f.originalname, 200) || 'imagem.png', f.mimetype, f.size, f.buffer]);
  }
  return m.id;
}

// Contadores de mensagens novas (badge no menu e no ícone flutuante).
async function contadores(req, res, next) {
  res.locals.ajudaNovas = 0;
  res.locals.suporteNovas = 0;
  res.locals.ehSuporte = ehSuporte(req.user);
  if (!req.user || !ehPagina(req)) return next();
  try {
    const { rows: [a] } = await db.query(
      `SELECT count(*)::int AS n FROM chamados c WHERE c.user_id = $1 AND EXISTS (
         SELECT 1 FROM chamado_mensagens m WHERE m.chamado_id = c.id AND m.do_suporte AND m.criado_em > c.lido_usuario_em)`, [req.user.id]);
    res.locals.ajudaNovas = a.n;
    if (res.locals.ehSuporte) {
      const { rows: [s] } = await db.query(
        `SELECT count(*)::int AS n FROM chamados c WHERE c.status <> 'resolvido' AND EXISTS (
           SELECT 1 FROM chamado_mensagens m WHERE m.chamado_id = c.id AND NOT m.do_suporte AND m.criado_em > coalesce(c.lido_suporte_em, '-infinity'))`);
      res.locals.suporteNovas = s.n;
    }
    next();
  } catch (e) { next(e); }
}

const NAO_LIDAS_USUARIO = `EXISTS (SELECT 1 FROM chamado_mensagens m WHERE m.chamado_id = c.id AND m.do_suporte AND m.criado_em > c.lido_usuario_em)`;
const NAO_LIDAS_SUPORTE = `EXISTS (SELECT 1 FROM chamado_mensagens m WHERE m.chamado_id = c.id AND NOT m.do_suporte AND m.criado_em > coalesce(c.lido_suporte_em, '-infinity'))`;

router.use(['/ajuda', '/suporte'], requireLogin);

// ---------- Usuário ----------
router.get('/ajuda', async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT c.*, ${NAO_LIDAS_USUARIO} AS nova,
              (SELECT count(*)::int FROM chamado_mensagens m WHERE m.chamado_id = c.id) AS mensagens
         FROM chamados c WHERE c.user_id = $1 ORDER BY c.atualizado_em DESC`, [req.user.id]);
    res.render('ajuda', { chamados: rows, TIPOS, STATUS });
  } catch (e) { next(e); }
});

router.get('/ajuda/novo', (req, res) => {
  const tipo = TIPOS[req.query.tipo] ? req.query.tipo : 'duvida';
  res.render('ajuda-novo', { tipo, TIPOS, pagina: txt(req.query.pagina, 500), codigo: txt(req.query.codigo, 20), MAX_MB, MAX_ARQ });
});

router.post('/ajuda/novo', receber, async (req, res, next) => {
  try {
    const tipo = TIPOS[req.body.tipo] ? req.body.tipo : 'duvida';
    const texto = txt(req.body.texto, 20000);
    const assunto = txt(req.body.assunto, 200) || texto.split('\n')[0].slice(0, 120);
    if (!texto && !(req.files || []).length) {
      flash(req, 'erro', 'Escreva o que aconteceu ou cole uma imagem da tela.');
      return res.redirect(`/ajuda/novo?tipo=${tipo}`);
    }
    const chamadoId = await db.tx(async (c) => {
      const { rows: [ch] } = await c.query(
        `INSERT INTO chamados (company_id, user_id, tipo, assunto, pagina, navegador) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [req.user.company_id, req.user.id, tipo, assunto || TIPOS[tipo], txt(req.body.pagina, 500) || null, txt(req.get('user-agent'), 300) || null]);
      await gravarMensagem(c, ch.id, req.user, false, texto, req.files);
      return ch.id;
    });
    flash(req, 'ok', `Recebemos seu chamado nº ${chamadoId}. A resposta do suporte aparece aqui, em Ajuda, e o ícone avisa quando houver mensagem nova.`);
    res.redirect(`/ajuda/${chamadoId}`);
  } catch (e) { next(e); }
});

async function carregarChamado(chamadoId) {
  const { rows: [c] } = await db.query(
    `SELECT c.*, u.name AS autor, u.email AS autor_email, co.name AS empresa
       FROM chamados c LEFT JOIN users u ON u.id = c.user_id JOIN companies co ON co.id = c.company_id WHERE c.id = $1`, [chamadoId]);
  if (!c) return null;
  const { rows: msgs } = await db.query(
    `SELECT m.*, u.name AS autor FROM chamado_mensagens m LEFT JOIN users u ON u.id = m.user_id WHERE m.chamado_id = $1 ORDER BY m.criado_em, m.id`, [chamadoId]);
  const { rows: anexos } = await db.query('SELECT id, mensagem_id, nome, tipo, tamanho FROM chamado_anexos WHERE chamado_id = $1 ORDER BY id', [chamadoId]);
  for (const m of msgs) m.anexos = anexos.filter((a) => a.mensagem_id === m.id).map((a) => ({ ...a, imagem: IMAGENS.includes(a.tipo) }));
  return { c, msgs };
}

router.get('/ajuda/:id', async (req, res, next) => {
  try {
    const d = await carregarChamado(id(req.params.id));
    if (!d || d.c.user_id !== req.user.id) return res.status(404).render('erro', { titulo: 'Chamado não encontrado', mensagem: 'Este chamado não existe ou não é seu.' });
    await db.query('UPDATE chamados SET lido_usuario_em = now() WHERE id = $1', [d.c.id]);
    res.render('chamado', { ...d, TIPOS, STATUS, modoSuporte: false, MAX_MB, MAX_ARQ });
  } catch (e) { next(e); }
});

router.post('/ajuda/:id/responder', receber, async (req, res, next) => {
  try {
    const { rows: [c] } = await db.query('SELECT id, user_id FROM chamados WHERE id = $1', [id(req.params.id)]);
    if (!c || c.user_id !== req.user.id) return res.redirect('/ajuda');
    const texto = txt(req.body.texto, 20000);
    if (!texto && !(req.files || []).length) return res.redirect(`/ajuda/${c.id}`);
    await db.tx(async (t) => {
      await gravarMensagem(t, c.id, req.user, false, texto, req.files);
      // Nova mensagem do usuário reabre o chamado para o suporte.
      await t.query("UPDATE chamados SET status = 'aberto', atualizado_em = now(), lido_usuario_em = now() WHERE id = $1", [c.id]);
    });
    res.redirect(`/ajuda/${c.id}#fim`);
  } catch (e) { next(e); }
});

router.post('/ajuda/:id/resolvido', async (req, res, next) => {
  try {
    await db.query("UPDATE chamados SET status = 'resolvido', atualizado_em = now() WHERE id = $1 AND user_id = $2", [id(req.params.id), req.user.id]);
    flash(req, 'ok', 'Chamado marcado como resolvido. Se precisar, é só responder de novo que ele reabre.');
    res.redirect(`/ajuda/${id(req.params.id)}`);
  } catch (e) { next(e); }
});

// Anexos: visíveis para quem abriu o chamado e para o suporte.
router.get('/ajuda/anexos/:id', async (req, res, next) => {
  try {
    const { rows: [a] } = await db.query(
      'SELECT a.nome, a.tipo, a.dados, c.user_id FROM chamado_anexos a JOIN chamados c ON c.id = a.chamado_id WHERE a.id = $1', [id(req.params.id)]);
    if (!a || (a.user_id !== req.user.id && !ehSuporte(req.user))) return res.status(404).end();
    const inline = IMAGENS.includes(a.tipo);
    res.set('Content-Type', inline ? a.tipo : 'application/octet-stream');
    res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(a.nome)}"`);
    res.set('Cache-Control', 'private, max-age=3600');
    res.send(a.dados);
  } catch (e) { next(e); }
});

// ---------- Suporte ----------
router.get('/suporte', requireSuporte, async (req, res, next) => {
  try {
    const status = STATUS[req.query.status] ? req.query.status : (req.query.status === 'todos' ? 'todos' : 'pendentes');
    const tipo = TIPOS[req.query.tipo] ? req.query.tipo : '';
    const w = [];
    const v = [];
    if (status === 'pendentes') w.push("c.status <> 'resolvido'");
    else if (status !== 'todos') { v.push(status); w.push(`c.status = $${v.length}`); }
    if (tipo) { v.push(tipo); w.push(`c.tipo = $${v.length}`); }
    const { rows } = await db.query(
      `SELECT c.*, u.name AS autor, co.name AS empresa, ${NAO_LIDAS_SUPORTE} AS nova,
              (SELECT count(*)::int FROM chamado_mensagens m WHERE m.chamado_id = c.id) AS mensagens
         FROM chamados c LEFT JOIN users u ON u.id = c.user_id JOIN companies co ON co.id = c.company_id
        ${w.length ? `WHERE ${w.join(' AND ')}` : ''}
        ORDER BY ${NAO_LIDAS_SUPORTE} DESC, c.atualizado_em DESC LIMIT 300`, v);
    const { rows: equipe } = req.user.is_platform_admin
      ? await db.query(`SELECT u.id, u.name, u.email, u.is_platform_admin, co.name AS empresa FROM users u JOIN companies co ON co.id = u.company_id
                         WHERE u.is_suporte OR u.is_platform_admin ORDER BY u.name`)
      : { rows: [] };
    res.render('suporte', { chamados: rows, TIPOS, STATUS, filtro: { status, tipo }, equipe });
  } catch (e) { next(e); }
});

router.get('/suporte/:id', requireSuporte, async (req, res, next) => {
  try {
    const d = await carregarChamado(id(req.params.id));
    if (!d) return res.status(404).render('erro', { titulo: 'Chamado não encontrado', mensagem: 'Este chamado não existe.' });
    await db.query('UPDATE chamados SET lido_suporte_em = now() WHERE id = $1', [d.c.id]);
    res.render('chamado', { ...d, TIPOS, STATUS, modoSuporte: true, MAX_MB, MAX_ARQ });
  } catch (e) { next(e); }
});

router.post('/suporte/:id/responder', requireSuporte, receber, async (req, res, next) => {
  try {
    const chamadoId = id(req.params.id);
    const texto = txt(req.body.texto, 20000);
    const status = STATUS[req.body.status] ? req.body.status : null;
    await db.tx(async (t) => {
      if (texto || (req.files || []).length) await gravarMensagem(t, chamadoId, req.user, true, texto, req.files);
      const novo = status || (texto || (req.files || []).length ? 'respondido' : null);
      await t.query(`UPDATE chamados SET status = coalesce($2, status), atualizado_em = now(), lido_suporte_em = now() WHERE id = $1`, [chamadoId, novo]);
    });
    res.redirect(`/suporte/${chamadoId}#fim`);
  } catch (e) { next(e); }
});

// Equipe de suporte: o administrador da plataforma inclui/remove pessoas pelo e-mail.
router.post('/suporte/equipe', requireSuporte, async (req, res, next) => {
  try {
    if (!req.user.is_platform_admin) return res.redirect('/suporte');
    const email = txt(req.body.email, 200).toLowerCase();
    const remover = id(req.body.remover);
    if (remover) {
      await db.query('UPDATE users SET is_suporte = false WHERE id = $1', [remover]);
      flash(req, 'ok', 'Pessoa removida da equipe de suporte.');
    } else if (email) {
      const { rowCount } = await db.query('UPDATE users SET is_suporte = true WHERE lower(email) = $1', [email]);
      flash(req, rowCount ? 'ok' : 'erro', rowCount ? `${email} agora faz parte do suporte.` : `Nenhum usuário com o e-mail ${email}.`);
    }
    res.redirect('/suporte#equipe');
  } catch (e) { next(e); }
});

module.exports = { router, contadores, ehSuporte };
