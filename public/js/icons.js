import { resourceIcon, piece, modPiece, metropolisCity } from './art.js';
// Inline SVG icon set (parchment/tavern style). No deps.
const O = '#3b2a1a';
const st = `stroke="${O}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"`;
// Extra attributes replace the defaults of the same name. (A repeated attribute is dropped by the
// browser, which kept the first one: the dark default, so an icon's own stroke color was ignored.)
const withAttrs = (x) => (x ? `${[...x.matchAll(/([a-z-]+)="/g)].reduce((b, [, k]) => b.replace(new RegExp(`(^| )${k}="[^"]*"`), ''), st)} ${x}` : st);
const P = (d, f = 'none', x = '') => `<path d="${d}" fill="${f}" ${withAttrs(x)}/>`;
const R = (x, y, w, h, f, r = 1.5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${f}" ${st}/>`;
const C = (x, y, r, f) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${st}/>`;
const T = (x, y, s, f = O, sz = 10) => `<text x="${x}" y="${y}" text-anchor="middle" style="font-family:var(--font-number,Georgia,serif)" font-weight="bold" font-size="${sz}" fill="${f}">${s}</text>`;
const CRM = '#efe4cc', GOLD = '#e0b43c', RED = '#8e2a1e', WOOD = '#a9733a', STEEL = '#b9bfc4';
const cc = 'currentColor';

const ICONS = {
  cards: R(3, 5, 12, 16, CRM) .replace('<rect', '<rect transform="rotate(-8 9 13)"') + R(9, 3, 12, 16, '#e3d3ac') + P('M12 8h6M12 11h6', 'none'),
  devCard: R(5, 2.5, 14, 19, '#6b3f5e', 2) + R(7, 4.5, 10, 15, 'none', 1) + T(12, 16, '?', '#f1d88a', 12),
  vpCard: R(4, 2.5, 16, 19, CRM, 2) + P('M9 7h6v3a3 3 0 0 1-6 0zM9 8H7v1a2 2 0 0 0 2 2M15 8h2v1a2 2 0 0 1-2 2M12 13v3M9.5 17h5', GOLD),
  soldier: P('M5 20L17 5M19 20L7 5', 'none', 'stroke-width="2"') + P('M4 4l3 1-1 3zM20 4l-3 1 1 3z', STEEL) + P('M8 15a4 4 0 0 1 8 0v3H8z', STEEL) + P('M12 11v4', 'none'),
  road: R(2, 8, 20, 8, cc, 1) + P('M6 12h3M11 12h3M16 12h3', 'none', 'stroke="#efe4cc"'),
  longestRoad: P('M3 20c6 0 3-7 9-8s4-8 9-8', 'none', 'stroke-width="5" stroke="#3b2a1a"') + P('M3 20c6 0 3-7 9-8s4-8 9-8', 'none', 'stroke-width="2.6" stroke="#d9b87a"'),
  ship: P('M3 15h18l-3 5H6z', WOOD) + P('M12 3v12', 'none') + P('M12 4l7 9h-7z', CRM) + P('M12 6L6 13h6z', '#e3d3ac'),
  settlement: P('M4 11l8-7 8 7v9H4z', cc),
  city: P('M3 21V12l5-4 5 4v9zM13 21V6l4-3 4 3v15z', cc) + P('M16 10h2M16 14h2', 'none', 'stroke="#efe4cc"'),
  knight: P('M5 20v-8a7 7 0 0 1 14 0v8z', cc) + P('M8 12h8M12 12v4', 'none', 'stroke="#efe4cc"'),
  wall: R(2, 6, 20, 14, '#b7a58a', 1) + P('M2 11h20M2 15.5h20M8 11v4.5M15 6v5M8 6v0M12 15.5V20', 'none') + P('M2 6V3h4v3M10 6V3h4v3M18 6V3h4v3', '#b7a58a'),
  trophy: P('M7 3h10v6a5 5 0 0 1-10 0zM7 5H3v2a4 4 0 0 0 4 4M17 5h4v2a4 4 0 0 1-4 4M10.6 13.9h2.8V18h-2.8zM8 21h8l-1-3H9z', GOLD),
  dice: R(2, 9, 12, 12, '#fff8e8', 2.5) + R(10, 2, 12, 12, '#fff8e8', 2.5).replace('fill="#fff8e8"', 'fill="#fff8e8" opacity=".95"') + C(5.5, 12.5, 1, O) + C(10.5, 17.5, 1, O) + C(13, 5, 1, O) + C(19, 11, 1, O) + C(16, 8, 1, O),
  hourglass: P('M6 3h12M6 21h12M7 3c0 6 5 6 5 9s-5 3-5 9M17 3c0 6-5 6-5 9s5 3 5 9', 'none') + P('M9 19h6l-3-4zM9.5 5.5h5', '#d9a441'),
  trade: P('M4 9a8 6 0 0 1 14-2M18 7l1-4M18 7l-4 1', 'none', 'stroke-width="2"') + P('M20 15a8 6 0 0 1-14 2M6 17l-1 4M6 17l4-1', 'none', 'stroke-width="2"'),
  bank: P('M2 9l10-6 10 6zM4 20h16M3 22h18', CRM) + R(5, 11, 2.5, 8, '#e3d3ac', .5) + R(10.7, 11, 2.6, 8, '#e3d3ac', .5) + R(16.5, 11, 2.5, 8, '#e3d3ac', .5),
  gear: P('M10 2h4l.6 3 2 1 2.8-1.3 2 3.4-2.4 2v2.4l2.4 2-2 3.4-2.8-1.3-2 1-.6 3h-4l-.6-3-2-1-2.8 1.3-2-3.4 2.4-2v-2.4l-2.4-2 2-3.4L7.4 6l2-1z', '#a8a29a') + C(12, 12, 3, CRM),
  // An open book: red cover under two cream pages with lines of text.
  book: P('M2 6.5c3.5-1.300 7-1 10 1 3-2 6.500-2.300 10-1V20c-3.500-1-7-.7-10 1.300C9 19.300 5.500 19 2 20z', '#7a3b2e') +
    P('M3.500 5.500c3-1 6-.6 8.500 1.200V19.600c-2.500-1.600-5.500-2-8.500-1.200z', '#f3e6c4') + P('M20.500 5.500c-3-1-6-.6-8.500 1.200V19.600c2.500-1.600 5.500-2 8.500-1.200z', '#f3e6c4') +
    P('M5.500 9c1.800-.4 3.300-.2 4.800.6M5.500 12c1.800-.4 3.300-.2 4.800.6M5.500 15c1.800-.4 3.300-.2 4.800.6M18.500 9c-1.800-.4-3.300-.2-4.800.6M18.500 12c-1.800-.4-3.300-.2-4.800.6M18.500 15c-1.800-.4-3.300-.2-4.800.6', 'none', 'stroke="#9a8462" stroke-width="1"'),
  info: C(12, 12, 9.5, '#6d9bc3') + P('M12 11v6', 'none', 'stroke="#fff8e8" stroke-width="2.2"') + '<circle cx="12" cy="7.5" r="1.4" fill="#fff8e8"/>',
  close: P('M5 5l14 14M19 5L5 19', 'none', 'stroke-width="2.6"'),
  // A brass padlock: rooms that need a password.
  lock: P('M8 11V8a4 4 0 0 1 8 0v3', 'none', 'stroke-width="2.4"') + R(5, 11, 14, 10.5, '#d4a93c', 1.6) + C(12, 15.3, 1.6, '#2b2825') + P('M12 16v2.6', 'none', 'stroke-width="1.8"'),
  crate: R(3, 5, 18, 15, '#c28a4a', 1) + P('M3 9h18M3 15h18M7 5v15M17 5v15', 'none'),
  progress: P('M5 3h12a2 2 0 0 1 2 2v14H8a3 3 0 0 1-3-3z', CRM) + P('M5 16a3 3 0 0 1 3 3 3 3 0 0 0 3 2H7a3 3 0 0 1-2-5', '#e3d3ac') + P('M9 8h7M9 11h7M9 14h4', 'none'),
  sword: P('M20 3l-1 6-9 9-4-4 9-9zM5 15l-2 2 3 3 2-2M3 21l2-2', STEEL),
  shield: P('M12 2l8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5z', '#4f7fb0') + P('M12 2v20M4 10h16', 'none', 'stroke="#efe4cc" stroke-width="1"'),
  star: P('M12 2.500l2.900 6 6.600.9-4.800 4.600 1.200 6.500L12 17.400 6.100 20.500l1.200-6.500L2.500 9.400l6.600-.9z', GOLD),
  frown: C(12, 12, 9.5, '#e8c15a') + C(8.800, 10, 1, O) + C(15.200, 10, 1, O) + P('M8 17c2-3 6-3 8 0', 'none'),
  barbarian: P('M2 14h20l-4 5H6zM2 14c0-3 1-4 2-5M22 14c0-3-1-4-2-5', '#7a4a2a') + P('M12 3v11', 'none') + P('M12 4l6 8h-6z', '#d9d2c2') + P('M10.500 6L7 12h3.500z', RED),
  science: P('M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3', '#d9efd2') + P('M7 16h10l2 3a1.500 1.500 0 0 1-1 2H6a1.500 1.500 0 0 1-1-2z', '#4e9a4e'),
  tradeTrack: P('M12 3v17M7 20h10M4 7h16', 'none') + P('M2 12l2-5 2 5a2.500 2 0 0 1-4 0zM18 12l2-5 2 5a2.500 2 0 0 1-4 0z', '#e8c53a') + C(12, 3.500, 1.500, GOLD),
  politics: P('M5 3h14v13l-7 6-7-6z', '#3f77b8') + P('M12 7l1.500 3 3.200.4-2.400 2.200.7 3.200L12 14l-3 1.800.7-3.200-2.400-2.200 3.200-.4z', '#f1d88a', 'stroke-width="1"'),
  robot: R(4, 7, 16, 13, '#b9c2c9', 3) + P('M12 7V4.500', 'none') + C(12, 3.200, 1.900, RED) + C(9, 12.500, 2, '#fff') + C(15, 12.500, 2, '#fff') + P('M9 17h6', 'none'),
  crown: P('M3 18l-1-11 5 4 5-7 5 7 5-4-1 11z', GOLD) + C(12, 4.500, 1.600, RED),
  chat: P('M3 5h18v11H10l-5 4v-4H3z', '#fff8e8') + P('M7 9h10M7 12h6', 'none'),
  anchor: C(12, 5, 2, 'none') + P('M12 7v14M8 11h8M4 14c0 4 4 7 8 7s8-3 8-7M4 14l-2 2M20 14l2 2', 'none'),
  castle: P('M3 21V8h3v2h2V8h3v2h2V8h3v2h2V8h3v13z', '#b7a58a') + P('M10 21v-5a2 2 0 0 1 4 0v5', O),
};
ICONS.river = P('M3 8c4-3 6 3 9 0s6-3 9 0M3 14c4-3 6 3 9 0s6-3 9 0M3 20c4-3 6 3 9 0s6-3 9 0', 'none', 'stroke="#3f7fb0" stroke-width="2.4"');
ICONS.eventCard = R(4, 2.5, 16, 19, CRM, 2) + P('M13 5l-4 8h3l-1 6 5-9h-3z', GOLD);
ICONS.compass = C(12, 12, 9.5, CRM) + P('M12 5l3 7-3 7-3-7z', RED) + P('M12 5l3 7H9z', '#3b2a1a');
ICONS.link = P('M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1', 'none', 'stroke-width="2"');
ICONS.chains = ICONS.link;

const EMOJI = { '🪙': 'goldCoin', '⚔': 'sword', '⚔️': 'sword', '📈': 'improve', '🂡': 'progress', '🐟': 'fish', '👢': 'boot', '⛵': 'ship', '★': 'star', '☹': 'frown', '☹️': 'frown', '📦': 'crate', '🛒': 'wagon', '⛓': 'chains', '⛓️': 'chains', '🃏': 'devCard' };
// Pieces use the board's own drawings, in the colour of the text around them (the player's colour in
// the log and the build bar), so a settlement looks the same on the board and everywhere else.
const BOARD = (svg, scale, dy = 0) => `<g transform="translate(12 ${12 + dy}) scale(${scale})">${svg}</g>`;
ICONS.settlement = BOARD(piece('settlement', 'currentColor'), 68, 0.5);
ICONS.city = BOARD(piece('city', 'currentColor'), 58, 0.5);
ICONS.ship = BOARD(piece('ship', 'currentColor'), 50, 1.5);
ICONS.knight = BOARD(modPiece('knight', 'currentColor'), 62, 1.5);
ICONS.wall = BOARD(modPiece('wall', 'currentColor'), 38, -1.5);
ICONS.metropolis = BOARD(metropolisCity('currentColor'), 50, 2);
for (const [k, scale, dy] of [['wagon', 50, 1], ['camel', 54, 1], ['boot', 58, 1]]) ICONS[k] = BOARD(modPiece(k, '#a9733a'), scale, dy);
for (const k of ['settler', 'crew']) ICONS[k] = BOARD(modPiece(k, 'currentColor'), 62, 1.5);
ICONS.goldCoin = BOARD(modPiece('coin'), 66, 0); // the expansions' gold, not the blue coin commodity
ICONS.road = `<g transform="translate(12 12) rotate(-32)"><rect x="-10.5" y="-3" width="21" height="6" rx="1.2" fill="currentColor"/>` +
  `<rect x="-10" y="-2.6" width="20" height="1.8" rx=".6" fill="color-mix(in srgb, currentColor 76%, #fff)"/>` +
  `<rect x="-10" y="1" width="20" height="1.6" rx=".6" fill="color-mix(in srgb, currentColor 74%, #000)"/>` +
  `<rect x="-10.5" y="-3" width="21" height="6" rx="1.2" fill="none" ${st}/></g>`;
ICONS.improve = P('M3 20h18M4 16l5-5 4 3 7-8M15 6h5v5', 'none', 'stroke-width="2" stroke="#3f7f3a"');

// Resources and commodities draw their card art (the same picture as on tiles and cards).
const RES = new Set(['wood', 'brick', 'wool', 'grain', 'stone', 'gold', 'paper', 'cloth', 'coin', 'fish']);
export const ICON_NAMES = [...Object.keys(ICONS), ...RES];
const UNKNOWN = T(12, 17, '?', O, 16);
export function uiIcon(name, size = 20) {
  if (RES.has(name)) return resourceIcon(name, size);
  const body = ICONS[name] || UNKNOWN;
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
}
export function iconFor(x, size) { return uiIcon(EMOJI[x] || x, size); }
