'use strict';
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const inlabs = require('../src/sources/inlabs');
const dou = require('../src/sources/dou');

const xml = (attrs, identifica, texto) => `<xml><article id="1${Math.floor(Math.random() * 1e6)}" ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}>
  <body><Identifica><![CDATA[ ${identifica}]]></Identifica><Data /><Ementa /><Titulo /><SubTitulo />
  <Texto><![CDATA[${texto}]]></Texto></body><Midias /></article></xml>`;

const PREGAO = xml({ pubName: 'DO3', artType: 'Aviso de Licitação-Pregão', pubDate: '01/12/2026', artCategory: 'Ministério da Saúde/Fundação Oswaldo Cruz/Instituto X', numberPage: '45', pdfPage: 'http://pesquisa.in.gov.br/imprensa/jsp/visualiza/index.jsp?data=01/12/2026&amp;jornal=530&amp;pagina=45', idMateria: '999' },
  'AVISO DE LICITAÇÃO', '<p class="identifica">AVISO DE LICITAÇÃO</p><p>PREGÃO ELETRÔNICO Nº 90012/2026</p><p>OBJETO: Aquisição de notebooks para os laboratórios. Valor estimado: R$ 1.234,56. Edital: www.gov.br/compras/edital/90012.</p>');
const PREFEITURA = xml({ pubName: 'DO3', artType: 'Aviso de Licitação-Concorrência', pubDate: '30/11/2026', artCategory: 'Prefeituras/Estado de São Paulo/Prefeitura Municipal de Mogi Guaçu', idMateria: '1000' },
  'AVISO DE LICITAÇÃO', '<p>CONCORRÊNCIA ELETRÔNICA Nº 5/2026</p><p>OBJETO: Construção de UBS.</p>');
const FRACASSADA = xml({ pubName: 'DO3', artType: 'Aviso de Licitação Fracassada', pubDate: '01/12/2026', artCategory: 'Prefeituras/Estado de São Paulo/Prefeitura Municipal de Mogi Guaçu' }, 'AVISO', '<p>x</p>');
const EXTRATO = xml({ pubName: 'DO3', artType: 'Extrato de Contrato', pubDate: '01/12/2026', artCategory: 'Ministério X' }, 'EXTRATO DE CONTRATO', '<p>PREGÃO ELETRÔNICO 1/2026</p>');

// Monta um .zip mínimo (deflate) para o teste.
function zip(arquivos) {
  const locais = [];
  const centrais = [];
  let off = 0;
  for (const [nome, conteudo] of Object.entries(arquivos)) {
    const n = Buffer.from(nome);
    const dados = zlib.deflateRawSync(Buffer.from(conteudo));
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(dados.length, 18); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(dados.length, 20); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(off, 42);
    locais.push(lh, n, dados);
    centrais.push(ch, n);
    off += 30 + n.length + dados.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(arquivos).length, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(off, 16);
  return Buffer.concat([...locais, cd, fim]);
}

test('INLABS: lê o zip e o XML da matéria', () => {
  const ents = inlabs.lerZip(zip({ 'a.xml': PREGAO, 'img.jpg': 'x' }));
  assert.deepStrictEqual(ents.map((e) => e.nome), ['a.xml', 'img.jpg']);
  const m = inlabs.lerMateria(ents[0].dados.toString('utf8'));
  assert.strictEqual(m.tipo, 'Aviso de Licitação-Pregão');
  assert.strictEqual(m.identifica, 'AVISO DE LICITAÇÃO');
  assert.match(m.pdfPage, /data=01\/12\/2026&jornal=530&pagina=45$/);
});

test('INLABS: filtra só avisos que abrem disputa', () => {
  const tipos = [PREGAO, PREFEITURA, FRACASSADA, EXTRATO].map((x) => dou.aceita(inlabs.lerMateria(x), {}));
  assert.deepStrictEqual(tipos, [true, true, false, false]);
  const generico = inlabs.lerMateria(xml({ artType: 'Aviso', artCategory: 'X' }, 'AVISO DE LICITAÇÃO - PREGÃO ELETRÔNICO Nº 3/2026', ''));
  assert.strictEqual(dou.aceita(generico, {}), false);
  assert.strictEqual(dou.aceita(generico, { termos: ['pregão eletrônico'] }), true);
});

test('INLABS: normaliza aviso federal e municipal', () => {
  const f = dou.normalizeInlabs(inlabs.lerMateria(PREGAO), 'dou');
  assert.strictEqual(f.chave, 'dou:inlabs:999');
  assert.strictEqual(f.modalidade_id, 6);
  assert.strictEqual(f.numero, '90012/2026');
  assert.strictEqual(f.orgao_nome, 'Ministério da Saúde');
  assert.strictEqual(f.unidade_nome, 'Instituto X');
  assert.strictEqual(f.esfera, 'Federal');
  assert.strictEqual(f.valor_estimado, 1234.56);
  assert.match(f.objeto, /^AVISO DE LICITAÇÃO — Aquisição de notebooks/);
  assert.strictEqual(f.link_origem, 'https://www.gov.br/compras/edital/90012');
  assert.strictEqual(f.data_publicacao.toISOString().slice(0, 10), '2026-12-01');

  const p = dou.normalizeInlabs(inlabs.lerMateria(PREFEITURA), 'dou');
  assert.strictEqual(p.esfera, 'Municipal');
  assert.strictEqual(p.uf, 'SP');
  assert.strictEqual(p.orgao_nome, 'Prefeitura Municipal de Mogi Guaçu');
  assert.strictEqual(p.municipio, 'Mogi Guaçu');
  assert.strictEqual(p.modalidade_id, 4);

  const e = dou.normalizeInlabs(inlabs.lerMateria(xml({ artType: 'Aviso de Licitação', artCategory: 'Governo do Estado/Estado do Paraná/Secretaria da Saúde' }, 'AVISO', '<p>PREGÃO 1/2026</p>')), 'dou');
  assert.strictEqual(e.esfera, 'Estadual');
  assert.strictEqual(e.uf, 'PR');
  assert.strictEqual(e.orgao_nome, 'Secretaria da Saúde');
});

test('INLABS: sem credenciais avisa com erro claro', async () => {
  await assert.rejects(inlabs.entrar({}), /INLABS_EMAIL e INLABS_SENHA/);
});

test('INLABS: cobre a semana e não baixa de novo dias já lidos', async () => {
  const pedidos = [];
  const sessao = { baixar: async (dia, arq) => { pedidos.push(arq); return arq.endsWith('-DO3.zip') ? zip({ 'a.xml': PREGAO }) : null; } };
  const fonte = { slug: 'dou', config: {} };
  const lotes = [];
  for await (const l of dou.fetchInlabs({ fonte, daysBack: 3, sessao, log: () => {} })) lotes.push(l);
  assert.strictEqual(pedidos.length, 16); // 8 dias (hoje + 7) x edição normal e extra
  assert.strictEqual(lotes.length, 8);
  pedidos.length = 0;
  for await (const l of dou.fetchInlabs({ fonte, daysBack: 3, sessao, log: () => {} })) void l;
  assert.strictEqual(pedidos.length, 2); // só o dia de hoje
});
