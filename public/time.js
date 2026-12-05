(function () {
  function abrir() { var id = location.hash.slice(1); var el = id && document.getElementById(id); if (el && el.tagName === 'DETAILS') { el.open = true; } }
  abrir(); window.addEventListener('hashchange', abrir);
  document.querySelectorAll('.time-grade > details.ag').forEach(function (d) {
    d.addEventListener('toggle', function () { if (d.open) { history.replaceState(null, '', '#' + d.id); document.querySelectorAll('.time-grade > details.ag[open]').forEach(function (o) { if (o !== d) o.open = false; }); } });
  });
})();
