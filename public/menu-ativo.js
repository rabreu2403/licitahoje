// No celular o menu principal rola na horizontal. Ao abrir uma página nova,
// rola só o menu (não a página) para que o item ativo fique à vista.
(function () {
  var menu = document.querySelector('.topo .menu');
  if (!menu || menu.scrollWidth <= menu.clientWidth) return;
  var ativo = menu.querySelector('a.on');
  if (!ativo) return;
  var esq = ativo.getBoundingClientRect().left - menu.getBoundingClientRect().left + menu.scrollLeft;
  var dir = esq + ativo.offsetWidth;
  if (esq >= menu.scrollLeft && dir <= menu.scrollLeft + menu.clientWidth) return;
  menu.scrollLeft = Math.max(0, esq - (menu.clientWidth - ativo.offsetWidth) / 2);
})();
