'use strict';
const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/sources/caixa');

// Matéria real do DOU (27/11/2026), com duas licitações no mesmo aviso.
const TEXTO = 'AVISOS DE LICITAÇÕES LICITAÇÃO CAIXA Nº 293/2026 Processo: 1008/2026; Objeto: prestação de serviços comuns de transporte, tratamento e custódia de valores para unidades CAIXA, unidades lotéricas (UL), correspondentes Caixa Aqui (CCA) e Clientes, no âmbito do Estado de Minas Gerais, região de Varginha; Vigência: 24 meses; Credenciamento até 09h00min de 18/12/2026. Recebimento das propostas até 10h00min de 18/12/2026. Lances das 14h00min às 14h30min de 18/12/2026. Disponibilização do edital: http://licitacoes.caixa.gov.br. E-mail: cecot07@caixa.gov.br. Eduardo Tofani Luz Licitador LICITAÇÃO CAIXA Nº 327/2026 Objeto: Fornecimento de solução temporária de climatização e desumidificação, em regime de locação, para atendimento às galerias expositivas da Caixa Cultural Brasília, com vigência de 6 (seis) meses. Credenciamento: até às 23:59 horas do dia 18/12/2026. Recebimento das propostas: até às 09:00 horas do dia 21/12/2026. Recebimento dos lances: das 11 horas até às 11:15 horas do dia 21/12/2026, acrescido de horário randômico. Processo Administrativo: 1136/2026. Todos os horários são de Brasília/DF. Disponibilização do edital e informações no endereço eletrônico www.licitacoes.caixa.gov.br. Contato e-mail: cecot10@caixa.gov.br. Vanisse Figueiredo Licitadora';
const AVISO = {
  id: 2620, chave: 'dou:inlabs:24667513', link: 'http://pesquisa.in.gov.br/x', data_publicacao: '2026-11-27T15:00:00.000Z',
  raw: { texto: TEXTO, categoria: 'Ministério da Fazenda/Caixa Econômica Federal/Centralizadora Nacional Contratações' },
};

test('Caixa: separa as licitações de um aviso do DOU e lê os campos', () => {
  const its = C.doAviso(AVISO);
  assert.strictEqual(its.length, 2);
  const [a, b] = its;
  assert.strictEqual(a.numero, '293/2026');
  assert.strictEqual(a.processo, '1008/2026');
  assert.match(a.objeto, /^prestação de serviços comuns de transporte.*região de Varginha$/);
  assert.strictEqual(a.uf, 'MG');
  assert.strictEqual(a.orgao_cnpj, '00360305000104');
  assert.strictEqual(a.unidade_nome, 'Centralizadora Nacional Contratações');
  assert.strictEqual(a.link_origem, 'https://www.licitacoes.caixa.gov.br');
  assert.strictEqual(a.plataforma, 'Licitações CAIXA');
  assert.strictEqual(a.data_abertura.toISOString(), '2026-12-18T17:00:00.000Z'); // 14h de Brasília
  assert.strictEqual(a.data_encerramento.toISOString(), '2026-12-18T13:00:00.000Z'); // 10h
  assert.strictEqual(a.chave, 'caixa:centralizadora-nacional-contratacoes:293/2026');
  assert.ok(a.raw.envio_manual_tr);

  assert.strictEqual(b.numero, '327/2026');
  assert.strictEqual(b.processo, '1136/2026');
  assert.match(b.objeto, /com vigência de 6 \(seis\) meses$/); // "vigência" no meio do objeto não corta
  assert.strictEqual(b.data_abertura.toISOString(), '2026-12-21T14:00:00.000Z'); // 11h
  assert.strictEqual(b.data_encerramento.toISOString(), '2026-12-21T12:00:00.000Z'); // 09h
  assert.match(b.informacao_complementar, /cecot10@caixa\.gov\.br/);
});

test('Caixa: aviso de venda de imóvel (leilão, disputa aberta) não vira licitação', () => {
  const venda = { ...AVISO, raw: { ...AVISO.raw, texto: 'AVISO DE VENDA COMISSÃO PERMANENTE DE ALIENAÇÃO - CPVE/RE - LICITAÇÃO CAIXA - DISPUTA ABERTA Nº 45 / 0326 A CAIXA ECONÔMICA FEDERAL torna público que vende, pela maior oferta, imóveis' } };
  assert.deepStrictEqual(C.doAviso(venda), []);
  const leilao = { ...AVISO, raw: { ...AVISO.raw, texto: 'AVISO DE LICITAÇÃO AVISO DE VENDA - EDITAL DE LEILÃO PÚBLICO Nº 64/0226 CPA/RE' } };
  assert.deepStrictEqual(C.doAviso(leilao), []);
});

test('Caixa: coleta lê o banco e pula o que já veio de outra fonte (sem duplicar o PNCP)', async () => {
  const consultas = [];
  const db = { query: async (sql, p) => {
    consultas.push(p);
    if (/FROM avisos_diario/.test(sql)) return { rows: [AVISO] };
    return { rows: [{ numero: '327/2026' }] }; // o PNCP já tem a 327
  } };
  const lotes = [];
  for await (const l of C.fetchAll({ fonte: { slug: 'caixa', config: {} }, db, log: () => {} })) lotes.push(...l);
  assert.deepStrictEqual(lotes.map((x) => x.numero), ['293/2026']);
  assert.deepStrictEqual(consultas[1][1], ['293/2026', '327/2026']);
});

test('Caixa: licitação desta fonte pede o TR manualmente', () => {
  assert.ok(C.ehCaixa({ fontes: ['caixa'] }));
  assert.ok(!C.ehCaixa({ fontes: ['pncp'] }));
  assert.ok(!C.ehCaixa(null));
});
