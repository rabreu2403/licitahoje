'use strict';
/**
 * Diários Oficiais de capitais pelo Querido Diário (Open Knowledge Brasil, https://queridodiario.ok.org.br).
 *
 * O Querido Diário baixa os diários municipais todo dia e publica o texto já extraído do PDF:
 *   GET https://api.queridodiario.org.br/gazettes?territory_ids=<IBGE>&published_since=AAAA-MM-DD
 *       &published_until=AAAA-MM-DD&size=100&sort_by=ascending_date
 *   -> { total_gazettes, gazettes: [{ date, edition, is_extra_edition, url (PDF), txt_url (texto) }] }
 * Cada edição pode vir em mais de um arquivo (cadernos/suplementos). O texto de cada arquivo passa pelo
 * separador de avisos (../diario-texto.js). Conferido em 02/12/2026: em dia (até 1 dia de atraso) para
 * Boa Vista, Palmas, Maceió, Rio de Janeiro, Curitiba, Florianópolis, Campo Grande e Goiânia.
 */
const { getJson, getText, ymd, sleep } = require('../http');
const { separarAvisos } = require('../diario-texto');

const API = 'https://api.queridodiario.org.br';

// Capitais cobertas pelo Querido Diário. chave (config.diario) -> dados.
const CAPITAIS = {
  'RR-BOA-VISTA': { uf: 'RR', municipio: 'Boa Vista', ibge: '1400100' },
  'TO-PALMAS': { uf: 'TO', municipio: 'Palmas', ibge: '1721000' },
  'AL-MACEIO': { uf: 'AL', municipio: 'Maceió', ibge: '2704302' },
  'RJ-RIO-DE-JANEIRO': { uf: 'RJ', municipio: 'Rio de Janeiro', ibge: '3304557' },
  'PR-CURITIBA': { uf: 'PR', municipio: 'Curitiba', ibge: '4106902' },
  'SC-FLORIANOPOLIS': { uf: 'SC', municipio: 'Florianópolis', ibge: '4205407' },
  'MS-CAMPO-GRANDE': { uf: 'MS', municipio: 'Campo Grande', ibge: '5002704' },
  'GO-GOIANIA': { uf: 'GO', municipio: 'Goiânia', ibge: '5208707' },
};

function criar(chave, { uf, municipio, ibge }) {
  async function* publicacoes({ de, ate, cfg = {}, log = () => {} }) {
    const api = cfg.api || API;
    const qs = `territory_ids=${cfg.ibge || ibge}&published_since=${ymd(de, '-')}&published_until=${ymd(ate, '-')}&size=100&sort_by=ascending_date`;
    const r = (await getJson(`${api}/gazettes?${qs}`, { timeoutMs: 60000 })) || {};
    const edicoes = Array.isArray(r.gazettes) ? r.gazettes : [];
    if (!edicoes.length) { log(`  nenhuma edição de ${ymd(de, '-')} a ${ymd(ate, '-')} no Querido Diário`); return; }
    let lidos = 0;
    let falhas = 0;
    for (const g of edicoes) {
      if (!g.txt_url) continue;
      let texto;
      try {
        texto = await getText(g.txt_url, { timeoutMs: 120000, retries: 2 });
      } catch (e) {
        falhas++;
        log(`  ${g.date} (edição ${g.edition || '?'}): falhou (${e.message})`);
        continue;
      }
      lidos++;
      const avisos = separarAvisos(texto, { base: `${ibge}|${g.date}` }).map((a) => ({
        id: a.id,
        title: a.titulo,
        excerpt: a.texto,
        date: `${g.date}T12:00:00-03:00`,
        orgao: a.orgao,
        link: g.url,
      }));
      log(`  ${g.date} (edição ${g.edition || '?'}${g.is_extra_edition ? ', extra' : ''}): ${avisos.length} avisos`);
      if (avisos.length) yield avisos;
      await sleep(300);
    }
    if (falhas && !lidos) throw new Error(`nenhum texto do Querido Diário pôde ser baixado (${falhas} arquivo(s) com falha)`);
  }
  return {
    uf,
    municipio,
    esfera: 'Municipal',
    nome: `Diário Oficial de ${municipio}`,
    site: `https://queridodiario.ok.org.br/pesquisa?territory_id=${ibge}`,
    ibge,
    publicacoes,
    link: (it) => it.link || null,
    orgaos: (it) => ({ orgao: it.orgao || `Prefeitura de ${municipio}`, unidade: null }),
  };
}

const ADAPTADORES = Object.fromEntries(Object.entries(CAPITAIS).map(([k, v]) => [k, criar(k, v)]));

module.exports = { API, CAPITAIS, ADAPTADORES, criar };
