'use strict';
/**
 * Dados de DEMONSTRAÇÃO (fictícios) para ver o app funcionando antes da primeira sincronização.
 * Uso: npm run seed:demo        Remover: npm run seed:demo -- --remover
 * Não roda sozinho: nem o app nem o "npm run atualizar" chamam este script.
 */
const db = require('../src/db');
const { upsertBatch, plataformaTagger } = require('../src/sync');

const d = (dias) => new Date(Date.now() + dias * 86400000);
const L = (i, o) => ({
  chave: `demo:${i}`, orgao_cnpj: String(i).padStart(14, '9'), fontes: [o.fonte || 'pncp'], numero: `${90000 + i}/2026`, situacao: 'Divulgada no PNCP',
  esfera: o.esfera || 'Municipal', data_publicacao: d(-(i % 5)), data_abertura: d(1), link: null, raw: { demo: true }, ...o,
});

const ITENS = [
  L(1, { objeto: 'Registro de preços para aquisição de notebooks e computadores desktop para as escolas da rede municipal', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'PREFEITURA MUNICIPAL DE CAMPINAS', uf: 'SP', municipio: 'Campinas', valor_estimado: 1850000, data_encerramento: d(9) }),
  L(2, { objeto: 'Contratação de empresa especializada em manutenção predial preventiva e corretiva', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'TRIBUNAL REGIONAL FEDERAL DA 4ª REGIÃO', uf: 'RS', municipio: 'Porto Alegre', esfera: 'Federal', valor_estimado: 3200000, data_encerramento: d(2), fonte: 'comprasgov' }),
  L(3, { objeto: 'Aquisição de material de expediente e suprimentos de informática (toner, cartuchos, papel A4)', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'SECRETARIA DE ESTADO DA EDUCAÇÃO', uf: 'MG', municipio: 'Belo Horizonte', esfera: 'Estadual', valor_estimado: 420000, data_encerramento: d(14), link_origem: 'https://www.licitacoes-e.com.br/aop/consultar-detalhes-licitacao.aop?numeroLicitacao=1' }),
  L(4, { objeto: 'Prestação de serviços de limpeza, asseio e conservação com fornecimento de materiais', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'UNIVERSIDADE FEDERAL DO PARANÁ', uf: 'PR', municipio: 'Curitiba', esfera: 'Federal', valor_estimado: 5400000, data_encerramento: d(6) }),
  L(5, { objeto: 'Aquisição de gêneros alimentícios para a merenda escolar', modalidade_id: 8, modalidade: 'Dispensa de Licitação', orgao_nome: 'PREFEITURA MUNICIPAL DE SOBRAL', uf: 'CE', municipio: 'Sobral', valor_estimado: 95000, data_encerramento: d(3), link_origem: 'https://licitardigital.com.br/processo/123' }),
  L(6, { objeto: 'Licença de uso de software de gestão de recursos humanos e folha de pagamento, com implantação e suporte técnico', modalidade_id: 4, modalidade: 'Concorrência - Eletrônica', orgao_nome: 'CÂMARA MUNICIPAL DE RECIFE', uf: 'PE', municipio: 'Recife', valor_estimado: 780000, data_encerramento: d(20) }),
  L(7, { objeto: 'Execução de obra de pavimentação asfáltica em vias urbanas', modalidade_id: 4, modalidade: 'Concorrência - Eletrônica', orgao_nome: 'PREFEITURA MUNICIPAL DE GOIÂNIA', uf: 'GO', municipio: 'Goiânia', valor_estimado: 12500000, data_encerramento: d(25) }),
  L(8, { objeto: 'Aquisição de equipamentos de ar condicionado tipo split e serviços de instalação', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'INSTITUTO FEDERAL DA BAHIA', uf: 'BA', municipio: 'Salvador', esfera: 'Federal', valor_estimado: 610000, data_encerramento: d(1) }),
  L(9, { objeto: 'Serviços de manutenção de computadores, impressoras e rede lógica', modalidade_id: 7, modalidade: 'Pregão - Presencial', orgao_nome: 'PREFEITURA MUNICIPAL DE JOINVILLE', uf: 'SC', municipio: 'Joinville', valor_estimado: 230000, data_encerramento: d(11) }),
  L(10, { objeto: 'AVISO DE LICITAÇÃO - PREGÃO ELETRÔNICO Nº 90021/2026 — Aquisição de mobiliário escolar (carteiras e cadeiras)', modalidade_id: 6, modalidade: 'Pregão - Eletrônico', orgao_nome: 'MINISTÉRIO DA EDUCAÇÃO', esfera: 'Federal', valor_estimado: null, data_encerramento: null, fonte: 'dou', uf: 'DF', municipio: 'Brasília' }),
];

const CATALOGO = [
  ['material', 'PDM-1001', 'NOTEBOOK', 'EQUIPAMENTOS DE PROCESSAMENTO DE DADOS', 'EQUIPAMENTOS PARA PROCESSAMENTO AUTOMÁTICO DE DADOS'],
  ['material', 'PDM-1002', 'MICROCOMPUTADOR', 'EQUIPAMENTOS DE PROCESSAMENTO DE DADOS', 'EQUIPAMENTOS PARA PROCESSAMENTO AUTOMÁTICO DE DADOS'],
  ['material', 'PDM-1003', 'TONER IMPRESSORA', 'SUPRIMENTOS DE INFORMÁTICA', 'EQUIPAMENTOS PARA PROCESSAMENTO AUTOMÁTICO DE DADOS'],
  ['material', 'PDM-1004', 'PAPEL A4', 'PAPELARIA', 'MATERIAL DE ESCRITÓRIO'],
  ['material', 'PDM-1005', 'CONDICIONADOR AR', 'EQUIPAMENTOS DE REFRIGERAÇÃO', 'EQUIPAMENTOS DE REFRIGERAÇÃO E AR CONDICIONADO'],
  ['material', 'PDM-1006', 'CADEIRA ESCOLAR', 'MOBILIÁRIO ESCOLAR', 'MOBILIÁRIO'],
  ['servico', '1007', 'MANUTENÇÃO PREDIAL PREVENTIVA E CORRETIVA', 'SERVIÇOS DE MANUTENÇÃO DE EDIFICAÇÕES', 'MANUTENÇÃO'],
  ['servico', '1008', 'MANUTENÇÃO DE COMPUTADORES E IMPRESSORAS', 'SERVIÇOS DE MANUTENÇÃO DE EQUIPAMENTOS DE INFORMÁTICA', 'MANUTENÇÃO'],
  ['servico', '1009', 'LIMPEZA E CONSERVAÇÃO', 'SERVIÇOS DE LIMPEZA', 'SERVIÇOS DE APOIO'],
  ['servico', '1010', 'LICENCIAMENTO DE SOFTWARE', 'SERVIÇOS DE TECNOLOGIA DA INFORMAÇÃO', 'TIC'],
  ['servico', '1011', 'SUPORTE TÉCNICO DE SOFTWARE', 'SERVIÇOS DE TECNOLOGIA DA INFORMAÇÃO', 'TIC'],
];

(async () => {
  await db.migrate();
  if (process.argv.includes('--remover')) {
    await db.query("DELETE FROM licitacoes WHERE chave LIKE 'demo:%'");
    // Só apaga as categorias que são exatamente as de demonstração (mesmo tipo, código e nome),
    // para não levar junto itens reais do catálogo que tenham o mesmo código.
    for (const [tipo, codigo, nome] of CATALOGO) {
      await db.query('DELETE FROM catalogo WHERE tipo = $1 AND codigo = $2 AND nome = $3', [tipo, codigo, nome]);
    }
    console.log('Dados de demonstração removidos.');
  } else {
    const tag = plataformaTagger((await db.query('SELECT * FROM fontes')).rows);
    await upsertBatch(ITENS.map(tag));
    for (const c of CATALOGO) {
      await db.query('INSERT INTO catalogo (tipo, codigo, nome, classe, grupo) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', c);
    }
    await require('../src/aderencia').pontuar({ log: console.log });
    console.log(`${ITENS.length} licitações e ${CATALOGO.length} categorias de demonstração inseridas.`);
  }
  await db.pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
