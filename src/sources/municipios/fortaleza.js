'use strict';
/**
 * Diário Oficial do Município de Fortaleza (https://diariooficial.fortaleza.ce.gov.br). Conferido em 02/12/2026:
 *   POST /api/search  JSON { ano, mes, nrDom:'', conteudo:'', captcha:'', page, pageSize }
 *     -> { list: { entries: [{ entry: { id, name: 'DDMMAAAA - NNNNN.pdf', nrDiarioOficial, dataPublicacao } }] } }
 *   PDF: /api/nodes/<id>/content?name=<name>
 * O site fica atrás de uma proteção anti-robô (F5) e pode pedir captcha em horários de muito acesso; quando
 * isso acontece a coleta falha e a fonte aparece no aviso de fonte com problema.
 */
const http = require('../http');
const { criarDiarioPdf } = require('../diario-pdf');

const SITE = 'https://diariooficial.fortaleza.ce.gov.br';
const pad = (n) => String(n).padStart(2, '0');

function edicoesDaBusca(r) {
  const entradas = (r && r.list && r.list.entries) || [];
  return entradas.map((e) => e.entry || e).filter((e) => e && e.id && e.isFile !== false).map((e) => ({
    id: e.id,
    nome: e.name,
    numero: e.nrDiarioOficial,
    data: String(e.dataPublicacao || '').slice(0, 10),
  }));
}

const fortaleza = criarDiarioPdf({
  uf: 'CE',
  esfera: 'Municipal',
  municipio: 'Fortaleza',
  nome: 'Diário Oficial do Município de Fortaleza',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const d = `${dia.getFullYear()}-${pad(dia.getMonth() + 1)}-${pad(dia.getDate())}`;
    const txt = await http.getText(`${site}/api/search`, {
      method: 'POST',
      accept: 'application/json',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ano: String(dia.getFullYear()), mes: String(dia.getMonth() + 1), nrDom: '', conteudo: '', captcha: '', page: 1, pageSize: 50 }),
      timeoutMs: 60000,
    });
    let r;
    try { r = JSON.parse(txt); } catch { throw new Error('a busca do DOM de Fortaleza não devolveu JSON (proteção anti-robô?)'); }
    if (r && r.requiresCaptcha) throw new Error('o DOM de Fortaleza pediu captcha');
    return edicoesDaBusca(r).filter((e) => e.data === d).map((e) => ({
      url: `${site}/api/nodes/${e.id}/content?name=${encodeURIComponent(e.nome || 'diario.pdf')}`,
      rotulo: `nº ${e.numero || '?'}`,
    }));
  },
});

module.exports = { ...fortaleza, edicoesDaBusca };
