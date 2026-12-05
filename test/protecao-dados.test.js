'use strict';
// Proteção contra regressões: nenhuma atualização pode apagar dados de usuários.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { comandosDestrutivos, limpar } = require('../src/seguranca-sql');

const raiz = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(raiz, f), 'utf8');

test('schema.sql só cria o que falta (nada de DROP/DELETE/TRUNCATE/UPDATE, tudo com IF NOT EXISTS)', () => {
  assert.deepStrictEqual(comandosDestrutivos(ler('src/schema.sql')), []);
});

test('a checagem pega comandos perigosos', () => {
  const ruins = [
    'DROP TABLE users', 'DROP TABLE IF EXISTS documentos', 'ALTER TABLE users DROP COLUMN nome',
    'TRUNCATE licitacoes', 'DELETE FROM favoritos', 'UPDATE users SET nome = null', 'UPDATE agentes_time a SET ativo = false WHERE ativo',
    'ALTER TABLE users ALTER COLUMN nome TYPE int', 'ALTER TABLE users RENAME TO pessoas',
    'CREATE TABLE x (id int)', 'ALTER TABLE users ADD COLUMN y int', 'CREATE INDEX i ON users (id)',
    "INSERT INTO fontes (slug) VALUES ('a')", "INSERT INTO fontes (slug) VALUES ('a') ON CONFLICT (slug) DO UPDATE SET slug = 'b'",
  ];
  for (const sql of ruins) assert.ok(comandosDestrutivos(sql).length > 0, `deveria bloquear: ${sql}`);
  const bons = [
    'CREATE TABLE IF NOT EXISTS x (id int REFERENCES users(id) ON DELETE CASCADE)',
    'ALTER TABLE users ADD COLUMN IF NOT EXISTS y int', 'CREATE INDEX IF NOT EXISTS i ON users (id)',
    "INSERT INTO fontes (slug) VALUES ('a') ON CONFLICT (slug) DO NOTHING",
    'ALTER TABLE users DROP CONSTRAINT IF EXISTS c', "-- DROP TABLE users (comentário)\nSELECT 'DELETE FROM x'",
  ];
  for (const sql of bons) assert.deepStrictEqual(comandosDestrutivos(sql), [], `deveria aceitar: ${sql}`);
});

test('migrações de dados nunca apagam dados (sem DELETE/TRUNCATE/DROP)', () => {
  const codigo = limpar(ler('src/migracoes.js').replace(/^\s*\/\/.*$/gm, ''));
  assert.doesNotMatch(codigo, /\b(DELETE\s+FROM|TRUNCATE|DROP\s+(TABLE|COLUMN|SCHEMA|DATABASE))\b/i);
});

test('"npm run atualizar" faz backup antes e só mexe no código (não toca banco, Secrets nem arquivos guardados)', () => {
  const { scripts } = JSON.parse(ler('package.json'));
  const a = scripts.atualizar;
  assert.match(a, /^node scripts\/backup\.js\b/, 'o backup deve ser o primeiro passo');
  assert.doesNotMatch(a, /git\s+clean|\brm\s|psql|seed|dropdb|DROP|TRUNCATE|DELETE|\.env/i);
  // No fim, só a migração do próprio app (que apenas cria o que falta, checada por exigirSeguro), para o banco
  // de desenvolvimento não ficar atrás da produção: senão o Publish do Replit propõe DROP das tabelas novas.
  assert.match(a, /&& npm run migrate$/, 'o último passo deve ser a migração segura do app');
  assert.equal((a.match(/migrate/g) || []).length, 1);
  assert.equal(scripts.migrate, 'node scripts/migrate.js');
  // Nenhum script do npm pode rodar o seed de demonstração ou apagar coisas sem ser chamado de propósito.
  for (const [nome, cmd] of Object.entries(scripts)) {
    if (nome === 'seed:demo') continue;
    assert.doesNotMatch(cmd, /git\s+clean|\brm\s+-|dropdb|seed-demo/i, `script "${nome}" perigoso: ${cmd}`);
  }
});

test('.gitignore protege .env e backups (o git reset --hard não mexe em arquivos ignorados)', () => {
  const linhas = ler('.gitignore').split(/\r?\n/).map((l) => l.trim());
  assert.ok(linhas.includes('.env'));
  assert.ok(linhas.includes('backups/'));
});

test('o app não roda o seed de demonstração nem comandos destrutivos ao iniciar', () => {
  const server = ler('src/server.js');
  assert.doesNotMatch(server, /seed-demo|TRUNCATE|DROP\s+TABLE/i);
  assert.match(ler('src/db.js'), /exigirSeguro\(sql\)/, 'db.migrate deve checar o schema antes de rodar');
});

// Teste real no banco (opcional): TEST_DATABASE_URL=postgres://... npm test
// Cria dados, roda a migração de novo e confere que nada sumiu.
test('migração repetida preserva os dados (banco de teste)', { skip: !process.env.TEST_DATABASE_URL && 'defina TEST_DATABASE_URL para rodar' }, async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  const db = require('../src/db');
  try {
    await db.migrate();
    const { rows: [c] } = await db.query("INSERT INTO companies (name) VALUES ('Empresa Teste Proteção') RETURNING id");
    const contar = async () => {
      const { rows } = await db.query(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`);
      const out = {};
      for (const { t } of rows) out[t] = (await db.query(`SELECT count(*)::int AS n FROM "${t}"`)).rows[0].n;
      return out;
    };
    const antes = await contar();
    await db.migrate();
    await db.migrate();
    assert.deepStrictEqual(await contar(), antes);
    const { rows } = await db.query('SELECT name FROM companies WHERE id = $1', [c.id]);
    assert.strictEqual(rows[0].name, 'Empresa Teste Proteção');
    await db.query('DELETE FROM companies WHERE id = $1', [c.id]);
  } finally {
    await db.pool.end();
  }
});
