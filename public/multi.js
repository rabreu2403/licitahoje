// Listas suspensas com seleção múltipla: atualiza o resumo, "Limpar" e fecha ao clicar fora.
(function () {
  function resumo(d) {
    const nomes = [...d.querySelectorAll('input:checked')].map((i) => i.dataset.t);
    d.querySelector('.resumo').textContent = nomes.length ? (nomes.length <= 2 ? nomes.join(', ') : nomes.length + ' selecionadas') : (d.dataset.vazio || 'Todas');
  }
  document.querySelectorAll('details.multi').forEach((d) => {
    d.addEventListener('change', () => resumo(d));
    // Se a lista em colunas passar da borda direita da tela, abre alinhada à direita do campo.
    d.addEventListener('toggle', () => {
      const op = d.querySelector('.opcoes');
      if (!d.open || !op) return;
      op.classList.remove('a-direita');
      if (op.getBoundingClientRect().right > document.documentElement.clientWidth - 8) op.classList.add('a-direita');
    });
    const b = d.querySelector('.limpar');
    if (b) b.addEventListener('click', () => { d.querySelectorAll('input:checked').forEach((i) => { i.checked = false; }); resumo(d); });
  });
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.multi[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
  });
})();
