'use strict';
// Gazeta Municipal de Cuiabá (https://gazetamunicipal.cuiaba.mt.gov.br): mesma plataforma do diário de AL,
// com a API em /api (conferido em 02/12/2026).
module.exports = require('../estados/al').criarEditionsApi({
  uf: 'MT',
  esfera: 'Municipal',
  municipio: 'Cuiabá',
  nome: 'Gazeta Municipal de Cuiabá',
  site: 'https://gazetamunicipal.cuiaba.mt.gov.br',
  base: '/api',
});
