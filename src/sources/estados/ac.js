'use strict';
/**
 * Diário Oficial do Estado do Acre (https://diario.ac.gov.br).
 * A busca por data é um formulário (conferido em 02/12/2026): POST / com data=AAAA-MM-DD devolve uma tabela
 * "Data | Descrição | Tamanho" com links download.php?arquivo=<base64> (Caderno Principal ~30 MB e cadernos extras).
 * O link "Última edição" do topo aparece em toda página e é ignorado (só entram as linhas da tabela).
 */
const http = require('../http');
const { criarDiarioPdf, dataIso } = require('../diario-pdf');

const SITE = 'https://diario.ac.gov.br';

// HTML da busca -> [{ url, rotulo }] das linhas da tabela de resultados.
function linksDaBusca(html, site = SITE) {
  const out = [];
  const re = /<a[^>]+href=["']([^"']*download\.php\?arquivo=[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const rotulo = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (/ltima edi/i.test(rotulo)) continue;
    const url = m[1].startsWith('http') ? m[1] : `${site}/${m[1].replace(/^\/+/, '')}`;
    if (!out.some((o) => o.url === url)) out.push({ url, rotulo: rotulo || 'caderno' });
  }
  return out;
}

const ac = criarDiarioPdf({
  uf: 'AC',
  nome: 'Diário Oficial do Estado do Acre',
  site: SITE,
  async edicoes(dia, { cfg }) {
    const site = cfg.site || SITE;
    const html = await http.getText(`${site}/`, {
      method: 'POST',
      body: new URLSearchParams({ data: dataIso(dia) }).toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeoutMs: 60000,
    });
    return linksDaBusca(html, site);
  },
});

module.exports = { ...ac, linksDaBusca };
