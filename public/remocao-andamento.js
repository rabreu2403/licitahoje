// Remoção das duplicatas de Diário Oficial (Plataforma > Fontes): atualiza o andamento a cada 1 segundo
// sem recarregar a página. Ao terminar, recarrega uma vez para mostrar o resultado final.
(function () {
  var caixa = document.querySelector('[data-remocao-andamento]');
  if (!caixa) return;
  var texto = caixa.querySelector('[data-remocao-texto]');
  var n = function (v) { return Number(v || 0).toLocaleString('pt-BR'); };
  var falhas = 0;
  function consultar() {
    fetch('/plataforma/diarios/remocao.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (s) {
        falhas = 0;
        if (!s.rodando) { location.reload(); return; }
        texto.textContent = s.total ? n(s.feitas) + ' de ' + n(s.total) + ' conferidas · ' + n(s.removidas) + ' removida(s)' : 'fazendo o backup do banco';
        setTimeout(consultar, 1000);
      })
      .catch(function () { falhas++; setTimeout(consultar, falhas > 5 ? 5000 : 1000); });
  }
  setTimeout(consultar, 1000);
})();
