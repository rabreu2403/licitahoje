'use strict';
/**
 * Nota de aderência (1 a 5) de cada edital para cada CNPJ participante.
 *
 *   5  Aderência máxima: o objeto do edital contém um produto/serviço do CNPJ descrito com 2+ palavras
 *      (ex.: "manutenção predial") ou contém 2+ produtos/serviços diferentes.
 *   4  Alta: o objeto contém um produto/serviço de uma palavra (ex.: "notebook").
 *   3  Média: o produto/serviço aparece só nas informações complementares, ou o objeto contém
 *      parte relevante (2+ palavras e metade ou mais) de um produto/serviço composto.
 *   2  Baixa: o objeto tem palavras das atividades (CNAEs) do CNPJ, sem casar um produto/serviço.
 *   1  Mínima: nenhuma relação encontrada, ou o edital contém uma palavra de exclusão.
 *
 * Fora das UFs de interesse da empresa, a nota cai 1 ponto (mínimo 1).
 */
const db = require('./db');
const { sem } = require('./sources/text');

const STOP = new Set(`a o as os de da do das dos e em no na nos nas para por com sem ou ao aos um uma
  comercio varejista atacadista servico servicos atividade atividades fabricacao outros outras nao especificados
  anteriormente exceto inclusive geral tipo produtos produto artigos materiais material contratacao empresa
  especializada prestacao aquisicao fornecimento registro preco precos eventual futura futuro objeto item itens
  conforme termo referencia edital anexo municipio municipal secretaria estado estadual federal publica publico
  lote lotes quantidade unidade unidades demanda atender atendimento necessidades sua seus suas`.split(/\s+/).filter(Boolean));

// Consulta por prefixo no índice sem acento: "notebooks" -> "notebo:*" (ver busca_simples no schema).
function prefixQuery(palavras) {
  const rs = [...new Set(palavras.map((w) => raiz(w).replace(/[^a-z0-9]/g, '')).filter((r) => r.length >= 3))];
  return rs.map((r) => `${r}:*`).join(' | ');
}

const raiz = (w) => { const s = sem(w); return s.length <= 5 ? s : s.slice(0, Math.max(5, s.length - 2)); };

function tokens(texto) {
  return sem(texto).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w));
}
// Conjunto de radicais do texto (para comparação tolerante a plural/gênero: "notebooks" ~ "notebook").
function radicais(texto) {
  return new Set(tokens(texto).map(raiz));
}
function contem(conj, palavra) {
  const r = raiz(palavra);
  if (conj.has(r)) return true;
  for (const x of conj) if (x.startsWith(r) || r.startsWith(x) && x.length >= 5) return true;
  return false;
}

/**
 * perfil: { palavras: string[], excluir: string[], cnaes: string[] (descrições), ufs: string[] }
 * edital: { objeto, informacao_complementar, uf }
 * Retorna { nota, termos }.
 */
function calcularNota(edital, perfil) {
  const obj = radicais(edital.objeto);
  const info = radicais(edital.informacao_complementar);
  const linhas = (perfil.palavras || []).map((l) => ({ txt: l, ws: tokens(l) })).filter((l) => l.ws.length);

  for (const ex of perfil.excluir || []) {
    const ws = tokens(ex);
    if (ws.length && ws.every((w) => contem(obj, w))) return { nota: 1, termos: [] };
  }

  const noObjeto = [];
  const soInfo = [];
  const parcial = [];
  for (const l of linhas) {
    const achadas = l.ws.filter((w) => contem(obj, w)).length;
    if (achadas === l.ws.length) noObjeto.push(l);
    else if (l.ws.every((w) => contem(info, w) || contem(obj, w))) soInfo.push(l);
    else if (achadas >= 2 && achadas / l.ws.length >= 0.5) parcial.push(l);
  }

  let nota;
  let termos;
  if (noObjeto.length >= 2 || noObjeto.some((l) => l.ws.length >= 2)) { nota = 5; termos = noObjeto; }
  else if (noObjeto.length === 1) { nota = 4; termos = noObjeto; }
  else if (soInfo.length || parcial.length) { nota = 3; termos = [...soInfo, ...parcial]; }
  else {
    const cnae = new Set((perfil.cnaes || []).flatMap(tokens).map(raiz));
    const comuns = [...cnae].filter((r) => obj.has(r));
    nota = comuns.length >= 2 ? 2 : 1;
    termos = [];
  }
  if (nota > 1 && perfil.ufs && perfil.ufs.length && edital.uf && !perfil.ufs.includes(edital.uf)) nota -= 1;
  return { nota, termos: termos.map((l) => l.txt).slice(0, 8) };
}

// ----------------------------------------------------------------------------------------------
// Cálculo em lote no banco
// ----------------------------------------------------------------------------------------------
const JANELA_DIAS = 60; // ao (re)calcular do zero, considera editais atualizados nos últimos N dias

async function carregarPerfis(companyId) {
  const { rows } = await db.query(
    `SELECT e.id, e.company_id, e.cnpj, e.razao_social, e.cnaes, e.palavras_chave AS p_cnpj, e.pontuado_ate,
            c.palavras_chave AS p_emp, c.palavras_excluir, c.ufs_interesse
       FROM empresa_cnpjs e JOIN companies c ON c.id = e.company_id
      ${companyId ? 'WHERE e.company_id = $1' : ''}`,
    companyId ? [companyId] : [],
  );
  return rows.map((r) => {
    const mapa = new Map();
    for (const p of [...(r.p_cnpj || []), ...(r.p_emp || [])]) mapa.set(sem(p), p);
    return {
      cnpjId: r.id, companyId: r.company_id, pontuadoAte: r.pontuado_ate,
      perfil: {
        palavras: [...mapa.values()], excluir: r.palavras_excluir || [], ufs: r.ufs_interesse || [],
        cnaes: (r.cnaes || []).map((c) => c.descricao),
      },
    };
  });
}

/**
 * Calcula a aderência dos editais novos/atualizados para todos os CNPJs (ou só os da empresa).
 * recalcular=true ignora o que já foi calculado (usado quando o perfil muda).
 */
// Execuções são enfileiradas (uma por vez) para evitar corrida entre recálculos simultâneos.
let fila = Promise.resolve();
function pontuar(opts = {}) {
  const run = fila.then(() => pontuarAgora(opts));
  fila = run.catch(() => {});
  return run;
}

async function pontuarAgora({ companyId = null, recalcular = false, log = () => {} } = {}) {
  if (recalcular && companyId) await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL WHERE company_id = $1', [companyId]);
  const perfis = await carregarPerfis(companyId);
  let total = 0;
  for (const p of perfis) {
    // Palavras candidatas: produtos/serviços + palavras dos CNAEs (busca ampla no índice; a nota é calculada em JS).
    const palavras = [...new Set([...p.perfil.palavras.flatMap(tokens), ...p.perfil.cnaes.flatMap(tokens)])].slice(0, 300);
    if (!palavras.length) continue;
    const desde = p.pontuadoAte || new Date(Date.now() - JANELA_DIAS * 86400000);
    if (!p.pontuadoAte) await db.query('DELETE FROM aderencias WHERE cnpj_id = $1', [p.cnpjId]);
    const query = prefixQuery(palavras);
    if (!query) continue;
    let cursor = desde;
    let maxVisto = desde;
    for (;;) {
      const { rows } = await db.query(
        `SELECT id, objeto, informacao_complementar, uf, updated_at FROM licitacoes l
          WHERE l.updated_at > $1 AND l.busca_simples @@ to_tsquery('simple', $2)
          ORDER BY l.updated_at LIMIT 1000`,
        [cursor, query],
      );
      if (!rows.length) break;
      await db.tx(async (c) => {
        for (const r of rows) {
          const { nota, termos } = calcularNota(r, p.perfil);
          if (nota >= 2) {
            await c.query(
              `INSERT INTO aderencias (licitacao_id, cnpj_id, company_id, nota, termos) VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (licitacao_id, cnpj_id) DO UPDATE SET nota = EXCLUDED.nota, termos = EXCLUDED.termos, calculado_em = now()`,
              [r.id, p.cnpjId, p.companyId, nota, termos]);
            total++;
          } else {
            await c.query('DELETE FROM aderencias WHERE licitacao_id = $1 AND cnpj_id = $2', [r.id, p.cnpjId]);
          }
        }
      });
      cursor = rows[rows.length - 1].updated_at;
      maxVisto = cursor;
      if (rows.length < 1000) break;
    }
    // Registra até onde já calculou (também quando não havia nada novo).
    const { rows: [m] } = await db.query('SELECT greatest($1::timestamptz, (SELECT max(updated_at) FROM licitacoes)) AS t', [maxVisto]);
    await db.query('UPDATE empresa_cnpjs SET pontuado_ate = $2 WHERE id = $1', [p.cnpjId, m.t || maxVisto]);
  }
  log(`[aderencia] ${total} notas calculadas`);
  return total;
}

module.exports = { calcularNota, pontuar, tokens, prefixQuery };
