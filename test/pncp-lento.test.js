'use strict';
const test = require('node:test');
const assert = require('node:assert');
const pncp = require('../src/sources/pncp');
const { tempoEsgotado } = require('../src/sources/http');
const saude = require('../src/saude-fontes');

const item = (n) => ({ numeroControlePNCP: `x-${n}`, orgaoEntidade: { cnpj: '1' }, anoCompra: 2026, sequencialCompra: n });

async function coletar(getPagina) {
  const logs = [];
  const itens = [];
  let erro = null;
  try {
    for await (const b of pncp.fetchAll({ maxPages: 5, log: (m) => logs.push(m), getPagina })) itens.push(...b);
  } catch (e) { erro = e; }
  return { logs, itens, erro };
}

test('página que estoura o tempo é pulada e a coleta continua', async () => {
  const r = await coletar(async (url) => {
    if (url.includes('/proposta') && url.includes('pagina=2&')) throw tempoEsgotado(url, 150000);
    if (url.includes('/proposta')) return { data: [item(url.match(/pagina=(\d+)/)[1])], totalPaginas: 3, totalRegistros: 3 };
    return { data: [] };
  });
  assert.equal(r.erro, null);
  assert.equal(r.itens.length, 2);
  assert.ok(r.logs.some((m) => /página 2 falhou: tempo esgotado: pncp.gov.br/.test(m)));
  assert.ok(r.logs.some((m) => saude.FALHA_LOG.test(m)), 'a falha parcial aparece no aviso da fonte');
});

test('PNCP fora do ar: termina em erro com motivo claro', async () => {
  const r = await coletar(async (url) => { throw tempoEsgotado(url, 150000); });
  assert.ok(r.erro);
  assert.match(r.erro.message, /tempo esgotado: pncp\.gov\.br não respondeu em 150 s/);
  assert.match(saude.dica(r.erro.message), /fora do ar ou lento/);
});
