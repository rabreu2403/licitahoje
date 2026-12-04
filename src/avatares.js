'use strict';
// 20 avatares desenhados em SVG (originais): 7 homens, 7 mulheres, 6 super-heróis genéricos.
const PELE = { clara: '#f3d2b5', media: '#d9a47a', morena: '#a86c45', escura: '#6e4329' };

function rosto({ pele, olhos = 'normal' }) {
  const o = olhos === 'mascara' ? '' : '<circle cx="26" cy="31" r="1.6" fill="#2a1d16"/><circle cx="38" cy="31" r="1.6" fill="#2a1d16"/>';
  return `<ellipse cx="32" cy="30" rx="11.5" ry="13" fill="${pele}"/>${o}<path d="M28 37.5q4 2.6 8 0" stroke="#7a4030" stroke-width="1.4" fill="none" stroke-linecap="round"/>`;
}
const corpo = (roupa, pele, gola = '') => `<rect x="29" y="40" width="6" height="6" fill="${pele}"/><path d="M12 64c0-12 9-18 20-18s20 6 20 18z" fill="${roupa}"/>${gola}`;
const CABELO = {
  curto: (c) => `<path d="M20.5 28c0-9 5-14 11.5-14s11.5 5 11.5 14c-2-5-6-7-11.5-7S22.5 23 20.5 28z" fill="${c}"/>`,
  lado: (c) => `<path d="M20.5 29c-1-10 5-15.5 12-15.5 7 0 12 5 11 15-3-6-9-8-15-8-3 0-6 3-8 8.5z" fill="${c}"/>`,
  cacheado: (c) => `<g fill="${c}">${[[22, 21], [27, 16.5], [33, 15], [39, 17], [43, 22], [20.5, 27], [43.5, 28]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5"/>`).join('')}</g>`,
  calvo: (c) => `<path d="M20.5 30c0-3 .5-5 1.5-6M43.5 30c0-3-.5-5-1.5-6" stroke="${c}" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  longo: (c) => `<path d="M18 46c-2-14-1-32 14-32s16 18 14 32h-5c1-9 1-15-1-20-3 2-9 3-16 2-1 5-1 11 0 18z" fill="${c}"/>`,
  coque: (c) => `<circle cx="32" cy="11.5" r="5.5" fill="${c}"/><path d="M20.5 29c0-9 5-14.5 11.5-14.5S43.5 20 43.5 29c-2-5.5-6-7.5-11.5-7.5S22.5 23.5 20.5 29z" fill="${c}"/>`,
  black: (c) => `<ellipse cx="32" cy="22" rx="17" ry="13" fill="${c}"/>`,
  chanel: (c) => `<path d="M19 40c-1-15 3-26 13-26s14 11 13 26h-4c0-6 0-11-2-15-4 1-10 1-15-1-2 4-1 10-1 16z" fill="${c}"/>`,
  rabo: (c) => `<path d="M43 24c6 2 8 9 5 16-1-6-3-9-6-10z" fill="${c}"/><path d="M20.5 29c0-9 5-14.5 11.5-14.5S43.5 20 43.5 29c-2-5.5-6-7.5-11.5-7.5S22.5 23.5 20.5 29z" fill="${c}"/>`,
  heroi: (c) => `<path d="M20.5 27c0-9 4-13.5 11.5-13.5S43.5 18 43.5 27c-1-3-3-5-5-6l-2 3-2-4-3 4-2-4-3 4-2-3c-2 1-3 3-3.5 6z" fill="${c}"/>`,
};
const barba = (c) => `<path d="M21 31c0 9 5 13 11 13s11-4 11-13c-1 4-3 6-5 6-2-1-4-1-6-1s-4 0-6 1c-2 0-4-2-5-6z" fill="${c}"/>`;
const oculos = '<g stroke="#1d2b28" stroke-width="1.4" fill="none"><circle cx="26" cy="31" r="3.6"/><circle cx="38" cy="31" r="3.6"/><path d="M29.6 31h4.8"/></g>';
const gravata = '<path d="M32 47l-2.5 3 2.5 9 2.5-9z" fill="#c8f169"/><path d="M28 46l4 4 4-4" fill="#fff"/>';
const mascara = (c) => `<path d="M19.5 28c4-3 8-3 12.5-1 4.5-2 8.5-2 12.5 1-1 5-4 6-7 6-3 0-4-2-5.5-2s-2.5 2-5.5 2c-3 0-6-1-7-6z" fill="${c}"/><ellipse cx="26.5" cy="30.5" rx="2.2" ry="1.4" fill="#fff"/><ellipse cx="37.5" cy="30.5" rx="2.2" ry="1.4" fill="#fff"/>`;
const capa = (c) => `<path d="M10 64l6-20c4-2 9-3 16-3s12 1 16 3l6 20z" fill="${c}"/>`;
const EMBLEMA = {
  raio: '<path d="M33 49l-4 6h3l-2 6 5-7h-3l2-5z" fill="#ffd84a"/>',
  estrela: '<path d="M32 49l1.8 3.7 4 .5-3 2.8.8 4-3.6-2-3.6 2 .8-4-3-2.8 4-.5z" fill="#fff"/>',
  escudo: '<path d="M28 50h8v4c0 3-2 5-4 6-2-1-4-3-4-6z" fill="#c8f169"/>',
  chama: '<path d="M32 49c3 3 4 5 4 7a4 4 0 0 1-8 0c0-2 2-3 2-5 1 1 1 2 2 2 0-1 0-2 0-4z" fill="#ffb02e"/>',
  balanca: '<path d="M32 49v10M28 59h8M27 52h10M27 52l-2 4h4zM37 52l-2 4h4z" stroke="#fff" stroke-width="1.2" fill="none"/>',
  check: '<path d="M28 54.5l3 3 5.5-6" stroke="#c8f169" stroke-width="2" fill="none" stroke-linecap="round"/>',
};

function svg(a) {
  const pele = PELE[a.pele];
  let fundo = '', camadas = '';
  if (a.capa) fundo += capa(a.capa);
  if (a.cabelo === 'longo' || a.cabelo === 'chanel' || a.cabelo === 'black') fundo += CABELO[a.cabelo](a.corCabelo);
  camadas += corpo(a.roupa, pele, (a.gravata ? gravata : '') + (a.emblema ? EMBLEMA[a.emblema] : ''));
  camadas += rosto({ pele, olhos: a.mascara ? 'mascara' : 'normal' });
  if (a.barba) camadas += barba(a.corCabelo);
  if (!['longo', 'chanel', 'black'].includes(a.cabelo)) camadas += CABELO[a.cabelo](a.corCabelo);
  else if (a.cabelo === 'longo' || a.cabelo === 'chanel') camadas += `<path d="M20.5 28c0-8 5-13 11.5-13s11.5 5 11.5 13c-3-4-7-6-11.5-6s-8.5 2-11.5 6z" fill="${a.corCabelo}"/>`;
  if (a.mascara) camadas += mascara(a.mascara);
  if (a.oculos) camadas += oculos;
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs><clipPath id="c-${a.id}"><circle cx="32" cy="32" r="32"/></clipPath></defs><g clip-path="url(#c-${a.id})"><rect width="64" height="64" fill="${a.fundo}"/>${fundo}${camadas}</g></svg>`;
}

const AVATARES = [
  // Homens
  { id: 'h1', grupo: 'Homens', nome: 'Executivo', pele: 'clara', cabelo: 'lado', corCabelo: '#3b2a20', roupa: '#1f4e79', gravata: true, fundo: '#dbe7f0' },
  { id: 'h2', grupo: 'Homens', nome: 'Barbudo', pele: 'morena', cabelo: 'curto', corCabelo: '#24170f', barba: true, roupa: '#0e3b32', fundo: '#e3eed2' },
  { id: 'h3', grupo: 'Homens', nome: 'Professor', pele: 'escura', cabelo: 'calvo', corCabelo: '#1b120c', oculos: true, roupa: '#6b4f8a', fundo: '#ece3f3' },
  { id: 'h4', grupo: 'Homens', nome: 'Veterano', pele: 'clara', cabelo: 'curto', corCabelo: '#b9b9b9', barba: true, roupa: '#5a5a5a', gravata: true, fundo: '#ecebe6' },
  { id: 'h5', grupo: 'Homens', nome: 'Analista', pele: 'media', cabelo: 'cacheado', corCabelo: '#2b1b12', roupa: '#c2603a', fundo: '#f6e2d6' },
  { id: 'h6', grupo: 'Homens', nome: 'Ruivo', pele: 'clara', cabelo: 'curto', corCabelo: '#b5552b', barba: true, oculos: true, roupa: '#2f6f5e', fundo: '#d9efe8' },
  { id: 'h7', grupo: 'Homens', nome: 'Jovem', pele: 'escura', cabelo: 'curto', corCabelo: '#1b120c', roupa: '#e0a526', fundo: '#fbf0d2' },
  // Mulheres
  { id: 'm1', grupo: 'Mulheres', nome: 'Advogada', pele: 'clara', cabelo: 'longo', corCabelo: '#2a1a12', roupa: '#0e3b32', fundo: '#e3eed2' },
  { id: 'm2', grupo: 'Mulheres', nome: 'Analista', pele: 'media', cabelo: 'coque', corCabelo: '#3b2416', oculos: true, roupa: '#1f4e79', fundo: '#dbe7f0' },
  { id: 'm3', grupo: 'Mulheres', nome: 'Black power', pele: 'escura', cabelo: 'black', corCabelo: '#1b120c', roupa: '#c2603a', fundo: '#f6e2d6' },
  { id: 'm4', grupo: 'Mulheres', nome: 'Loira', pele: 'clara', cabelo: 'chanel', corCabelo: '#e2b85a', roupa: '#6b4f8a', fundo: '#ece3f3' },
  { id: 'm5', grupo: 'Mulheres', nome: 'Rabo de cavalo', pele: 'morena', cabelo: 'rabo', corCabelo: '#24170f', roupa: '#2f6f5e', fundo: '#d9efe8' },
  { id: 'm6', grupo: 'Mulheres', nome: 'Ruiva', pele: 'clara', cabelo: 'longo', corCabelo: '#b5552b', oculos: true, roupa: '#5a5a5a', fundo: '#ecebe6' },
  { id: 'm7', grupo: 'Mulheres', nome: 'Grisalha', pele: 'media', cabelo: 'chanel', corCabelo: '#c9c9c9', oculos: true, roupa: '#e0a526', fundo: '#fbf0d2' },
  // Super-heróis (originais)
  { id: 's1', grupo: 'Super-heróis', nome: 'Relâmpago', pele: 'clara', cabelo: 'heroi', corCabelo: '#2a1a12', mascara: '#c0262d', capa: '#7c1418', roupa: '#c0262d', emblema: 'raio', fundo: '#1d2b48' },
  { id: 's2', grupo: 'Super-heróis', nome: 'Estrela', pele: 'morena', cabelo: 'longo', corCabelo: '#1b120c', mascara: '#2457c5', capa: '#c0262d', roupa: '#2457c5', emblema: 'estrela', fundo: '#f2d6d6' },
  { id: 's3', grupo: 'Super-heróis', nome: 'Guardião', pele: 'escura', cabelo: 'calvo', corCabelo: '#1b120c', mascara: '#0e3b32', capa: '#0e3b32', roupa: '#174c41', emblema: 'escudo', fundo: '#c8f169' },
  { id: 's4', grupo: 'Super-heróis', nome: 'Chama', pele: 'clara', cabelo: 'rabo', corCabelo: '#b5552b', mascara: '#3a1f4f', capa: '#e07020', roupa: '#3a1f4f', emblema: 'chama', fundo: '#fde2c4' },
  { id: 's5', grupo: 'Super-heróis', nome: 'Justiça', pele: 'media', cabelo: 'heroi', corCabelo: '#24170f', mascara: '#111', capa: '#5a3d8a', roupa: '#222', emblema: 'balanca', fundo: '#ece3f3' },
  { id: 's6', grupo: 'Super-heróis', nome: 'Sentinela', pele: 'morena', cabelo: 'coque', corCabelo: '#24170f', mascara: '#0f6f6a', capa: '#e0a526', roupa: '#0f6f6a', emblema: 'check', fundo: '#d9efe8' },
];
for (const a of AVATARES) a.svg = svg(a);
module.exports = { AVATARES };
