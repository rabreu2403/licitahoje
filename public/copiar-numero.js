'use strict';
// Fontes sem página própria por edital (ex.: Petronect): o link abre a lista do portal e copia o número,
// para o usuário colar no campo de busca de lá.
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[data-copiar]');
  if (!a) return;
  const numero = a.getAttribute('data-copiar');
  const aviso = document.getElementById('aviso-copiar');
  const avisar = (ok) => {
    if (aviso) aviso.innerHTML = ok
      ? `<small><span class="tag ok">Número ${numero} copiado</span> Na lista da Petronect, cole no campo "Buscar por" (Ctrl+V).</small>`
      : `<small>Na lista da Petronect, digite <strong>${numero}</strong> no campo "Buscar por".</small>`;
  };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(numero).then(() => avisar(true), () => avisar(false));
    else avisar(false);
  } catch { avisar(false); }
});
