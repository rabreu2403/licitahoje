'use strict';
// Salvar o apelido sem recarregar a página: envia o formulário em segundo plano e troca o texto na hora.
// Sem JavaScript (ou se a chamada falhar), o formulário segue o caminho normal (salva e volta para a página).
(function () {
  if (window.__apelidoLigado) return;
  window.__apelidoLigado = true;
  document.addEventListener('submit', (ev) => {
    const form = ev.target.closest && ev.target.closest('.apelido-editar form');
    if (!form) return;
    ev.preventDefault();
    const linha = form.closest('.apelido-linha');
    const botao = form.querySelector('button');
    const dados = new URLSearchParams(new FormData(form));
    if (botao) { botao.disabled = true; botao.textContent = 'Salvando…'; }
    fetch(form.action, { method: 'POST', body: dados, credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (!ok || !d || !d.apelido) throw new Error((d && d.erro) || 'falhou');
        const span = linha.querySelector('.apelido');
        span.textContent = d.apelido;
        span.classList.remove('vazio');
        span.title = 'Apelido do edital (como a equipe se refere a ele)';
        const resumo = linha.querySelector('summary');
        if (resumo) resumo.textContent = '✎ editar apelido';
        linha.querySelector('details').open = false;
        span.classList.add('salvo');
        setTimeout(() => span.classList.remove('salvo'), 1500);
      })
      .catch(() => form.submit()) // caminho normal, com a mensagem de erro do servidor
      .finally(() => { if (botao) { botao.disabled = false; botao.textContent = 'Salvar apelido'; } });
  });
}());
