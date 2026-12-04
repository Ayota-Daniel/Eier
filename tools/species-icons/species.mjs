// Définition des 25 espèces : têtes de profil (bec à droite), viewBox 0 0 64 64.
// Chaque espèce = liste de calques ; les packs décident comment les peindre.
//
// role :
//   base   silhouette (sert aussi de masque aux tons et marques)
//   tube   cou dessiné comme un trait épais (w), fait partie de la silhouette
//   tone   zone de plumage (découpée par la silhouette)
//   mark   motif clair/foncé (découpé par la silhouette sauf clip:false)
//   line   trait décoratif (stroke)
//   accent caroncules, crête, masque : la signature de l'espèce
//   beak   bec
//   iris   anneau autour de la pupille
//   eye    pupille
// t : rendu forcé dans le pack « Trait » ('ink' | 'line' | 'accent' | 'skip')

const r2 = (n) => Math.round(n * 100) / 100;
const pt = (cx, cy, r, deg) => [r2(cx + r * Math.cos((deg * Math.PI) / 180)), r2(cy + r * Math.sin((deg * Math.PI) / 180))];

export const P = (d, fill, role = 'base', o = {}) => ({ el: 'path', d, fill, role, ...o });
export const C = (cx, cy, r, fill, role, o = {}) => ({ el: 'circle', cx, cy, r, fill, role, ...o });
export const E = (cx, cy, rx, ry, fill, role, o = {}) => ({ el: 'ellipse', cx, cy, rx, ry, fill, role, ...o });
export const T = (d, w, fill, o = {}) => ({ el: 'tube', d, w, fill, role: 'tube', ...o });
export const L = (d, stroke, sw = 1.2, o = {}) => ({ el: 'path', d, fill: 'none', stroke, sw, role: 'line', ...o });

const INK = '#231B14';

/** Buste : tête ronde + cou qui s'élargit jusqu'au bas. */
function bust(hx, hy, r, { bl = 10, br = 52, bot = 62, thL = 132, thR = 36 } = {}) {
  const [lx, ly] = pt(hx, hy, r, thL);
  const [rx, ry] = pt(hx, hy, r, thR);
  return `M${bl} ${bot} C${bl} ${bot - 17} ${r2(lx - 7)} ${r2(ly + 9)} ${lx} ${ly} A${r} ${r} 0 1 1 ${rx} ${ry} C${r2(rx + 5)} ${r2(ry + 6)} ${br} ${bot - 18} ${br} ${bot} Z`;
}
/** Calotte : portion supérieure du cercle de la tête. */
function cap(hx, hy, r, a1, a2, sag = 2) {
  const [x1, y1] = pt(hx, hy, r + 0.5, a1);
  const [x2, y2] = pt(hx, hy, r + 0.5, a2);
  return `M${x1} ${y1} A${r + 0.5} ${r + 0.5} 0 0 1 ${x2} ${y2} Q${r2(hx)} ${r2(Math.min(y1, y2) + sag)} ${x1} ${y1} Z`;
}
const eye = (x, y, r = 2.2, iris) => [
  ...(iris ? [C(x, y, r + 0.9, iris, 'iris')] : []),
  C(x, y, r, INK, 'eye'),
  C(r2(x + r * 0.38), r2(y - r * 0.38), r2(r * 0.36), '#FFFFFF', 'shine'),
];
const dots = (pts, r, fill, o = {}) => pts.map(([x, y]) => C(x, y, r, fill, 'mark', o));

// Becs types
const beakHen = (x, y, fill) => P(`M${x} ${y} Q${x + 6} ${y + 1.5} ${x + 10} ${y + 5} Q${x + 5.5} ${y + 7.5} ${x} ${y + 7.5} Z`, fill, 'beak');
const beakSmall = (x, y, fill) => P(`M${x} ${y} Q${x + 5} ${y + 1.3} ${x + 7.5} ${y + 3.6} Q${x + 4} ${y + 5.5} ${x} ${y + 5.2} Z`, fill, 'beak');
const bill = (x, y, len, fill) => P(`M${x} ${y} C${x + 6} ${y - 1} ${x + len - 2} ${y} ${x + len} ${y + 3.4} C${x + len + 0.4} ${y + 6} ${x + len - 2.5} ${y + 7.4} ${x + len - 7} ${y + 7.4} C${x + 5} ${y + 7.4} ${x + 2} ${y + 6.6} ${x} ${y + 5.4} Z`, fill, 'beak');
const hook = (x, y, s, fill) => P(`M${x} ${y} C${x + 5.5 * s} ${y - 1} ${x + 9.5 * s} ${y + 2.5 * s} ${x + 9 * s} ${y + 7.5 * s} C${x + 8.7 * s} ${y + 10.5 * s} ${x + 6.5 * s} ${y + 12 * s} ${x + 5 * s} ${y + 10.8 * s} C${x + 6 * s} ${y + 8.5 * s} ${x + 5.5 * s} ${y + 6.5 * s} ${x + 2.5 * s} ${y + 6.2 * s} C${x + 1} ${y + 6} ${x} ${y + 5} ${x - 0.3} ${y + 3.5} Z`, fill, 'beak');

// Barres de flanc (perdrix)
const flank = (c1, c2) => [0, 1, 2, 3, 4].map((i) => P(`M${10 + i * 4.2} 49 l3 -0.8 l1.6 13 l-3 0.8 Z`, i % 2 ? c2 : c1, 'mark'));

// Corps de grands oiseaux (bas de l'icône), bords effilochés
const shaggy = (fill) => P('M3 62 C3 54 9 46 18 44 C26 42 36 43 44 46 C52 49 58 54 59 62 C55 60 51 63 47 60.5 C43 63 38 60.5 33.5 63 C29 60.5 24 63 19.5 60.5 C15 63 9 60.5 3 62 Z', fill, 'base');

export const SPECIES = [
  // ── Poules et cailles ─────────────────────────────────────────
  {
    id: 'poule', name: 'Poule', family: 0, egg: ['#E5C29A'],
    layers: [
      P(bust(32, 26, 12.5, { bl: 11, br: 51 }), '#C4672F'),
      P('M0 40 C14 38 30 42 64 40 V64 H0 Z', '#A9521F', 'tone'),
      P('M23.5 18.2 C21 12 25.5 9.4 27.6 13.6 C27.6 8 33.2 6.8 33.6 12 C34.6 6.8 40.2 7.4 39.2 13 C41.8 10.4 45.4 13.6 42.2 17.8 C36 15.5 29 15.6 23.5 18.2 Z', '#D8392B', 'accent'),
      beakHen(43.5, 23, '#F0B43C'),
      P('M43.2 30.2 C45.8 31 46.8 35.6 45 38.6 C43.2 40.6 40.6 38.2 40.6 34.6 C40.6 32.2 41.6 30.6 43.2 30.2 Z', '#D8392B', 'accent'),
      ...eye(38.4, 24.6, 2.3, '#F2B544'),
    ],
  },
  {
    id: 'caille-japonaise', name: 'Caille du Japon', family: 0, egg: ['#EFE3C8', '#5B4632'],
    layers: [
      P(bust(32, 28, 12, { bl: 8, br: 55, thL: 140, thR: 30 }), '#A9845C'),
      P(cap(32, 28, 12, 198, 322, 3), '#6A4A2F', 'tone'),
      P('M44.2 23.6 C38 19.8 28 20.4 20.8 26 L21.4 28.2 C28.4 23.2 37.4 22.7 43.6 26.2 Z', '#F4E5C6', 'mark'),
      P('M43.6 31 C42.6 35.6 39 38.6 33.8 39.6 C36.4 36.2 38.2 33 38.4 30.6 Z', '#C97A42', 'tone'),
      ...dots([[16, 47], [22, 44], [27, 49], [14, 54], [20, 52], [26, 56], [32, 53], [18, 59], [37, 47], [42, 52]], 1.1, '#F4E5C6', { t: 'skip' }),
      beakSmall(43, 25.4, '#4F3D2B'),
      ...eye(37.6, 26.6, 2.1),
    ],
  },
  {
    id: 'caille-chine', name: 'Caille de Chine', family: 0, egg: ['#D9C9A6', '#7A6A4E'],
    layers: [
      P(bust(32, 29, 11.5, { bl: 9, br: 55, thL: 140, thR: 30 }), '#6E7E98'),
      P(cap(32, 29, 11.5, 200, 325, 3), '#54617A', 'tone'),
      P('M0 52 C20 50 40 49 64 51 V64 H0 Z', '#A4522F', 'tone'),
      P('M43.6 31.6 C43.4 35.6 41.2 38.6 37 40 C34.6 37 35.6 33.6 37.4 31.8 C39.4 31.4 41.4 31.3 43.6 31.6 Z', '#1F2127', 'tone'),
      P('M43.8 29.6 C39.6 31.7 33.6 32 29 30.6 L29.3 32.8 C34 34.4 40 33.8 43.6 31.6 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M45.2 36.8 C41.8 41.6 37 43.6 31.4 43.6 L31.8 45.8 C37.8 45.8 43 43 46.6 38.2 Z', '#FFFFFF', 'mark', { t: 'line' }),
      beakSmall(42.6, 26.6, '#23242A'),
      ...eye(37, 27, 2),
    ],
  },
  {
    id: 'colin-virginie', name: 'Colin de Virginie', family: 0, egg: ['#F7F3EA'],
    layers: [
      P(bust(32, 27, 12, { bl: 9, br: 53, thL: 135, thR: 32 }), '#9B6B44'),
      P('M23.4 20.4 C20.2 15 24.4 11 28.6 14.4 C26.6 15.2 25.2 17.4 25.3 19.6 Z', '#3B2B1F', 'base'),
      P(cap(32, 27, 12, 205, 330, 3.5), '#3B2B1F', 'tone'),
      P('M44 23 C38 19.5 28 20 21.5 25.5 L22 27.7 C29 22.9 38 22.6 43.5 25.6 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M44 27 C39 25.5 31 27 24 32 L24.5 34.6 C31.5 30 38.5 29 43.6 29.8 Z', '#3B2B1F', 'tone'),
      P('M44 30.4 C43.5 35 40.5 38.4 35.5 39.5 C33.5 37 34.5 33 36.5 31 C39 30.6 41.5 30.4 44 30.4 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M45.4 33 C44.4 39 40.2 42.6 34.6 43.2 L34 40.6 C39.6 40 42.6 37 43.6 32.6 Z', '#3B2B1F', 'tone'),
      beakSmall(43.2, 25.2, '#3A2E25'),
      ...eye(38, 26.6, 2),
    ],
  },
  // ── Gibier et volailles de parc ───────────────────────────────
  {
    id: 'faisan-colchide', name: 'Faisan commun', family: 1, egg: ['#B9A47C'],
    layers: [
      P(bust(31, 25, 11.5, { bl: 8, br: 52, thL: 130, thR: 40 }), '#B5622A'),
      P('M21.6 18.6 C19.4 13.4 22 10.6 25.2 12.8 C24.2 14.4 24.2 16.4 24.8 18.2 Z', '#1E5A44', 'base'),
      P('M0 0 H64 V35.5 C50 39.5 30 39.5 0 33.5 Z', '#1E5A44', 'tone'),
      P('M0 33.5 C30 39.5 50 39.5 64 35.5 V39 C50 43 30 43 0 37 Z', '#FFFFFF', 'mark', { t: 'line' }),
      ...dots([[16, 48], [22, 51], [28, 47], [34, 51], [40, 48], [18, 56], [25, 58], [32, 56], [39, 57], [45, 54]], 1.2, '#6E3517', { t: 'skip' }),
      P('M41.5 24 Q47 25 50 28 Q46.5 29.6 41.5 29 Z', '#DCCBA4', 'beak'),
      P('M34.8 19.6 C39.8 17.6 44.6 20.8 44 25.4 C43.6 29.8 39.6 31.6 36.6 30.2 C33.4 28.6 32.4 21.8 34.8 19.6 Z', '#D8392B', 'accent'),
      ...eye(38.4, 24.8, 1.8, '#F0C23C'),
    ],
  },
  {
    id: 'faisan-ornement', name: 'Faisan doré', family: 1, egg: ['#E9D9B4'],
    layers: [
      P(bust(31, 26, 11.5, { bl: 8, br: 52, thL: 130, thR: 38 }), '#C8352C'),
      P('M14 31 C17 24 25 23 30 27 C34 30 37 35 40 42 C32 46 21 46 11 44 Z', '#EE8A2B', 'tone'),
      L('M17 33 Q22 31 26 34', '#2B2420', 1.3),
      L('M15 38 Q21 35 27 39', '#2B2420', 1.3),
      L('M18 43 Q25 40 32 43', '#2B2420', 1.3),
      P('M24 17 C28 12 36 11.4 41 14.4 C43 16 43.6 18 43.4 19.6 C38 17.6 32 18.4 27.6 21.2 C24 23.4 21 27 18.4 31.4 C16.8 26 19.6 20 24 17 Z', '#F5CB3E', 'base'),
      P('M41.6 24.6 Q46.6 25.6 49.4 28.4 Q46 30 41.6 29.4 Z', '#F2CB52', 'beak'),
      ...eye(38, 25, 1.8, '#F7E08A'),
    ],
  },
  {
    id: 'perdrix-choukar', name: 'Perdrix choukar', family: 1, egg: ['#EBDDBF', '#8B6E4E'],
    layers: [
      P(bust(32, 27, 12, { bl: 9, br: 53, thL: 135, thR: 30 }), '#B9AC98'),
      ...flank('#2E2A27', '#F6EBD3'),
      P('M44.5 28.5 C40 27 34 27.3 31 29 C30.5 33 33.5 38.5 39 39.5 C42 40 44.5 38.5 46 35.5 C46.5 32.5 46 30 44.5 28.5 Z', '#F6EBD3', 'mark'),
      P('M45 25.5 C40 23.5 33 24 28.5 27 C27 33 31 41 39 42.5 C43 43 46 41 48 37.5 L46 35.5 C44.5 38.5 42 40 39 39.5 C33.5 38.5 30.5 33 31 29 C34 27.3 40 27 44.5 28.5 Z', '#262321', 'tone', { t: 'ink' }),
      P('M43.2 23.4 Q48.6 24.8 51.4 28 Q47.6 30 43.2 29.4 Z', '#D7392B', 'beak', { t: 'accent' }),
      C(37.8, 25.4, 3, '#D7392B', 'accent'),
      ...eye(37.8, 25.4, 1.7),
    ],
  },
  {
    id: 'perdrix-rouge', name: 'Perdrix rouge', family: 1, egg: ['#E9D6B2', '#9A7A55'],
    layers: [
      P(bust(32, 27, 12, { bl: 9, br: 53, thL: 135, thR: 30 }), '#A88A70'),
      ...flank('#2E2A27', '#C98A5B'),
      P('M45 23 C39 20 30 20.5 23.5 25 L24 27.2 C30.5 23 38.5 22.8 44.5 25.3 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M45 26 C40 25 33 26 28.5 28.5 L29 30.6 C33.5 28.5 39.5 27.8 44.5 28.5 Z', '#26221F', 'tone'),
      P('M44.5 29 C40.5 28.5 34 29.5 30 31 C31 35.5 34.5 38.5 39.5 39 C43 39 45.5 36.5 46 32.5 Z', '#FFFFFF', 'mark'),
      P('M30 31 C31 35.5 34.5 38.5 39.5 39 C43 39 45.5 36.5 46 32.5 L47.6 34.6 C46.6 39 43 41.6 39 41.6 C33 41.6 29 37 28 32 Z', '#26221F', 'tone', { t: 'ink' }),
      ...dots([[31.5, 44], [35.5, 45.6], [40, 45.2], [44.2, 43.6], [30, 47.6], [34, 49], [38.5, 49], [43, 47.8]], 1.15, '#26221F', { t: 'ink' }),
      P('M43.2 23.4 Q48.6 24.8 51.4 28 Q47.6 30 43.2 29.4 Z', '#D7392B', 'beak', { t: 'accent' }),
      C(38, 26.4, 2.8, '#D7392B', 'accent'),
      ...eye(38, 26.4, 1.6),
    ],
  },
  {
    id: 'perdrix-grise', name: 'Perdrix grise', family: 1, egg: ['#B8A985'],
    layers: [
      P(bust(32, 27, 12, { bl: 9, br: 53, thL: 135, thR: 30 }), '#9C9C95'),
      ...flank('#A0582E', '#C9C6BC'),
      P('M48 20 C40 18.6 34 22 31 27 C29 32 32 38 38 40.2 C42 41.2 46 38.4 48 34 Z', '#DC8A4B', 'tone', { t: 'accent' }),
      P('M36 52 C39 50 43 50 45 52 C44 55 42 57.2 40.5 57.2 C39 57.2 37 55 36 52 Z', '#6E3C22', 'mark', { t: 'ink' }),
      beakSmall(43, 24.8, '#76726A'),
      ...eye(38.2, 25.6, 2),
    ],
  },
  {
    id: 'pintade', name: 'Pintade', family: 1, egg: ['#D6B48B', '#8E6A48'],
    layers: [
      P(bust(32, 28, 10.5, { bl: 7, br: 55, thL: 135, thR: 30 }), '#4A4E5D'),
      P('M0 0 H64 V31 C54 34 42 34 30 32.5 C22 31.5 12 31 0 31 Z', '#DCE7F2', 'tone'),
      ...dots(
        [[10, 40], [16, 38], [22, 37.5], [28, 38], [34, 38.6], [40, 38.2], [46, 39], [13, 44], [19, 43], [25, 43], [31, 43], [37, 43.4], [43, 43.4], [49, 44], [10, 49], [16, 48], [22, 48], [28, 48], [34, 48.4], [40, 48.4], [46, 48.6], [52, 49.4], [13, 53.5], [19, 53], [25, 53], [31, 53], [37, 53.4], [43, 53.4], [49, 54], [10, 58.5], [16, 58], [22, 58], [28, 58], [34, 58.4], [40, 58.4], [46, 58.6], [52, 59]],
        1.05, '#FFFFFF', { t: 'ink' },
      ),
      P('M29.6 18.8 C29.4 13.4 31.4 9.2 34.6 8.4 C36 11 36.6 15 36.2 18.6 Z', '#C98A55', 'accent'),
      P('M41.2 25.8 Q46.6 26.8 49.2 29.8 Q45.6 31.4 41.2 30.6 Z', '#D9A07A', 'beak'),
      P('M40.4 31 C42 33 42 36.6 40 37.6 C38.4 36.2 38.1 33.2 38.8 31.2 Z', '#D33A2E', 'accent'),
      ...eye(36.4, 26.4, 1.9),
    ],
  },
  {
    id: 'dinde', name: 'Dinde', family: 1, egg: ['#EBD8BC', '#A07D5A'],
    layers: [
      P(bust(30, 28, 9.5, { bl: 5, br: 57, thL: 135, thR: 30 }), '#4D3A2D'),
      P('M0 0 H64 V31.5 C50 34 36 34 0 31 Z', '#8FB4DA', 'tone'),
      L('M8 46 Q14 43 20 46 Q26 43 32 46 Q38 43 44 46 Q50 43 56 46', '#A6794C', 1.4, { t: 'skip' }),
      L('M5 53 Q11 50 17 53 Q23 50 29 53 Q35 50 41 53 Q47 50 53 53 Q57 51 60 53', '#A6794C', 1.4, { t: 'skip' }),
      L('M5 60 Q11 57 17 60 Q23 57 29 60 Q35 57 41 60 Q47 57 53 60', '#A6794C', 1.4, { t: 'skip' }),
      P('M37.4 26.4 Q42.4 27 45 29.6 Q42 31.2 37.8 30.6 Z', '#E6D3AE', 'beak'),
      P('M36.6 31.4 C40.2 31 41.8 34 40.8 36.6 C42.8 38.2 42.2 41.8 39.8 42.4 C37.8 44.8 34.2 44.4 33.8 42 C31.2 41 31.2 37.4 33.2 36.4 C32.8 34 34.6 31.6 36.6 31.4 Z', '#D33A2F', 'accent'),
      P('M36.6 19.6 C39.2 18.6 40.8 21 40.8 23.6 C41.8 26.8 44 30.4 43.6 34.4 C43.4 36.4 41.6 36.4 41.4 34.4 C41 31 39.4 27.4 37.8 25 C36.2 23.4 35.2 20.8 36.6 19.6 Z', '#D33A2F', 'accent'),
      ...eye(32.6, 26.4, 1.8),
    ],
  },
  {
    id: 'paon', name: 'Paon', family: 1, egg: ['#E8D0A6'],
    layers: [
      L('M30.6 15.6 L25.6 6.2', '#1D6FB8', 1.3, { clip: false, crest: true }),
      L('M32.4 15 L30.6 4.4', '#1D6FB8', 1.3, { clip: false, crest: true }),
      L('M34.2 15 L35.6 4.4', '#1D6FB8', 1.3, { clip: false, crest: true }),
      L('M35.8 15.6 L40.4 6.2', '#1D6FB8', 1.3, { clip: false, crest: true }),
      ...[[25.2, 5.4], [30.4, 3.6], [35.8, 3.6], [40.8, 5.4]].map(([x, y]) => E(x, y, 1.9, 2.3, '#2A9B86', 'accent')),
      P(bust(33, 24, 9, { bl: 13, br: 50, thL: 128, thR: 42 }), '#1D6FB8'),
      P('M0 50 C20 46.5 40 46.5 64 50 V64 H0 Z', '#2E8A6A', 'tone'),
      ...dots([[20, 55], [28, 54], [36, 54], [44, 55], [24, 60], [32, 60], [40, 60]], 1.6, '#C9A43A', { t: 'skip' }),
      P('M41 20.4 C37.5 18.8 33 19 29.5 21.5 L30 22.9 C33.5 20.9 37.5 20.5 40.6 22 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M41 26.4 C37.5 25.8 33.5 26.5 30.5 28.5 L31 29.9 C34 28.1 37.8 27.7 40.8 28.1 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M40.6 22.6 Q45.6 23.6 48 26.2 Q45 27.6 40.6 27.1 Z', '#D4C3A3', 'beak'),
      ...eye(36.4, 24.2, 1.8),
    ],
  },
  // ── Palmipèdes ────────────────────────────────────────────────
  {
    id: 'canard', name: 'Canard commun', family: 2, egg: ['#DCE6D2'],
    layers: [
      P(bust(31, 26, 11.5, { bl: 8, br: 53, thL: 135, thR: 45 }), '#7B4A33'),
      P('M0 0 H64 V35 C50 37 30 37 0 33 Z', '#2C6E4B', 'tone'),
      P('M0 33 C30 37 50 37 64 35 V37.6 C50 39.6 30 39.6 0 35.6 Z', '#FFFFFF', 'mark', { t: 'line' }),
      bill(40.4, 22.6, 13.4, '#EBC23E'),
      ...eye(35.2, 23, 1.9),
    ],
  },
  {
    id: 'canard-call', name: 'Canard Call', family: 2, egg: ['#F5F2EA'],
    layers: [
      P(bust(31, 28, 13.5, { bl: 5, br: 55, thL: 135, thR: 40 }), '#FFFFFF'),
      P('M42.6 27 C47 26.2 50.6 27 51.6 29.6 C51.6 31.6 49 32.6 46 32.4 C44.4 32.3 43.2 31.8 42.4 31 Z', '#F29A35', 'beak'),
      ...eye(37, 25.6, 2.3),
      C(39.6, 31.4, 2.2, '#F7C9B8', 'mark', { t: 'skip' }),
    ],
  },
  {
    id: 'canard-mandarin', name: 'Canard mandarin', family: 2, egg: ['#F1E8D2'],
    layers: [
      P('M10 62 C9 54 12 46 17.4 43 C19.6 49.4 19.6 56 18.6 62 Z', '#E8792F', 'base'),
      P(bust(31, 27, 11.5, { bl: 14, br: 52, thL: 125, thR: 38 }), '#F2DDB8'),
      P('M24 22 C24 15 30 12 36 13.5 C40 14.5 42 17 42.5 19 C36 17.5 30 18.5 26 22 C23 25 19.5 29 15.4 31.4 C16 27 19 24 24 22 Z', '#2F5C55', 'base'),
      P('M0 44 C20 41.6 40 41.6 64 45.6 V64 H0 Z', '#5E3F74', 'tone'),
      P('M27 44 L29.6 44 L31.6 62 L29 62 Z', '#FFFFFF', 'mark', { t: 'skip' }),
      P('M29.6 44 L31.6 44 L33.6 62 L31.6 62 Z', '#1F1B22', 'mark', { t: 'skip' }),
      P('M44 29 C40 31 34 32 28 31 L24 36 L29 35 L26 39 L31 37.5 L29.5 41.5 L34 39 L34 43 L37.5 39.5 C41 38 43.5 35 44 29 Z', '#EA7A2E', 'tone', { t: 'accent' }),
      P('M38.4 22.4 C33 20.4 26 21.6 21 26 C26 25.6 31 26.2 35.2 27.6 C37.4 27 38.8 25 38.4 22.4 Z', '#FFFFFF', 'mark', { t: 'line' }),
      P('M42 24 C46 23.5 49.5 25 50.5 27.5 C49 29.5 45.5 30 42 29.2 Z', '#D8352C', 'beak'),
      E(49.4, 27.2, 1.2, 1.4, '#F6E6C8', 'mark', { clip: false, t: 'skip' }),
      ...eye(39.2, 24.6, 1.7),
    ],
  },
  {
    id: 'canard-barbarie', name: 'Canard de Barbarie', family: 2, egg: ['#F4EFE5'],
    layers: [
      P(bust(31, 27, 11.5, { bl: 8, br: 53, thL: 135, thR: 40 }), '#2F3A36'),
      P('M0 0 H64 V41 C50 43 30 41 0 37 Z', '#FFFFFF', 'tone'),
      P(cap(31, 27, 11.5, 195, 300, 4), '#2F3A36', 'tone'),
      bill(41.4, 23.4, 14, '#EDB6A4'),
      P('M33 21.5 C36 19 39 19.5 41 21 C43 20.5 45.2 22 44.6 24.6 C46.2 26 45.2 29 43 29.2 C41.6 31.2 38.6 31.2 37 29.6 C34.6 30 32.6 28 33 26 C31.6 24.6 31.6 22.6 33 21.5 Z', '#D9443A', 'accent'),
      ...eye(37.8, 24.6, 1.8, '#F6E3B4'),
    ],
  },
  {
    id: 'oie', name: 'Oie', family: 2, egg: ['#F7F3EA'],
    layers: [
      P('M17 52 C18 40 26 32 30 22 C31.6 17 34 9.6 39 8.6 C44 7.8 46.6 11 46.6 15 C46.6 19 44 21.6 42 23 C38.6 28 36.6 36 38 50 Z', '#A39C92'),
      P('M0 0 H64 V22 C50 20 40 18 0 20 Z', '#8C857B', 'tone'),
      P('M45.4 13.4 C49.6 13.4 54.6 15 56 17.6 C55.6 19.6 52 20 48.6 19.8 C46.6 19.7 45 19 44.4 18 Z', '#EE8A2E', 'beak'),
      ...eye(41.4, 13.6, 1.6),
      P('M4 62 C4 52 12 46 22 45 C32 44 42 46 48 50 C54 53 57 58 57 62 Z', '#B5AFA6', 'base'),
      L('M14 54 Q24 50 36 52', '#7E776E', 1.4),
      L('M18 58.4 Q28 55 40 57', '#7E776E', 1.4),
    ],
  },
  {
    id: 'cygne', name: 'Cygne', family: 2, egg: ['#DCDCC8'],
    layers: [
      T('M30 50 C22 44 18 36 22 28 C26 20 34 19 34 11', 7, '#FFFFFF'),
      C(36, 10, 6, '#FFFFFF', 'base'),
      P('M39 7.6 C44 8.2 49 11 51 14 C50 15.6 47 15.6 44 14.6 C42 14 40 13.6 38.4 13 Z', '#EE7A2B', 'beak'),
      P('M37.4 7 C39 5.6 41.6 6.4 41.8 8.6 C41.6 10.6 40 11.6 38.4 11.6 C37.4 10.6 36.6 8.4 37.4 7 Z', '#26231F', 'accent', { t: 'ink' }),
      ...eye(35.2, 9.2, 1.3),
      P('M6 58 C4 50 8 42 14 40 C18 46 26 46 34 47 C42 48 50 50 54 55 C55 58 54 60 52 60 L10 60 C8 60 6 59 6 58 Z', '#FFFFFF', 'base'),
      L('M12 47 C16 52 24 53 32 52', '#D9D3C8', 1.4),
      L('M10 52 C15 56 24 57 34 56', '#D9D3C8', 1.4),
    ],
  },
  // ── Ratites ───────────────────────────────────────────────────
  {
    id: 'autruche', name: 'Autruche', family: 3, egg: ['#F1E6CC'],
    layers: [
      T('M30 46 C30 34 31 24 34.6 14', 5, '#E4B8A6'),
      E(38, 10.6, 6.2, 5, '#E4B8A6', 'base'),
      P('M42.6 9.4 C47.4 9.4 51.4 10.8 52.4 12.8 C50.8 14.4 46.4 14.4 42.4 13.8 Z', '#E9CBA2', 'beak'),
      ...eye(38.8, 9.6, 2.1),
      L('M37 6.8 L36.2 5.2 M38.8 6.6 L38.8 4.9 M40.6 6.9 L41.4 5.4', '#231B14', 1, { clip: false }),
      P('M2 62 C1 55 5 50 11 50 C12 45 18 42 24 44 C27 40 34 40 37 44 C42 42 48 45 48 50 C54 50 58 55 57 62 Z', '#2B2A2A', 'base'),
      P('M2 62 C1 57 3 52.6 6.6 51.6 C7.4 55.6 8.6 59 10 62 Z', '#FFFFFF', 'mark', { clip: false, t: 'line' }),
      P('M57 62 C58 57 56.6 52.6 53 51 C52.4 55.4 51.6 59 50.4 62 Z', '#FFFFFF', 'mark', { clip: false, t: 'line' }),
    ],
  },
  {
    id: 'nandou', name: 'Nandou', family: 3, egg: ['#E6E0A4'],
    layers: [
      T('M30 46 C30 36 31 26 34.2 15', 7.4, '#9B8F80'),
      T('M30 46 C30 42.4 30.2 38.8 30.6 35.6', 7.6, '#3A3632', { t: 'ink' }),
      E(37, 11.4, 5.8, 4.8, '#9B8F80', 'base'),
      P('M31.6 10.6 C32 7 35 5.8 38 6 C40.6 6.2 42.4 7.6 42.8 9.4 C39 8.4 34.6 8.8 31.6 10.6 Z', '#5E554B', 'tone', { clip: false, t: 'skip' }),
      P('M41.6 10.2 C45 10.2 48.6 11.2 49.6 13 C48 14.4 45 14.4 41.6 13.8 Z', '#B9AB97', 'beak'),
      ...eye(37.8, 10.8, 1.6),
      shaggy('#A79B8C'),
      L('M12 52 Q20 48 28 51', '#7E7365', 1.3),
      L('M30 50 Q38 47 46 51', '#7E7365', 1.3),
    ],
  },
  {
    id: 'emeu', name: 'Émeu', family: 3, egg: ['#2E4A3A'],
    layers: [
      P('M20 56 L22 50 L19 46 L23 43 L21 38 L25 35 L23 30 L27 27 L26 22 L29 18 C30 11 34 7 39 7 C44 7 47 10 47 14 C47 17 45 19 43 20 L42 25 L38.5 28 L39 33 L36 36 L37 41 L34 44 L35 50 L33 56 Z', '#5A4535'),
      P('M44.6 18 C42.4 22 40.4 25 38.4 30 C36.4 35 35.4 40 36.4 44 L41 44 L45 24 Z', '#6FA0D0', 'tone', { t: 'accent' }),
      P('M45.6 12 C49 12 52.6 13 53.6 15 C52 16.6 49 16.6 45.6 16 Z', '#2E2622', 'beak'),
      ...eye(41.6, 12.6, 1.6, '#C77B3A'),
      shaggy('#4E3B2D'),
      L('M10 54 l2 -4 M16 53 l2 -4 M22 52 l2 -4 M40 52 l2 -4 M46 53 l2 -4 M52 55 l2 -4', '#7A6150', 1.2),
    ],
  },
  // ── Pigeons et oiseaux de cage ────────────────────────────────
  {
    id: 'pigeon', name: 'Pigeon', family: 4, egg: ['#F7F4EE'],
    layers: [
      P(bust(31, 26, 10.5, { bl: 5, br: 55, thL: 135, thR: 35 }), '#8D97A8'),
      P('M0 30 C16 28 30 32 42 30 L52 34 L52 40 C40 40 24 40 0 38 Z', '#4E8E7B', 'tone', { t: 'skip' }),
      P('M0 38 C24 40 40 40 52 40 L52 46 C40 46 24 46 0 44 Z', '#7B5A8C', 'tone', { t: 'skip' }),
      P('M8 52 C16 50 24 50 30 52 L29.4 54.6 C23 52.8 16 52.8 8.6 54.8 Z', '#2E2E35', 'mark', { t: 'ink' }),
      P('M8 57.6 C16 55.6 24 55.6 30 57.6 L29.4 60.2 C23 58.4 16 58.4 8.6 60.4 Z', '#2E2E35', 'mark', { t: 'ink' }),
      P('M40.6 24.6 Q45.8 25.4 48.4 27.4 Q45.4 28.8 40.6 28.4 Z', '#4E4E55', 'beak'),
      E(42.2, 24.6, 1.9, 1.3, '#F1EEE8', 'mark', { clip: false, t: 'line' }),
      ...eye(36.2, 23.8, 1.4, '#E8862A'),
    ],
  },
  {
    id: 'perruche-ondulee', name: 'Perruche ondulée', family: 4, egg: ['#F8F6F0'],
    layers: [
      P(bust(31, 27, 11, { bl: 6, br: 53, thL: 135, thR: 35 }), '#6DBA4A'),
      P('M0 0 H64 V40 C46 40 30 35 0 37 Z', '#F4D84A', 'tone'),
      ...['M20 23 q3 -2.4 6 0', 'M19 28 q3 -2.4 6 0', 'M25 26 q3 -2.4 6 0', 'M23 18.6 q3 -2.4 6 0', 'M29 16 q3 -2.4 6 0', 'M18 33 q3 -2.4 6 0', 'M24 31 q3 -2.4 6 0', 'M30 21.4 q3 -2.4 6 0'].map((d) => L(d, '#2A2A2A', 1.3)),
      ...dots([[41.4, 34.6], [44.8, 33.4], [37.8, 35.6]], 1.2, '#1E1E1E', { t: 'ink' }),
      E(37.4, 32.6, 1.5, 2, '#5B56C4', 'mark', { t: 'skip' }),
      hook(42, 23.4, 0.82, '#E9D8A6'),
      E(43.4, 22.4, 2.3, 1.6, '#3E79D0', 'accent'),
      ...eye(37.4, 24.6, 1.5, '#FFFFFF'),
    ],
  },
  {
    id: 'calopsitte', name: 'Calopsitte', family: 4, egg: ['#F8F6F0'],
    layers: [
      P('M31.6 19 C28 14 24 9.6 19 8 C23.6 7 29 10.6 33 16 Z', '#9C9CA2', 'base'),
      P('M34 18.6 C32 12 30 6 25 2.6 C29 3 33.6 8 36 14 Z', '#F5D867', 'base'),
      P('M37 17.6 C36.6 11.6 35 6 31.6 2 C35 3.6 38.6 8.6 39.6 15 Z', '#F5D867', 'base'),
      P(bust(31, 28, 10.5, { bl: 6, br: 53, thL: 135, thR: 35 }), '#9C9CA2'),
      P('M50 14 C40 14 32 18 28.4 26 C27.4 32 30 36 36 38.4 L50 38.4 Z', '#F5D867', 'tone'),
      C(39.4, 29.4, 3.4, '#EC7B3C', 'accent'),
      hook(41.8, 24.8, 0.72, '#8E8C88'),
      ...eye(36.6, 24.6, 1.6),
    ],
  },
  {
    id: 'inseparable', name: 'Inséparable', family: 4, egg: ['#F8F6F0'],
    layers: [
      P(bust(31, 27, 11, { bl: 6, br: 53, thL: 135, thR: 35 }), '#4EAE57'),
      P('M64 12 V38 C50 39 40 35 34 31 C29.6 27 29 20 31 12 Z', '#F2893B', 'tone'),
      P('M33.6 12 C40 11 46.6 14.6 48 21 C44 19.6 39 19 33 20 Z', '#E04A3A', 'tone'),
      hook(41.4, 21.4, 1.02, '#D93A30'),
      C(37.8, 24, 3, '#FFFFFF', 'iris'),
      ...eye(37.8, 24, 1.7),
    ],
  },
];

export const FAMILIES = ['Poules et cailles', 'Gibier et volailles de parc', 'Palmipèdes', 'Ratites', 'Pigeons et oiseaux de cage'];
export { INK };
