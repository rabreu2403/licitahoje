'use strict';
// Análise Inicial → "Vai para": botão para incluir mais de uma pessoa nova (nome + e-mail).
(function () {
  document.querySelectorAll('[data-novos]').forEach((box) => {
    const mais = box.querySelector('[data-mais-pessoa]');
    const modelo = box.querySelector('[data-novo]');
    if (!mais || !modelo) return;
    mais.hidden = false;
    mais.addEventListener('click', () => {
      const linha = modelo.cloneNode(true);
      linha.querySelectorAll('input').forEach((i) => { i.value = ''; });
      box.insertBefore(linha, mais);
      linha.querySelector('input').focus();
    });
  });
})();
