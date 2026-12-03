'use strict';
// Usado por test/coletor-separado.test.js dentro do processo da coleta: um conector falso, sem rede.
const { CONECTORES } = require('../../src/sources');
CONECTORES.web = {
  tipo: 'web',
  async* fetchAll({ fonte, log }) {
    log(`[teste] coletando ${fonte.slug} no pid ${process.pid}`);
    yield [{ chave: `coletor-${fonte.slug}`, objeto: `edital do coletor ${process.pid}` }];
  },
};
