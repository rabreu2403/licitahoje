'use strict';
// Fluxo monitorado de cada licitação selecionada (acompanhada) pela empresa.
const express = require('express');
const multer = require('multer');
const db = require('../db');
const P = require('../processo');
const { getJson } = require('../sources/http');
const { requireLogin, flash } = require('../middleware');

const router = express.Router();
const MAX_MB = 15;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 10 } });

const id = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
const dataOuNull = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? v : null);
const txt = (v, max = 10000) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
function num(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  let s = String(v).trim().replace(/[R$\s]/g, '');
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

router.use('/processos', requireLogin);

// Garante que a licitação é acompanhada pela empresa do usuário (isolamento entre empresas).
router.param('lid', async (req, res, next, lid) => {
  try {
    const { rows: [f] } = await db.query(
      `SELECT f.*, l.objeto, l.orgao_nome, l.uf, l.municipio, l.modalidade, l.valor_estimado, l.data_encerramento,
              l.data_abertura, l.numero, l.link, l.link_origem, l.raw
         FROM favoritos f JOIN licitacoes l ON l.id = f.licitacao_id
        WHERE f.company_id = $1 AND f.licitacao_id = $2`, [req.user.company_id, id(lid)]);
    if (!f) {
      flash(req, 'aviso', 'Clique em "Acompanhar" para incluir a licitação no fluxo da empresa.');
      return res.redirect(`/licitacoes/${id(lid)}`);
    }
    req.lic = f;
    await P.garantirFluxo(req.user.company_id, f.licitacao_id);
    next();
  } catch (e) { next(e); }
});

const base = (req) => `/processos/${req.lic.licitacao_id}`;
const voltar = (req, res, etapa, ancora = '') => res.redirect(`${base(req)}?etapa=${etapa}${ancora}`);
const K = (req) => [req.user.company_id, req.lic.licitacao_id];

router.get('/processos/:lid', async (req, res, next) => {
  try {
    const etapa = Math.min(6, Math.max(1, parseInt(req.query.etapa, 10) || 1));
    const [ci, li] = K(req);
    const [etapas, usuarios, checklist, docs, quest, itens, cont] = await Promise.all([
      db.query(`SELECT e.*, u.name AS responsavel FROM processo_etapas e LEFT JOIN users u ON u.id = e.responsavel_id
                 WHERE e.company_id=$1 AND e.licitacao_id=$2 ORDER BY e.etapa`, [ci, li]),
      db.query('SELECT id, name FROM users WHERE company_id=$1 AND active ORDER BY name', [ci]),
      db.query('SELECT * FROM processo_checklist WHERE company_id=$1 AND licitacao_id=$2 AND etapa=$3 ORDER BY ordem, id', [ci, li, etapa]),
      db.query(`SELECT d.id, d.etapa, d.checklist_id, d.registro_id, d.nome_arquivo, d.tamanho, d.descricao, d.validade, d.created_at, u.name AS autor
                  FROM documentos d LEFT JOIN users u ON u.id = d.enviado_por
                 WHERE d.company_id=$1 AND d.licitacao_id=$2 AND d.etapa=$3 ORDER BY d.created_at DESC`, [ci, li, etapa]),
      etapa === 4 ? db.query('SELECT * FROM questionamentos WHERE company_id=$1 AND licitacao_id=$2 ORDER BY coalesce(prazo, enviado_em, created_at::date), id', [ci, li]) : { rows: [] },
      etapa === 5 ? db.query('SELECT * FROM precos_itens WHERE company_id=$1 AND licitacao_id=$2 ORDER BY ordem, id', [ci, li]) : { rows: [] },
      etapa === 6 ? db.query('SELECT * FROM contestacoes WHERE company_id=$1 AND licitacao_id=$2 ORDER BY coalesce(prazo, created_at::date), id', [ci, li]) : { rows: [] },
    ]);
    const atual = etapas.rows.find((e) => e.etapa === etapa);
    // Totais da precificação por cenário.
    const tot = { referencia: 0, custo: 0, bom: 0, minimo: 0, sem_arrependimento: 0 };
    for (const i of itens.rows) {
      const q = Number(i.quantidade) || 0;
      tot.referencia += q * (Number(i.valor_referencia) || 0);
      tot.custo += q * (Number(i.custo) || 0);
      tot.bom += q * (Number(i.preco_bom) || 0);
      tot.minimo += q * (Number(i.preco_minimo) || 0);
      tot.sem_arrependimento += q * (Number(i.preco_sem_arrependimento) || 0);
    }
    const chkResumo = { total: checklist.rows.filter((c) => c.situacao !== 'nao_aplica').length, ok: checklist.rows.filter((c) => c.situacao === 'atendido').length };
    res.render('processo', {
      lic: req.lic, etapa, etapas: etapas.rows, atual, usuarios: usuarios.rows, checklist: checklist.rows, chkResumo,
      docs: docs.rows, quest: quest.rows, itens: itens.rows, tot, cont: cont.rows, prog: P.progresso(etapas.rows), P, MAX_MB,
      podeImportar: !!(req.lic.raw && req.lic.raw.orgaoEntidade && req.lic.raw.anoCompra && req.lic.raw.sequencialCompra),
    });
  } catch (e) { next(e); }
});

// ---------- Situação da etapa ----------
router.post('/processos/:lid/etapa/:n', async (req, res, next) => {
  try {
    const n = Math.min(6, Math.max(1, parseInt(req.params.n, 10) || 1));
    const status = P.STATUS_ETAPA[req.body.status] ? req.body.status : 'pendente';
    const resp = id(req.body.responsavel_id) || null;
    if (resp) {
      const { rows } = await db.query('SELECT 1 FROM users WHERE id=$1 AND company_id=$2', [resp, req.user.company_id]);
      if (!rows.length) return res.status(400).end();
    }
    const dados = n === 1 ? {
      decisao: ['participar', 'nao_participar', 'avaliando'].includes(req.body.decisao) ? req.body.decisao : 'avaliando',
      resumo: txt(req.body.resumo), pontos_atencao: txt(req.body.pontos_atencao), riscos: txt(req.body.riscos),
      data_sessao: dataOuNull(req.body.data_sessao),
    } : {};
    await db.query(
      `UPDATE processo_etapas SET status=$4, responsavel_id=$5, prazo=$6, notas=$7, dados = dados || $8::jsonb, updated_at=now()
        WHERE company_id=$1 AND licitacao_id=$2 AND etapa=$3`,
      [...K(req), n, status, resp, dataOuNull(req.body.prazo), txt(req.body.notas), JSON.stringify(dados)]);
    flash(req, 'ok', 'Etapa atualizada.');
    voltar(req, res, n);
  } catch (e) { next(e); }
});

// ---------- Checklist ----------
router.post('/processos/:lid/checklist/:n', async (req, res, next) => {
  try {
    const n = parseInt(req.params.n, 10);
    const d = txt(req.body.descricao, 500);
    if (d) await db.query('INSERT INTO processo_checklist (company_id, licitacao_id, etapa, descricao, ordem) VALUES ($1,$2,$3,$4,1000)', [...K(req), n, d]);
    voltar(req, res, n, '#checklist');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/checklist-item/:iid', async (req, res, next) => {
  try {
    const situacao = P.SITUACAO_ITEM[req.body.situacao] ? req.body.situacao : 'pendente';
    const { rows: [it] } = await db.query(
      `UPDATE processo_checklist SET situacao=$4, observacao=$5, descricao=coalesce($6, descricao)
        WHERE company_id=$1 AND licitacao_id=$2 AND id=$3 RETURNING etapa`,
      [...K(req), id(req.params.iid), situacao, txt(req.body.observacao, 2000), txt(req.body.descricao, 500)]);
    voltar(req, res, it ? it.etapa : 1, '#checklist');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/checklist-item/:iid/excluir', async (req, res, next) => {
  try {
    const { rows: [it] } = await db.query('DELETE FROM processo_checklist WHERE company_id=$1 AND licitacao_id=$2 AND id=$3 RETURNING etapa',
      [...K(req), id(req.params.iid)]);
    voltar(req, res, it ? it.etapa : 1, '#checklist');
  } catch (e) { next(e); }
});

// ---------- Repositório de documentos ----------
router.post('/processos/:lid/documentos/:n', (req, res, next) => {
  upload.array('arquivos', 10)(req, res, async (err) => {
    const n = Math.min(6, Math.max(1, parseInt(req.params.n, 10) || 1));
    if (err) { flash(req, 'erro', err.code === 'LIMIT_FILE_SIZE' ? `Arquivo maior que ${MAX_MB} MB.` : `Falha no envio: ${err.message}`); return voltar(req, res, n, '#documentos'); }
    try {
      const files = req.files || [];
      if (!files.length) { flash(req, 'erro', 'Selecione um arquivo.'); return voltar(req, res, n, '#documentos'); }
      let chk = id(req.body.checklist_id) || null;
      if (chk) {
        const { rows } = await db.query('SELECT 1 FROM processo_checklist WHERE id=$1 AND company_id=$2 AND licitacao_id=$3', [chk, ...K(req)]);
        if (!rows.length) chk = null;
      }
      for (const f of files) {
        await db.query(
          `INSERT INTO documentos (company_id, licitacao_id, etapa, checklist_id, registro_id, nome_arquivo, mime, tamanho, conteudo, descricao, validade, enviado_por)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [...K(req), n, chk, id(req.body.registro_id) || null, Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 250),
            f.mimetype, f.size, f.buffer, txt(req.body.descricao, 500), dataOuNull(req.body.validade), req.user.id]);
      }
      flash(req, 'ok', `${files.length} documento(s) enviado(s).`);
      voltar(req, res, n, '#documentos');
    } catch (e) { next(e); }
  });
});

router.get('/processos/:lid/documento/:did', async (req, res, next) => {
  try {
    const { rows: [d] } = await db.query('SELECT nome_arquivo, mime, conteudo FROM documentos WHERE company_id=$1 AND licitacao_id=$2 AND id=$3',
      [...K(req), id(req.params.did)]);
    if (!d) return res.status(404).render('erro', { titulo: 'Documento não encontrado', mensagem: 'O documento não existe ou foi removido.' });
    res.setHeader('Content-Type', d.mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(d.nome_arquivo)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(d.conteudo);
  } catch (e) { next(e); }
});

router.post('/processos/:lid/documento/:did/excluir', async (req, res, next) => {
  try {
    const { rows: [d] } = await db.query('DELETE FROM documentos WHERE company_id=$1 AND licitacao_id=$2 AND id=$3 RETURNING etapa', [...K(req), id(req.params.did)]);
    flash(req, 'ok', 'Documento excluído.');
    voltar(req, res, d ? d.etapa : 1, '#documentos');
  } catch (e) { next(e); }
});

// ---------- 4. Questionamentos ----------
router.post('/processos/:lid/questionamentos', async (req, res, next) => {
  try {
    const pergunta = txt(req.body.pergunta);
    if (!pergunta) { flash(req, 'erro', 'Escreva o questionamento.'); return voltar(req, res, 4); }
    await db.query(
      `INSERT INTO questionamentos (company_id, licitacao_id, origem, autor, pergunta, enviado_em, prazo, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [...K(req), req.body.origem === 'terceiro' ? 'terceiro' : 'proprio', txt(req.body.autor, 200), pergunta,
        dataOuNull(req.body.enviado_em), dataOuNull(req.body.prazo), P.STATUS_QUEST[req.body.status] ? req.body.status : 'rascunho', req.user.id]);
    flash(req, 'ok', 'Questionamento registrado.');
    voltar(req, res, 4, '#questionamentos');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/questionamentos/:qid', async (req, res, next) => {
  try {
    await db.query(
      `UPDATE questionamentos SET pergunta=coalesce($4, pergunta), autor=$5, enviado_em=$6, prazo=$7, resposta=$8, status=$9, impacto=$10
        WHERE company_id=$1 AND licitacao_id=$2 AND id=$3`,
      [...K(req), id(req.params.qid), txt(req.body.pergunta), txt(req.body.autor, 200), dataOuNull(req.body.enviado_em), dataOuNull(req.body.prazo),
        txt(req.body.resposta), P.STATUS_QUEST[req.body.status] ? req.body.status : 'rascunho', txt(req.body.impacto, 2000)]);
    flash(req, 'ok', 'Questionamento atualizado.');
    voltar(req, res, 4, `#q${id(req.params.qid)}`);
  } catch (e) { next(e); }
});

router.post('/processos/:lid/questionamentos/:qid/excluir', async (req, res, next) => {
  try {
    await db.query('DELETE FROM questionamentos WHERE company_id=$1 AND licitacao_id=$2 AND id=$3', [...K(req), id(req.params.qid)]);
    voltar(req, res, 4, '#questionamentos');
  } catch (e) { next(e); }
});

// ---------- 5. Precificação ----------
router.post('/processos/:lid/itens', async (req, res, next) => {
  try {
    // Aceita um item ou várias linhas coladas (descrição; unidade; quantidade; valor de referência).
    const linhas = String(req.body.lote || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const novos = linhas.length
      ? linhas.map((l) => { const c = l.split(/\t|;/); return { descricao: c[0], unidade: c[1], quantidade: num(c[2]) || 1, valor_referencia: num(c[3]) }; })
      : [{ descricao: req.body.descricao, unidade: req.body.unidade, quantidade: num(req.body.quantidade) || 1, valor_referencia: num(req.body.valor_referencia) }];
    const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM precos_itens WHERE company_id=$1 AND licitacao_id=$2', K(req));
    let i = n;
    for (const it of novos) {
      if (!txt(it.descricao)) continue;
      i++;
      await db.query(
        `INSERT INTO precos_itens (company_id, licitacao_id, numero, descricao, unidade, quantidade, valor_referencia, ordem)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [...K(req), String(i), txt(it.descricao, 2000), txt(it.unidade, 50), it.quantidade, it.valor_referencia, i]);
    }
    voltar(req, res, 5, '#itens');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/itens/importar-pncp', async (req, res, next) => {
  try {
    const r = req.lic.raw || {};
    const cnpj = r.orgaoEntidade && r.orgaoEntidade.cnpj;
    if (!cnpj || !r.anoCompra || !r.sequencialCompra) { flash(req, 'erro', 'Esta licitação não tem identificação do PNCP para importar itens.'); return voltar(req, res, 5); }
    const itens = [];
    for (let pagina = 1; pagina <= 20; pagina++) {
      const data = await getJson(`https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${r.anoCompra}/${r.sequencialCompra}/itens?pagina=${pagina}&tamanhoPagina=100`);
      const lote = Array.isArray(data) ? data : (data && data.data) || [];
      itens.push(...lote);
      if (lote.length < 100) break;
    }
    if (!itens.length) { flash(req, 'aviso', 'O PNCP não retornou itens para esta licitação.'); return voltar(req, res, 5); }
    await db.tx(async (c) => {
      for (const it of itens) {
        const numero = String(it.numeroItem ?? '');
        const { rows } = await c.query('SELECT 1 FROM precos_itens WHERE company_id=$1 AND licitacao_id=$2 AND numero=$3', [...K(req), numero]);
        if (rows.length) continue;
        await c.query(
          `INSERT INTO precos_itens (company_id, licitacao_id, numero, descricao, unidade, quantidade, valor_referencia, ordem)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [...K(req), numero, String(it.descricao || it.materialOuServicoNome || 'Item').slice(0, 2000), it.unidadeMedida || null,
            Number(it.quantidade) || 1, it.valorUnitarioEstimado ?? null, Number(it.numeroItem) || 0]);
      }
    });
    flash(req, 'ok', `${itens.length} item(ns) importado(s) do PNCP.`);
    voltar(req, res, 5, '#itens');
  } catch (e) {
    flash(req, 'erro', `Não foi possível importar do PNCP agora (${e.message}). Tente mais tarde ou inclua os itens manualmente.`);
    voltar(req, res, 5);
  }
});

// Salva todos os preços da tabela de uma vez.
router.post('/processos/:lid/itens/salvar', async (req, res, next) => {
  try {
    const campos = ['descricao', 'unidade', 'quantidade', 'valor_referencia', 'custo', 'preco_bom', 'preco_minimo', 'preco_sem_arrependimento', 'observacao'];
    // Campos vêm como preco_bom[i12]=... (prefixo "i" evita que números virem posições de array).
    const chaves = Object.keys(req.body.descricao || {}).filter((k) => /^i\d+$/.test(k));
    await db.tx(async (c) => {
      for (const chave of chaves) {
        const iid = id(chave.slice(1));
        const v = Object.fromEntries(campos.map((k) => [k, (req.body[k] || {})[chave]]));
        await c.query(
          `UPDATE precos_itens SET descricao=coalesce($4, descricao), unidade=$5, quantidade=coalesce($6, quantidade), valor_referencia=$7,
                  custo=$8, preco_bom=$9, preco_minimo=$10, preco_sem_arrependimento=$11, observacao=$12
            WHERE company_id=$1 AND licitacao_id=$2 AND id=$3`,
          [...K(req), iid, txt(v.descricao, 2000), txt(v.unidade, 50), num(v.quantidade), num(v.valor_referencia), num(v.custo),
            num(v.preco_bom), num(v.preco_minimo), num(v.preco_sem_arrependimento), txt(v.observacao, 1000)]);
      }
    });
    flash(req, 'ok', 'Preços salvos.');
    voltar(req, res, 5, '#itens');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/itens/:iid/excluir', async (req, res, next) => {
  try {
    await db.query('DELETE FROM precos_itens WHERE company_id=$1 AND licitacao_id=$2 AND id=$3', [...K(req), id(req.params.iid)]);
    voltar(req, res, 5, '#itens');
  } catch (e) { next(e); }
});

// Exporta a planilha de preços (CSV, abre no Excel).
router.get('/processos/:lid/itens.csv', async (req, res, next) => {
  try {
    const { rows } = await db.query('SELECT * FROM precos_itens WHERE company_id=$1 AND licitacao_id=$2 ORDER BY ordem, id', K(req));
    const br = (v) => (v === null || v === undefined ? '' : String(Number(v).toFixed(2)).replace('.', ','));
    const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Item', 'Descrição', 'Unidade', 'Quantidade', 'Valor referência', 'Custo', 'Cenário bom', 'Cenário mínimo', 'Sem arrependimento', 'Observação'].join(';')];
    for (const r of rows) {
      linhas.push([esc(r.numero), esc(r.descricao), esc(r.unidade), br(r.quantidade), br(r.valor_referencia), br(r.custo),
        br(r.preco_bom), br(r.preco_minimo), br(r.preco_sem_arrependimento), esc(r.observacao)].join(';'));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="precificacao-${req.lic.licitacao_id}.csv"`);
    res.send(`﻿${linhas.join('\r\n')}`);
  } catch (e) { next(e); }
});

// ---------- 6. Contestações e defesas jurídicas ----------
router.post('/processos/:lid/contestacoes', async (req, res, next) => {
  try {
    const tipo = P.TIPOS_CONT.includes(req.body.tipo) ? req.body.tipo : 'Outro';
    await db.query(
      `INSERT INTO contestacoes (company_id, licitacao_id, tipo, polo, parte, resumo, prazo, protocolado_em, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [...K(req), tipo, req.body.polo === 'terceiro' ? 'terceiro' : 'proprio', txt(req.body.parte, 200), txt(req.body.resumo),
        dataOuNull(req.body.prazo), dataOuNull(req.body.protocolado_em), P.STATUS_CONT[req.body.status] ? req.body.status : 'em_elaboracao', req.user.id]);
    flash(req, 'ok', 'Registro incluído.');
    voltar(req, res, 6, '#contestacoes');
  } catch (e) { next(e); }
});

router.post('/processos/:lid/contestacoes/:cid', async (req, res, next) => {
  try {
    await db.query(
      `UPDATE contestacoes SET parte=$4, resumo=$5, prazo=$6, protocolado_em=$7, status=$8, decisao=$9
        WHERE company_id=$1 AND licitacao_id=$2 AND id=$3`,
      [...K(req), id(req.params.cid), txt(req.body.parte, 200), txt(req.body.resumo), dataOuNull(req.body.prazo), dataOuNull(req.body.protocolado_em),
        P.STATUS_CONT[req.body.status] ? req.body.status : 'em_elaboracao', txt(req.body.decisao)]);
    flash(req, 'ok', 'Registro atualizado.');
    voltar(req, res, 6, `#c${id(req.params.cid)}`);
  } catch (e) { next(e); }
});

router.post('/processos/:lid/contestacoes/:cid/excluir', async (req, res, next) => {
  try {
    await db.query('DELETE FROM contestacoes WHERE company_id=$1 AND licitacao_id=$2 AND id=$3', [...K(req), id(req.params.cid)]);
    voltar(req, res, 6, '#contestacoes');
  } catch (e) { next(e); }
});

module.exports = router;
