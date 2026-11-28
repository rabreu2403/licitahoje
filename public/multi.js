// Listas suspensas com seleção múltipla: atualiza o resumo, "Limpar" e fecha ao clicar fora.
(function () {
  function resumo(d) {
    const nomes = [...d.querySelectorAll('input:checked')].map((i) => i.dataset.t);
    d.querySelector('.resumo').textContent = nomes.length ? (nomes.length <= 2 ? nomes.join(', ') : nomes.length + ' selecionadas') : (d.dataset.vazio || 'Todas');
  }
  document.querySelectorAll('details.multi').forEach((d) => {
    d.addEventListener('change', () => resumo(d));
    const b = d.querySelector('.limpar');
    if (b) b.addEventListener('click', () => { d.querySelectorAll('input:checked').forEach((i) => { i.checked = false; }); resumo(d); });
  });
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.multi[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
  });
})();
