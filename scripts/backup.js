'use strict';
// Cópia de segurança do banco: npm run backup   (o "npm run atualizar" já chama sozinho)
require('../src/config'); // carrega .env, se existir
const backup = require('../src/backup');

const motivo = process.argv[2] || 'manual';
const r = backup.fazer({ motivo });
if (r.ok) {
  console.log(`Backup do banco salvo em backups/${require('path').basename(r.arquivo)} (${(r.bytes / 1048576).toFixed(1)} MB).`);
} else {
  console.warn(`[aviso] Não foi possível fazer o backup do banco: ${r.erro}`);
  // Por padrão a atualização continua (as migrações não apagam dados). Use --obrigatorio para parar.
  if (process.argv.includes('--obrigatorio')) process.exit(1);
}
