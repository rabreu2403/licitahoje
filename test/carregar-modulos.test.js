'use strict';
// Todo arquivo de src/ precisa pelo menos carregar (pega erro de sintaxe que derruba o app na subida).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

function arquivos(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? arquivos(p) : e.name.endsWith('.js') ? [p] : [];
  });
}

test('todos os arquivos de src/ têm sintaxe válida', () => {
  for (const f of arquivos(path.join(__dirname, '..', 'src'))) {
    assert.doesNotThrow(() => execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }), `erro de sintaxe em ${f}`);
  }
});

test('todas as rotas carregam', () => {
  process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
  for (const f of arquivos(path.join(__dirname, '..', 'src', 'routes'))) assert.doesNotThrow(() => require(f), f);
});
