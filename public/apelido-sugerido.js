'use strict';
// Detalhe da licitação → "Acompanhar": o campo "Apelido curto" já vem com uma sugestão simples (sigla do órgão + assunto).
// Aqui pedimos à IA como o órgão é conhecido no mercado (ex.: ANCINE, ICMBio) e trocamos a sugestão,
// mas só se a pessoa ainda não mexeu no campo.
(function () {
  document.querySelectorAll('input[data-sugerir]').forEach((campo) => {
    const inicial = campo.value;
    let mexeu = false;
    campo.addEventListener('input', () => { mexeu = true; });
    campo.classList.add('sugerindo');
    fetch(campo.dataset.sugerir, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && d.apelido && !mexeu && campo.value === inicial) {
          campo.value = d.apelido;
          if (d.origem === 'ia') campo.title = 'Sugestão da IA a partir de como o órgão é conhecido no mercado. Troque se quiser.';
        }
      })
      .catch(() => {})
      .finally(() => campo.classList.remove('sugerindo'));
  });
})();
