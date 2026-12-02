// Recarrega a página enquanto houver algo em andamento (ex.: mapeamento de fonte via IA), marcado com data-recarregar.
(function () {
  // Volta de um formulário com #âncora (ex.: #mapeamento): abre o quadro recolhido para mostrar o resultado.
  var alvo = location.hash && document.getElementById(location.hash.slice(1));
  if (alvo && alvo.tagName === 'DETAILS') alvo.open = true;
  if (!document.querySelector('[data-recarregar]')) return;
  setTimeout(function () {
    if (document.querySelector('form :focus, textarea:focus, input:focus')) return;
    location.reload();
  }, 20000);
})();
