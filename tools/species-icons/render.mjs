import { SPECIES, INK } from './species.mjs';

const PAPER = '#FFFFFF';
const ORANGE = '#D9822B';
const STAMP = '#C26A1E';
const STAMP_L = '#EDB47C';
const STICK_INK = '#3B2A1E';
const BADGES = ['#F7E2C6', '#E4EBD5', '#DCEAF3', '#EEE3D2', '#E9E3F3'];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const luma = (h) => { const [r, g, b] = hex(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const shade = (h, k) => '#' + hex(h).map((c) => Math.round(c * k).toString(16).padStart(2, '0')).join('');

function attrs(o) {
  return Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => `${k}="${v}"`).join(' ');
}
function geom(l) {
  if (l.el === 'circle') return ['circle', { cx: l.cx, cy: l.cy, r: l.r }];
  if (l.el === 'ellipse') return ['ellipse', { cx: l.cx, cy: l.cy, rx: l.rx, ry: l.ry }];
  return ['path', { d: l.d }];
}
/** Une passe de dessin d'un calque. s = { fill, stroke, sw, po, clip, width (tube) } */
function draw(l, s) {
  if (l.el === 'tube') {
    return `<path ${attrs({ d: l.d, fill: 'none', stroke: s.fill, 'stroke-width': s.width ?? l.w, 'stroke-linecap': 'round', 'clip-path': s.clip })}/>`;
  }
  const [tag, g] = geom(l);
  return `<${tag} ${attrs({
    ...g,
    fill: s.fill ?? 'none',
    stroke: s.stroke,
    'stroke-width': s.stroke ? s.sw : undefined,
    'stroke-linejoin': s.stroke ? 'round' : undefined,
    'stroke-linecap': s.stroke ? 'round' : undefined,
    'paint-order': s.po,
    'clip-path': s.clip,
  })}/>`;
}
const isLine = (l) => l.role === 'line';
const clipped = (l) => (l.clip === false ? false : ['tone', 'mark', 'line'].includes(l.role));

function silhouetteClip(sp, id) {
  const parts = sp.layers.filter((l) => l.role === 'base').map((l) => { const [t, g] = geom(l); return `<${t} ${attrs(g)}/>`; });
  return `<clipPath id="${id}">${parts.join('')}</clipPath>`;
}

// ── Peintres ────────────────────────────────────────────────────
function natural(l, cl, { edge = true, outline } = {}) {
  const c = clipped(l) ? cl : undefined;
  const light = edge && luma(l.fill === 'none' ? '#000000' : l.fill) > 0.86;
  const out = [];
  if (isLine(l)) return [draw(l, { fill: 'none', stroke: l.stroke, sw: l.sw, clip: c })];
  if (l.role === 'shine') return [draw(l, { fill: l.fill })];
  if (l.el === 'tube') {
    if (outline) out.push(draw(l, { fill: outline, width: l.w + 2 }));
    else if (light) out.push(draw(l, { fill: '#CBC3B6', width: l.w + 1.3 }));
    out.push(draw(l, { fill: l.fill, width: outline ? l.w - 1.6 : l.w }));
    return out;
  }
  const solid = ['base', 'beak', 'accent'].includes(l.role);
  if (outline && (solid || l.role === 'tone')) {
    return [draw(l, { fill: l.fill, stroke: outline, sw: l.role === 'tone' ? 1.5 : 2, clip: c })];
  }
  if (solid && light) return [draw(l, { fill: l.fill, stroke: '#CBC3B6', sw: 1.3, po: 'stroke', clip: c })];
  return [draw(l, { fill: l.fill, clip: c })];
}

function trait(l, cl) {
  const c = clipped(l) ? cl : undefined;
  const t = l.t;
  if (t === 'skip') return [];
  if (l.el === 'tube') {
    if (t === 'ink') return [draw(l, { fill: INK, width: l.w + 1.2 })];
    return [draw(l, { fill: INK, width: l.w + 2.4 }), draw(l, { fill: PAPER, width: l.w - 2.4 })];
  }
  if (isLine(l)) return [draw(l, { stroke: INK, sw: Math.max(l.sw, 1.5), clip: c })];
  if (t === 'ink') return [draw(l, { fill: INK, clip: c })];
  if (t === 'accent') return [draw(l, { fill: ORANGE, stroke: INK, sw: 2, clip: c })];
  if (t === 'line') return [draw(l, { fill: PAPER, stroke: INK, sw: 1.6, clip: c })];
  switch (l.role) {
    case 'base': return [draw(l, { fill: PAPER, stroke: INK, sw: 2.4 })];
    case 'beak': return [draw(l, { fill: PAPER, stroke: INK, sw: 2.2 })];
    case 'accent': return [draw(l, { fill: ORANGE, stroke: INK, sw: 2.2 })];
    case 'tone': return [draw(l, { stroke: INK, sw: 1.5, clip: c })];
    case 'mark': return l.el === 'path' ? [draw(l, { stroke: INK, sw: 1.4, clip: c })] : [];
    case 'eye': return [draw(l, { fill: INK })];
    case 'shine': return [draw(l, { fill: PAPER })];
    default: return [];
  }
}

function stamp(l, cl, first) {
  const c = clipped(l) ? cl : undefined;
  const t = l.t;
  if (l.el === 'tube') {
    return [draw(l, { fill: PAPER, width: l.w + 3 }), draw(l, { fill: t === 'ink' ? STAMP : STAMP, width: l.w })];
  }
  if (isLine(l)) return [draw(l, { stroke: l.crest ? STAMP : PAPER, sw: Math.max(l.sw, 1.4), clip: c })];
  switch (l.role) {
    case 'base': return [draw(l, first ? { fill: STAMP } : { fill: STAMP, stroke: PAPER, sw: 3, po: 'stroke' })];
    case 'beak':
    case 'accent': return [draw(l, { fill: STAMP, stroke: PAPER, sw: 3, po: 'stroke' })];
    case 'tone': return [draw(l, { fill: t === 'ink' ? STAMP : STAMP_L, clip: c })];
    case 'mark': return [draw(l, { fill: t === 'ink' ? STAMP : PAPER, clip: c })];
    case 'eye': return [draw(l, { fill: PAPER, r: l.r })];
    default: return [];
  }
}

// ── Assemblage ──────────────────────────────────────────────────
function layersWith(sp, cl, painter) {
  let firstBase = true;
  return sp.layers.flatMap((l) => {
    const f = l.role === 'base' && firstBase;
    if (l.role === 'base') firstBase = false;
    return painter(l, `url(#${cl})`, f);
  }).join('');
}

const EGG = 'M13 40 C13 24 21 9 32 9 C43 9 51 24 51 40 C51 54 43 62.5 32 62.5 C21 62.5 13 54 13 40 Z';
const SHELL = 'M13.2 38.6 L18 35.4 L22.4 40 L27 34.6 L31.6 39.8 L36.4 34.6 L41 40 L45.6 35.2 L50.8 38.8 C51.2 54.2 43 62.5 32 62.5 C21 62.5 12.8 54 13.2 38.6 Z';
const SPECKS = [[22, 47], [28, 53], [37, 49], [43, 55], [25, 58], [40, 44], [33, 57], [19, 52], [46, 48]];

export const PACKS = [
  { id: 'plume', name: 'Plume', tagline: 'Couleurs vraies, pastille ronde', box: '0 0 64 64' },
  { id: 'trait', name: 'Trait', tagline: 'Contour encre + une touche orange', box: '-2 -2 68 68' },
  { id: 'tampon', name: 'Tampon', tagline: 'Silhouette d’une seule couleur', box: '-1 -1 66 66' },
  { id: 'bonbon', name: 'Bonbon', tagline: 'Autocollant cerné, bord blanc', box: '-5 -5 74 74' },
  { id: 'coquille', name: 'Coquille', tagline: 'L’oiseau sort de son œuf', box: '0 0 64 64' },
];

export function icon(pack, sp, size = 64, uid = '') {
  const id = `${pack}-${sp.id}${uid}`;
  const cl = `${id}-s`;
  const box = PACKS.find((p) => p.id === pack).box;
  const defs = [silhouetteClip(sp, cl)];
  let body = '';
  if (pack === 'plume') {
    defs.push(`<clipPath id="${id}-b"><circle cx="32" cy="32" r="32"/></clipPath>`);
    body = `<circle cx="32" cy="32" r="32" fill="${BADGES[sp.family]}"/><g clip-path="url(#${id}-b)"><g transform="translate(0 2.5)">${layersWith(sp, cl, (l, c) => natural(l, c))}</g></g>`;
  } else if (pack === 'trait') {
    body = layersWith(sp, cl, trait);
  } else if (pack === 'tampon') {
    body = layersWith(sp, cl, stamp);
  } else if (pack === 'bonbon') {
    const backing = sp.layers.filter((l) => ['base', 'beak', 'accent', 'tube'].includes(l.role) || (l.crest))
      .map((l) => l.el === 'tube' ? draw(l, { fill: PAPER, width: l.w + 7 }) : draw(l, { fill: PAPER, stroke: PAPER, sw: isLine(l) ? l.sw + 5 : 7 })).join('');
    body = `<g>${backing}</g>${layersWith(sp, cl, (l, c) => natural(l, c, { edge: false, outline: STICK_INK }))}`;
  } else if (pack === 'coquille') {
    const [egg, speck] = sp.egg;
    defs.push(`<clipPath id="${id}-e"><path d="M13 -4 H51 V40 C51 54 43 62.5 32 62.5 C21 62.5 13 54 13 40 Z"/></clipPath>`);
    const specks = speck ? SPECKS.map(([x, y], i) => `<ellipse cx="${x}" cy="${y}" rx="${1 + (i % 3) * 0.4}" ry="${0.8 + (i % 2) * 0.3}" fill="${speck}"/>`).join('') : '';
    body = `<path d="${EGG}" fill="${shade(egg, 0.86)}" opacity="0.55"/>`
      + `<g clip-path="url(#${id}-e)"><g transform="translate(5.6 0.5) scale(0.82)">${layersWith(sp, cl, (l, c) => natural(l, c))}</g></g>`
      + `<path d="${SHELL}" fill="${egg}" stroke="${shade(egg, 0.78)}" stroke-width="1.2" stroke-linejoin="round"/>`
      + `<g clip-path="url(#${id}-sh)">${specks}</g>`;
    defs.push(`<clipPath id="${id}-sh"><path d="${SHELL}"/></clipPath>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${box}" role="img" aria-label="${sp.name}"><defs>${defs.join('')}</defs>${body}</svg>`;
}

export { SPECIES };
