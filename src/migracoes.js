'use strict';
// Migrações de dados que rodam uma única vez (registradas na tabela migracoes_dados).
// REGRA (proteção de dados): uma migração pode recalcular ou completar dados, mas nunca apagar dados de
// usuários: nada de DELETE, TRUNCATE ou DROP aqui (o teste test/protecao-dados.test.js confere).
// Antes da primeira migração pendente é feito um backup do banco (src/backup.js).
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

// CNPJs por usuário: quem já usava o app fica habilitado em todos os CNPJs da empresa (pode ajustar em Minha conta),
// e acompanhamentos de empresas com um único CNPJ ficam vinculados a ele.
MIGRACOES['2026-11-29-cnpjs-por-usuario'] = async () => {
  const r1 = await db.query(
    `INSERT INTO usuario_cnpjs (user_id, cnpj_id)
     SELECT u.id, e.id FROM users u JOIN empresa_cnpjs e ON e.company_id = u.company_id ON CONFLICT DO NOTHING`);
  const r2 = await db.query(
    `UPDATE favoritos f SET cnpj_id = (SELECT min(e.id) FROM empresa_cnpjs e WHERE e.company_id = f.company_id)
      WHERE f.cnpj_id IS NULL AND (SELECT count(*) FROM empresa_cnpjs e WHERE e.company_id = f.company_id) = 1`);
  return `${r1.rowCount} habilitação(ões) de CNPJ; ${r2.rowCount} acompanhamento(s) vinculado(s) ao único CNPJ`;
};

// O Compras.gov.br gravava o próprio código de modalidade (6 = Dispensa) no lugar do código do PNCP
// (6 = Pregão Eletrônico), e editais de Dispensa passavam pelo filtro de modalidades do perfil.
// Corrige o código pelo nome da modalidade gravado no edital (só o modalidade_id muda; nada é apagado).
MIGRACOES['2026-12-01-modalidade-id-pelo-nome'] = async () => {
  const { modalidadePorNome } = require('./sources/modalidades');
  const { rows } = await db.query('SELECT DISTINCT modalidade, modalidade_id FROM licitacoes WHERE modalidade IS NOT NULL');
  let n = 0;
  for (const r of rows) {
    const certo = modalidadePorNome(r.modalidade);
    if (!certo || certo === r.modalidade_id) continue;
    const u = await db.query('UPDATE licitacoes SET modalidade_id = $3 WHERE modalidade = $1 AND modalidade_id IS NOT DISTINCT FROM $2',
      [r.modalidade, r.modalidade_id, certo]);
    n += u.rowCount;
  }
  return `${n} edital(is) com o código de modalidade corrigido`;
};

async function rodar() {
  await db.query('CREATE TABLE IF NOT EXISTS migracoes_dados (nome TEXT PRIMARY KEY, executada_em TIMESTAMPTZ NOT NULL DEFAULT now(), resultado TEXT)');
  let backupFeito = false;
  for (const [nome, fn] of Object.entries(MIGRACOES)) {
    const { rows } = await db.query('SELECT 1 FROM migracoes_dados WHERE nome = $1', [nome]);
    if (rows.length) continue;
    if (!backupFeito) {
      backupFeito = true;
      // Banco novo (sem empresas) não precisa de backup.
      const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM companies');
      if (n > 0) {
        const b = require('./backup').fazer({ motivo: 'antes-migracao' });
        console.log(b.ok ? `[backup] banco salvo em ${b.arquivo}` : `[aviso] backup antes da migração falhou: ${b.erro}`);
      }
    }
    const resultado = await fn();
    await db.query('INSERT INTO migracoes_dados (nome, resultado) VALUES ($1, $2)', [nome, resultado]);
    console.log(`[migração] ${nome}: ${resultado}`);
  }
}

module.exports = { rodar };
