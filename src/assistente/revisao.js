'use strict';
/**
 * Revisão periódica do perfil pelo assistente (padrão: semanal).
 * Olha o que cada empresa marcou como "sem relevância" e o que acompanhou e deixa sugestões de ajuste
 * para o usuário aceitar ou recusar (número no menu Perfil, aviso na página do Perfil e e-mail para o administrador).
 *
 *   ASSISTENTE_REVISAO_DIAS  intervalo em dias entre revisões (padrão 7; 0 desliga)
 */
const db = require('../db');
const assistente = require('./index');

const DIAS = (() => { const n = parseInt(process.env.ASSISTENTE_REVISAO_DIAS, 10); return Number.isNaN(n) ? 7 : n; })();

/** Roda a revisão de uma empresa. Retorna { conversaId, sugestoes, semAtividade?, erro? }. */
async function revisarEmpresa(companyId, { userId = null, forcar = false } = {}) {
  await db.query('UPDATE companies SET assistente_revisao_em = now() WHERE id = $1', [companyId]);
  const dias = Math.max(DIAS || 7, 1);
  const { rows: [atv] } = await db.query(
    `SELECT (SELECT count(*) FROM irrelevantes WHERE company_id = $1 AND criado_em > now() - make_interval(days => $2))::int
          + (SELECT count(*) FROM favoritos WHERE company_id = $1 AND updated_at > now() - make_interval(days => $2))::int AS n`, [companyId, dias]);
  if (!atv.n && !forcar) return { semAtividade: true, sugestoes: [] };
  if (!userId) {
    const { rows: [adm] } = await db.query("SELECT id FROM users WHERE company_id = $1 AND role = 'admin'", [companyId]);
    userId = adm && adm.id;
  }
  const conv = await assistente.criarConversa({ companyId, userId, tipo: 'revisao', primeira: assistente.pedidoRevisao(dias) });
  const r = await assistente.conversar(conv.id, { companyId, origem: 'revisao' });
  // Catálogo Inteligente (etapa 3): ajustes do catálogo a partir dos motivos de "Não tem relevância",
  // acompanhados e pareceres. Também viram sugestões para aceitar ou recusar.
  let cat = { sugestoes: [] };
  if (!forcar) {
    cat = await require('../catalogo-inteligente').revisarCatalogo(companyId, { dias })
      .catch((e) => { console.error('[catalogo-ia] revisão:', e.message); return { sugestoes: [] }; });
  }
  const todas = [...r.sugestoes, ...cat.sugestoes];
  if (todas.length && !forcar) await avisar(companyId, conv.id, todas).catch((e) => console.error('[assistente] aviso:', e.message));
  return { conversaId: conv.id, sugestoes: r.sugestoes, catalogo: cat.sugestoes, erro: r.erro };
}

// E-mail para o administrador da empresa com o resumo das sugestões.
async function avisar(companyId, conversaId, sugestoes) {
  const email = require('../email');
  const { appUrl } = require('../alertas');
  const { rows: [adm] } = await db.query(
    "SELECT u.name, u.email, c.name AS empresa FROM users u JOIN companies c ON c.id = u.company_id WHERE u.company_id = $1 AND u.role = 'admin' AND u.active", [companyId]);
  if (!adm) return;
  const link = `${appUrl()}/empresa/assistente/${conversaId}`;
  const { esc } = email;
  await email.enviar({
    para: adm.email,
    assunto: `LicitaOK: ${sugestoes.length} sugestão(ões) para melhorar o perfil da ${adm.empresa}`,
    tipo: 'assistente_revisao',
    html: email.html({
      titulo: 'Sugestões de ajuste do perfil',
      paragrafos: [
        `Olá, ${esc(adm.name)}!`,
        'O assistente analisou os editais que a sua equipe marcou como sem relevância (com os motivos) e os que passou a acompanhar, e sugere estes ajustes no perfil e no Catálogo Inteligente:',
        `<ul style="padding-left:18px;margin:0">${sugestoes.map((s) => `<li style="margin-bottom:6px">${esc(s.descricao)}</li>`).join('')}</ul>`,
        'Nada muda sem a sua confirmação: abra o assistente para aceitar ou recusar cada sugestão.',
      ],
      botao: { href: link, texto: 'Ver e decidir as sugestões' },
      rodape: 'Você recebeu este e-mail por ser o administrador da empresa no LicitaOK.',
    }),
    texto: `Sugestões de ajuste do perfil:\n${sugestoes.map((s) => `- ${s.descricao}`).join('\n')}\nAceite ou recuse em ${link}`,
  });
}

/** Empresas cuja última revisão passou do intervalo (no máximo `limite` por vez). */
async function revisarPendentes({ limite = 5, log = () => {} } = {}) {
  if (!DIAS || !assistente.configurado()) return 0;
  const { rows } = await db.query(
    `SELECT c.id FROM companies c
      WHERE EXISTS (SELECT 1 FROM empresa_cnpjs e WHERE e.company_id = c.id)
        AND coalesce(c.assistente_revisao_em, c.created_at) < now() - make_interval(days => $1)
      ORDER BY c.assistente_revisao_em NULLS FIRST LIMIT $2`, [DIAS, limite]);
  let n = 0;
  for (const r of rows) {
    try {
      const out = await revisarEmpresa(r.id);
      if (!out.semAtividade) { n++; log(`[assistente] revisão da empresa ${r.id}: ${out.sugestoes.length} sugestão(ões)${out.erro ? ` (erro: ${out.erro})` : ''}`); }
    } catch (e) { console.error(`[assistente] revisão da empresa ${r.id}:`, e.message); }
  }
  return n;
}

function iniciar() {
  if (!DIAS) return;
  const tick = () => revisarPendentes({ log: console.log }).catch((e) => console.error('[assistente]', e.message));
  setTimeout(tick, 5 * 60_000);
  setInterval(tick, 60 * 60_000); // confere a cada hora quem está na vez
}

module.exports = { revisarEmpresa, revisarPendentes, iniciar, DIAS };
