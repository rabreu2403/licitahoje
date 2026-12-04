'use strict';
const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/resumo-whatsapp');

const agora = new Date('2026-12-04T20:00:00-03:00');

test('resumo WhatsApp: cabeçalho, formato da linha e ordem por dias que faltam', () => {
  const t = R.montar([
    { apelido: 'IBGE – Software', data_edital: '2026-12-20T13:00:00Z', valor_estimado: '120000.00' },
    { apelido: 'CAESB – Dados', data_edital: '2026-12-05T13:00:00Z', valor_estimado: 5000 },
    { apelido: 'Sem data', data_edital: null, valor_estimado: null },
    { apelido: 'Antigo', data_edital: '2026-12-01T13:00:00Z', valor_estimado: 1 },
    { apelido: 'Hoje', data_edital: '2026-12-04T23:30:00-03:00', valor_estimado: 10 },
  ], agora);
  const linhas = t.split('\n');
  assert.strictEqual(linhas[0], 'Como estamos com os editais:');
  assert.match(linhas[1], /^- Hoje, 04\/12\/2026 \(é hoje\) e R\$\s10,00$/);
  assert.match(linhas[2], /^- CAESB – Dados, 05\/12\/2026 \(falta 1 dia\) e R\$\s5\.000,00$/);
  assert.match(linhas[3], /^- IBGE – Software, 20\/12\/2026 \(faltam 16 dias\) e R\$\s120\.000,00$/);
  assert.match(linhas[4], /^- Antigo, 01\/12\/2026 \(já passou há 3 dias\)/);
  assert.strictEqual(linhas[5], '- Sem data, sem data e valor não informado');
});

test('resumo WhatsApp: data da sessão informada no fluxo vale mais que a do edital', () => {
  const t = R.montar([{ apelido: 'X', data_sessao: '2026-12-10', data_edital: '2026-12-30T13:00:00Z', valor_estimado: 1 }], agora);
  assert.match(t, /10\/12\/2026 \(faltam 6 dias\)/);
});

test('resumo WhatsApp: sem apelido usa a sugestão pela sigla; lista vazia avisa', () => {
  const t = R.montar([{ orgao_nome: 'FUNDACAO INSTIT BRAS DE GEOGRAFIA E ESTATISTICA IBGE', objeto: 'x', data_edital: null }], agora);
  assert.match(t, /^Como estamos com os editais:\n- IBGE/);
  assert.match(R.montar([], agora), /Nenhum edital em análise/);
});

test('resumo WhatsApp: dias contados no calendário de Brasília', () => {
  // 23h de Brasília do dia 4 já é dia 5 em UTC, mas ainda é "hoje".
  assert.strictEqual(R.diasAte('2026-12-05T02:00:00Z', agora), 0);
  assert.strictEqual(R.diasAte('2026-12-05T03:30:00Z', agora), 1);
});
