'use strict';
const test = require('node:test');
const assert = require('node:assert');
const doe = require('../src/sources/doe');
const sp = require('../src/sources/estados/sp');

const fonte = { slug: 'doe-sp', config: { uf: 'SP' } };

// Publicação real do DOE-SP de 01/12/2026 (formato da API /v2/summary/list).
const AVISO = {
  id: '1d043bd9-57a3-46ff-5ec1-08df2e3dc023',
  date: '2026-11-30T01:00:10.4681316',
  title: 'AVISO DE LICITAÇÃO Nº 528/2026, DE 10 DE DEZEMBRO DE 2026',
  slug: 'executivo/secretaria-da-saude/aviso-de-licitacao-n-528-2026-de-10-de-dezembro-de-2026-2026112713352112316457',
  excerpt: 'UASG – HOSPITAL DAS CLÍNICAS DA FACULDADE DE MEDICINA DA UNIVERSIDADE DE SÃO PAULO Modalidade: Pregão Eletrônico RP. Nº 528/206 Nº Processo: 145.00028157/2026-11 Objeto: ELETRODO DESCARTAVEL Total de Itens Licitados: 2 (Dois) Valor total da licitação: R$ 12.500,00',
  hierarchy: 'Executivo > Atos de Gestão e Despesas > Secretaria da Saúde > Hospital das Clínicas da Faculdade de Medicina da USP',
};

test('DOE-SP: normaliza uma publicação real', () => {
  const n = doe.normalize(AVISO, fonte, sp);
  assert.strictEqual(n.chave, 'doe-sp:1d043bd9-57a3-46ff-5ec1-08df2e3dc023');
  assert.strictEqual(n.uf, 'SP');
  assert.strictEqual(n.esfera, 'Estadual');
  assert.strictEqual(n.modalidade_id, 6);
  assert.strictEqual(n.valor_estimado, 12500);
  assert.strictEqual(n.orgao_nome, 'Secretaria da Saúde');
  assert.strictEqual(n.unidade_nome, 'Hospital das Clínicas da Faculdade de Medicina da USP');
  assert.strictEqual(n.numero, '528/2026');
  assert.strictEqual(n.link, `https://doe.sp.gov.br/${AVISO.slug}`);
  assert.ok(n.data_publicacao instanceof Date && !isNaN(n.data_publicacao));
});

test('DOE-SP: data da API sem zero à esquerda', () => {
  assert.strictEqual(sp.dataApi(new Date(2026, 11, 1)), '2026-12-1');
});

test('DOE: separa avisos de licitação do resto do caderno (títulos reais)', () => {
  const sim = [
    ['AVISO DE LICITAÇÃO Nº 90609/2026', 'AQUISIÇÃO DE COLCHÃO. DATA DA SESSÃO PÚBLICA 11/12/2026'],
    ['AVISO DE ABERTURA - EDITAL Nº 472/2027 - Pregão Eletrônico DGA Nº 90522/2026', 'Encontra-se aberto na UNICAMP o Pregão'],
    ['DISPENSA Nº 80347-15/2026', 'AVISO DE CONTRATAÇÃO DIRETA - DISPENSA ELETRÔNICA'],
    ['CHAMADA PÚBLICA Nº 004/2026', 'AVISO DE LICITAÇÃO Chamada Pública 004/2026'],
  ];
  const nao = [
    ['EMISSÃO DE NOTA DE EMPENHO - PREGÃO ELETRÔNICO', 'Aquisição de material'],
    ['FRACASSADO - PREGÃO ELETRÔNICO DGA 2347/2026', 'Resultado Final'],
    ['AVISO DE LICITAÇÃO Nº 22/2026', 'HOMOLOGAÇÃO Despacho da Diretoria'],
    ['RESPOSTAS ESCLARECIMENTOS PREGÃO ELETRÔNICO Nº 198/2026', 'resposta'],
    ['EXTRATO DE CONVÊNIO Nº 566/2026', 'Termo de Convênio'],
    ['EDITAL Nº 24/2026', 'PROCESSO SELETIVO PARA DESIGNAÇÃO DE PROFESSOR'],
  ];
  for (const [t, e] of sim) assert.ok(doe.anunciaLicitacao(t, e), t);
  for (const [t, e] of nao) assert.ok(!doe.anunciaLicitacao(t, e), t);
});

test('DOE: lê os lotes do estado, filtra e não repete', async () => {
  const falso = {
    ...sp,
    async *publicacoes() {
      yield [AVISO, { id: 'x', title: 'EXTRATO DE CONTRATO', excerpt: 'pregão eletrônico 1/2026', hierarchy: '' }];
      yield [AVISO];
    },
  };
  doe.ESTADOS.XX = falso;
  try {
    const itens = [];
    for await (const l of doe.fetchAll({ fonte: { slug: 'doe-xx', config: { uf: 'xx' } }, log: () => {} })) itens.push(...l);
    assert.deepStrictEqual(itens.map((i) => i.chave), [`doe-xx:${AVISO.id}`]);
  } finally { delete doe.ESTADOS.XX; }
});

test('DOE: UF sem adaptador dá erro claro', async () => {
  await assert.rejects(doe.fetchAll({ fonte: { slug: 'x', config: { uf: 'ZZ' } } }).next(), /sem adaptador/);
});

// ---- Diário Oficial da Cidade de São Paulo ----
const docsp = require('../src/sources/municipios/sao-paulo');

// Matéria no formato do JSON do "Diário Aberto" (estrutura real de 01/12/2026).
const MATERIA = {
  veiculo: 'Negócios',
  orgao: 'Secretaria Municipal da Educação',
  unidade: 'DIRETORIA REGIONAL DE EDUCAÇÃO ITAQUERA',
  serie: 'Abertura (NP)',
  processo: '6016.2026/0109022-8',
  documento: '169871809',
  link: 'https://diariooficial.prefeitura.sp.gov.br/md_epubli_visualizar.php?abc',
  conteudo: '<div><h5>Dados da Licita&ccedil;&atilde;o</h5><p><!----><strong>N&uacute;mero</strong></p><p><!---->07/DRE-IQ/2026</p>'
    + '<p><strong>Natureza</strong></p><p>Materiais e equipamentos</p><p><strong>Objeto da licita&ccedil;&atilde;o</strong></p><p></p>'
    + '<p>AQUISI&Ccedil;&Atilde;O DE BENS DE CONSUMO PARA O PROGRAMA RECREIO NAS F&Eacute;RIAS</p><p><strong>Processo</strong></p><p>6016.2026/0109022-8</p>'
    + '<p><strong>Data da Publica&ccedil;&atilde;o</strong></p><p>01/12/2026</p><p><strong>Texto do despacho</strong></p>'
    + '<p>AVISO DE PREGAO ELETR&Ocirc;NICO N&ordm; 07/DRE-IQ/2026 - UASG 925200 - valor estimado R$ 48.300,00</p></div>',
};

test('DOC-SP: lê a edição (com o ";" no fim) e separa as aberturas', () => {
  const outra = { ...MATERIA, serie: 'Homologação (NP)' };
  const exec = { ...MATERIA, veiculo: 'Atos do Executivo', serie: 'Decreto' };
  const lista = docsp.parseEdicao(`${JSON.stringify({ edicao: [MATERIA, outra, exec] })};`);
  assert.strictEqual(lista.length, 3);
  assert.deepStrictEqual(lista.filter(docsp.ehAbertura).map((m) => m.serie), ['Abertura (NP)']);
  assert.deepStrictEqual(docsp.parseEdicao(''), []);
});

test('DOC-SP: normaliza um aviso de abertura', () => {
  const n = doe.normalize(docsp.paraItem(MATERIA), { slug: 'doc-sp', config: { diario: 'SP-SAO-PAULO' } }, docsp);
  assert.strictEqual(n.chave, 'doc-sp:169871809');
  assert.strictEqual(n.esfera, 'Municipal');
  assert.strictEqual(n.municipio, 'São Paulo');
  assert.strictEqual(n.uf, 'SP');
  assert.strictEqual(n.numero, '07/DRE-IQ/2026');
  assert.strictEqual(n.processo, '6016.2026/0109022-8');
  assert.strictEqual(n.modalidade_id, 6);
  assert.strictEqual(n.valor_estimado, 48300);
  assert.strictEqual(n.orgao_nome, 'Secretaria Municipal da Educação');
  assert.match(n.objeto, /RECREIO NAS FÉRIAS/);
  assert.strictEqual(n.data_publicacao.toISOString().slice(0, 10), '2026-12-01');
  assert.strictEqual(require('../src/plataformas').detectar(n), 'Compras.gov.br');
});

test('DOC-SP: dia sem edição (HTTP 500 vazio) não derruba a coleta', async () => {
  const http = require('../src/sources/http');
  const orig = http.getText;
  const chamadas = [];
  http.getText = async (url) => {
    chamadas.push(url);
    if (url.includes('30%2F11')) return '{"edicao":[{"veiculo":"Neg&oacute;cios","serie":"Abertura (NP)","documento":"1","conteudo":"<strong>Objeto:</strong>Teste"}]};';
    throw new Error('HTTP 500');
  };
  delete require.cache[require.resolve('../src/sources/municipios/sao-paulo')];
  const sp = require('../src/sources/municipios/sao-paulo');
  const logs = [];
  const lotes = [];
  for await (const l of sp.publicacoes({ de: new Date('2026-11-29T12:00:00'), ate: new Date('2026-12-02T12:00:00'), log: (m) => logs.push(m) })) lotes.push(l);
  http.getText = orig;
  delete require.cache[require.resolve('../src/sources/municipios/sao-paulo')];
  assert.equal(chamadas.length, 4);
  assert.ok(logs.some((m) => /sem edição/.test(m)));
  assert.ok(!logs.some((m) => /falhou/.test(m)));
});
