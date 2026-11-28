'use strict';
// Importa o catálogo CATMAT/CATSER do Compras.gov.br: npm run catalogo
const db = require('../src/db');
const { importar } = require('../src/catalogo');

(async () => {
  await db.migrate();
  await importar();
  await db.pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
