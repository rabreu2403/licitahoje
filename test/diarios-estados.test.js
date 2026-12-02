'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const doe = require('../src/sources/doe');
const http = require('../src/sources/http');

const PDF = fs.readFileSync(path.join(__dirname, 'fixtures', 'diario.pdf'));

test('PDF de diário: extrai o texto com as quebras de linha e separa o aviso', async () => {
  const { textoDoPdf } = require('../src/sources/pdf-texto');
  const { separarAvisos } = require('../src/sources/diario-texto');
  const texto = await textoDoPdf(PDF);
  assert.match(texto, /\nAVISO DE LICITAÇÃO\n/);
  const avisos = separarAvisos(texto);
  assert.strictEqual(avisos.length, 1);
  assert.strictEqual(avisos[0].orgao, 'SECRETARIA DA SAÚDE');
  assert.doesNotMatch(avisos[0].texto, /EXTRATO/);
});

function trocar(fn) {
  const orig = { getJson: http.getJson, getBuffer: http.getBuffer, postForm: http.postForm, getText: http.getText };
  Object.assign(http, fn);
  return () => Object.assign(http, orig);
}

test('RS: acha a edição do dia pela API, lê o PDF e dia sem edição não é falha', async () => {
  const urls = [];
  const volta = trocar({
    getJson: async (u) => { urls.push(u); return u.includes('2026-11-30') ? { id: 54829, nroDiario: 232 } : null; },
    getBuffer: async (u) => { urls.push(u); return { buf: PDF, tipo: 'application/pdf' }; },
  });
  try {
    const rs = doe.ESTADOS.RS;
    const lotes = [];
    const logs = [];
    for await (const l of rs.publicacoes({ de: new Date(2026, 10, 29), ate: new Date(2026, 10, 30), log: (m) => logs.push(m) })) lotes.push(l);
    assert.ok(urls.includes('https://doe-backend.pro.rs.gov.br/public/diarios/download/54829/pdf'));
    assert.strictEqual(lotes.length, 1);
    const n = doe.normalize(lotes[0][0], { slug: 'doe-rs', config: { uf: 'RS' } }, rs);
    assert.strictEqual(n.uf, 'RS');
    assert.strictEqual(n.esfera, 'Estadual');
    assert.strictEqual(n.modalidade_id, 6);
    assert.strictEqual(n.valor_estimado, 45000);
    assert.strictEqual(n.data_publicacao.toISOString().slice(0, 10), '2026-11-30');
    assert.ok(logs.some((m) => /sem edição/.test(m)));
    assert.ok(!logs.some((m) => /falhou/.test(m)));
  } finally { volta(); }
});

test('SC: monta o endereço do PDF a partir do dsArquivo', async () => {
  const urls = [];
  const volta = trocar({
    getJson: async () => ({ records: { data: [{ dsArquivo: '/2026/20261201/Jornal/22892-v3.pdf', vlNumero: '22892', dtPublicacao: '2026-12-01T00:00:00.000Z' }] } }),
    getBuffer: async (u) => { urls.push(u); return { buf: PDF }; },
  });
  try {
    for await (const l of doe.ESTADOS.SC.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1) })) assert.ok(l.length);
    assert.deepStrictEqual(urls, ['https://portal.doe.sea.sc.gov.br/repositorio/2026/20261201/Jornal/22892-v3.pdf']);
  } finally { volta(); }
});

test('PDF de diário: se nenhum PDF puder ser baixado, a fonte dá erro', async () => {
  const volta = trocar({ getJson: async () => ({ id: 1 }), getBuffer: async () => { throw new Error('HTTP 403'); } });
  try {
    const it = doe.ESTADOS.RS.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1) });
    await assert.rejects(it.next(), /nenhuma edição pôde ser lida/);
  } finally { volta(); }
});

test('DF: lê as páginas de matérias do DODF e normaliza', async () => {
  const pedidos = [];
  const volta = trocar({
    postForm: async (u, campos) => {
      pedidos.push(campos);
      if (campos.tpMateria !== '168') return { type: 'success', lstMaterias: [], totalPaginas: 0 };
      return { type: 'success', totalPaginas: 1, lstMaterias: [{ coMateria: '646687', poder: ['TCDF', 'COMISSÃO ESPECIAL DE LICITAÇÃO'], tipo: 'Aviso de licitação', titulo: 'AVISO DE LICITAÇÃO', slug: 'aviso-de-licitacao', texto: 'PREGÃO ELETRÔNICO Nº 974003-20/2026Objeto: material de expediente. Processo: 00600-00004885/2026-95-TCDF. Valor estimado: R$ 76.959,39' }] };
    },
  });
  try {
    const df = doe.ESTADOS.DF;
    const itens = [];
    for await (const l of doe.fetchAll({ fonte: { slug: 'doe-df', config: { uf: 'DF' } }, daysBack: 0, log: () => {} })) itens.push(...l);
    assert.strictEqual(pedidos[0].data, df.dataDodf(new Date()));
    assert.strictEqual(itens.length, 1);
    const n = itens[0];
    assert.strictEqual(n.chave, 'doe-df:646687');
    assert.strictEqual(n.orgao_nome, 'TCDF');
    assert.strictEqual(n.unidade_nome, 'COMISSÃO ESPECIAL DE LICITAÇÃO');
    assert.strictEqual(n.valor_estimado, 76959.39);
    assert.strictEqual(n.link, 'https://dodf.df.gov.br/dodf/materia/visualizar?co_data=646687&p=aviso-de-licitacao');
  } finally { volta(); }
});

test('IONews (PR, ES, AM, MT): lê os cadernos do dia e prefere o Executivo', async () => {
  const urls = [];
  const volta = trocar({
    getJson: async (u) => { urls.push(u); return { erro: false, itens: [
      { id: 17517, numero: 12279, tipo_edicao_nome: 'Diário Oficial Executivo' },
      { id: 17520, numero: 999, tipo_edicao_nome: 'Diário Oficial Comércio, Indústria e Serviços' },
    ] }; },
    getBuffer: async (u) => { urls.push(u); return { buf: PDF }; },
  });
  try {
    const lotes = [];
    for await (const l of doe.ESTADOS.PR.publicacoes({ de: new Date(2026, 10, 30), ate: new Date(2026, 10, 30) })) lotes.push(l);
    assert.deepStrictEqual(urls, ['https://www.dioe.pr.gov.br/apifront/portal/edicoes/edicoes_from_data/2026-11-30.json?subtheme=false', 'https://www.dioe.pr.gov.br/portal/edicoes/download/17517']);
    assert.strictEqual(lotes[0][0].link, 'https://www.dioe.pr.gov.br/portal/visualizacoes/pdf/17517/#e:17517');
    for (const uf of ['ES', 'AM', 'MT', 'BA']) assert.ok(doe.ESTADOS[uf].publicacoes, uf);
  } finally { volta(); }
});

test('AC: pega só os cadernos da tabela de resultados, não o link "Última edição"', () => {
  const html = '<a href="https://diario.ac.gov.br/download.php?arquivo=AAA">Última edição Diario Oficial nº 14406</a>'
    + '<tr><td>01/12/2026</td><td><a href="https://diario.ac.gov.br/download.php?arquivo=BBB">Diário Oficial N° 14405 - Caderno Principal</a></td></tr>'
    + '<tr><td><a href="download.php?arquivo=CCC">Diário Oficial N° 14405 - 14405-A</a></td></tr>';
  assert.deepStrictEqual(doe.ESTADOS.AC.linksDaBusca(html).map((l) => l.url), ['https://diario.ac.gov.br/download.php?arquivo=BBB', 'https://diario.ac.gov.br/download.php?arquivo=CCC']);
});

test('MG: tira o PDF de dentro do .p7s (conteúdo em pedaços) e lê o Diário do Executivo', async () => {
  const { pdfDoP7s } = doe.ESTADOS.MG;
  const a = PDF.subarray(0, 300);
  const b = PDF.subarray(300);
  const cab = (n) => (n < 128 ? Buffer.from([0x04, n]) : Buffer.from([0x04, 0x83, (n >> 16) & 255, (n >> 8) & 255, n & 255]));
  const p7s = Buffer.concat([Buffer.from([0x30, 0x80, 0x06, 0x09]), cab(a.length), a, cab(b.length), b, Buffer.from([0, 0, 0xa0, 0x80])]);
  assert.ok(pdfDoP7s(p7s).equals(PDF));

  const urls = [];
  const volta = trocar({
    getText: async (u) => { urls.push(u); return '{"dados":"tok"}'; },
    getJson: async (u, o) => {
      urls.push(u);
      assert.strictEqual(o.headers.Authorization, 'Bearer tok');
      if (u.includes('ObterEdicaoPorDataPublicacao')) return { dados: { cadernos: [{ id: 331403, descricao: 'Diário do Executivo' }, { id: 331404, descricao: 'Diário dos Municípios Mineiros' }] } };
      return { dados: { arquivo: p7s.toString('base64') } };
    },
  });
  try {
    const lotes = [];
    for await (const l of doe.ESTADOS.MG.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1) })) lotes.push(l);
    assert.strictEqual(lotes.length, 1);
    assert.ok(!urls.some((u) => u.includes('331404')));
  } finally { volta(); }
});

test('RJ: lê a lista de cadernos e monta a chave do PDF como o visualizador do IOERJ', () => {
  const rj = doe.ESTADOS.RJ;
  const s = 'VFRCUmVrMXJUa1ZTUkVGMFRrUkZOVTFUTURCT2Vra3hURlJyZUUxRVdYUk5la0pHVDBSUk0wNVVSa0pSVkdSRlRWUmpOVTVxU1hsT2Vsa3lUWGM5UFE9PQ==';
  const html = `<a href="mostra_edicao.php?session=${s}">Parte I (Poder Executivo)</a><a href="mostra_edicao.php?session=abc">Parte II (Poder Legislativo)</a>`;
  const c = rj.cadernos(html);
  assert.deepStrictEqual(c.map((x) => x.nome), ['Parte I (Poder Executivo)', 'Parte II (Poder Legislativo)']);
  const guid = rj.guidDaSessao(c[0].session);
  assert.strictEqual(guid, '3D32CDD0-4191-4725-9106-30E84751AA7D');
  assert.strictEqual(rj.chaveDoPdf(guid), '3D32CDD0-419P1-4725-9106-30E84751AA7D');
});

test('PA: PDF do dia em endereço fixo; 404 é dia sem edição', async () => {
  const urls = [];
  const volta = trocar({ getBuffer: async (u) => { urls.push(u); if (u.includes('11.29')) throw new Error('HTTP 404'); return { buf: PDF }; } });
  try {
    const logs = [];
    const lotes = [];
    for await (const l of doe.ESTADOS.PA.publicacoes({ de: new Date(2026, 10, 29), ate: new Date(2026, 10, 30), log: (m) => logs.push(m) })) lotes.push(l);
    assert.deepStrictEqual(urls, ['http://www.ioepa.com.br/pages/2026/2026.11.29.DOE.pdf', 'http://www.ioepa.com.br/pages/2026/2026.11.30.DOE.pdf']);
    assert.strictEqual(lotes.length, 1);
    assert.ok(!logs.some((m) => /falhou/.test(m)));
  } finally { volta(); }
});

test('PE: PDF do Poder Executivo em endereço fixo', async () => {
  const urls = [];
  const volta = trocar({ getBuffer: async (u) => { urls.push(u); return { buf: PDF }; } });
  try {
    for await (const l of doe.ESTADOS.PE.publicacoes({ de: new Date(2026, 11, 2), ate: new Date(2026, 11, 2) })) assert.ok(l.length);
    assert.deepStrictEqual(urls, ['https://diariooficial.cepe.com.br/1/arquivos/resumoDiario/2026-12-02/2026-12-02.pdf']);
  } finally { volta(); }
});

test('CE: pega o nonce da página e baixa cada caderno do dia pelo proxy', async () => {
  const urls = [];
  const volta = trocar({
    getText: async (u) => { urls.push(u); return '<script>var OCRDOE = {"ajax_url":"x","nonce":"7d6f466926","debug":"0"};</script>'; },
    getJson: async (u) => { urls.push(u); return { publications: [{ date: '2026-12-01', journal_number: 1 }, { date: '2026-12-01', journal_number: 2 }] }; },
    getBuffer: async (u) => { urls.push(u); return { buf: PDF }; },
  });
  try {
    const lotes = [];
    for await (const l of doe.ESTADOS.CE.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1) })) lotes.push(l);
    assert.strictEqual(lotes.length, 2);
    const pdfs = urls.filter((u) => u.includes('export_pdf'));
    assert.strictEqual(pdfs.length, 2);
    assert.match(pdfs[1], /nonce=7d6f466926/);
    assert.match(pdfs[1], /journal_number=2/);
  } finally { volta(); }
});

test('PB: acha o PDF do dia pelo nome do arquivo', () => {
  const html = '<a href="https://auniao.pb.gov.br/servicos/doe/2026/dezembro/diario-oficial-02-12-2026-wk0nu6u6m1a-portal.pdf">x</a>'
    + '<a href="https://auniao.pb.gov.br/servicos/doe/2026/dezembro/diario-oficial-01-12-2026-b68bd9mh3o88-portal.pdf">y</a>';
  assert.deepStrictEqual(doe.ESTADOS.PB.linksDoDia(html, new Date(2026, 11, 1)), ['https://auniao.pb.gov.br/servicos/doe/2026/dezembro/diario-oficial-01-12-2026-b68bd9mh3o88-portal.pdf']);
});

test('RN: edição normal e extra; a extra que não existe (404) não é falha', async () => {
  const urls = [];
  const volta = trocar({ getBuffer: async (u) => { urls.push(u); if (u.endsWith('E.pdf')) throw new Error('HTTP 404'); return { buf: PDF }; } });
  try {
    const logs = [];
    for await (const l of doe.ESTADOS.RN.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1), log: (m) => logs.push(m) })) assert.ok(l.length);
    assert.deepStrictEqual(urls, ['https://webdisk.diariooficial.rn.gov.br/Jornal/12026-12-01.pdf', 'https://webdisk.diariooficial.rn.gov.br/Jornal/12026-12-01E.pdf']);
    assert.ok(!logs.some((m) => /falhou/.test(m)));
  } finally { volta(); }
});

test('AL: pagina as edições publicadas até passar do dia e pega edição + suplemento', async () => {
  const urls = [];
  const paginas = {
    1: [{ id: 52041, number: 2938, publication_date: '2026-12-02T03:00:00.000000Z' }, { id: 52038, number: 2935, suplement: true, publication_date: '2026-11-27T03:00:00.000000Z' }],
    2: [{ id: 52036, number: 2935, publication_date: '2026-11-27T03:00:00.000000Z' }, { id: 52030, number: 2934, publication_date: '2026-11-26T03:00:00.000000Z' }],
  };
  const volta = trocar({
    getJson: async (u) => { urls.push(u); return { editions: paginas[u.match(/page=(\d+)/)[1]] || [] }; },
    getBuffer: async (u) => { urls.push(u); return { buf: PDF }; },
  });
  try {
    for await (const l of doe.ESTADOS.AL.publicacoes({ de: new Date(2026, 10, 27), ate: new Date(2026, 10, 27) })) assert.ok(l.length);
    assert.deepStrictEqual(urls.filter((u) => u.includes('downloadPdf')), ['https://diario.imprensaoficial.al.gov.br/apinova/api/editions/downloadPdf/52038', 'https://diario.imprensaoficial.al.gov.br/apinova/api/editions/downloadPdf/52036']);
  } finally { volta(); }
});

test('MA: Executivo e Extra Executivo; página HTML no lugar do PDF = sem edição', async () => {
  const urls = [];
  const volta = trocar({ getBuffer: async (u) => { urls.push(u); return u.includes('EE') ? { buf: Buffer.from('<html>sem</html>') } : { buf: PDF }; } });
  try {
    const logs = [];
    for await (const l of doe.ESTADOS.MA.publicacoes({ de: new Date(2026, 11, 1), ate: new Date(2026, 11, 1), log: (m) => logs.push(m) })) assert.ok(l.length);
    assert.deepStrictEqual(urls, ['https://www.diariooficial.ma.gov.br/download.php?arq=EX20261201', 'https://www.diariooficial.ma.gov.br/download.php?arq=EE20261201']);
    assert.ok(!logs.some((m) => /falhou/.test(m)));
  } finally { volta(); }
});

test('TO: lê as edições da página inicial com a data de cada uma', () => {
  const html = '<a href="https://doe.to.gov.br/diario/5837/download" class="x"><span>de</span> 01/12/2026 Nº 7193</a>'
    + '<li><a href="https://doe.to.gov.br/diario/5836/download" target="_blank"><span><span aria-label="edição">Nº</span> 7192 </span><span><span class="sr-only">de </span>30/11/2026</span></a></li>';
  assert.deepStrictEqual(doe.ESTADOS.TO.edicoesDaPagina(html), [
    { url: 'https://doe.to.gov.br/diario/5837/download', data: '2026-12-01', numero: '7193' },
    { url: 'https://doe.to.gov.br/diario/5836/download', data: '2026-11-30', numero: '7192' },
  ]);
});

test('RO: acha os PDFs do dia (edição e suplementar) na página inicial', () => {
  const html = '<a href="https://diof.ro.gov.br/data/uploads/2026/12/DOE-01-12-2026.pdf">Baixar</a>'
    + '<a href="/data/uploads/2026/11/DOE-SUPLEMENTAR-30-11-2026.pdf">Baixar</a>';
  assert.deepStrictEqual(doe.ESTADOS.RO.pdfsDaPagina(html), [
    { url: 'https://diof.ro.gov.br/data/uploads/2026/12/DOE-01-12-2026.pdf', data: '2026-12-01', rotulo: 'edição' },
    { url: 'https://diof.ro.gov.br/data/uploads/2026/11/DOE-SUPLEMENTAR-30-11-2026.pdf', data: '2026-11-30', rotulo: 'suplementar' },
  ]);
});

test('RR: lê a tabela de edições do mês', () => {
  const html = '<table><tr><th>Arquivo</th></tr><tbody><tr>\n<td><i class="icon fa fa-file-pdf-o"></i> - Diário Oficial</td>'
    + '<td><i class="icon fa fa-calendar"></i> - 30 / 11 / 2026</td><td><form><input type="hidden" name="doe" value="2026/11/doe-20261130.pdf"></form></td></tr></tbody></table>';
  assert.deepStrictEqual(doe.ESTADOS.RR.edicoesDoMes(html), [
    { arquivo: '2026/11/doe-20261130.pdf', data: '2026-11-30', nome: 'Diário Oficial' },
  ]);
});
