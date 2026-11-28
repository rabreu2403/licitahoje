// Central de ajuda: colar prints (Ctrl+V), escolher/arrastar arquivos com miniaturas, e fechar o menu flutuante ao clicar fora.
(function () {
  document.addEventListener('click', (e) => {
    const m = document.querySelector('details.ajuda-flutuante[open]');
    if (m && !m.contains(e.target)) m.open = false;
  });

  document.querySelectorAll('form.ajuda-form').forEach((form) => {
    const campo = form.querySelector('.anexos-campo');
    const input = form.querySelector('input[type=file][name=anexos]');
    const area = form.querySelector('textarea.colar');
    const minis = form.querySelector('.miniaturas');
    if (!campo || !input) return;
    const max = Number(campo.dataset.max) || 6;
    const maxBytes = (Number(campo.dataset.maxMb) || 8) * 1024 * 1024;
    let arquivos = [];

    function sincronizar() {
      const dt = new DataTransfer();
      arquivos.forEach((f) => dt.items.add(f));
      input.files = dt.files;
      minis.innerHTML = '';
      arquivos.forEach((f, i) => {
        const d = document.createElement('div');
        d.className = 'mini';
        if (f.type.startsWith('image/')) {
          const img = document.createElement('img');
          // data: (não blob:) porque a política de segurança da página só permite imagens 'self' e data:.
          const r = new FileReader();
          r.onload = () => { img.src = r.result; };
          r.readAsDataURL(f);
          img.alt = f.name;
          d.appendChild(img);
        } else {
          d.textContent = '📎 ' + f.name;
        }
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = '×';
        b.title = 'Remover';
        b.addEventListener('click', () => { arquivos.splice(i, 1); sincronizar(); });
        d.appendChild(b);
        minis.appendChild(d);
      });
    }
    function adicionar(lista) {
      for (const f0 of lista) {
        if (arquivos.length >= max) { alertar(`No máximo ${max} arquivos.`); break; }
        if (f0.size > maxBytes) { alertar(`"${f0.name}" é maior que o limite.`); continue; }
        let f = f0;
        if (!f.name || f.name === 'image.png') {
          const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
          f = new File([f], `print-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}-${arquivos.length + 1}.${ext}`, { type: f.type });
        }
        arquivos.push(f);
      }
      sincronizar();
    }
    function alertar(msg) {
      let p = campo.querySelector('.aviso-anexo');
      if (!p) { p = document.createElement('p'); p.className = 'aviso-anexo muted'; campo.appendChild(p); }
      p.textContent = msg;
    }

    input.addEventListener('change', () => { const novos = [...input.files]; adicionar(novos); });
    form.addEventListener('paste', (e) => {
      const itens = [...(e.clipboardData ? e.clipboardData.items : [])].filter((i) => i.kind === 'file');
      if (!itens.length) return;
      e.preventDefault();
      adicionar(itens.map((i) => i.getAsFile()).filter(Boolean));
    });
    if (area) {
      area.addEventListener('dragover', (e) => { e.preventDefault(); area.classList.add('arrastando'); });
      area.addEventListener('dragleave', () => area.classList.remove('arrastando'));
      area.addEventListener('drop', (e) => {
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault(); area.classList.remove('arrastando');
        adicionar([...e.dataTransfer.files]);
      });
    }
    form.addEventListener('submit', () => { const b = form.querySelector('button.btn'); if (b) { b.disabled = true; b.textContent = 'Enviando…'; } });
  });
})();
