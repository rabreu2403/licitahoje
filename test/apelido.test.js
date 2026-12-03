'use strict';
const test = require('node:test');
const assert = require('node:assert');
const A = require('../src/apelido');

test('apelido: limpa espaços e corta em 40 caracteres', () => {
  assert.strictEqual(A.limpar('  CAESB \n  Dados  '), 'CAESB Dados');
  assert.ok(A.limpar('x'.repeat(80)).length <= A.MAX);
  assert.strictEqual(A.limpar(''), '');
});

test('apelido: sugestão usa a sigla do órgão e o assunto do objeto', () => {
  const s = A.sugerirLocal({ orgao_nome: 'Companhia de Saneamento Ambiental do Distrito Federal - CAESB', objeto: 'Contratação de empresa especializada em desenvolvimento de software' });
  assert.match(s, /^CAESB – Desenvolvimento/);
  assert.match(A.sugerirLocal({ orgao_nome: 'SERVICO FEDERAL DE PROCESSAMENTO DE DADOS (SERPRO)', objeto: 'x' }), /^SERPRO/);
  assert.match(A.sugerirLocal({ orgao_nome: 'FUNDACAO INSTIT BRAS DE GEOGRAFIA E ESTATISTICA IBGE', objeto: 'x' }), /^IBGE/);
});

test('apelido: município vira "Pref. <cidade>" (cidade não é confundida com sigla)', () => {
  assert.match(A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE NATAL', objeto: 'AQUISIÇÃO DE MEDICAMENTOS' }), /^Mun\. de Natal – Medicamentos/);
  assert.match(A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE TRES BARRAS', unidade_nome: 'SVOS - OBRAS', objeto: 'x' }), /^Mun\. de Tres Barras/);
});

test('apelido: sugestão nunca passa de 40 caracteres', () => {
  const s = A.sugerirLocal({ orgao_nome: 'MUNICIPIO DE SAO JOAO DO PARAISO DO NORTE DE MINAS', objeto: 'Registro de preços para futura e eventual aquisição de materiais de construção civil' });
  assert.ok(s.length <= A.MAX, s);
});

test('apelido: siglas conhecidas no mercado (exemplos do Roberto e famílias de órgãos)', () => {
  const casos = {
    'Companhia de Saneamento Ambiental do Distrito Federal': 'CAESB', 'FUNDACAO INSTIT BRAS DE GEOGRAFIA E ESTATISTICA': 'IBGE',
    'AGENCIA NACIONAL DO CINEMA': 'ANCINE', 'AGENCIA NACIONAL DE SAUDE SUPLEMENTAR': 'ANS',
    'AGENCIA AMAZONENSE DE DESENVOLVIMENTO ECONOMICO, SOCIAL E AMBIENTAL': 'AADESAM', 'ADVOCACIA GERAL DA UNIAO': 'AGU',
    'SERVICO FEDERAL DE PROCESSAMENTO DE DADOS ': 'SERPRO', 'Empresa de Assistência Técnica e Extensão Rural do Distrito Federal': 'EMATER', 'INSTITUTO DE GESTAO PREVIDENCIARIA DO ESTADO DO PARA': 'IGEPPS',
    'UNIVERSIDADE FEDERAL DE MINAS GERAIS': 'UFMG', 'INSTITUTO FEDERAL DE EDUCACAO, CIENCIA E TECNOLOGIA DE SAO PAULO': 'IFSP',
    'TRIBUNAL DE JUSTICA DO ESTADO DE MINAS GERAIS': 'TJMG', 'POLICIA MILITAR DA BAHIA': 'PMBA',
  };
  for (const [nome, sigla] of Object.entries(casos)) assert.match(A.sugerirLocal({ orgao_nome: nome, objeto: 'Aquisição de notebooks' }), new RegExp(`^${sigla} – `), nome);
});

test('apelido: sigla cadastrada no órgão (Plataforma > Órgãos) vem antes de tudo', () => {
  assert.match(A.sugerirLocal({ orgao_nome: 'AGENCIA NACIONAL DO CINEMA', orgao_sigla: 'Ancine', objeto: 'x' }), /^Ancine/);
  assert.strictEqual(A.siglaDeduzida('FUNDO MUNICIPAL DE SAUDE'), null);
  assert.deepStrictEqual(A.siglaDeduzida('AGENCIA NACIONAL DO CINEMA'), { sigla: 'ANCINE', fonte: 'tabela' });
});

test('apelido: município/prefeitura/câmara abreviam só a primeira palavra (regra do Roberto)', () => {
  assert.deepStrictEqual(A.siglaDeduzida('MUNICIPIO DO RIO DE JANEIRO'), { sigla: 'Mun. do Rio de Janeiro', fonte: 'regra' });
  assert.strictEqual(A.siglaDeduzida('PREFEITURA MUNICIPAL DE CAMPINAS').sigla, 'Pref. de Campinas');
  assert.strictEqual(A.siglaDeduzida('CAMARA MUNICIPAL DE RECIFE').sigla, 'Câm. de Recife');
  // Palavra que não cabe não é cortada pela metade.
  const s = A.sugerirLocal({ orgao_nome: 'Município de São José dos Campos', objeto: 'Aquisição de medicamentos' });
  assert.ok(!/Medicament$/.test(s), s);
});

test('apelido: ministério abrevia só a palavra (Min. da Saúde); Ministério Público continua sigla', () => {
  assert.strictEqual(A.siglaDeduzida('MINISTERIO DA SAUDE').sigla, 'Min. da Saúde');
  assert.strictEqual(A.siglaDeduzida('MINISTERIO DA JUSTICA E SEGURANCA PUBLICA').sigla, 'Min. da Justiça e Segurança Pública');
  assert.strictEqual(A.siglaDeduzida('MINISTERIO PUBLICO DO ESTADO DE SAO PAULO').sigla, 'MPSP');
  assert.strictEqual(A.siglaDeduzida('MUNICIPIO DE JATAI').sigla, 'Mun. de Jataí');
});
