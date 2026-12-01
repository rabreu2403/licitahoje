'use strict';
// Catálogo Inteligente: "marcar todos" nos sugeridos e atualização automática enquanto a IA monta o catálogo.
document.querySelectorAll('[data-marcar-todos]').forEach((cb) => {
  cb.addEventListener('change', () => {
    const form = cb.closest('form');
    form.querySelectorAll('input[name="item"]').forEach((x) => { x.checked = cb.checked; });
  });
});
if (document.querySelector('[data-gerando]')) setTimeout(() => window.location.reload(), 8000);
