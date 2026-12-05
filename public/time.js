(function () {
  function abrir() { var id = location.hash.slice(1); var el = id && document.getElementById(id); if (el && el.tagName === 'DETAILS') { el.open = true; } }
  abrir(); window.addEventListener('hashchange', abrir);
  document.querySelectorAll('.time-grade > details.ag').forEach(function (d) {
    d.addEventListener('toggle', function () { if (d.open) { history.replaceState(null, '', '#' + d.id); document.querySelectorAll('.time-grade > details.ag[open]').forEach(function (o) { if (o !== d) o.open = false; }); } });
  });
})();

// Chat com cada agente: carrega a conversa quando o cartão abre.
(function () {
  function bolha(caixa, papel, texto) {
    var d = document.createElement('div');
    d.className = 'ag-msg ' + papel;
    d.textContent = texto;
    caixa.appendChild(d);
    caixa.scrollTop = caixa.scrollHeight;
    return d;
  }
  function preparar(chat) {
    if (chat.dataset.pronto) return;
    chat.dataset.pronto = '1';
    var caixa = chat.querySelector('.ag-chat-msgs');
    var limpar = chat.querySelector('.ag-chat-limpar');
    var form = chat.querySelector('.ag-chat-form');
    fetch(chat.dataset.url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        (j.mensagens || []).forEach(function (m) { bolha(caixa, m.papel, m.texto); });
        if (!(j.mensagens || []).length) bolha(caixa, 'agente vazio', 'Oi! Pergunte o que quiser sobre o meu trabalho.');
        else limpar.hidden = false;
      }).catch(function () {});
    if (limpar) limpar.addEventListener('click', function () {
      var corpo = new URLSearchParams({ _csrf: chat.dataset.csrf });
      fetch(chat.dataset.url + '/limpar', { method: 'POST', body: corpo, credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function () { caixa.innerHTML = ''; limpar.hidden = true; bolha(caixa, 'agente vazio', 'Conversa limpa.'); });
    });
    if (!form) return;
    var campo = form.querySelector('textarea');
    campo.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var texto = campo.value.trim();
      if (!texto) return;
      var botao = form.querySelector('button');
      botao.disabled = true; campo.value = '';
      var vazio = caixa.querySelector('.vazio'); if (vazio) vazio.remove();
      bolha(caixa, 'pessoa', texto);
      var espera = bolha(caixa, 'agente esperando', chat.dataset.nome + ' está escrevendo…');
      var corpo = new URLSearchParams({ _csrf: chat.dataset.csrf, texto: texto });
      fetch(chat.dataset.url, { method: 'POST', body: corpo, credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          espera.remove();
          if (j.ok) { bolha(caixa, 'agente', j.resposta); limpar.hidden = false; } else bolha(caixa, 'erro', j.erro || 'Não consegui responder agora.');
        })
        .catch(function () { espera.remove(); bolha(caixa, 'erro', 'Sem conexão. Tente de novo.'); })
        .finally(function () { botao.disabled = false; campo.focus(); });
    });
  }
  document.querySelectorAll('.time-grade > details.ag').forEach(function (d) {
    var chat = d.querySelector('.ag-chat');
    if (!chat) return;
    if (d.open) preparar(chat);
    d.addEventListener('toggle', function () { if (d.open) preparar(chat); });
  });
})();
