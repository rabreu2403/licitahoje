'use strict';
// Perfil → botão "Histórico de modificação": abre o histórico da caixa numa janela, sem sair da página.
(function () {
  if (!window.fetch || !window.HTMLDialogElement) return;
  const dlg = document.createElement('dialog');
  dlg.className = 'dlg-historico';
  dlg.innerHTML = '<button type="button" class="fechar" aria-label="Fechar">✕</button><div class="conteudo"></div>';
  document.body.appendChild(dlg);
  const conteudo = dlg.querySelector('.conteudo');
  dlg.querySelector('.fechar').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('a[data-historico]');
    if (!a) return;
    e.preventDefault();
    conteudo.innerHTML = '<p class="muted">Carregando…</p>';
    dlg.showModal();
    try {
      const r = await fetch(a.href + '?parcial=1', { credentials: 'same-origin' });
      if (!r.ok) throw new Error();
      conteudo.innerHTML = await r.text();
    } catch (err) {
      conteudo.innerHTML = '<p class="perigo">Não foi possível carregar o histórico. Tente de novo.</p>';
    }
  });
})();
