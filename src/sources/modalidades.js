'use strict';
// Tabela de modalidades do PNCP (Lei 14.133/2021).
const MODALIDADES = {
  1: 'Leilão - Eletrônico',
  2: 'Diálogo Competitivo',
  3: 'Concurso',
  4: 'Concorrência - Eletrônica',
  5: 'Concorrência - Presencial',
  6: 'Pregão - Eletrônico',
  7: 'Pregão - Presencial',
  8: 'Dispensa de Licitação',
  9: 'Inexigibilidade',
  10: 'Manifestação de Interesse',
  11: 'Pré-qualificação',
  12: 'Credenciamento',
  13: 'Leilão - Presencial',
};
const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

// Código do PNCP a partir do nome da modalidade ("Dispensa", "Pregão - Eletrônico", "PREGAO ELETRONICO"...).
// Só nomes conhecidos; qualquer outro devolve null.
const chave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, '');
const POR_NOME = new Map(Object.entries(MODALIDADES).map(([id, nome]) => [chave(nome), Number(id)]));
for (const [nome, id] of [['Dispensa', 8], ['Dispensa Eletrônica', 8], ['Inexigibilidade de Licitação', 9],
  ['Pregão Eletrônico', 6], ['Pregão Presencial', 7], ['Concorrência Eletrônica', 4], ['Concorrência Presencial', 5],
  ['Leilão Eletrônico', 1], ['Leilão Presencial', 13]]) POR_NOME.set(chave(nome), id);
function modalidadePorNome(nome) {
  return POR_NOME.get(chave(nome)) || null;
}
module.exports = { MODALIDADES, UFS, modalidadePorNome };
