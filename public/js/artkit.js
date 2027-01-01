// Original flat cartoon illustrations, drawn in a 100x100 box. No dependencies.
const SH = '<ellipse cx="50" cy="90" rx="30" ry="5" fill="#000" opacity="0.22"/>';
const sheepCloud = [[30, 50, 14], [44, 40, 15], [60, 42, 15], [72, 52, 13], [58, 58, 15], [40, 60, 14]];
const nug = (x, y, s) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-16 8L-10-8L4-12L16-2L14 10Z" fill="#f2c230" stroke="#f2c230" stroke-width="4" stroke-linejoin="round"/>` +
  `<path d="M-12 10L16 10L14 10L16-2L4 4Z" fill="#c48f12" stroke="#c48f12" stroke-width="4" stroke-linejoin="round"/>` +
  `<path d="M-8-4L0-8" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/></g>`;
const coin = (y) =>
  `<path d="M22 ${y}v10a28 11 0 0 0 56 0v-10z" fill="#3a66ad"/><ellipse cx="50" cy="${y}" rx="28" ry="11" fill="#5b8fd6"/>` +
  `<ellipse cx="50" cy="${y}" rx="18" ry="6.5" fill="#8fb5ea"/>`;

const GRAIN = 'M0 -10Q7 -3 5.5 3Q4 9 0 9Q-4 9 -5.5 3Q-7 -3 0 -10Z';
const grainAt = (x, y, a) =>
  `<g transform="translate(${x} ${y}) rotate(${a}) scale(1.2)"><path d="${GRAIN}" fill="#f9d35b"/><path d="M0 -10Q7 -3 5.5 3Q4 9 0 9Z" fill="#e2a72a"/><path d="M-2 -5Q-3 -1 -2.5 2" stroke="#fff" stroke-width="1.6" stroke-linecap="round" fill="none" opacity=".8"/></g>`;
const wheat = () => {
  let g = '<path d="M50 90Q49 60 51 18" stroke="#c98d22" stroke-width="4" fill="none" stroke-linecap="round"/>' +
    '<path d="M50 80Q30 76 20 58Q36 62 50 72Z" fill="#e2a72a"/><path d="M51 74Q66 70 74 56Q62 58 51 68Z" fill="#e2a72a"/>';
  for (let i = 0; i < 4; i++) { const y = 28 + i * 12; g += grainAt(42.5, y + 3, -32) + grainAt(58, y + 3, 32); }
  return g + grainAt(51, 17, 0);
};
const boulder = (cx, cy, rx, ry) =>
  `<path d="M${cx - rx} ${cy + ry * 0.55}Q${cx - rx - 2} ${cy - ry * 0.6} ${cx - rx * 0.3} ${cy - ry}Q${cx + rx * 0.5} ${cy - ry * 1.15} ${cx + rx} ${cy - ry * 0.2}Q${cx + rx + 2} ${cy + ry * 0.6} ${cx + rx * 0.8} ${cy + ry * 0.8}H${cx - rx * 0.8}Q${cx - rx - 1} ${cy + ry * 0.8} ${cx - rx} ${cy + ry * 0.55}Z" fill="#d7dbe0"/>` +
  `<path d="M${cx - rx * 0.95} ${cy + ry * 0.2}Q${cx} ${cy + ry * 0.45} ${cx + rx * 0.98} ${cy + ry * 0.1}Q${cx + rx + 1} ${cy + ry * 0.6} ${cx + rx * 0.8} ${cy + ry * 0.8}H${cx - rx * 0.8}Q${cx - rx - 1} ${cy + ry * 0.8} ${cx - rx * 0.95} ${cy + ry * 0.2}Z" fill="#9ea6ae"/>` +
  `<ellipse cx="${cx - rx * 0.35}" cy="${cy - ry * 0.45}" rx="${rx * 0.38}" ry="${ry * 0.28}" fill="#fff" transform="rotate(-15 ${cx - rx * 0.35} ${cy - ry * 0.45})"/>`;
const brk = (x, y, w) =>
  `<rect x="${x}" y="${y}" width="${w}" height="16" rx="3" fill="#f29a72"/>` +
  `<rect x="${x}" y="${y + 11}" width="${w}" height="5" rx="2.5" fill="#c9583a"/>` +
  `<rect x="${x + 3}" y="${y + 3}" width="${w * 0.4}" height="3.5" rx="1.7" fill="#ffd2bd"/>`;
// The body again in the outline's ink, w wider. Parts that carry a stroke in their own fill colour (gold, a fish's tail) or are
// only a stroke (the wheat's stem) grow by w too, or the outline would stay hidden under them.
const outlineOf = (body, w = 6) =>
  `<g class="ol" stroke="#2b1d0e" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round">${body.replace(/fill="(#\w+)" stroke="\1" stroke-width="([\d.]+)"|(stroke="#c98d22") stroke-width="([\d.]+)"/g, (m, c, n, s, k) => `${s || `fill="${c}"`} stroke-width="${+(n || k) + w}"`).replace(/fill="[^"]*"/g, 'fill="#2b1d0e"').replace(/stroke="(?!#2b1d0e)[^"]*"/g, 'stroke="#2b1d0e"').replace(/opacity="[^"]*"/g, '')}</g>`;

export const ART = {
  wood: SH +
    '<rect x="43" y="72" width="14" height="16" rx="3" fill="#7a4a24"/>' +
    '<path d="M50 6Q56 6 60 16L74 42Q76 48 70 48H30Q24 48 26 42L40 16Q44 6 50 6Z" fill="#3a9a3f"/>' +
    '<path d="M50 28Q58 28 63 40L82 66Q85 72 78 72H22Q15 72 18 66L37 40Q42 28 50 28Z" fill="#3a9a3f"/>' +
    '<path d="M50 6Q56 6 60 16L63 22Q50 30 37 22L40 16Q44 6 50 6Z" fill="#3a9a3f"/>' +
    '<path d="M50 28Q58 28 63 40L66 46Q50 52 34 46L37 40Q42 28 50 28Z" fill="#3a9a3f"/>' +
    '<path d="M50 6Q44 6 40 16L26 42Q24 48 30 48H40L50 8Z" fill="#6cc66a"/>' +
    '<path d="M50 28Q42 28 37 40L18 66Q15 72 22 72H34L50 30Z" fill="#6cc66a"/>' +
    '<path d="M30 72H78Q85 72 82 66L80 62H20L18 66Q15 72 22 72Z" fill="#1f5e24"/>' +
    '<path d="M30 48H70Q76 48 74 42L72 40H28L26 42Q24 48 30 48Z" fill="#1f5e24"/>' +
    '<path d="M44 14L38 26" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".85"/>',
  brick: SH + brk(10, 64, 25) + brk(37.5, 64, 25) + brk(65, 64, 25) + brk(23, 46, 25) + brk(51, 46, 25) + brk(37, 28, 26),
  wool: SH +
    '<g fill="#4a4a4a"><rect x="30" y="68" width="8" height="18" rx="4"/><rect x="42" y="68" width="8" height="18" rx="4"/><rect x="58" y="68" width="8" height="18" rx="4"/><rect x="68" y="68" width="8" height="18" rx="4"/></g>' +
    '<g fill="#dcdcdc">' + sheepCloud.map(([x, y, r]) => `<circle cx="${x}" cy="${y + 5}" r="${r}"/>`).join('') + '</g>' +
    '<g fill="#fff">' + sheepCloud.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('') + '</g>' +
    '<ellipse cx="82" cy="52" rx="11" ry="13" fill="#4a4a4a"/><ellipse cx="76" cy="40" rx="5" ry="7" fill="#4a4a4a" transform="rotate(-30 76 40)"/>' +
    '<circle cx="85" cy="49" r="3" fill="#fff"/><circle cx="86" cy="49" r="1.3" fill="#222"/>',
  grain: SH + wheat(),
  stone: SH + boulder(52, 44, 22, 18) + boulder(31, 64, 19, 14) + boulder(70, 66, 17, 13),
  desert: SH +
    '<path d="M38 88V30a12 12 0 0 1 24 0V88Z" fill="#5fa35a"/><path d="M38 88V32a12 12 0 0 1 8-11V88Z" fill="#86c47e"/>' +
    '<path d="M38 62H28a6 6 0 0 1-6-6V40a6 6 0 0 1 12 0V50H38Z" fill="#5fa35a"/><path d="M62 52h10V36a6 6 0 0 1 12 0V50a6 6 0 0 1-6 6H62Z" fill="#5fa35a"/>' +
    '<path d="M22 44V40a6 6 0 0 1 6-6v16Z" fill="#86c47e"/><path d="M72 44V38a6 6 0 0 1 6-4v10Z" fill="#86c47e"/>' +
    '<path d="M12 90Q14 78 28 78Q38 78 40 90Z" fill="#c9a16a"/><path d="M16 84Q22 79 28 80" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" opacity=".7"/>' +
    '<path d="M46 26Q44 30 44 40" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>',
  gold: SH + nug(30, 74, 1.1) + nug(70, 74, 1.1) + nug(50, 48, 1.3) +
    '<path d="M78 20l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#fff"/>',
  fish: SH +
    '<path d="M72 50L92 32V68Z" fill="#4a6f8f" stroke="#4a6f8f" stroke-width="4" stroke-linejoin="round"/>' +
    '<path d="M14 50Q34 22 62 28Q82 36 80 50Q82 64 62 72Q34 78 14 50Z" fill="#7fa6c4"/>' +
    '<path d="M14 50Q34 70 62 72Q82 64 80 50Q60 64 14 50Z" fill="#5d86a6"/>' +
    '<path d="M40 30Q48 18 62 28Z" fill="#4a6f8f"/><path d="M22 46Q34 32 52 32" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" opacity=".8"/>' +
    '<circle cx="28" cy="46" r="5" fill="#fff"/><circle cx="27" cy="46" r="2.4" fill="#222"/>' +
    '<path d="M54 40Q58 50 54 60" stroke="#4a6f8f" stroke-width="3.5" fill="none" stroke-linecap="round"/>',
  paper: SH +
    '<rect x="18" y="26" width="64" height="50" rx="4" fill="#f4e8c4"/>' +
    '<rect x="18" y="26" width="64" height="12" fill="#fff6dc"/>' +
    '<path d="M32 50H68M32 60H60" stroke="#c9b27a" stroke-width="4" stroke-linecap="round"/>' +
    '<rect x="8" y="18" width="18" height="64" rx="9" fill="#e6d4a0"/><ellipse cx="17" cy="26" rx="5" ry="6" fill="#b8a066"/>' +
    '<rect x="74" y="18" width="18" height="64" rx="9" fill="#e6d4a0"/><ellipse cx="83" cy="26" rx="5" ry="6" fill="#b8a066"/>' +
    '<path d="M14 34V70" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".9"/>',
  cloth: SH +
    '<path d="M14 66V46L50 30L86 46V66L50 82Z" fill="#b94d73"/>' +
    '<path d="M14 46L50 62L86 46L50 30Z" fill="#e88aab"/>' +
    '<path d="M50 62V82L86 66V46Z" fill="#a03f62"/>' +
    '<path d="M14 56L50 72L86 56" stroke="#d86a8f" stroke-width="3.5" fill="none"/>' +
    '<path d="M14 36L50 20L86 36L50 52Z" fill="#d86a8f"/><path d="M14 36L50 52V60L14 44Z" fill="#b94d73"/><path d="M50 52L86 36V44L50 60Z" fill="#a03f62"/>' +
    '<path d="M26 34L48 26" stroke="#fff" stroke-width="3.5" stroke-linecap="round" opacity=".85"/>',
  coin: SH + coin(66) + coin(48) +
    '<path d="M34 46Q42 40 52 40" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" opacity=".9"/>' +
    '<circle cx="50" cy="48" r="5" fill="#5b8fd6" opacity=".0"/>',
  tuft: '<path d="M50 90Q48 60 30 40Q46 56 52 90ZM52 90Q54 50 62 24Q62 56 58 90ZM54 90Q64 66 84 54Q68 72 60 90Z" fill="currentColor"/>',
};
const BODY = {};
// Every drawing gets a dark sticker outline so it reads on a card of its own color.
for (const k of Object.keys(ART)) if (k !== 'tuft' && ART[k].startsWith(SH)) { const b = BODY[k] = ART[k].slice(SH.length); ART[k] = SH + outlineOf(b) + b; }
ART.goldCoin = ART.gold;
for (const [k, r] of Object.entries({ goldCoin: 'gold', forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'stone' })) BODY[k] = BODY[r];
ART.forest = ART.wood; ART.hills = ART.brick; ART.pasture = ART.wool; ART.fields = ART.grain; ART.mountains = ART.stone;

export function artSvg(key, size = 24, attrs = '') {
  let b = ART[key];
  if (!b) return '';
  // keep the sticker outline about 1px on screen: thinner art units when drawn small
  if (size < 60 && BODY[key]) b = SH + outlineOf(BODY[key], size < 36 ? 3 : 4.5) + BODY[key];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100" ${attrs}>${b}</svg>`;
}
