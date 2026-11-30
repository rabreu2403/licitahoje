'use strict';
// Detalhe da licitação → "Acompanhar pelo CNPJ": com mais de um CNPJ o seletor começa em "Escolher CNPJ"
// e o botão "Acompanhar" só é liberado depois que um CNPJ for escolhido.
(function () {
  document.querySelectorAll('select[data-escolher-cnpj]').forEach((sel) => {
    const botao = sel.form && sel.form.querySelector('button');
    if (!botao) return;
    const atualizar = () => { botao.disabled = !sel.value; };
    sel.addEventListener('change', atualizar);
    atualizar();
  });
})();
