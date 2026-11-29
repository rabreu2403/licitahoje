'use strict';
// Perfil → Palavras excluídas: o ✕ remove a palavra na hora, sem esperar o recálculo das notas.
(function () {
  const caixa = document.getElementById('chips-excluidas');
  if (!caixa || !window.fetch) return;
  const secao = caixa.closest('section');
  const aviso = secao.querySelector('.excluidas-aviso');
  const vazio = secao.querySelector('.excluidas-vazio');

  function avisar(tipo, msg) {
    aviso.className = 'excluidas-aviso flash ' + tipo;
    aviso.textContent = msg;
    aviso.hidden = false;
  }

  caixa.addEventListener('submit', async (e) => {
    const form = e.target.closest('form.chip.excluida');
    if (!form) return;
    e.preventDefault();
    form.hidden = true; // some na hora
    vazio.hidden = !!caixa.querySelector('form.chip.excluida:not([hidden])');
    try {
      const r = await fetch(form.action, {
        method: 'POST',
        headers: { 'X-Requested-With': 'fetch', Accept: 'application/json' },
        body: new URLSearchParams(new FormData(form)),
        credentials: 'same-origin',
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.mensagem || 'Não foi possível remover a palavra. Tente de novo.');
      form.remove();
      // Marcações "sem relevância" desfeitas junto com a palavra saem da tabela de editais marcados.
      for (const id of j.editais || []) {
        const tr = document.querySelector('#marcados tr[data-licitacao="' + id + '"]');
        if (tr) tr.remove();
      }
      avisar('ok', j.mensagem);
    } catch (err) {
      form.hidden = false;
      vazio.hidden = true;
      avisar('erro', err.message);
    }
  });
})();
