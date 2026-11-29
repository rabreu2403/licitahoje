'use strict';
// Migrações de dados que rodam uma única vez (registradas na tabela migracoes_dados).
const db = require('./db');
const { sugerirPalavras } = require('./perfil');
const { sem } = require('./sources/text');

const MIGRACOES = {
  // O nome do órgão escrito dentro do objeto deixou de contar para as regras: recalcula todas as notas.
  async '2026-11-28-nome-orgao-no-objeto'() {
    await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
    require('./aderencia').pontuar({ log: console.log }).catch((e) => console.error('[aderencia]', e.message));
    return 'recálculo iniciado';
  },
  // As palavras passaram a casar só inteiras ("SAP" não casa mais "SAPATO"): recalcula todas as notas.
  async '2026-11-28-palavra-inteira'() {
    await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
    require('./aderencia').pontuar({ log: console.log }).catch((e) => console.error('[aderencia]', e.message));
    return 'recálculo iniciado';
  },
  // Versões anteriores preenchiam as palavras-chave do CNPJ automaticamente com sugestões dos CNAEs,
  // o que dava nota alta a editais sem relação. Remove essas palavras não confirmadas e recalcula.
  async '2026-11-28-palavras-cnae-nao-confirmadas'() {
    const { rows } = await db.query('SELECT id, company_id, cnaes, palavras_chave FROM empresa_cnpjs WHERE cardinality(palavras_chave) > 0');
    const empresas = new Set();
    for (const r of rows) {
      const auto = new Set(sugerirPalavras(r.cnaes || []).slice(0, 15).map(sem));
      const { rows: cats } = await db.query('SELECT nome FROM cnpj_categorias WHERE cnpj_id = $1', [r.id]);
      const deCategorias = new Set(cats.map((c) => sem(String(c.nome).toLowerCase().replace(/[,;].*$/, '').trim())));
      const ficam = r.palavras_chave.filter((p) => !auto.has(sem(p)) || deCategorias.has(sem(p)));
      if (ficam.length !== r.palavras_chave.length) {
        await db.query('UPDATE empresa_cnpjs SET palavras_chave = $2, pontuado_ate = NULL WHERE id = $1', [r.id, ficam]);
        empresas.add(r.company_id);
      }
    }
    return `${empresas.size} empresa(s) ajustada(s)`;
  },
  // A regra de aderência mudou: recalcula todas as notas.
  async '2026-11-28-recalcular-aderencia'() {
    await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
    require('./aderencia').pontuar({ log: console.log }).catch((e) => console.error('[aderencia]', e.message));
    return 'recálculo iniciado';
  },
};

MIGRACOES['2026-11-28-perfil-licitante'] = async () => {
  const r = await require('./licitante').enriquecer({ limite: 0 });
  await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
  return `${r.novos} órgão(s) classificado(s) pelo nome`;
};

MIGRACOES['2026-11-28-palavras-especiais'] = async () => {
  await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
  return 'notas serão recalculadas (CNAE não seleciona mais; palavras especiais)';
};

MIGRACOES['2026-11-29-especiais-delimitadas-sem-links'] = async () => {
  await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
  require('./aderencia').pontuar({ log: console.log }).catch((e) => console.error('[aderencia]', e.message));
  return 'recálculo iniciado (palavras especiais só entre espaço/vírgula/ponto; links ignorados)';
};

MIGRACOES['2026-11-29-combinacao-prevalece-exclusao'] = async () => {
  await db.query('UPDATE empresa_cnpjs SET pontuado_ate = NULL');
  require('./aderencia').pontuar({ log: console.log }).catch((e) => console.error('[aderencia]', e.message));
  return 'recálculo iniciado (combinação de palavras prevalece sobre palavras excluídas)';
};

MIGRACOES['2026-11-29-historico-perfil'] = async () => require('./historico').importarAnteriores();

async function rodar() {
  await db.query('CREATE TABLE IF NOT EXISTS migracoes_dados (nome TEXT PRIMARY KEY, executada_em TIMESTAMPTZ NOT NULL DEFAULT now(), resultado TEXT)');
  for (const [nome, fn] of Object.entries(MIGRACOES)) {
    const { rows } = await db.query('SELECT 1 FROM migracoes_dados WHERE nome = $1', [nome]);
    if (rows.length) continue;
    const resultado = await fn();
    await db.query('INSERT INTO migracoes_dados (nome, resultado) VALUES ($1, $2)', [nome, resultado]);
    console.log(`[migração] ${nome}: ${resultado}`);
  }
}

module.exports = { rodar };
