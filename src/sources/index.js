'use strict';
/**
 * Conectores disponíveis, por tipo. As fontes em si ficam na tabela `fontes` e são
 * cadastradas pela tela "Fontes" (administrador da plataforma).
 *
 * Cada conector exporta { tipo, nome, fetchAll } onde fetchAll({ fonte, daysBack, maxPages, log })
 * é um gerador assíncrono que produz lotes (arrays) de licitações normalizadas
 * (formato: veja pncp.js -> normalize). Para um novo TIPO de conector, crie o arquivo
 * nesta pasta, registre-o em CONECTORES e adicione o tipo no CHECK da tabela fontes (schema.sql).
 *
 * O tipo 'plataforma' não coleta nada: marca os registros do PNCP/Compras.gov.br cujo
 * link de origem pertence ao domínio da plataforma (ex.: licitardigital.com.br).
 */
const pncp = require('./pncp');
const comprasgov = require('./comprasgov');
const dou = require('./dou');
const web = require('./web');
const doe = require('./doe');
const api = require('./api');
const licitar = require('./licitar');
const caixa = require('./caixa');
const petronect = require('./petronect');
const sebrae = require('./sebrae');
const paradigma = require('./paradigma');

const CONECTORES = { pncp, comprasgov, dou, doe, web, api, licitar, caixa, petronect, sebrae, paradigma };

const TIPOS = {
  pncp: 'API do PNCP',
  comprasgov: 'API Compras.gov.br',
  plataforma: 'Plataforma (identificada pelo link de origem no PNCP)',
  dou: 'Diário Oficial da União (INLABS, seção 3)',
  doe: 'Diário Oficial do Estado ou da capital (adaptador por UF/cidade)',
  web: 'Página web ou feed RSS (ex.: diário estadual)',
  api: 'API JSON de plataforma (mapeada pela IA)',
  licitar: 'Portal de compras próprio feito na Licitar Digital (ex.: Cemig)',
  caixa: 'Licitações CAIXA (pelos avisos da Caixa no DOU; o portal barra robôs)',
  petronect: 'Petronect (portal de compras da Petrobras; feed público das oportunidades abertas)',
  sebrae: 'Canal do Fornecedor Sebrae (licitações em andamento de todos os Sebrae)',
  paradigma: 'Portal de compras WBC da Paradigma (ex.: Rede Empresas)',
};

module.exports = { CONECTORES, TIPOS };
