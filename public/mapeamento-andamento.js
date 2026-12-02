// Mapeamento via IA (Plataforma > Fontes, quadro "Editais dos Diários Oficiais fora das fontes mapeadas"):
// enquanto alguma plataforma está sendo mapeada, mostra o círculo girando na linha dela e consulta o andamento
// a cada 1,5 s sem recarregar a página. Quando vira "mapeada" ou "Falha no Mapeamento via AI", recarrega uma vez.
(function () {
  var linhas = document.querySelectorAll('[data-mapeando]');
  if (!linhas.length) return;
  var ROTULO = { solicitado: 'Mapeamento Solicitado', mapeando: 'Mapeamento Solicitado \u00b7 IA mapeando\u2026' };
  var falhas = 0;
  function terminar() {
    if (document.querySelector('form :focus, textarea:focus, input:focus')) { setTimeout(terminar, 2000); return; }
    location.hash = 'mapeamento';
    location.reload();
  }
  function consultar() {
    fetch('/plataforma/mapeamento.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (todos) {
        falhas = 0;
        var acabou = false;
        linhas.forEach(function (el) {
          var m = todos[el.getAttribute('data-mapeando')];
          if (!m || !ROTULO[m.status]) { acabou = true; return; }
          var st = el.querySelector('[data-mapeamento-status]');
          var ps = el.querySelector('[data-mapeamento-passo]');
          if (st) st.textContent = ROTULO[m.status];
          if (ps && m.texto) ps.textContent = m.texto;
        });
        if (acabou) terminar(); else setTimeout(consultar, 1500);
      })
      .catch(function () { falhas++; setTimeout(consultar, falhas > 5 ? 5000 : 1500); });
  }
  setTimeout(consultar, 1500);
})();
