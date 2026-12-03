'use strict';
// Petronect (fonte ia-petronect, tipo api): esfera no padrão do Perfil e itens como informação complementar.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgres://localhost/nao-usado';
const test = require('node:test');
const assert = require('node:assert');
const api = require('../src/sources/api');
const licitante = require('../src/licitante');

const RAW = {
  OPPORT_NUM: '7004690144', OPPORT_TYPE: 'LDNT', STATUS_DESC: 'Publicado', DESC_DETAIL: '',
  COMPANY_DESC: 'PETROBRAS TRANSPORTE S.A - TRANSPETRO', OPPORT_DESCR: 'Serviços de desenvolvimento e atendim...',
  DESC_OBJ_CONTRAT: 'Serviços de desenvolvimento e atendimento especializado em Sistemas com ênfase em Recursos Humanos na Transpetro',
  REGIONS: [{ REGION: 'RJ', COUNTRY: 'BR' }], START_DATE: '2026-11-11', DOU_PUBL_DATE: '2026-11-11', OPEN_DATE: '2026-12-11', END_DATE: '2026-12-11',
  ITEMS: [
    { ITEM_DESC: 'VALOR TOTAL DA PPU', FAMILY_DESCR: 'Fábrica de software TI' },
    { ITEM_DESC: 'VALOR TOTAL DA PPU', FAMILY_DESCR: '' },
  ],
};
const FONTE = {
  slug: 'ia-petronect',
  config: {
    url: 'https://www.petronect.com.br/sap/opu/odata/SAP/YPCON_GET_XML_SRV/getXMLSet(\'01\')/EvXml/$value',
    itens: 'TAB', esfera: 'federal', plataforma: 'Petronect',
    link: 'https://www.petronect.com.br/busca_intr.html?search={OPPORT_NUM}',
    campos: {
      id: 'OPPORT_NUM', numero: 'OPPORT_NUM', uf: 'REGIONS.0.REGION', objeto: ['DESC_OBJ_CONTRAT', 'OPPORT_DESCR'],
      orgao_nome: 'COMPANY_DESC', data_abertura: 'OPEN_DATE', data_encerramento: 'END_DATE',
      data_publicacao: ['DOU_PUBL_DATE', 'START_DATE'],
      informacao_complementar: ['DESC_DETAIL', 'ITEMS.*.FAMILY_DESCR', 'ITEMS.*.ITEM_DESC'],
    },
  },
};

test('Petronect: esfera "federal" vira "Federal" e os itens entram na informação complementar', () => {
  assert.strictEqual(api.validar(FONTE.config), null);
  const n = api.normalizar(RAW, FONTE);
  assert.strictEqual(n.esfera, 'Federal');
  assert.strictEqual(n.informacao_complementar, 'Fábrica de software TI; VALOR TOTAL DA PPU');
  assert.strictEqual(n.uf, 'RJ');
  assert.ok(n.data_encerramento instanceof Date);
});

test('caminho com "*" percorre a lista; sem lista devolve undefined', () => {
  assert.deepStrictEqual(api.caminho(RAW, 'ITEMS.*.FAMILY_DESCR'), ['Fábrica de software TI']);
  assert.strictEqual(api.caminho(RAW, 'NADA.*.X'), undefined);
});

test('Perfil do licitante não depende de maiúsculas na esfera', () => {
  const pref = { classificacoes: [], esferas: ['Federal', 'Estadual'], administracoes: ['Indireta'] };
  assert.strictEqual(licitante.dentroDoPerfil({ classificacao: null, esfera: 'federal', administracao: null }, pref), true);
  assert.strictEqual(licitante.dentroDoPerfil({ classificacao: null, esfera: 'municipal', administracao: null }, pref), false);
});
