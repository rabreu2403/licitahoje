'use strict';
const test = require('node:test');
const assert = require('node:assert');
const doe = require('../src/sources/doe');
const sp = require('../src/sources/estados/sp');

const fonte = { slug: 'doe-sp', config: { uf: 'SP' } };

test('DOE-SP: normaliza uma publicação da busca', () => {
  const it = {
    id: 'abc-123',
    title: 'AVISO DE LICITAÇÃO - PREGÃO ELETRÔNICO Nº 90012/2026',
    excerpt: 'Objeto: aquisição de medicamentos. Valor estimado R$ 150.000,00. Abertura em 15/12/2026.',
    date: '2026-12-01T00:00:00',
    hierarchy: 'Executivo > Secretaria da Saúde > Hospital das Clínicas',
    slug: 'executivo/secretaria-da-saude/aviso-de-licitacao-pregao-eletronico-90012-2026',
  };
  const n = doe.normalize(it, fonte, sp);
  assert.strictEqual(n.chave, 'doe-sp:abc-123');
  assert.strictEqual(n.uf, 'SP');
  assert.strictEqual(n.esfera, 'Estadual');
  assert.strictEqual(n.modalidade_id, 6);
  assert.strictEqual(n.valor_estimado, 150000);
  assert.strictEqual(n.orgao_nome, 'Secretaria da Saúde');
  assert.strictEqual(n.unidade_nome, 'Hospital das Clínicas');
  assert.strictEqual(n.numero, '90012/2026');
  assert.strictEqual(n.link, 'https://doe.sp.gov.br/executivo/secretaria-da-saude/aviso-de-licitacao-pregao-eletronico-90012-2026');
  assert.ok(n.data_publicacao instanceof Date && !isNaN(n.data_publicacao));
});

test('DOE-SP: hierarquia em lista e slug com barra', () => {
  assert.deepStrictEqual(sp.partesHierarquia([{ name: 'Executivo' }, 'Companhia de Saneamento']), ['Executivo', 'Companhia de Saneamento']);
  assert.strictEqual(sp.link({ slug: '/x/y' }), 'https://doe.sp.gov.br/x/y');
});

test('DOE: só aproveita avisos de licitação', () => {
  assert.ok(doe.anunciaLicitacao('Aviso de Licitação', 'Pregão Eletrônico 1/2026'));
  assert.ok(!doe.anunciaLicitacao('Extrato de Contrato', 'decorrente do pregão eletrônico 1/2026'));
  assert.ok(!doe.anunciaLicitacao('Portaria de nomeação', 'nomeia servidor'));
});

test('DOE: busca paginada, sem repetir e filtrando', async () => {
  const chamadas = [];
  const falso = {
    ...sp,
    async buscar({ termo, pagina }) {
      chamadas.push([termo, pagina]);
      if (pagina === 1) return { itens: [
        { id: '1', title: 'Aviso de Licitação - Concorrência 5/2026', excerpt: 'obras', hierarchy: 'Executivo > DER' },
        { id: '2', title: 'Homologação', excerpt: 'pregão 3/2026', hierarchy: 'Executivo > DER' },
      ], temMais: true };
      return { itens: [{ id: '1', title: 'Aviso de Licitação - Concorrência 5/2026', excerpt: 'obras' }], temMais: false };
    },
  };
  doe.ESTADOS.XX = falso;
  try {
    const lotes = [];
    for await (const l of doe.fetchAll({ fonte: { slug: 'doe-xx', config: { uf: 'xx', termos: ['a', 'b'] } }, log: () => {} })) lotes.push(...l);
    assert.deepStrictEqual(lotes.map((l) => l.chave), ['doe-xx:1']);
    assert.deepStrictEqual(chamadas, [['a', 1], ['a', 2], ['b', 1], ['b', 2]]);
  } finally { delete doe.ESTADOS.XX; }
});

test('DOE: UF sem adaptador dá erro claro', async () => {
  await assert.rejects(doe.fetchAll({ fonte: { slug: 'x', config: { uf: 'ZZ' } } }).next(), /sem adaptador/);
});
