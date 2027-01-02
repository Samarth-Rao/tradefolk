// One small picture of any game thing, drawn with the same code the board, hand and dice use.
// Used by the rulebook so every explainer shows exactly what you see in play.
//   res:wood        resource / commodity card        tile:forest    terrain hex
//   piece:city      settlement|city|ship|robber|pirate  road        a road
//   mod:knight:2    expansion piece (art.js modPiece kinds), optional label
//   token:6         number token                      harbor:wool:2 / harbor:any:3
//   die:red:3 / die:yel:5     ev:ship|science|trade|politics (event die)
//   card:back|action|science|trade|politics   ui:<icons.js name>   gi:<game-icons name>
import * as Art from './art.js';
import { card } from './cards.js';
import { uiIcon } from './icons.js';
import { gicon } from './gicons.js';

const SAMPLE = '#c0392b'; // pieces are shown in a sample player color
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
export const TRACK_COLOR = { science: '#3c9a4a', trade: '#e0a91c', politics: '#3b6fd1' };

const face = (n, cls) => { const on = PIPS[n] || []; return `<span class="die${cls ? ' ' + cls : ''}${n ? '' : ' blank'}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `<i class="${on.includes(i) ? 'on' : ''}"></i>`).join('')}</span>`; };
const faces = new Map();
export function dieFace(n, cls = '') {
  if (typeof n !== 'number') return face(n, cls);
  const key = n + '|' + cls;
  let s = faces.get(key);
  if (s === undefined) { if (faces.size > 100) faces.clear(); faces.set(key, (s = face(n, cls))); }
  return s;
}
export function eventFace(f, size = 52) {
  const inner = f === 'ship' ? gicon('longship', { size, fill: '#111' }) : TRACK_COLOR[f] ? gicon('castle', { size, fill: '#fff' }) : '<b class="q">?</b>';
  return `<span class="die ev ${f || 'blank'}" style="${TRACK_COLOR[f] ? `background:${TRACK_COLOR[f]}` : ''}">${inner}</span>`;
}

const svg = (vb, body, size) => `<svg class="gly-svg" width="${size}" height="${size}" viewBox="${vb}" aria-hidden="true" style="overflow:visible">${body}</svg>`;

const MOD_BOX = { metropolis: '-0.27 -0.3 0.54 0.54', wall: '-0.31 -0.2 0.68 0.68' }; // the ones taller or wider than the rest

export function glyph(spec, size = 30) {
  const [k, a, b] = String(spec || '').split(':');
  const box = (inner, cls = '') => `<span class="gly ${cls}" style="--gs:${size}px">${inner}</span>`;
  switch (k) {
    case 'res': return box(card(a, { w: Math.round(size * 0.72), h: size }));
    case 'card': {
      const w = Math.round(size * 0.72);
      if (TRACK_COLOR[a]) return box(`<span class="rc back" style="width:${w}px;height:${size}px;border-radius:${Math.max(3, Math.round(w * 0.14))}px;--ins:${Math.max(2, Math.round(w * 0.06))}px;background:${TRACK_COLOR[a]}">${gicon('card', { size: Math.round(w * 0.55), fill: '#fff' })}</span>`);
      return box(card(null, { w, h: size, back: a === 'action' ? 'action' : true }));
    }
    case 'piece': return box(svg('-0.27 -0.3 0.54 0.54', Art.piece(a, SAMPLE), size));
    case 'road': return box(svg('-0.4 -0.4 0.8 0.8', `<g transform="rotate(-30)">${Art.road(SAMPLE)}</g>`, size));
    case 'mod': return box(svg(MOD_BOX[a] || '-0.3 -0.34 0.6 0.6', a === 'metropolis' ? Art.metropolisCity(SAMPLE) : Art.modPiece(a, SAMPLE, { label: b }), size));
    case 'tile': {
      const col = Art.TERRAIN_COLOR[a] || '#9bb';
      return box(svg('-1 -1 2 2', `<polygon points="${Art.hexPoints(0.99)}" fill="${col}" stroke="rgba(40,28,16,.55)" stroke-width="0.04"/>${Art.terrainArt(a, 3)}`, size));
    }
    case 'token': return box(svg('-0.34 -0.34 0.68 0.68', `<g transform="translate(0 -0.31)">${Art.numberToken(+a)}</g>`, size));
    case 'harbor': return box(svg('-0.57 -0.55 1.14 1.14', Art.harborMarker(a, b || (a === 'any' ? 3 : 2)), size));
    case 'die': return box(dieFace(+b, a === 'red' ? 'red' : a === 'yel' ? 'yel' : ''), 'gly-die');
    case 'ev': return box(eventFace(a, Math.round(size * 0.62)), 'gly-die');
    case 'gi': return box(gicon(a, { size }));
    case 'ui': return box(uiIcon(a, size));
    default: return '';
  }
}

/** The way to another island, as a picture: 1 a settlement on the coast, 2 a line of ships along the edges of the sea tiles, 3 a settlement over there. */
export function crossing() {
  const w = Math.sqrt(3), hex = (x, y, t, n) => `<g transform="translate(${x * w} ${y})"><polygon points="${Art.hexPoints(0.992)}" fill="${Art.TERRAIN_COLOR[t]}" stroke="rgba(40,28,16,.55)" stroke-width="0.03"/>${Art.terrainArt(t, n)}</g>`;
  const at = (x, y, k, art) => `<g transform="translate(${x * w} ${y}) scale(${k})">${art}</g>`, step = (x, y, n) => `<g transform="translate(${x * w} ${y})"><circle r="0.24" fill="#fff" stroke="#2b2b2b" stroke-width="0.05"/><text y="0.12" text-anchor="middle" font-size="0.34" font-weight="700" fill="#2b2b2b" style="font-family:var(--font-number)">${n}</text></g>`;
  const line = [[0.5, 0.5], [1, 1], [1.5, 0.5], [2, 1], [2.5, 0.5]], ship = Art.piece('ship', SAMPLE), home = Art.piece('settlement', SAMPLE);
  return `<svg viewBox="-0.95 -1.05 7.1 3.1" aria-hidden="true">${[0.5, 1.5, 2.5].map((x, i) => hex(x, 1.5, 'sea', i)).join('')}${hex(1, 0, 'sea', 4)}${hex(2, 0, 'sea', 5)}${hex(0, 0, 'pasture', 2)}${hex(3, 0, 'gold', 3)}` +
    [[0.24, '#fffaf0'], [0.17, '#2b1a0e'], [0.11, SAMPLE]].map(([k, c]) => `<polyline points="${line.map(([x, y]) => `${x * w},${y}`).join(' ')}" fill="none" stroke="${c}" stroke-width="${k}" stroke-linejoin="round"/>`).join('') +
    line.slice(1).map(([x, y], i) => at((x + line[i][0]) / 2, (y + line[i][1]) / 2 - 0.1, 1.1, ship)).join('') + at(0.5, 0.5, 1.5, home) + at(2.5, 0.5, 1.5, home) + step(0.5, -0.12, 1) + step(1.5, -0.05, 2) + step(2.5, -0.12, 3) + '</svg>';
}

export const GLYPH_CSS = `
.gly{display:inline-flex;align-items:center;justify-content:center;width:var(--gs);height:var(--gs);flex:none;vertical-align:middle}
.gly .rc{flex:none}
.gly-die .die{width:var(--gs);height:var(--gs);padding:calc(var(--gs) * .1);border-radius:calc(var(--gs) * .18);border:2px solid #2b2b2b;box-sizing:border-box;position:relative}
.gly-die .die i{margin:1px}
.gly-die .die.ev svg{width:72%;height:72%}
`;
