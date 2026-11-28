'use strict';
/**
 * Perfil da empresa: CNPJs participantes -> CNAEs (atividades) -> palavras-chave de
 * produtos/serviços usadas para encontrar editais compatíveis.
 *
 * Os dados do CNPJ vêm de APIs públicas da Receita Federal (BrasilAPI e, como reserva, Minha Receita).
 */
const db = require('./db');
const { getJson } = require('./sources/http');
const { sem } = require('./sources/text');

const soDigitos = (s) => String(s || '').replace(/\D/g, '');

function cnpjValido(c) {
  c = soDigitos(c);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (base) => {
    const pesos = base.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = base.split('').reduce((acc, d, i) => acc + Number(d) * pesos[i], 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

const formatarCnpj = (c) => soDigitos(c).replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

// Extrai lista de CNPJs de um texto livre (um por linha, vírgula, espaço...).
function extrairCnpjs(texto) {
  const achados = String(texto || '').match(/\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}/g) || [];
  return [...new Set(achados.map(soDigitos))];
}

function normalizarReceita(d) {
  const cnaes = [];
  if (d.cnae_fiscal) cnaes.push({ codigo: String(d.cnae_fiscal), descricao: d.cnae_fiscal_descricao || '', principal: true });
  for (const s of d.cnaes_secundarios || []) {
    if (s && s.codigo && String(s.codigo) !== '0') cnaes.push({ codigo: String(s.codigo), descricao: s.descricao || '', principal: false });
  }
  return {
    razao_social: d.razao_social || null,
    nome_fantasia: d.nome_fantasia || null,
    uf: d.uf || null,
    municipio: d.municipio || null,
    situacao: d.descricao_situacao_cadastral || d.situacao_cadastral || null,
    natureza_codigo: d.codigo_natureza_juridica ? String(d.codigo_natureza_juridica) : null,
    natureza_descricao: d.natureza_juridica || null,
    cnaes,
  };
}

async function consultarCnpj(cnpj) {
  const urls = [`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, `https://minhareceita.org/${cnpj}`];
  let ultimoErro;
  for (const url of urls) {
    try {
      const d = await getJson(url, { retries: 1, timeoutMs: 20000 });
      if (d && (d.razao_social || d.cnae_fiscal)) return normalizarReceita(d);
    } catch (e) {
      ultimoErro = e;
    }
  }
  throw ultimoErro || new Error('CNPJ não encontrado');
}

// Palavras genéricas que não ajudam a achar editais.
const STOP = new Set(`a o as os de da do das dos e em no na nos nas para por com sem ou ao aos um uma
  comercio varejista atacadista atacado varejo servico servicos atividade atividades fabricacao outros outras outro outra
  nao especificados especificadas anteriormente exceto inclusive geral gerais tipo tipos produtos produto artigos artigo
  ltda me epp eireli sa intermediacao agenciamento representantes comerciais sob encomenda partes pecas acessorios
  qualquer natureza destinados destinadas uso associados associadas principalmente predominantemente
  em geral sua seus suas sem operador fornecimento`.split(/\s+/).filter(Boolean));

/**
 * Sugere palavras-chave a partir das descrições dos CNAEs.
 * Ex.: "Comércio varejista especializado de equipamentos e suprimentos de informática"
 *   -> "equipamentos suprimentos informática" (frase) e termos isolados relevantes.
 */
function sugerirPalavras(cnaes) {
  const out = new Map();
  for (const c of cnaes || []) {
    const partes = String(c.descricao || '').toLowerCase().split(/[;,()]|\s-\s|\se\s(?=[a-záéíóúâêôãõç]+\s+de\s)/);
    for (const parte of partes) {
      const palavras = parte.split(/[^a-záéíóúâêôãõçü-]+/i).filter((w) => w.length > 2 && !STOP.has(sem(w)));
      if (!palavras.length) continue;
      // termos de 1 a 3 palavras mais significativas
      const frase = palavras.slice(0, 3).join(' ');
      const k = sem(frase);
      if (!out.has(k)) out.set(k, frase);
    }
  }
  return [...out.values()].slice(0, 40);
}

async function atualizarCnpj(companyId, cnpj) {
  try {
    const d = await consultarCnpj(cnpj);
    await db.query(
      `UPDATE empresa_cnpjs SET razao_social=$3, nome_fantasia=$4, uf=$5, municipio=$6, situacao=$7, cnaes=$8,
              consulta_ok=true, consulta_erro=NULL, atualizado_em=now()
        WHERE company_id=$1 AND cnpj=$2`,
      [companyId, cnpj, d.razao_social, d.nome_fantasia, d.uf, d.municipio, d.situacao, JSON.stringify(d.cnaes)],
    );
    return d;
  } catch (e) {
    await db.query('UPDATE empresa_cnpjs SET consulta_ok=false, consulta_erro=$3, atualizado_em=now() WHERE company_id=$1 AND cnpj=$2',
      [companyId, cnpj, String(e.message || e).slice(0, 300)]);
    return null;
  }
}

/**
 * Adiciona CNPJs à empresa, consulta a Receita e (opcionalmente) acrescenta as palavras sugeridas ao perfil.
 * Retorna { adicionados, invalidos, consultados }.
 */
async function adicionarCnpjs(companyId, cnpjs) {
  const validos = cnpjs.filter(cnpjValido);
  const invalidos = cnpjs.filter((c) => !cnpjValido(c));
  for (const c of validos) {
    await db.query('INSERT INTO empresa_cnpjs (company_id, cnpj) VALUES ($1, $2) ON CONFLICT DO NOTHING', [companyId, c]);
  }
  let consultados = 0;
  for (const c of validos) {
    const d = await atualizarCnpj(companyId, c);
    if (!d) continue;
    consultados++;
    // As palavras sugeridas pelos CNAEs NÃO entram sozinhas no perfil: aparecem como sugestão
    // na tela do CNPJ para o usuário confirmar (só o que for confirmado conta para a aderência).
  }
  // Recalcula a aderência da empresa com o novo perfil.
  require('./aderencia').pontuar({ companyId, recalcular: true }).catch((e) => console.error('[aderencia]', e.message));
  return { adicionados: validos.length, invalidos, consultados };
}

async function mesclarPalavras(companyId, palavras) {
  const { rows: [c] } = await db.query('SELECT palavras_chave FROM companies WHERE id=$1', [companyId]);
  const mapa = new Map((c.palavras_chave || []).map((p) => [sem(p), p]));
  for (const p of palavras) if (!mapa.has(sem(p))) mapa.set(sem(p), p);
  await db.query('UPDATE companies SET palavras_chave=$2 WHERE id=$1', [companyId, [...mapa.values()]]);
}

function parsePalavras(texto) {
  const mapa = new Map();
  for (const p of String(texto || '').split(/[\n;,]+/)) {
    const t = p.trim().replace(/\s+/g, ' ');
    if (t.length >= 3 && !mapa.has(sem(t))) mapa.set(sem(t), t.slice(0, 80));
  }
  return [...mapa.values()].slice(0, 200);
}

// Trecho SQL "compatível com o perfil": OR das palavras-chave, menos as palavras excluídas.
function compatWhere(perfil, values) {
  const add = (v) => { values.push(v); return `$${values.length}`; };
  const orTs = (lista) => lista.map((p) => `plainto_tsquery('portuguese', ${add(p)})`).join(' || ');
  const partes = [];
  if (perfil.palavras_chave && perfil.palavras_chave.length) partes.push(`l.busca @@ (${orTs(perfil.palavras_chave)})`);
  else partes.push('false');
  if (perfil.palavras_excluir && perfil.palavras_excluir.length) partes.push(`NOT (l.busca @@ (${orTs(perfil.palavras_excluir)}))`);
  return partes.join(' AND ');
}

// Quais palavras do perfil aparecem no texto (para destacar na lista).
function termosEncontrados(texto, palavras) {
  // Palavra inteira (com plural/gênero), nunca pedaço de outra palavra.
  const { raiz } = require('./aderencia');
  const t = new Set(sem(texto).split(/[^a-z0-9]+/).filter(Boolean).map(raiz));
  return (palavras || []).filter((p) => {
    const ws = sem(p).split(/[^a-z0-9]+/).filter((w) => w.length > 2);
    return ws.length && ws.every((w) => t.has(raiz(w)));
  });
}

module.exports = {
  cnpjValido, formatarCnpj, extrairCnpjs, consultarCnpj, sugerirPalavras, adicionarCnpjs, atualizarCnpj,
  mesclarPalavras, parsePalavras, compatWhere, termosEncontrados, normalizarReceita,
};
