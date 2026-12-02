'use strict';
/**
 * Molde para diários na plataforma IONews (Autopage), usada por vários estados (PR desde 2026, ES...).
 * API pública do portal (conferida no DIOE-PR em 02/12/2026):
 *   GET <site>/apifront/portal/edicoes/edicoes_from_data/AAAA-MM-DD.json
 *   -> { erro, itens: [{ id, numero, suplemento, tipo_edicao_id, tipo_edicao_nome, paginas }] }  (erro=true: sem edição)
 *   GET <site>/portal/edicoes/download/<id>  -> PDF da edição
 * Por padrão lê só os cadernos do Executivo (tipo_edicao_nome com "Executivo"); se o dia não tiver nenhum
 * com esse nome, lê todos. config.cadernos (lista de trechos de nome) troca o filtro.
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');
const { sem } = require('../text');

function criarIonews({ uf, nome, site, esfera, municipio, cadernos = ['executivo'] }) {
  return criarDiarioPdf({
    uf,
    nome,
    site,
    esfera,
    municipio,
    async edicoes(dia, { cfg }) {
      const base = (cfg.site || site).replace(/\/+$/, '');
      const r = await http.getJson(`${base}/apifront/portal/edicoes/edicoes_from_data/${dataIso(dia)}.json?subtheme=false`, { timeoutMs: 60000 });
      const itens = (r && !r.erro && Array.isArray(r.itens)) ? r.itens : [];
      const filtro = (cfg.cadernos || cadernos).map(sem);
      const escolhidos = itens.filter((e) => filtro.some((f) => sem(e.tipo_edicao_nome).includes(f)));
      return (escolhidos.length ? escolhidos : itens).map((e) => ({
        url: `${base}/portal/edicoes/download/${e.id}`,
        link: `${base}/portal/visualizacoes/pdf/${e.id}/#e:${e.id}`,
        rotulo: `${String(e.tipo_edicao_nome || 'edição').normalize('NFC')} nº ${e.numero || '?'}${e.suplemento ? ' (suplemento)' : ''}`,
      }));
    },
  });
}

module.exports = { criarIonews };
