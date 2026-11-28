'use strict';
// Uso: npm run sync            (todas as fontes configuradas)
//      npm run sync -- pncp    (somente uma fonte)
const db = require('../src/db');
const { runSync } = require('../src/sync');

(async () => {
  await db.migrate();
  const args = process.argv.slice(2);
  const out = await runSync(args.length ? { sources: args } : {});
  console.log(JSON.stringify(out, null, 2));
  await db.pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
