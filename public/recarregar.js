// Recarrega a página enquanto houver algo em andamento (ex.: mapeamento de fonte via IA), marcado com data-recarregar.
(function () {
  if (!document.querySelector('[data-recarregar]')) return;
  setTimeout(function () {
    if (document.querySelector('form :focus, textarea:focus, input:focus')) return;
    location.reload();
  }, 20000);
})();
