// Woodcut-on-parchment SVG art for the board, tokens and icons.
// Every function returns an SVG markup string. No dependencies.

import { giPath } from './gicons.js';
import { RES_COLORS, miniCard } from './cards.js';
import { ART } from './artkit.js';

const INK = '#3b2f22';
export const TERRAIN_COLOR = {
  forest: RES_COLORS.wood.bg,
  hills: RES_COLORS.brick.bg,
  pasture: RES_COLORS.wool.bg,
  fields: RES_COLORS.grain.bg,
  mountains: RES_COLORS.stone.bg,
  desert: '#e6d7a3',
  gold: '#e0a526',
  sea: '#2f6f8f',
  fog: '#6e7f8a',
  lake: '#4f9fbf',
  swamp: '#5d6b3a',
  oasis: '#7fbf8a',
  castle: '#7a7468',
  quarry: '#9a8f80',
  glassworks: '#7fb8b0',
  trade: '#c28a4a',
};

const CREAM = '#f1e6c8';
const SNOW = '#efe9dc';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = (n) => Number(n).toFixed(3);
const f5 = (n) => Number(n).toFixed(5); // scales of art drawn in a 100 or 512 box: three decimals would shift it off the middle

function hexToRgb(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mix(a, b, t) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
}
const lighten = (c, t = 0.35) => mix(c, '#ffffff', t);
const darken = (c, t = 0.3) => mix(c, '#000000', t);

// Small deterministic PRNG (mulberry32 style) seeded from an integer.
function prng(seed) {
  let s = (Math.imul((seed | 0) + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Tiles, tokens and pieces are redrawn from the same few inputs on every render: build each string once.
function memo(build, cap = 200) {
  const m = new Map();
  return (key, ...args) => {
    let s = m.get(key);
    if (s === undefined) { if (m.size >= cap) m.clear(); m.set(key, (s = build(...args))); }
    return s;
  };
}

// Corners of a pointy-top hex of radius k, as an SVG points list.
const hexMemo = memo((k) => [0, 1, 2, 3, 4, 5].map((i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 3;
  return `${f(k * Math.cos(a))},${f(k * Math.sin(a))}`;
}).join(' '), 16);
export const hexPoints = (k) => hexMemo(k, k);

// ---------------------------------------------------------------- defs

let DEFS;
export function defs() {
  if (DEFS) return DEFS;
  let s = `<pattern id="sea-bg" width="0.4" height="0.4" patternUnits="userSpaceOnUse">
  <rect width="0.4" height="0.4" fill="#2f7fc0"/>
  <path d="M0 0.1 q0.05 -0.03 0.1 0 t0.1 0 t0.1 0 t0.1 0" fill="none" stroke="#bfe3f7" stroke-opacity="0.3" stroke-width="0.012"/>
  <path d="M0.2 0.3 q0.05 -0.03 0.1 0 t0.1 0 t0.1 0" fill="none" stroke="#bfe3f7" stroke-opacity="0.3" stroke-width="0.012"/>
</pattern>
<clipPath id="hex-clip"><polygon points="${hexPoints(0.97)}"/></clipPath>
<linearGradient id="g-parch" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#f4e7c5"/>
  <stop offset="1" stop-color="#d9bf8c"/>
</linearGradient>`;
  for (const [k, c] of Object.entries(TERRAIN_COLOR)) {
    s += `<radialGradient id="g-${k}" cx="0.5" cy="0.45" r="0.6">` +
      `<stop offset="0" stop-color="${lighten(c, 0.25)}"/>` +
      `<stop offset="0.7" stop-color="${c}"/>` +
      `<stop offset="1" stop-color="${darken(c, 0.25)}"/></radialGradient>`;
  }
  return (DEFS = s);
}

// ---------------------------------------------------------------- terrain

// Resource tiles show their card art (one picture per resource everywhere); other land shows a game-icons symbol.
const RES_OF = { forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'stone', desert: 'desert', gold: 'gold' };
const TERRAIN_GI = { fog: 'compass', lake: 'fish', swamp: 'swamp', oasis: 'oasis', castle: 'castle', quarry: 'marble', glassworks: 'glass', trade: 'crate' };

const NO_GRASS = new Set(['fog', 'lake']); // no grass on fog or water

const terrainMemo = memo(drawTerrain, 400);
export function terrainArt(terrain, seed = 1) { return terrainMemo(terrain + '|' + seed, terrain, seed); }

function drawTerrain(terrain, seed) {
  const base = TERRAIN_COLOR[terrain];
  const key = RES_OF[terrain], name = TERRAIN_GI[terrain];
  if (!base || !(key || name || terrain === 'sea')) return '<g class="terrain-art"></g>';
  const r = prng(seed);
  // stipple texture
  let dots = '';
  for (let i = 0; i < 34; i++) {
    const x = (r() - 0.5) * 1.5, y = (r() - 0.5) * 1.6;
    dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(0.008 + r() * 0.012)}" fill="${r() < 0.5 ? '#000' : '#fff'}" opacity="${f(0.07 + r() * 0.08)}"/>`;
  }
  if (terrain === 'sea') {
    const w = (y, x) => `<path d="M${f(x - 0.22)} ${f(y)} q${f(0.11)} ${f(-0.08)} ${f(0.22)} 0 t${f(0.22)} 0" fill="none" stroke="${lighten(base, 0.5)}" stroke-opacity="0.35" stroke-width="0.03" stroke-linecap="round"/>`;
    return `<g class="terrain-art" clip-path="url(#hex-clip)">${dots}${w(-0.3, -0.05)}${w(0.38, 0.1)}</g>`;
  }
  const tc = darken(base, 0.32);
  // tuft art is drawn in a 100-unit box: 0.0026 makes it ~0.17 tall beside the symbol
  const tuft = (sg) => `<g transform="translate(${f(sg * 0.47)} -0.14) scale(${f5(sg * 0.003)} 0.0034) translate(-50 -90)" style="color:${tc}">${ART.tuft}</g>`;
  // Symbol sits in the top part of the tile, fully clear of the number token (token top is at y 0.02).
  const S = 0.76, CY = key === 'desert' ? -0.05 : -0.41;
  const icon = key
    ? `<g transform="translate(${f(-S / 2)} ${f(CY - S / 2)}) scale(${f5(S / 100)})">${ART[key]}</g>`
    : `<path d="${giPath(name)}" transform="translate(-0.3 -0.64) scale(${f5(0.6 / 512)})" fill="${lighten(base, 0.72)}" stroke="${darken(base, 0.55)}" stroke-width="14" stroke-linejoin="round" paint-order="stroke"/>`;
  return `<g class="terrain-art" clip-path="url(#hex-clip)">` +
    `<polygon points="${hexPoints(0.95)}" fill="none" stroke="${lighten(base, 0.45)}" stroke-opacity="0.4" stroke-width="0.014"/>` +
    (NO_GRASS.has(terrain) ? '' : tuft(-1) + tuft(1)) + dots + icon + `</g>`;
}

// ---------------------------------------------------------------- number token

const tokenMemo = memo(drawToken, 64);
// oneDie: a number rolled on a single die (fish shoals), where every number is as likely: no dots and no red.
export function numberToken(n, oneDie = false) { return tokenMemo(n + (oneDie ? '|1' : ''), n, oneDie); }
function drawToken(n, oneDie) {
  const hot = !oneDie && (n === 6 || n === 8);
  const ink = hot ? '#c1121f' : '#2a2016';
  const pips = n && !oneDie ? 6 - Math.abs(7 - n) : 0;
  let p = '';
  for (let i = 0; i < pips; i++) {
    const x = (i - (pips - 1) / 2) * 0.1;   // gap about 4/5 of a dot, so 4 and 5 dots stay countable at board size
    p += `<circle cx="${f(x)}" cy="0.19" r="0.028" fill="${ink}"/>`;
  }
  return `<g class="number-token" transform="translate(0 0.31)">` +
    `<rect x="-0.29" y="-0.26" width="0.58" height="0.58" rx="0.17" fill="rgba(0,0,0,.3)" transform="translate(0.02 0.035)"/>` +
    `<rect x="-0.29" y="-0.29" width="0.58" height="0.58" rx="0.17" fill="#f6ecd0" stroke="#2a2016" stroke-width="0.035"/>` +
    `<text x="0" y="${oneDie ? 0.14 : 0.085}" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="900" font-size="${n > 9 ? 0.34 : 0.4}" fill="${ink}"${hot ? ' stroke="#c1121f" stroke-width="0.012"' : ''}>${n}</text>` +
    `${p}</g>`;
}

// ---------------------------------------------------------------- pieces

const pieceMemo = memo(drawPiece);
// Colours reach SVG attributes unescaped, so only plain hex colours (or currentColor) get through.
const safeColor = (c) => (c === 'currentColor' || /^#[0-9a-f]{6}$/i.test(c) ? c : '#888888');
export function piece(kind, color) { color = safeColor(color); return pieceMemo(kind + '|' + color, kind, color); }

// Pieces look like painted wooden blocks seen from the front right: the front face in the player's
// colour, the right side darker, the roof lighter, every face outlined in the same ink, and a soft
// shadow where the piece meets the board.
const OL = `stroke="${INK}" stroke-width="0.02" stroke-linejoin="round"`;
const DEPTH = [0.085, -0.05];                     // how far the right side runs back (and up)
// 'currentColor' works too (UI icons take the colour of their text): the shades become colour mixes.
const cmix = (pct, to) => `color-mix(in srgb, currentColor ${pct}%, ${to})`;
const tones = (c) => (c === 'currentColor'
  ? { front: c, side: cmix(74, '#000'), top: cmix(76, '#fff'), dark: cmix(50, '#000') }
  : { front: c, side: darken(c, 0.26), top: lighten(c, 0.24), dark: darken(c, 0.5) });
const poly = (pts, fill, extra = '') => `<path d="M${pts.map((q) => f(q[0]) + ' ' + f(q[1])).join(' L')} Z" fill="${fill}" ${OL}${extra}/>`;
const shade = (cx, cy, rx, ry) => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="#000" opacity="0.24"/>`;
// A gabled block: front gable from x0 to x1, walls from base up to eave, ridge at peak.
function gable(x0, x1, base, eave, peak, T) {
  const [dx, dy] = DEPTH, ax = (x0 + x1) / 2;
  return poly([[x1, base], [x1 + dx, base + dy], [x1 + dx, eave + dy], [x1, eave]], T.side) +
    poly([[ax, peak], [x1, eave], [x1 + dx, eave + dy], [ax + dx, peak + dy]], T.top) +
    poly([[x0, base], [x1, base], [x1, eave], [ax, peak], [x0, eave]], T.front);
}
// An arched opening (door or window) on a front face. A door ends 0.01 above the base: on the outline's inner edge, not over it.
const arch = (x, y, w, h, fill = INK) => `<path d="M${f(x)} ${f(y + h)} V${f(y + w / 2)} A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(x + w)} ${f(y + w / 2)} V${f(y + h)} Z" fill="${fill}"/>`;
// A small window on the side face, slanted to match it.
const sideWin = (x, y, w, h, fill) => { const k = DEPTH[1] / DEPTH[0]; return `<path d="M${f(x)} ${f(y)} L${f(x + w)} ${f(y + w * k)} V${f(y + w * k - h)} L${f(x)} ${f(y - h)} Z" fill="${fill}"/>`; };

function drawPiece(kind, color) {
  const T = tones(color);
  switch (kind) {
    case 'settlement':
      return `<g transform="translate(0.003 0.028)">${shade(0, 0.098, 0.15, 0.04)}` +
        gable(-0.125, 0.035, 0.11, -0.005, -0.115, T) +
        sideWin(0.062, 0.045, 0.032, 0.04, T.dark) + arch(-0.068, 0.04, 0.046, 0.06, T.dark) + '</g>';

    case 'city':
      // A tall gabled hall on the left joined to a lower house on the right, each with its door.
      return `<g transform="translate(-0.008 0.065)">${shade(0.005, 0.098, 0.2, 0.045)}` +
        gable(-0.17, -0.03, 0.11, -0.09, -0.19, T) +
        gable(-0.03, 0.1, 0.11, 0.005, -0.08, T) +
        arch(-0.122, -0.06, 0.044, 0.07, T.dark) + arch(-0.124, 0.03, 0.048, 0.07, T.dark) +
        arch(0.014, 0.04, 0.042, 0.06, T.dark) + sideWin(0.128, 0.06, 0.03, 0.04, T.dark) + '</g>';

    case 'tower':
      return `<g transform="translate(0.14 -0.2)">${poly([[-0.06, 0.12], [0.04, 0.12], [0.04, -0.12], [-0.06, -0.12]], T.front)}` +
        `${poly([[0.04, 0.12], [0.09, 0.09], [0.09, -0.15], [0.04, -0.12]], T.side)}${poly([[-0.06, -0.12], [0.04, -0.12], [0.09, -0.15], [-0.01, -0.15]], T.top)}` +
        `${arch(-0.03, 0.0, 0.04, 0.07, T.dark)}</g>`;

    case 'ship':
    case 'pirate': {
      const pirate = kind === 'pirate';
      const hull = pirate ? '#2c2723' : color, band = pirate ? '#1a1714' : T.side;
      const sail = pirate ? '#3f3a35' : '#f3ead2', sailShade = pirate ? '#332e2a' : '#dccfae';
      const hullD = 'M-0.2 -0.01 L0.21 -0.03 Q0.18 0.1 0.06 0.115 H-0.12 Q-0.18 0.1 -0.2 -0.01 Z';
      return `<g transform="translate(0 0.06)">${shade(0, 0.115, 0.2, 0.035)}` +
        `<path d="${hullD}" fill="${hull}"/>` +
        `<path d="M-0.186 0.055 H0.185 Q0.15 0.11 0.06 0.115 H-0.12 Q-0.17 0.1 -0.186 0.055 Z" fill="${band}"/>` +
        `<path d="${hullD}" fill="none" ${OL}/>` +
        `<path d="M0 -0.02 V-0.3" stroke="${INK}" stroke-width="0.022" stroke-linecap="round"/>` +
        `<path d="M0.014 -0.27 Q0.14 -0.17 0.16 -0.045 H0.014 Z" fill="${sail}" ${OL}/>` +
        `<path d="M0.014 -0.13 Q0.11 -0.12 0.155 -0.06 L0.16 -0.045 H0.014 Z" fill="${sailShade}"/>` +
        `<path d="M-0.014 -0.21 Q-0.1 -0.13 -0.14 -0.045 H-0.014 Z" fill="${sail}" ${OL}/>` +
        (pirate ? `<circle cx="0.07" cy="-0.13" r="0.03" fill="#e9e1cf"/><circle cx="0.06" cy="-0.134" r="0.008" fill="#2c2723"/><circle cx="0.08" cy="-0.134" r="0.008" fill="#2c2723"/>` : '') +
        `<path d="M0.008 -0.3 L0.1 -0.278 L0.008 -0.256 Z" fill="${pirate ? '#1a1714' : color}" ${OL}/></g>`;
    }

    case 'robber':
      // A turned wooden pawn: wide foot, cone body, collar and a round head.
      return `<g>${shade(0, 0.13, 0.14, 0.04)}` +
        `<ellipse cx="0" cy="0.12" rx="0.115" ry="0.035" fill="${T.side}" ${OL}/>` +
        `<path d="M-0.1 0.115 Q-0.09 0.0 -0.03 -0.05 H0.03 Q0.09 0.0 0.1 0.115 Q0 0.15 -0.1 0.115 Z" fill="${color}" ${OL}/>` +
        `<path d="M0.03 -0.05 Q0.09 0.0 0.1 0.115 Q0.06 0.13 0.03 0.132 Q0.06 0.03 0.012 -0.05 Z" fill="${T.side}"/>` +
        `<path d="M-0.06 0.09 Q-0.055 0.0 -0.02 -0.035" fill="none" stroke="${T.top}" stroke-width="0.016" stroke-linecap="round"/>` +
        `<ellipse cx="0" cy="-0.055" rx="0.058" ry="0.02" fill="${T.side}" ${OL}/>` +
        `<circle cx="0" cy="-0.12" r="0.062" fill="${color}" ${OL}/>` +
        `<path d="M0.0098 -0.1812 A0.062 0.062 0 1 1 -0.0318 -0.0668 A0.062 0.062 0 0 0 0.0098 -0.1812 Z" fill="${T.side}"/><circle cx="0" cy="-0.12" r="0.062" fill="none" ${OL}/>` +
        `<circle cx="-0.022" cy="-0.142" r="0.014" fill="${T.top}"/></g>`;

    default:
      return '<g></g>';
  }
}

/**
 * A stone wall around a city, seen from the same side and drawn to the same size as the city (piece('city')):
 * 'back' goes behind the city (the ground inside and the far walls), 'front' before it (the near wall with its gate, and the right side).
 */
export function cityWall(part) {
  const S = tones('#aaa294'), [ux, uy] = DEPTH, K = 2.35, H = 0.072, M = 0.03; // K: how deep the yard is, H: how high the wall, M: its battlements
  const x0 = -0.268, x1 = 0.13, y = 0.178, dx = ux * K, dy = uy * K;
  const teeth = (ax, ay, bx, by, n) => { // the top edge from a to b, with n battlements
    const q = []; for (let i = 0; i < n * 2 - 1; i++) { const a = i / (n * 2 - 1), b = (i + 1) / (n * 2 - 1), up = i % 2 ? 0 : M; q.push([ax + (bx - ax) * a, ay + (by - ay) * a - up], [ax + (bx - ax) * b, ay + (by - ay) * b - up]); }
    return q;
  };
  const side = (ax, ay, bx, by, n, fill) => poly([[bx, by], [ax, ay], ...teeth(ax, ay - H, bx, by - H, n)], fill);
  const body = part === 'back'
    ? `<path d="M${f(x0)} ${f(y)} L${f(x1)} ${f(y)} L${f(x1 + dx)} ${f(y + dy)} L${f(x0 + dx)} ${f(y + dy)} Z" fill="#000" opacity="0.28" transform="translate(0.02 0.022)"/>` +
      poly([[x0, y], [x1, y], [x1 + dx, y + dy], [x0 + dx, y + dy]], '#8d8470') +
      side(x0 + dx, y + dy, x1 + dx, y + dy, 6, S.side) + side(x0, y, x0 + dx, y + dy, 4, S.dark)
    : side(x1, y, x1 + dx, y + dy, 4, S.side) + side(x0, y, x1, y, 7, S.front) +
      `<path d="M${f(x0 + 0.02)} ${f(y - 0.037)} H${f(x1 - 0.02)}" stroke="${S.side}" stroke-width="0.012" stroke-dasharray="0.05 0.022"/>` +
      arch(-0.1, y - 0.06, 0.062, 0.05);
  return `<g transform="translate(-0.008 0.065)">${body}</g>`;
}

const DOMES = { science: '#3c9a4a', politics: '#3b6fd1' }; // as TRACK_COLOR in glyph.js; trade is gold
// Where a metropolis stands on its city (drawn behind it): the dome over the lower house, its tip below the number of the tile above.
export const METRO_AT = 'translate(0.1 0.155) scale(0.62)';
// The two together, as on the board, for icons and the rulebook.
export const metropolisCity = (color) => `<g transform="${METRO_AT}">${modPiece('metropolis', color)}</g>${piece('city', color)}`;

// Extra pieces from expansions. Drawn around (0,0), roughly 0.4 wide, like piece().
const modMemo = memo(drawModPiece, 400);
export function modPiece(kind, color = '#9a9a9a', { label, dim, track } = {}) {
  color = safeColor(color);
  return modMemo(kind + '|' + color + '|' + label + '|' + (dim ? 1 : 0) + '|' + track, kind, color, label, dim, track);
}
function drawModPiece(kind, color, label, dim, track) {
  const faded = dim && kind === 'knight' && color[0] === '#';
  const c = faded ? mix(color, '#8f8b84', 0.42) : color;
  const T = tones(c);
  const thin = `stroke="${INK}" stroke-width="0.014" stroke-linejoin="round" stroke-linecap="round"`;
  const C = (x, y, r, fill = c) => `<circle cx="${f(x)}" cy="${f(y)}" r="${r}" fill="${fill}" ${OL}/>`;
  const E = (x, y, rx, ry, fill, st = OL) => `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}" ${st}/>`;
  const P = (d, fill = c, st = OL) => `<path d="${d}" fill="${fill}" ${st}/>`;
  const T2 = (txt, x, y, size, fill = INK) => `<text x="${f(x)}" y="${f(y)}" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="bold" font-size="${size}" fill="${fill}">${esc(txt)}</text>`;
  // A wooden pawn (foot, cone body, head) like the robber, for people pieces. Returns the parts so hats can sit on top.
  const pawn = (x, y, s, col) => {
    const t = tones(col);
    return `<g transform="translate(${f(x)} ${f(y)}) scale(${s})">` +
      E(0, 0.12, 0.1, 0.03, t.side) +
      P('M-0.088 0.115 Q-0.08 0.01 -0.028 -0.04 H0.028 Q0.08 0.01 0.088 0.115 Q0 0.145 -0.088 0.115 Z', col) +
      P('M0.028 -0.04 Q0.08 0.01 0.088 0.115 Q0.055 0.128 0.028 0.13 Q0.05 0.03 0.01 -0.04 Z', t.side, '') +
      C(0, -0.1, 0.056, col) + `<circle cx="-0.02" cy="-0.12" r="0.012" fill="${t.top}"/></g>`;
  };
  const badge = (txt, x, y, fill = CANVAS) => C(x, y, 0.055, fill) + T2(txt, x, y + 0.029, 0.085); // a count or a level
  const WOOD = '#a8743a', STONE = '#b9b2a2', GOLD = '#e0b23a', CANVAS = '#f3ead2';
  let g;
  switch (kind) {
    case 'knight': {
      // A great helm in the owner's colour. Level 2 adds a plume, level 3 a gold crown; the badge gives the level.
      // Ready for action: a drawn sword and a gold badge. Idle (dim): no sword, a faded helm and a grey badge, still in the owner's colour.
      const lv = Math.max(1, Math.min(3, +label || 1));
      g = shade(0, 0.125, 0.14, 0.035) +
        (label != null && !dim ? P('M-0.168 0.06 V-0.17 L-0.148 -0.215 L-0.128 -0.17 V0.06 Z', '#dfe3e6', thin) + P('M-0.195 0.05 H-0.1 V0.078 H-0.195 Z', GOLD, thin) + P('M-0.16 0.078 H-0.136 V0.125 H-0.16 Z', '#7a5230', thin) : '') +
        (lv >= 2 ? P('M0.0 -0.15 Q0.02 -0.25 0.12 -0.25 Q0.09 -0.22 0.08 -0.19 Q0.06 -0.15 0.03 -0.14 Z', CANVAS, thin) : '') +
        P('M-0.11 0.12 V-0.03 Q-0.11 -0.16 0 -0.16 Q0.11 -0.16 0.11 -0.03 V0.12 Q0 0.14 -0.11 0.12 Z', c) +
        P('M0.04 -0.155 Q0.11 -0.13 0.11 -0.03 V0.12 Q0.08 0.128 0.05 0.13 Q0.07 0.0 0.04 -0.155 Z', T.side, '') +
        `<path d="M-0.075 -0.06 Q-0.07 -0.12 -0.02 -0.135" stroke="${T.top}" stroke-width="0.016" fill="none" stroke-linecap="round"/>` +
        (lv >= 3 ? P('M-0.108 -0.07 L-0.122 -0.15 L-0.06 -0.118 L0 -0.178 L0.06 -0.118 L0.122 -0.15 L0.108 -0.07 Q0 -0.088 -0.108 -0.07 Z', GOLD, thin) : '') +
        `<path d="M-0.085 -0.03 H0.085" stroke="${INK}" stroke-width="0.03" stroke-linecap="round"/>` +
        `<path d="M0 -0.03 V0.085" stroke="${INK}" stroke-width="0.022" stroke-linecap="round"/>` +
        `<circle cx="-0.045" cy="0.04" r="0.01" fill="${INK}"/><circle cx="-0.045" cy="0.075" r="0.01" fill="${INK}"/><circle cx="0.045" cy="0.04" r="0.01" fill="${INK}"/><circle cx="0.045" cy="0.075" r="0.01" fill="${INK}"/>` +
        (label != null ? badge(lv, 0.115, 0.09, dim ? '#bdb6a8' : '#f4cf5c') : '');
      break;
    }
    case 'wall':
      g = cityWall('back') + cityWall('front'); // on a button or in the book; the board puts the city in between
      break;
    case 'metropolis': {
      // A tall tower with a round dome in the color of its track (gold for trade) on a ledge; the board draws it behind the city, inside the wall, so it rises over the roofs.
      const roof = DOMES[track] || GOLD, t2 = tones(roof), x0 = -0.055, x1 = 0.03, dx = 0.05, dy = -0.03, y = -0.15, cx = (x0 + x1 + dx) / 2, cy = y + dy / 2 - 0.022; // cx, cy: the middle of the tower's top
      const box = (a, lo, hi, col) => poly([[x0 - a, lo], [x1 + a, lo], [x1 + a, hi], [x0 - a, hi]], col.front) + poly([[x1 + a, lo], [x1 + dx + a, lo + dy], [x1 + dx + a, hi + dy], [x1 + a, hi]], col.side);
      g = `<g transform="translate(-0.03 -0.2) scale(1.35)">` + box(0, 0.12, y, T) + arch(-0.034, -0.1, 0.042, 0.062, T.dark) +
        box(0.012, y + 0.012, y - 0.012, T) + poly([[x0 - 0.012, y - 0.012], [x1 + 0.012, y - 0.012], [x1 + dx + 0.012, y - 0.012 + dy], [x0 + dx - 0.012, y - 0.012 + dy]], T.top) +
        P(`M${f(cx - 0.058)} ${f(cy)} C${f(cx - 0.066)} ${f(cy - 0.07)} ${f(cx - 0.03)} ${f(cy - 0.092)} ${f(cx)} ${f(cy - 0.112)} C${f(cx + 0.03)} ${f(cy - 0.092)} ${f(cx + 0.066)} ${f(cy - 0.07)} ${f(cx + 0.058)} ${f(cy)} Q${f(cx)} ${f(cy + 0.026)} ${f(cx - 0.058)} ${f(cy)} Z`, roof) +
        P(`M${f(cx)} ${f(cy - 0.1)} C${f(cx + 0.026)} ${f(cy - 0.084)} ${f(cx + 0.056)} ${f(cy - 0.066)} ${f(cx + 0.049)} ${f(cy - 0.003)} Q${f(cx + 0.036)} ${f(cy + 0.004)} ${f(cx + 0.02)} ${f(cy + 0.005)} Q${f(cx + 0.034)} ${f(cy - 0.06)} ${f(cx)} ${f(cy - 0.1)} Z`, t2.side, '') +
        `<path d="M${f(cx - 0.036)} ${f(cy - 0.022)} Q${f(cx - 0.038)} ${f(cy - 0.055)} ${f(cx - 0.02)} ${f(cy - 0.074)}" fill="none" stroke="${t2.top}" stroke-width="0.012" stroke-linecap="round"/>` +
        `<path d="M${f(cx)} ${f(cy - 0.112)} V${f(cy - 0.145)}" stroke="${INK}" stroke-width="0.016" stroke-linecap="round"/><circle cx="${f(cx)}" cy="${f(cy - 0.152)}" r="0.014" fill="${GOLD}" ${thin}/></g>`;
      break;
    }
    case 'merchant':
      g = shade(0, 0.13, 0.13, 0.035) + pawn(0, 0, 1, c) +
        E(0, -0.135, 0.085, 0.022, T.dark) + P('M-0.045 -0.14 Q-0.04 -0.2 0 -0.2 Q0.04 -0.2 0.045 -0.14 Z', T.dark) +
        C(0.1, 0.08, 0.04, GOLD) + `<circle cx="0.1" cy="0.08" r="0.022" fill="none" stroke="${INK}" stroke-width="0.008"/>`;
      break;
    case 'barbarian':
      g = shade(0, 0.13, 0.13, 0.035) + pawn(0, 0, 1, '#6b3a2a') +
        P('M-0.058 -0.1 Q-0.058 -0.165 0 -0.165 Q0.058 -0.165 0.058 -0.1 Z', '#8a8f98') +
        P('M-0.052 -0.13 Q-0.1 -0.14 -0.11 -0.2 Q-0.085 -0.16 -0.045 -0.155 Z', CANVAS, thin) +
        P('M0.052 -0.13 Q0.1 -0.14 0.11 -0.2 Q0.085 -0.16 0.045 -0.155 Z', CANVAS, thin) +
        `<path d="M0.12 0.13 V-0.06" stroke="${INK}" stroke-width="0.02" stroke-linecap="round"/>` + P('M0.12 -0.06 Q0.17 -0.05 0.17 -0.0 Q0.14 -0.02 0.12 -0.01 Z', '#8a8f98', thin);
      break;
    case 'castle': {
      const st = tones(STONE);
      const top = [[-0.15, -0.06], [-0.15, -0.1], [-0.1, -0.1], [-0.1, -0.075], [-0.05, -0.075], [-0.05, -0.1], [0.0, -0.1], [0.0, -0.075], [0.05, -0.075], [0.05, -0.1], [0.1, -0.1], [0.1, -0.06]];
      g = shade(0.02, 0.13, 0.2, 0.04) +
        poly([[0.1, 0.13], [0.165, 0.092], [0.165, -0.098], [0.1, -0.06]], st.side) +
        poly([[-0.15, 0.13], [0.1, 0.13], ...top.slice().reverse()], st.front) +
        arch(-0.05, 0.03, 0.06, 0.1, INK) +
        `<path d="M0.13 -0.08 V-0.3" stroke="${INK}" stroke-width="0.018" stroke-linecap="round"/>` + P('M0.13 -0.3 H0.25 L0.215 -0.255 L0.25 -0.21 H0.13 Z', c);
      break;
    }
    case 'wagon':
      g = shade(0, 0.13, 0.2, 0.035) +
        poly([[-0.16, 0.06], [0.11, 0.06], [0.11, -0.04], [-0.16, -0.04]], c) +
        poly([[0.11, 0.06], [0.16, 0.03], [0.16, -0.07], [0.11, -0.04]], T.side) +
        P('M-0.15 -0.04 Q-0.15 -0.18 -0.02 -0.18 Q0.11 -0.18 0.11 -0.04 Z', CANVAS) +
        P('M0.11 -0.04 Q0.11 -0.18 -0.02 -0.18 Q0.15 -0.2 0.155 -0.07 L0.16 -0.07 Z', '#d8ccb0') +
        `<path d="M-0.08 -0.17 V-0.04 M0.03 -0.175 V-0.04" stroke="${INK}" stroke-width="0.01" opacity="0.5"/>` +
        C(-0.1, 0.08, 0.045, '#7a5230') + C(0.07, 0.08, 0.045, '#7a5230') +
        `<circle cx="-0.1" cy="0.08" r="0.012" fill="${INK}"/><circle cx="0.07" cy="0.08" r="0.012" fill="${INK}"/>` +
        `<path d="M0.16 0.0 L0.23 0.03" stroke="${INK}" stroke-width="0.018" stroke-linecap="round"/>`;
      break;
    case 'settler':
      g = shade(0.03, 0.13, 0.17, 0.035) + pawn(-0.04, 0, 1, c) +
        poly([[0.03, 0.12], [0.15, 0.12], [0.15, 0.02], [0.03, 0.02]], WOOD) + poly([[0.15, 0.12], [0.19, 0.095], [0.19, -0.005], [0.15, 0.02]], tones(WOOD).side) +
        poly([[0.03, 0.02], [0.15, 0.02], [0.19, -0.005], [0.07, -0.005]], tones(WOOD).top) +
        `<path d="M0.03 0.07 H0.15" stroke="${INK}" stroke-width="0.01"/>`;
      break;
    case 'crew':
      g = shade(0, 0.13, 0.18, 0.035) + pawn(-0.065, -0.02, 0.85, c) + pawn(0.07, 0.01, 0.85, T.top);
      break;
    case 'ship2': {
      const hullD = 'M-0.22 -0.01 L0.23 -0.03 Q0.2 0.1 0.07 0.115 H-0.13 Q-0.2 0.1 -0.22 -0.01 Z';
      g = `<g transform="translate(0 0.06)">${shade(0, 0.115, 0.22, 0.035)}<path d="${hullD}" fill="${c}"/>` +
        `<path d="M-0.205 0.055 H0.205 Q0.17 0.11 0.07 0.115 H-0.13 Q-0.19 0.1 -0.205 0.055 Z" fill="${T.side}"/><path d="${hullD}" fill="none" ${OL}/>` +
        `<path d="M-0.07 -0.02 V-0.26 M0.08 -0.025 V-0.32" stroke="${INK}" stroke-width="0.02" stroke-linecap="round"/>` +
        P('M-0.058 -0.24 Q0.03 -0.16 0.04 -0.05 H-0.058 Z', CANVAS) + P('M0.092 -0.3 Q0.19 -0.2 0.2 -0.05 H0.092 Z', CANVAS) +
        P('M0.088 -0.32 L0.17 -0.3 L0.088 -0.28 Z', c) + P('M-0.074 -0.26 L-0.0 -0.244 L-0.074 -0.228 Z', c) + '</g>';
      break;
    }
    case 'flag':
      g = shade(-0.06, 0.135, 0.08, 0.025) + E(-0.06, 0.12, 0.06, 0.022, tones(WOOD).side) +
        `<path d="M-0.06 0.13 V-0.24" stroke="${INK}" stroke-width="0.024" stroke-linecap="round"/>` +
        P('M-0.06 -0.24 Q0.03 -0.27 0.15 -0.22 Q0.11 -0.17 0.15 -0.1 Q0.04 -0.14 -0.06 -0.1 Z', c) +
        P('M-0.06 -0.24 Q0.03 -0.27 0.15 -0.22 L0.14 -0.205 Q0.03 -0.245 -0.06 -0.215 Z', T.top, '');
      break;
    case 'bridge': {
      const w = tones(WOOD);
      g = shade(0, 0.13, 0.22, 0.035) +
        P('M-0.22 0.13 V0.06 Q0 -0.1 0.22 0.06 V0.13 H0.16 V0.09 Q0 -0.03 -0.16 0.09 V0.13 Z', w.side) +
        P('M-0.22 0.06 Q0 -0.1 0.22 0.06 L0.25 0.035 Q0.03 -0.13 -0.19 0.035 Z', w.top, thin) +
        `<path d="M-0.12 0.0 L-0.09 -0.025 M-0.04 -0.03 L-0.01 -0.055 M0.04 -0.03 L0.07 -0.055 M0.12 0.0 L0.15 -0.025" stroke="${INK}" stroke-width="0.01" opacity="0.6"/>` +
        P('M-0.222 0.06 V-0.045 H-0.178 V0.03 Z') + P('M0.178 0.03 V-0.045 H0.222 V0.06 Z');
      break;
    }
    case 'span': {
      // The same bridge from above, lying along its path and across the river; the owner's road runs over it. Not built yet (dim): only the outline of the planks.
      const w = tones(WOOD), at = [-0.24, -0.16, -0.08, 0, 0.08, 0.16, 0.24];
      const rail = (y) => `<rect x="-0.31" y="${f(y - 0.021)}" width="0.62" height="0.042" rx="0.015" fill="${c}" ${thin}/>`;
      if (dim) return `<g><rect x="-0.28" y="-0.14" width="0.56" height="0.28" rx="0.03" fill="#fffaf0" fill-opacity="0.45" stroke="${INK}" stroke-width="0.02" stroke-dasharray="0.05 0.035"/><path d="${at.slice(1, -1).map((x) => `M${x} -0.1 V0.1`).join(' ')}" stroke="${INK}" stroke-width="0.012" opacity="0.6"/></g>`;
      return `<g><rect x="-0.28" y="-0.15" width="0.56" height="0.3" rx="0.02" fill="${w.top}" ${OL}/><path d="${at.map((x) => `M${x} -0.15 V0.15`).join(' ')}" stroke="${w.dark}" stroke-width="0.012"/>${rail(-0.155)}${rail(0.155)}</g>`;
    }
    case 'camel':
      g = shade(0, 0.14, 0.17, 0.03) + P('M-0.1 0.03 H-0.068 V0.13 H-0.1 Z M0.045 0.03 H0.077 V0.13 H0.045 Z', '#a8844e', thin) +
        P('M-0.16 0.14 V0.03 Q-0.17 -0.03 -0.12 -0.05 Q-0.09 -0.15 -0.04 -0.06 Q0.0 -0.14 0.05 -0.05 Q0.09 -0.04 0.11 -0.12 Q0.12 -0.2 0.16 -0.2 Q0.2 -0.2 0.2 -0.16 L0.16 -0.14 Q0.15 -0.06 0.13 0.02 V0.14 H0.095 V0.05 H-0.12 V0.14 Z', '#c9a05a') +
        `<circle cx="0.168" cy="-0.178" r="0.011" fill="${INK}"/>` +
        P('M-0.1 -0.06 Q-0.02 -0.03 0.04 -0.05 L0.03 0.0 Q-0.03 0.02 -0.1 0.0 Z', c, thin);
      break;
    case 'fish':
      if (label != null) { // a lake: the numbers it pays on, where other tiles have theirs
        const t = String(label).split(' '), w = t.reduce((a, x) => a + (x.length > 1 ? 0.15 : 0.095), 0.1);
        g = `<rect x="${f(-w / 2)}" y="-0.085" width="${f(w)}" height="0.2" rx="0.07" fill="#000" opacity="0.3" transform="translate(0.012 0.02)"/>` +
          `<rect x="${f(-w / 2)}" y="-0.095" width="${f(w)}" height="0.2" rx="0.07" fill="#f6ecd0" stroke="#2a2016" stroke-width="0.022"/>` + `<text x="0" y="0.055" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="900" font-size="0.145" word-spacing="0.03" fill="#2a2016">${esc(label)}</text>`;
        break;
      }
      g = shade(0, 0.1, 0.16, 0.03) +
        P('M-0.17 0.0 Q-0.04 -0.13 0.09 0.0 Q-0.04 0.13 -0.17 0.0 Z', '#7fb3c9') + P('M0.075 0.0 L0.18 -0.08 Q0.16 0.0 0.18 0.08 Z', '#6a9db3') +
        P('M-0.06 -0.07 Q-0.02 -0.11 0.03 -0.07 Z', '#6a9db3', thin) +
        `<path d="M-0.1 -0.04 Q-0.07 0.0 -0.1 0.04" stroke="${INK}" stroke-width="0.01" fill="none"/><circle cx="-0.125" cy="-0.015" r="0.014" fill="${INK}"/>` +
        `<path d="M-0.04 0.0 Q0.0 0.035 0.05 0.0" stroke="#e8f2f6" stroke-width="0.012" fill="none" opacity="0.8"/>`;
      break;
    case 'boot':
      g = shade(0.02, 0.14, 0.15, 0.03) +
        P('M-0.08 -0.16 H0.04 V0.02 Q0.04 0.04 0.07 0.05 Q0.16 0.07 0.16 0.12 V0.14 H-0.08 Z', '#7a4a24') +
        P('M-0.09 -0.18 H0.05 V-0.14 H-0.09 Z', '#5e3818') + `<path d="M-0.08 0.115 H0.16" stroke="${INK}" stroke-width="0.012"/>` +
        `<path d="M-0.05 -0.1 V0.08" stroke="#a06a3c" stroke-width="0.014" stroke-linecap="round" opacity="0.8"/>`;
      break;
    case 'spice':
      g = shade(0, 0.13, 0.14, 0.03) +
        P('M-0.06 -0.08 Q-0.13 -0.02 -0.12 0.08 Q-0.11 0.14 0 0.14 Q0.11 0.14 0.12 0.08 Q0.13 -0.02 0.06 -0.08 Z', '#c9a36a') +
        P('M0.06 -0.08 Q0.13 -0.02 0.12 0.08 Q0.11 0.14 0.02 0.14 Q0.08 0.06 0.03 -0.08 Z', '#a8844e', '') +
        P('M-0.07 -0.08 Q-0.09 -0.14 -0.04 -0.16 Q0 -0.13 0.04 -0.16 Q0.09 -0.14 0.07 -0.08 Z', '#c2622a', thin) +
        `<path d="M-0.065 -0.08 H0.065" stroke="${INK}" stroke-width="0.016" stroke-linecap="round"/>` +
        C(0.0, 0.04, 0.035, '#c2622a') + (label != null ? badge(label, 0.115, 0.09) : '');
      break;
    case 'lair':
      g = shade(0, 0.13, 0.19, 0.035) +
        P('M-0.18 0.13 Q-0.17 -0.02 -0.08 -0.1 Q0 -0.15 0.08 -0.1 Q0.17 -0.02 0.18 0.13 Z', '#6b6660') +
        P('M0.08 -0.1 Q0.17 -0.02 0.18 0.13 H0.1 Q0.12 0.0 0.05 -0.115 Z', '#55504b', '') +
        P('M-0.07 0.13 V0.06 Q-0.07 -0.02 0 -0.02 Q0.07 -0.02 0.07 0.06 V0.13 Z', '#1e1a17') +
        `<circle cx="0" cy="0.05" r="0.035" fill="${SNOW}"/><rect x="-0.022" y="0.075" width="0.044" height="0.025" fill="${SNOW}"/>` +
        `<circle cx="-0.013" cy="0.048" r="0.01" fill="#1e1a17"/><circle cx="0.013" cy="0.048" r="0.01" fill="#1e1a17"/>`;
      break;
    case 'coin': {
      const t2 = tones(GOLD);
      g = shade(0, 0.09, 0.15, 0.035) +
        P('M-0.14 -0.01 V0.03 A0.14 0.09 0 0 0 0.14 0.03 V-0.01 Z', t2.side) + E(0, -0.01, 0.14, 0.09, GOLD) +
        E(0, -0.01, 0.095, 0.058, 'none', `stroke="${t2.side}" stroke-width="0.016"`) +
        P('M0 -0.05 L0.012 -0.022 L0.042 -0.02 L0.018 -0.002 L0.026 0.027 L0 0.01 L-0.026 0.027 L-0.018 -0.002 L-0.042 -0.02 L-0.012 -0.022 Z', t2.top, thin) + (label != null ? badge(label, 0.125, 0.07) : '');
      break;
    }
    default:
      g = shade(0, 0.1, 0.12, 0.03) + C(0, 0, 0.1) + (label != null ? T2(label, 0, 0.04, 0.12, /^#[ef]/i.test(c) ? INK : '#fff') : '');
  }
  return `<g>${g}</g>`;
}

const roadMemo = memo(drawRoad, 64);
export function road(color) { color = safeColor(color); return roadMemo(color, color); }
function drawRoad(color) {
  // A wooden stick: lit top edge, shaded bottom edge, square-ish ends.
  const T = tones(color);
  return `<g><rect x="-0.355" y="-0.045" width="0.71" height="0.09" rx="0.018" fill="${color}"/>` +
    `<rect x="-0.345" y="-0.04" width="0.69" height="0.026" rx="0.01" fill="${T.top}"/>` +
    `<rect x="-0.345" y="0.017" width="0.69" height="0.023" rx="0.01" fill="${T.side}"/>` +
    `<rect x="-0.355" y="-0.045" width="0.71" height="0.09" rx="0.018" fill="none" stroke="${INK}" stroke-width="0.02"/></g>`;
}

// ---------------------------------------------------------------- harbours

/** post: the sign stands on a post of its own; false where a pier runs down behind it and holds it. */
export function harborMarker(type, ratio, post = true) {
  const res = RES_COLORS[type]?.bg;
  const col = res || '#3d6fa8';
  const icon = res && ART[type]
    ? `<g transform="translate(-0.22 -0.48) scale(0.0044)">${ART[type]}</g>`
    : `<g transform="translate(0 -0.29)" fill="none" stroke="#fff" stroke-width="0.05" stroke-linecap="round" stroke-linejoin="round"><path d="M-0.17 -0.06H0.15M0.15 -0.06l-0.07 -0.07M0.15 -0.06l-0.07 0.07M0.17 0.1H-0.15M-0.15 0.1l0.07 -0.07M-0.15 0.1l0.07 0.07"/></g>`;
  return `<g class="harbor">` +
    (post ? `<rect x="-0.07" y="0.18" width="0.14" height="0.3" fill="#6b4524" stroke="#2a1a0c" stroke-width="0.025"/>` +
    `<ellipse cx="0" cy="0.5" rx="0.2" ry="0.06" fill="#4a301a" stroke="#2a1a0c" stroke-width="0.025"/>` : '') +
    `<rect x="-0.36" y="-0.46" width="0.72" height="0.72" rx="0.15" fill="rgba(0,0,0,.35)" transform="translate(0.02 0.04)"/>` +
    `<rect x="-0.36" y="-0.5" width="0.72" height="0.72" rx="0.15" fill="${col}" stroke="#2a1a0c" stroke-width="0.045"/>` +
    icon +
    `<text x="0" y="0.15" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="900" font-size="0.25" fill="#fff" stroke="rgba(0,0,0,.55)" stroke-width="0.03" paint-order="stroke">${ratio}:1</text>` +
    `</g>`;
}

// ---------------------------------------------------------------- icons (24x24)

const star = (cx, cy, R, r, n = 5) => {
  let d = '';
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 ? r : R;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    d += `${i ? 'L' : 'M'}${f(cx + rad * Math.cos(a))} ${f(cy + rad * Math.sin(a))}`;
  }
  return d + 'Z';
};

// Resources and commodities use their card art (miniCard); these cover the other names that reach resourceIcon.
const ICONS = {
  card: `<rect x="4" y="2" width="16" height="20" rx="2" fill="#6b4e31" stroke="${INK}"/>` +
    `<rect x="6" y="4" width="12" height="16" rx="1" fill="none" stroke="#d4a82a" stroke-width="0.8"/>` +
    `<path d="M12 8 L15 12 L12 16 L9 12 Z" fill="#d4a82a" stroke="${INK}" stroke-width="0.6"/>`,
  vp: `<path d="M5 17 Q2.5 12 5 7 M19 17 Q21.5 12 19 7" fill="none" stroke="#3f6b3a" stroke-width="1.4" stroke-linecap="round"/>` +
    `<path d="${star(12, 12, 8, 3.6)}" fill="#d4a82a" stroke="${INK}" stroke-width="0.8" stroke-linejoin="round"/>`,
  spice: `<path d="M6 9 H18 L17 21 H7 Z" fill="#c2622a" stroke="${INK}" stroke-linejoin="round"/><rect x="5" y="5" width="14" height="4" rx="1" fill="#8a5a2a" stroke="${INK}"/><path d="M9 14 H15" stroke="#f0c070" stroke-width="1.4"/>`,
  tools: `<path d="M4 20 L14 10" stroke="#7a5230" stroke-width="3" stroke-linecap="round"/><path d="M11 4 H19 V9 H15 L13 7 Z" fill="#8a8f98" stroke="${INK}" stroke-linejoin="round"/>`,
  sand: `<path d="M2 18 Q8 8 13 14 Q17 10 22 18 Z" fill="#e0c88a" stroke="${INK}" stroke-linejoin="round"/>`,
  marble: `<path d="M5 8 L12 4 L19 8 V17 L12 21 L5 17 Z" fill="#ece8e0" stroke="${INK}" stroke-linejoin="round"/><path d="M8 9 L11 14 L10 18 M15 8 L13 12" fill="none" stroke="#9a948a" stroke-width="0.7"/>`,
  glass: `<path d="M8 3 H16 V7 Q20 10 20 15 Q20 21 12 21 Q4 21 4 15 Q4 10 8 7 Z" fill="#cfeee9" stroke="${INK}" stroke-linejoin="round"/><path d="M8 12 Q8 16 11 18" fill="none" stroke="#fff" stroke-width="1"/>`,
};

export function resourceIcon(name, size = 24) {
  if (RES_COLORS[name] && name !== 'devCard') return miniCard(name, undefined, { w: Math.round(size * 0.78), h: size });
  if (name === 'goldCoin') return miniCard('gold', undefined, { w: Math.round(size * 0.78), h: size });
  let body = ICONS[name];
  if (!body) {
    const ch = esc(String(name || '?').charAt(0).toUpperCase());
    body = `<circle cx="12" cy="12" r="9" fill="${CREAM}" stroke="${INK}"/><text x="12" y="16.5" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="bold" font-size="12" fill="${INK}">${ch}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">${body}</svg>`;
}
