// Resumo para WhatsApp: copia o texto (com as edições do usuário) e mantém o link do WhatsApp atualizado.
(function () {
  const campo = document.getElementById('resumo-wpp');
  if (!campo) return;
  const botao = document.getElementById('copiar-resumo-wpp');
  const link = document.getElementById('abrir-wpp');
  const aviso = document.getElementById('aviso-resumo-wpp');
  const avisar = (ok) => { aviso.textContent = ok ? 'Texto copiado. É só colar no WhatsApp.' : 'Não deu para copiar; selecione o texto e copie.'; };
  campo.addEventListener('input', () => { link.href = `https://wa.me/?text=${encodeURIComponent(campo.value)}`; });
  botao.addEventListener('click', () => {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(campo.value).then(() => avisar(true), () => { campo.select(); avisar(document.execCommand('copy')); });
    else { campo.select(); avisar(document.execCommand('copy')); }
  });
}());
