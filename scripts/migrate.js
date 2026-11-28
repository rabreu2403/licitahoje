'use strict';
const db = require('../src/db');

db.migrate()
  .then(() => { console.log('Migração concluída.'); return db.pool.end(); })
  .catch((e) => { console.error(e); process.exit(1); });
