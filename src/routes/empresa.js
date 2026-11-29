'use strict';
// Gestão da empresa: usuários (somente o administrador) e perfil de busca (CNPJs e palavras-chave).
const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../db');
const perfil = require('../perfil');
const catalogo = require('../catalogo');
const aderencia = require('../aderencia');
const { requireLogin, requireCompanyAdmin, flash } = require('../middleware');

const router = express.Router();
router.use('/empresa', requireLogin);

const emailOk = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const senhaTemporaria = () => crypto.randomBytes(6).toString('base64url');
const aprendizado = require('../aprendizado');
const recalcular = (companyId) => aderencia.pontuar({ companyId, recalcular: true }).catch((e) => console.error('[aderencia]', e.message));

// ---------- Usuários ----------
router.get('/empresa/usuarios', requireCompanyAdmin, async (req, res, next) => {
  try {
    const { rows } = await db.query(
      'SELECT id, name, email, role, active, last_login_at, created_at, equipe_analise, equipe_juridica, gerente_bid FROM users WHERE company_id=$1 ORDER BY role, name',
      [req.user.company_id],
    );
    res.render('usuarios', { usuarios: rows, novaSenha: req.session.novaSenha || null, emailConfigurado: require('../email').configurado() });
    delete req.session.novaSenha;
  } catch (e) { next(e); }
});

router.post('/empresa/usuarios', requireCompanyAdmin, async (req, res, next) => {
  const nome = String(req.body.nome || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!nome || !emailOk(email)) { flash(req, 'erro', 'Informe nome e e-mail válidos.'); return res.redirect('/empresa/usuarios'); }
  try {
    const senha = senhaTemporaria();
    const eq = equipesDoForm(req.body);
    await db.query(
      `INSERT INTO users (company_id, name, email, password_hash, role, must_change_password, equipe_analise, equipe_juridica, gerente_bid)
       VALUES ($1, $2, $3, $4, 'member', true, $5, $6, $7)`,
      [req.user.company_id, nome, email, await bcrypt.hash(senha, 10), eq.analise, eq.juridica, eq.gerente],
    );
    // E-mail de boas-vindas com a senha temporária (troca obrigatória no primeiro acesso).
    const env = await require('../notificacoes').boasVindas({ nome, email, senha, empresa: req.user.company_name, por: req.user.name });
    if (env.ok) flash(req, 'ok', `Usuário ${email} criado. Enviamos a senha temporária por e-mail.`);
    else {
      req.session.novaSenha = { email, senha };
      flash(req, 'aviso', `Usuário ${email} criado, mas o e-mail não foi enviado (${env.status === 'nao_configurado' ? 'envio de e-mail não configurado' : 'falha no envio'}). Passe a senha abaixo para a pessoa.`);
    }
  } catch (e) {
    if (e.code === '23505') flash(req, 'erro', 'Este e-mail já está cadastrado na plataforma.');
    else return next(e);
  }
  res.redirect('/empresa/usuarios');
});

// Equipes marcadas no formulário (Análise Inicial, Jurídica, Gerente do bid).
const equipesDoForm = (b) => {
  const l = [].concat(b.equipe || []);
  return { analise: l.includes('analise'), juridica: l.includes('juridica'), gerente: l.includes('gerente') };
};

router.post('/empresa/usuarios/:id/equipes', requireCompanyAdmin, async (req, res, next) => {
  try {
    const u = await alvo(req);
    const viaFetch = req.get('x-requested-with') === 'fetch';
    if (!u) return viaFetch ? res.status(404).json({ ok: false, mensagem: 'Usuário não encontrado.' }) : res.status(404).end();
    const eq = equipesDoForm(req.body);
    await db.query('UPDATE users SET equipe_analise=$2, equipe_juridica=$3, gerente_bid=$4 WHERE id=$1', [u.id, eq.analise, eq.juridica, eq.gerente]);
    // A tela de usuários salva cada caixa na hora (public/equipes.js), sem recarregar a página.
    if (viaFetch) return res.json({ ok: true, mensagem: 'Salvo' });
    flash(req, 'ok', `Equipes de ${u.name} atualizadas.`);
    res.redirect('/empresa/usuarios');
  } catch (e) { next(e); }
});

// Carrega um usuário da MESMA empresa (isolamento entre empresas).
async function alvo(req) {
  const { rows } = await db.query('SELECT * FROM users WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.user.company_id]);
  return rows[0];
}

router.post('/empresa/usuarios/:id/ativo', requireCompanyAdmin, async (req, res, next) => {
  try {
    const u = await alvo(req);
    if (!u) return res.status(404).end();
    if (u.role === 'admin') flash(req, 'erro', 'O administrador não pode ser desativado. Transfira a administração antes.');
    else {
      await db.query('UPDATE users SET active = NOT active WHERE id=$1', [u.id]);
      flash(req, 'ok', `Usuário ${u.active ? 'desativado' : 'reativado'}.`);
    }
    res.redirect('/empresa/usuarios');
  } catch (e) { next(e); }
});

router.post('/empresa/usuarios/:id/senha', requireCompanyAdmin, async (req, res, next) => {
  try {
    const u = await alvo(req);
    if (!u) return res.status(404).end();
    const senha = senhaTemporaria();
    await db.query('UPDATE users SET password_hash=$2, must_change_password=true WHERE id=$1', [u.id, await bcrypt.hash(senha, 10)]);
    await db.query("DELETE FROM session WHERE (sess->>'userId')::int = $1", [u.id]);
    const env = await require('../notificacoes').boasVindas({ nome: u.name, email: u.email, senha, empresa: req.user.company_name, por: req.user.name, nova: true });
    if (env.ok) flash(req, 'ok', `Nova senha temporária enviada por e-mail para ${u.email}.`);
    else req.session.novaSenha = { email: u.email, senha };
    res.redirect('/empresa/usuarios');
  } catch (e) { next(e); }
});

router.post('/empresa/usuarios/:id/excluir', requireCompanyAdmin, async (req, res, next) => {
  try {
    const u = await alvo(req);
    if (!u) return res.status(404).end();
    if (u.role === 'admin') flash(req, 'erro', 'O administrador não pode ser excluído.');
    else { await db.query('DELETE FROM users WHERE id=$1', [u.id]); flash(req, 'ok', 'Usuário excluído.'); }
    res.redirect('/empresa/usuarios');
  } catch (e) { next(e); }
});

// Transfere a administração: a empresa continua com exatamente UM administrador.
router.post('/empresa/usuarios/:id/transferir', requireCompanyAdmin, async (req, res, next) => {
  try {
    const u = await alvo(req);
    if (!u || u.id === req.user.id) return res.redirect('/empresa/usuarios');
    const { rows: [eu] } = await db.query('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
    if (!(await bcrypt.compare(String(req.body.senha || ''), eu.password_hash))) {
      flash(req, 'erro', 'Senha incorreta. A administração não foi transferida.');
      return res.redirect('/empresa/usuarios');
    }
    if (!u.active) { flash(req, 'erro', 'Reative o usuário antes de torná-lo administrador.'); return res.redirect('/empresa/usuarios'); }
    await db.tx(async (c) => {
      await c.query("UPDATE users SET role='member' WHERE id=$1", [req.user.id]);
      await c.query("UPDATE users SET role='admin' WHERE id=$1", [u.id]);
    });
    flash(req, 'ok', `${u.name} agora é o administrador da empresa.`);
    res.redirect('/licitacoes');
  } catch (e) { next(e); }
});

// ---------- Perfil de busca ----------
router.get('/empresa/perfil', async (req, res, next) => {
  try {
    const [{ rows: [empresa] }, { rows: cnpjs }] = await Promise.all([
      db.query('SELECT * FROM companies WHERE id=$1', [req.user.company_id]),
      db.query('SELECT * FROM empresa_cnpjs WHERE company_id=$1 ORDER BY id', [req.user.company_id]),
    ]);
    const sugestoes = perfil.sugerirPalavras(cnpjs.flatMap((c) => c.cnaes || []));
    const { sem } = require('../sources/text');
    const atuais = new Set((empresa.palavras_chave || []).map(sem));
    // Palavras excluídas: da empresa e (versões anteriores) por CNPJ, com quantas licitações da base contêm cada uma.
    const { prefixQuery, tokens } = require('../aderencia');
    const excluidas = [
      ...(empresa.palavras_excluir || []).map((palavra) => ({ palavra })),
      ...cnpjs.flatMap((c) => (c.palavras_excluir || []).map((palavra) => ({ palavra, cnpjId: c.id, cnpj: c.razao_social || perfil.formatarCnpj(c.cnpj) }))),
    ];
    // Quem incluiu cada palavra e quando. Palavras antigas (sem registro) usam a marcação "sem relevância" mais antiga que a trouxe.
    const { rows: autoria } = await db.query(
      `SELECT a.palavra, a.criado_em, u.name AS autor FROM palavras_excluidas_autoria a
         LEFT JOIN users u ON u.id = a.user_id WHERE a.company_id = $1`, [req.user.company_id]);
    const { rows: deMarcacoes } = await db.query(
      `SELECT DISTINCT ON (lower(x)) lower(x) AS palavra, i.criado_em, u.name AS autor
         FROM irrelevantes i CROSS JOIN unnest(i.excluir) AS x LEFT JOIN users u ON u.id = i.user_id
        WHERE i.company_id = $1 ORDER BY lower(x), i.criado_em`, [req.user.company_id]);
    const quem = new Map([...deMarcacoes, ...autoria].map((a) => [a.palavra, a]));
    for (const x of excluidas) {
      const a = !x.cnpjId && quem.get(String(x.palavra).toLowerCase());
      if (a) { x.autor = a.autor; x.criado_em = a.criado_em; }
    }
    for (const x of excluidas.slice(0, 100)) {
      const q = prefixQuery(tokens(x.palavra), '&');
      x.qtd = q ? (await db.query("SELECT count(*)::int AS n FROM licitacoes WHERE busca_simples @@ to_tsquery('simple', $1)", [q])).rows[0].n : null;
    }
    // Editais marcados como "sem relevância" (um por edital), para desfazer daqui.
    const { rows: marc } = await db.query(
      `SELECT i.licitacao_id, i.objeto, i.criado_em, i.excluir, i.termos_fracos, i.comentario, u.name AS autor,
              coalesce(e.razao_social, e.cnpj) AS cnpj
         FROM irrelevantes i JOIN empresa_cnpjs e ON e.id = i.cnpj_id LEFT JOIN users u ON u.id = i.user_id
        WHERE i.company_id = $1 ORDER BY i.criado_em DESC LIMIT 500`, [req.user.company_id]);
    const porEdital = new Map();
    for (const r of marc) {
      const m = porEdital.get(r.licitacao_id) || { licitacao_id: r.licitacao_id, objeto: r.objeto, cnpjs: new Set(), excluir: new Set(), fracos: new Set(), comentarios: new Set(), autores: new Map() };
      m.cnpjs.add(r.cnpj); (r.excluir || []).forEach((x) => m.excluir.add(x)); (r.termos_fracos || []).forEach((x) => m.fracos.add(x));
      if (r.comentario) m.comentarios.add(r.comentario);
      // Quem marcou e quando (a mais recente de cada usuário; vários CNPJs podem ter sido marcados por pessoas diferentes).
      const nome = r.autor || 'Usuário removido';
      if (!m.autores.has(nome)) m.autores.set(nome, r.criado_em);
      porEdital.set(r.licitacao_id, m);
    }
    const marcados = [...porEdital.values()].map((m) => ({
      ...m, cnpjs: [...m.cnpjs], excluir: [...m.excluir], fracos: [...m.fracos], comentarios: [...m.comentarios],
      autores: [...m.autores].map(([nome, em]) => ({ nome, em })),
    }));
    res.render('perfil', {
      empresa, cnpjs, formatarCnpj: perfil.formatarCnpj, excluidas, marcados,
      sugestoes: sugestoes.filter((s) => !atuais.has(sem(s))),
      pendentes: cnpjs.some((c) => !c.atualizado_em),
    });
  } catch (e) { next(e); }
});

router.post('/empresa/perfil/palavras', async (req, res, next) => {
  try {
    const { UFS } = require('../sources/modalidades');
    const ufs = [].concat(req.body.ufs || []).filter((u) => UFS.includes(u));
    await db.query('UPDATE companies SET palavras_chave=$2, ufs_interesse=$3 WHERE id=$1',
      [req.user.company_id, perfil.parsePalavras(req.body.palavras_chave), ufs]);
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Perfil de busca atualizado. As notas de aderência estão sendo recalculadas.');
    res.redirect('/empresa/perfil');
  } catch (e) { next(e); }
});

// ---------- Palavras excluídas (empresa toda; e as antigas por CNPJ) ----------
router.post('/empresa/perfil/excluidas', async (req, res, next) => {
  try {
    const novas = perfil.parsePalavras(req.body.palavras).map((s) => s.toLowerCase());
    if (novas.length) {
      await db.query(
        `UPDATE companies SET palavras_excluir = palavras_excluir || ARRAY(
           SELECT x FROM unnest($2::text[]) AS x WHERE lower(x) <> ALL (SELECT lower(y) FROM unnest(palavras_excluir) AS y))
         WHERE id = $1`, [req.user.company_id, novas]);
      await db.query(
        `INSERT INTO palavras_excluidas_autoria (company_id, palavra, user_id)
         SELECT $1, x, $3 FROM unnest($2::text[]) AS x ON CONFLICT (company_id, palavra) DO NOTHING`,
        [req.user.company_id, [...new Set(novas)], req.user.id]);
      recalcular(req.user.company_id);
      flash(req, 'ok', `Palavra(s) excluída(s): ${novas.join(', ')}. As notas estão sendo recalculadas.`);
    }
    res.redirect('/empresa/perfil#excluidas');
  } catch (e) { next(e); }
});

router.post('/empresa/perfil/excluidas/remover', async (req, res, next) => {
  try {
    const palavra = String(req.body.palavra || '');
    const cnpjId = Number(req.body.cnpj_id) || null;
    if (cnpjId) {
      await db.query('UPDATE empresa_cnpjs SET palavras_excluir = array_remove(palavras_excluir, $3) WHERE id = $1 AND company_id = $2',
        [cnpjId, req.user.company_id, palavra]);
    } else {
      await db.query('UPDATE companies SET palavras_excluir = array_remove(palavras_excluir, $2) WHERE id = $1', [req.user.company_id, palavra]);
      await db.query('DELETE FROM palavras_excluidas_autoria WHERE company_id = $1 AND palavra = lower($2)', [req.user.company_id, palavra]);
    }
    // As marcações "sem relevância" que excluíram esta palavra também são desfeitas; senão o próprio
    // edital (e os parecidos com ele) continuariam com nota 1 mesmo sem a palavra.
    const d = await aprendizado.desfazer(req.user.company_id, { palavra });
    const editais = [...new Set(d.marcacoes.map((m) => Number(m.licitacao_id)))];
    const extra = editais.length ? ` Também foram desfeitas ${editais.length} marcação(ões) "sem relevância" feitas com ela.` : '';
    if (req.get('x-requested-with') === 'fetch') {
      // Tela do perfil (JS): a palavra some na hora e o recálculo das notas segue em segundo plano.
      recalcular(req.user.company_id);
      return res.json({ ok: true, editais, mensagem: `"${palavra}" não é mais palavra excluída.${extra} As notas estão sendo recalculadas; em instantes os editais com esta palavra voltam às listas.` });
    }
    // Sem JS: espera um pouco o recálculo, mas não segura a tela.
    const pronto = await aprendizado.recalcularAgora(req.user.company_id, 3000);
    flash(req, 'ok', `"${palavra}" não é mais palavra excluída.${extra} ${pronto ? 'Notas recalculadas: os editais com esta palavra voltaram.' : 'As notas estão sendo recalculadas (pode levar alguns instantes).'}`);
    res.redirect('/empresa/perfil#excluidas');
  } catch (e) {
    if (req.get('x-requested-with') === 'fetch') { console.error('[excluidas]', e.message); return res.status(500).json({ ok: false, mensagem: 'Não foi possível remover a palavra. Tente de novo.' }); }
    next(e);
  }
});

router.post('/empresa/perfil/especiais', async (req, res, next) => {
  try {
    await db.query('UPDATE companies SET palavras_especiais=$2 WHERE id=$1', [req.user.company_id, perfil.parsePalavras(req.body.palavras_especiais)]);
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Palavras especiais salvas. As notas de aderência estão sendo recalculadas.');
    res.redirect('/empresa/perfil#especiais');
  } catch (e) { next(e); }
});

router.post('/empresa/perfil/combinacoes', async (req, res, next) => {
  try {
    const linhas = aderencia.parseCombinacoes(req.body.palavras_combinadas);
    await db.query('UPDATE companies SET palavras_combinadas=$2 WHERE id=$1', [req.user.company_id, linhas]);
    const pronto = await require('../aprendizado').recalcularAgora(req.user.company_id);
    flash(req, 'ok', `${linhas.length} combinação(ões) salva(s). ${pronto ? 'Notas recalculadas.' : 'As notas estão sendo recalculadas.'}`);
    res.redirect('/empresa/perfil#combinacoes');
  } catch (e) { next(e); }
});

router.post('/empresa/perfil/licitante', async (req, res, next) => {
  try {
    const p = require('../licitante').prefsDoForm(req.body);
    await db.query('UPDATE companies SET licitante_classificacoes=$2, licitante_esferas=$3, licitante_administracoes=$4, licitante_modalidades=$5 WHERE id=$1',
      [req.user.company_id, p.classificacoes, p.esferas, p.administracoes, p.modalidades]);
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Perfil do licitante atualizado. As notas de aderência estão sendo recalculadas.');
    res.redirect('/empresa/perfil#licitante');
  } catch (e) { next(e); }
});

router.post('/empresa/perfil/sugestoes', async (req, res, next) => {
  try {
    const escolhidas = [].concat(req.body.sugestao || []).map(String);
    if (escolhidas.length) { await perfil.mesclarPalavras(req.user.company_id, escolhidas); recalcular(req.user.company_id); }
    flash(req, 'ok', `${escolhidas.length} palavra(s) adicionada(s) ao perfil.`);
    res.redirect('/empresa/perfil');
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs', requireCompanyAdmin, async (req, res, next) => {
  try {
    const lista = perfil.extrairCnpjs(req.body.cnpjs);
    if (!lista.length) { flash(req, 'erro', 'Nenhum CNPJ encontrado no texto.'); return res.redirect('/empresa/perfil'); }
    const r = await perfil.adicionarCnpjs(req.user.company_id, lista);
    if (r.invalidos.length) flash(req, 'erro', `CNPJ(s) inválido(s): ${r.invalidos.map(perfil.formatarCnpj).join(', ')}`);
    if (r.adicionados) flash(req, 'ok', `${r.adicionados} CNPJ(s) adicionado(s); ${r.consultados} consultado(s) na Receita.`);
    res.redirect('/empresa/perfil');
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/atualizar', requireCompanyAdmin, async (req, res, next) => {
  try {
    const { rows: [c] } = await db.query('SELECT cnpj FROM empresa_cnpjs WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.user.company_id]);
    if (c) {
      const d = await perfil.atualizarCnpj(req.user.company_id, c.cnpj);
      flash(req, d ? 'ok' : 'erro', d ? 'Dados do CNPJ atualizados.' : 'Não foi possível consultar o CNPJ agora. Tente mais tarde.');
    }
    res.redirect('/empresa/perfil');
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/excluir', requireCompanyAdmin, async (req, res, next) => {
  try {
    await db.query('DELETE FROM empresa_cnpjs WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.user.company_id]);
    flash(req, 'ok', 'CNPJ removido.');
    res.redirect('/empresa/perfil');
  } catch (e) { next(e); }
});

// ---------- Produtos e serviços de cada CNPJ (palavras-chave + categorias CATMAT/CATSER) ----------
async function cnpjDaEmpresa(req) {
  const { rows: [c] } = await db.query('SELECT * FROM empresa_cnpjs WHERE id=$1 AND company_id=$2', [Number(req.params.id), req.user.company_id]);
  return c;
}

router.get('/empresa/cnpjs/:id', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    const { rows: categorias } = await db.query('SELECT * FROM cnpj_categorias WHERE cnpj_id=$1 ORDER BY tipo, nome', [c.id]);
    const q = String(req.query.q || '').trim();
    const tipo = ['material', 'servico'].includes(req.query.tipo) ? req.query.tipo : null;
    const resultados = q ? await catalogo.buscar(q, { tipo }) : [];
    const escolhidas = new Set(categorias.map((k) => `${k.tipo}|${k.codigo}`));
    const { rows: [{ n: tamCatalogo }] } = await db.query('SELECT count(*)::int AS n FROM catalogo');
    const sug = req.session.sugestoes && req.session.sugestoes.cnpjId === c.id ? req.session.sugestoes : null;
    const { rows: irrelevantes } = await db.query(
      `SELECT i.licitacao_id, i.objeto, i.criado_em, i.comentario, i.excluir, u.name AS autor FROM irrelevantes i
         LEFT JOIN users u ON u.id = i.user_id WHERE i.cnpj_id = $1 ORDER BY i.criado_em DESC LIMIT 100`, [c.id]);
    res.render('cnpj', {
      c, categorias, irrelevantes, q, tipo, tamCatalogo, formatarCnpj: perfil.formatarCnpj,
      resultados: resultados.filter((r) => !escolhidas.has(`${r.tipo}|${r.codigo}`)),
      sug: sug && { ...sug, categorias: sug.categorias.filter((r) => !escolhidas.has(`${r.tipo}|${r.codigo}`)) },
      // Sugestões das atividades (CNAE) ainda não confirmadas pelo usuário.
      cnaeSug: (() => {
        const { sem } = require('../sources/text');
        const atuais = new Set((c.palavras_chave || []).map(sem));
        return perfil.sugerirPalavras(c.cnaes || []).filter((s) => !atuais.has(sem(s)));
      })(),
    });
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/site', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    let site = String(req.body.site || '').trim();
    if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
    try { if (site) new URL(site); } catch { flash(req, 'erro', 'Endereço do site inválido.'); return res.redirect(`/empresa/cnpjs/${c.id}`); }
    await db.query('UPDATE empresa_cnpjs SET site=$2 WHERE id=$1', [c.id, site || null]);
    // Analisa o site e os CNAEs e guarda as sugestões na sessão para o usuário revisar.
    const r = await catalogo.sugerir(c.id);
    req.session.sugestoes = { cnpjId: c.id, categorias: r.categorias.slice(0, 40), termosSite: r.termosSite.slice(0, 30), erroSite: r.erroSite || null };
    if (r.catalogoVazio) flash(req, 'aviso', 'O catálogo CATMAT/CATSER ainda não foi importado. Peça ao administrador da plataforma para importar em Plataforma > Catálogo.');
    else if (r.erroSite) flash(req, 'aviso', `Não consegui ler o site (${r.erroSite}). As sugestões abaixo usam só as atividades (CNAEs).`);
    else flash(req, 'ok', `${r.categorias.length} categoria(s) sugerida(s). Marque as que se aplicam.`);
    res.redirect(`/empresa/cnpjs/${c.id}#sugestoes`);
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/categorias', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    const n = await catalogo.adicionarCategorias(c.id, [].concat(req.body.cat || []));
    const termos = [].concat(req.body.termo || []).map(String).filter(Boolean);
    if (termos.length) {
      const atuais = new Map((c.palavras_chave || []).map((p) => [require('../sources/text').sem(p), p]));
      for (const t of termos) atuais.set(require('../sources/text').sem(t), t);
      await db.query('UPDATE empresa_cnpjs SET palavras_chave=$2, pontuado_ate=NULL WHERE id=$1', [c.id, [...atuais.values()]]);
    }
    recalcular(req.user.company_id);
    flash(req, 'ok', `${n} categoria(s) e ${termos.length} termo(s) incluídos.`);
    res.redirect(`/empresa/cnpjs/${c.id}${req.body.voltar_q ? `?q=${encodeURIComponent(req.body.voltar_q)}` : ''}`);
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/categorias/remover', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    await catalogo.removerCategoria(c.id, String(req.body.tipo), String(req.body.codigo));
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Categoria removida.');
    res.redirect(`/empresa/cnpjs/${c.id}`);
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/palavras', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    await db.query('UPDATE empresa_cnpjs SET palavras_chave=$2, pontuado_ate=NULL WHERE id=$1', [c.id, perfil.parsePalavras(req.body.palavras_chave)]);
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Produtos e serviços do CNPJ atualizados. As notas de aderência estão sendo recalculadas.');
    res.redirect(`/empresa/cnpjs/${c.id}`);
  } catch (e) { next(e); }
});

// Aprendizado com "não tem relevância": termos fracos, exclusões e licitações rejeitadas.
router.post('/empresa/cnpjs/:id/aprendizado', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    await db.query('UPDATE empresa_cnpjs SET termos_fracos=$2, pontuado_ate=NULL WHERE id=$1',
      [c.id, perfil.parsePalavras(req.body.termos_fracos)]);
    recalcular(req.user.company_id);
    flash(req, 'ok', 'Aprendizado atualizado. As notas de aderência estão sendo recalculadas.');
    res.redirect(`/empresa/cnpjs/${c.id}#aprendizado`);
  } catch (e) { next(e); }
});

router.post('/empresa/cnpjs/:id/irrelevantes/:lic/remover', async (req, res, next) => {
  try {
    const c = await cnpjDaEmpresa(req);
    if (!c) return res.redirect('/empresa/perfil');
    await db.query('DELETE FROM irrelevantes WHERE cnpj_id=$1 AND licitacao_id=$2', [c.id, Number(req.params.lic) || 0]);
    const pronto = await aprendizado.recalcularAgora(req.user.company_id);
    flash(req, 'ok', `Licitação removida do aprendizado.${pronto ? ' Notas recalculadas.' : ' As notas estão sendo recalculadas.'}`);
    res.redirect(`/empresa/cnpjs/${c.id}#aprendizado`);
  } catch (e) { next(e); }
});

module.exports = router;
