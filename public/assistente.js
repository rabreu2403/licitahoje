// Assistente do perfil: envia mensagens sem recarregar a página e aceita/recusa sugestões na hora.
(function () {
  const caixa = document.getElementById('ass-msgs');
  const form = document.getElementById('ass-form');
  if (!caixa || !form) return;
  const csrf = form.querySelector('input[name=_csrf]').value;
  const campo = form.querySelector('textarea');
  const botao = form.querySelector('button');
  const rolar = () => { caixa.scrollTop = caixa.scrollHeight; };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const adicionar = (html) => { caixa.insertAdjacentHTML('beforeend', html); rolar(); };

  async function post(url, dados) {
    const corpo = new URLSearchParams({ _csrf: csrf, ...dados });
    const r = await fetch(url, { method: 'POST', body: corpo, headers: { 'x-requested-with': 'fetch', 'x-csrf-token': csrf } });
    if (!r.ok && r.headers.get('content-type')?.indexOf('json') < 0) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function enviar(texto) {
    botao.disabled = true; campo.disabled = true;
    if (texto) adicionar(`<div class="ass-msg eu"><div class="balao">${esc(texto)}</div></div>`);
    adicionar('<div class="ass-msg ia digitando"><div class="balao"><span></span><span></span><span></span> <small class="muted">consultando o perfil e pensando…</small></div></div>');
    try {
      const r = await post(form.action, { texto });
      caixa.querySelector('.digitando')?.remove();
      if (r.html) adicionar(r.html);
      if (!r.ok) adicionar(`<div class="flash erro">${esc(r.erro || 'Erro ao falar com o assistente.')}</div>`);
      if (r.novas) atualizarContagem(r.novas);
    } catch (e) {
      caixa.querySelector('.digitando')?.remove();
      adicionar('<div class="flash erro">Sem conexão com o servidor. Sua mensagem ficou guardada; tente enviar de novo.</div>');
    } finally {
      botao.disabled = false; campo.disabled = false; campo.focus();
    }
  }

  function atualizarContagem(delta) {
    const q = document.getElementById('ass-qtd');
    if (q) q.textContent = Math.max(0, Number(q.textContent) + delta);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = campo.value.trim();
    if (!texto || botao.disabled) return;
    campo.value = '';
    enviar(texto);
  });
  campo.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });

  // Aceitar / Recusar (nos balões e na lista ao lado).
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    const m = /\/empresa\/assistente\/sugestoes\/(\d+)\/(aceitar|recusar)$/.exec(f.action || '');
    if (!m) return;
    e.preventDefault();
    f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    document.querySelectorAll(`[data-sugestao="${m[1]}"] button`).forEach((b) => { b.disabled = true; });
    try {
      const r = await post(f.action, {});
      document.querySelectorAll(`[data-sugestao="${m[1]}"]`).forEach((el) => {
        if (r.html) el.outerHTML = r.html;
      });
      if (r.ok) atualizarContagem(-1);
      const aviso = document.createElement('div');
      aviso.className = `flash ${r.ok ? 'ok' : 'erro'}`;
      aviso.textContent = r.mensagem;
      caixa.appendChild(aviso); rolar();
      setTimeout(() => aviso.remove(), 8000);
    } catch {
      f.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  });

  rolar();
  // Conversa nova (ou mensagem sem resposta): pede a resposta do assistente assim que a página abre.
  if (caixa.dataset.aguardando) enviar('');
})();
