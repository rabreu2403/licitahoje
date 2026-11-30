'use strict';
/**
 * Cópia de segurança do banco (pg_dump) guardada na pasta backups/ do Replit.
 * Roda no "npm run atualizar" (antes de baixar a versão nova) e antes de cada migração de dados.
 * Mantém as cópias mais recentes (BACKUPS_MANTER, padrão 5). A pasta fica fora do Git.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const PASTA = path.join(__dirname, '..', 'backups');

function carimbo(d = new Date()) {
  return d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

function listar() {
  if (!fs.existsSync(PASTA)) return [];
  return fs.readdirSync(PASTA).filter((f) => f.endsWith('.dump')).sort();
}

function limparAntigos(manter) {
  const arquivos = listar();
  for (const f of arquivos.slice(0, Math.max(0, arquivos.length - manter))) {
    try { fs.unlinkSync(path.join(PASTA, f)); } catch (_) { /* ignora */ }
  }
}

/**
 * Faz o backup. Retorna { ok, arquivo?, erro? } e nunca lança: um backup que falha
 * não deve impedir o app de subir (a migração em si já não apaga nada).
 */
function fazer({ motivo = 'manual', databaseUrl = process.env.DATABASE_URL, manter } = {}) {
  manter = Number(manter || process.env.BACKUPS_MANTER) || 5;
  if (!databaseUrl) return { ok: false, erro: 'DATABASE_URL não definido' };
  try { fs.mkdirSync(PASTA, { recursive: true }); } catch (e) { return { ok: false, erro: e.message }; }
  const nome = `licitaok-${carimbo()}-${String(motivo).replace(/[^a-z0-9-]+/gi, '-').slice(0, 40)}.dump`;
  const arquivo = path.join(PASTA, nome);
  const r = spawnSync('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${arquivo}`, `--dbname=${databaseUrl}`],
    { encoding: 'utf8', timeout: 15 * 60 * 1000 });
  if (r.error || r.status !== 0) {
    try { fs.unlinkSync(arquivo); } catch (_) { /* ignora */ }
    const erro = r.error ? (r.error.code === 'ENOENT' ? 'pg_dump não encontrado' : r.error.message) : String(r.stderr || '').trim().split('\n').pop();
    return { ok: false, erro };
  }
  limparAntigos(manter);
  return { ok: true, arquivo, bytes: fs.statSync(arquivo).size };
}

module.exports = { fazer, listar, PASTA };
