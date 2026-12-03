'use strict';
const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/plataformas');

test('plataforma pelo texto do aviso', () => {
  const casos = [
    ['Abertura das Propostas: 18/01/2027 às 08h00 no site: www.gov.br/compras.', 'Compras.gov.br'],
    ['AVISO DE LICITAÇÃO Nº 01298409342026 UASG – SECRETARIA DE ESTADO DA SAÚDE Modalidade: Pregão Eletrônico', 'Compras.gov.br'],
    ['Pregão Eletrônico nº 90017/2026, realizado por meio do Sistema de Compras do Governo Federal (comprasnet)', 'Compras.gov.br'],
    ['A sessão será realizada no site www.bec.sp.gov.br, Oferta de Compra nº 080347000012026OC00015', 'BEC/SP'],
    ['disponível em https://bllcompras.com e no portal da BLL', 'BLL Compras'],
    ['Edital disponível em www.licitacoes-e.com.br, licitação nº 1034567', 'Licitações-e (Banco do Brasil)'],
    ['plataforma Licitar Digital (www.licitardigital.com.br)', 'Licitar Digital'],
    ['Portal de Compras Públicas: www.portaldecompraspublicas.com.br', 'Portal de Compras Públicas'],
    ['Edital disponível em http://licitacoes.caixa.gov.br, pregão eletrônico 319/2026', 'Licitações CAIXA'],
    ['pregão no sistema e-negocioscidadesp.prefeitura.sp.gov.br', 'e-Negócios Cidade de SP'],
  ];
  for (const [t, esperado] of casos) assert.strictEqual(P.porTexto(t), esperado, t);
  assert.strictEqual(P.porTexto('Aquisição de mobiliário escolar'), null);
});

test('plataforma pelo link de origem, pelo sistema do PNCP ou pela fonte', () => {
  assert.strictEqual(P.detectar({ link_origem: 'https://licitardigital.com.br/processo/123', objeto: 'x' }), 'Licitar Digital');
  assert.strictEqual(P.detectar({ raw: { usuarioNome: 'BLL Compras' }, objeto: 'x' }), 'BLL Compras');
  assert.strictEqual(P.detectar({ fontes: ['comprasgov'], objeto: 'x' }), 'Compras.gov.br');
  assert.strictEqual(P.detectar({ link_origem: 'http://licitacoes.caixa.gov.br/', objeto: 'x' }), 'Licitações CAIXA');
  assert.strictEqual(P.detectar({ objeto: 'sem pista', fontes: ['pncp'] }), null);
});
