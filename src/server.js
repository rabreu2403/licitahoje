'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const helmet = require('helmet');
const config = require('./config');
const db = require('./db');
const { startScheduler } = require('./sync');
const { loadUser, csrf, flashLocals } = require('./middleware');
const fmt = require('./format');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.set('trust proxy', 1); // Replit fica atrás de proxy HTTPS

app.use(helmet({ contentSecurityPolicy: { directives: { 'upgrade-insecure-requests': null } } }));
app.use(express.urlencoded({ extended: true, limit: '200kb' }));
app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'favicon.ico'), { maxAge: '7d' }));
app.get('/apple-touch-icon.png', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'apple-touch-icon.png'), { maxAge: '7d' }));
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));
app.use(session({
  store: new PgSession({ pool: db.pool, tableName: 'session' }),
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  name: 'licitahoje.sid',
  cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 1000 * 60 * 60 * 24 * 7 },
}));
const licitante = require('./licitante');
const LICITANTE = { CLASSIFICACOES: licitante.CLASSIFICACOES, ESFERAS: licitante.ESFERAS, ADMINISTRACOES: licitante.ADMINISTRACOES, rotulo: licitante.rotulo, MODALIDADES: require('./sources/modalidades').MODALIDADES };
app.use((req, res, next) => { Object.assign(res.locals, fmt, { allowSignup: config.allowSignup, LICITANTE }); next(); });
app.use(csrf);
app.use(flashLocals);
app.use(loadUser);
const ajuda = require('./routes/ajuda');
app.use(ajuda.contadores);
const assistenteRotas = require('./routes/assistente');
app.use(assistenteRotas.contador);
const licitacoesRotas = require('./routes/licitacoes');
app.use(licitacoesRotas.contador);
app.use(require('./inpi').contador);
app.use(require('./saude-fontes').contador);

app.get('/saude', (req, res) => res.json({ ok: true }));
app.use(require('./routes/auth'));
app.use(require('./routes/senha'));
app.use(licitacoesRotas);
app.use(require('./routes/empresa'));
app.use(require('./routes/plataforma'));
app.use(require('./routes/processo'));
app.use(require('./routes/planos'));
app.use(require('./routes/publico'));
app.use(ajuda.router);
app.use(assistenteRotas.router);

app.use((req, res) => res.status(404).render('erro', { titulo: 'Página não encontrada', mensagem: 'O endereço acessado não existe.' }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const codigo = require('crypto').randomBytes(3).toString('hex');
  console.error(`[erro ${codigo}] ${req.method} ${req.originalUrl}`, err);
  // Para o administrador da plataforma, mostra o detalhe técnico (ajuda a diagnosticar sem abrir o console).
  const detalhe = req.user && req.user.is_platform_admin ? String(err && (err.stack || err.message) || err).split('\n').slice(0, 6).join('\n') : null;
  res.status(500).render('erro', { titulo: 'Erro inesperado', mensagem: `Algo deu errado. Tente novamente em instantes. (código ${codigo})`, detalhe, codigo, paginaErro: req.originalUrl });
});

(async () => {
  await db.migrate();
  await require('./migracoes').rodar();
  if (config.sessionSecret === 'dev-inseguro-troque-isto') console.warn('[aviso] Defina SESSION_SECRET nos Secrets do Replit.');
  app.listen(config.port, '0.0.0.0', () => console.log(`LicitaOK rodando na porta ${config.port}`));
  startScheduler();
  require('./whatsapp-web').iniciarSeHouverSessao();
  require('./notificacoes').iniciarLembretes();
  require('./assistente/revisao').iniciar();
  require('./inpi').iniciar();
  if (!require('./assistente').configurado()) console.warn('[aviso] Assistente de IA desligado: defina ANTHROPIC_API_KEY nos Secrets do Replit.');
})().catch((e) => { console.error('Falha ao iniciar:', e); process.exit(1); });

module.exports = app;
