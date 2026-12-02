// Formulários marcados com data-em-execucao: ao enviar, mostra um círculo girando ao lado do botão
// (só naquela linha) até a página voltar. Evita clique duplo enquanto a ação roda.
(function () {
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form.matches || !form.matches('form[data-em-execucao]')) return;
    var btn = form.querySelector('button');
    if (!btn) return;
    if (btn.classList.contains('rodando')) { e.preventDefault(); return; }
    btn.classList.add('rodando');
    btn.setAttribute('aria-busy', 'true');
    btn.title = 'Em execução…';
    // data-texto-rodando no botão: troca o texto enquanto roda (ex.: "Mapeamento Solicitado").
    var novo = btn.getAttribute('data-texto-rodando');
    if (novo) { btn.setAttribute('data-texto-original', btn.textContent); btn.textContent = novo; }
  });
  // Voltou pelo histórico (cache do navegador): tira o círculo.
  window.addEventListener('pageshow', function () {
    document.querySelectorAll('form[data-em-execucao] button.rodando').forEach(function (b) {
      b.classList.remove('rodando'); b.removeAttribute('aria-busy'); b.removeAttribute('title');
      var orig = b.getAttribute('data-texto-original');
      if (orig !== null) { b.textContent = orig; b.removeAttribute('data-texto-original'); }
    });
  });
})();
