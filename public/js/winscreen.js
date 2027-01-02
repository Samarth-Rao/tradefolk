// The end of a game: who won, where everyone's points came from, how they grew, and confetti for the winner.
import { L } from './i18n.js';
import { N } from './say.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const signed = (n) => (n > 0 ? '+' : '\u2212') + Math.abs(n);
const COUNTED = new Set(['settlement', 'city', 'victoryPoint', 'metropolis', 'progressCard', 'prisoner', 'harborSettlement', 'delivery']); // the others are held once, or are a sum
const totalOf = (parts) => parts.reduce((a, x) => a + x.vp, 0);

/** What changed between two lists of parts: [{ k, n, vp }], gains first. */
export function gained(before, now) {
  const out = [];
  for (const k of new Set([...now, ...before].map((x) => x.k))) {
    const a = before.find((x) => x.k === k), b = now.find((x) => x.k === k), vp = (b?.vp || 0) - (a?.vp || 0);
    if (vp) out.push({ k, n: (b?.n || 0) - (a?.n || 0), vp });
  }
  // A settlement that became a city is one gain, not a gain and a loss.
  const c = out.find((x) => (x.k === 'city' || x.k === 'harborSettlement') && x.n > 0), s = out.find((x) => x.k === 'settlement' && x.vp < 0);
  if (c && s) { c.vp += s.vp; out.splice(out.indexOf(s), 1); }
  return out.filter((x) => x.vp).sort((x, y) => y.vp - x.vp);
}
/** One source in words: "2 Cities". */
export const partName = (x) => `${COUNTED.has(x.k) && Math.abs(x.n) !== 1 ? `${Math.abs(x.n)} ` : ''}${N(x.k, COUNTED.has(x.k) ? Math.abs(x.n) : 1)}`;
/** Where a player's points come from, a line each: for the label of the points on the player's card. */
export const partLines = (parts) => parts.map((x) => `${signed(x.vp)}  ${partName(x)}`);
const partHtml = (x) => `<span class="ov-p">${esc(partName(x))} <b>${signed(x.vp)}</b></span>`;

/** Everyone's points turn by turn, as steps. */
function chart(V, rows, pcol) {
  const all = [...(V.ending?.turns || []), [V.turn, ...V.players.map((p) => p.vpTotal)]];
  if (all.length < 4) return '';
  const W = 560, H = 150, x0 = 24, x1 = W - 8, y0 = H - 18, y1 = 10, t0 = all[0][0], t1 = all.at(-1)[0];
  const top = Math.max(V.vpTarget, ...all.flatMap((r) => r.slice(1)));
  const X = (t) => +(x0 + (x1 - x0) * (t - t0) / Math.max(1, t1 - t0)).toFixed(1), Y = (v) => +(y0 - (y0 - y1) * Math.max(0, v) / top).toFixed(1);
  const line = (i) => all.map((r, k) => (k ? `H${X(r[0])}V${Y(r[i + 1])}` : `M${X(r[0])} ${Y(r[i + 1])}`)).join('');
  const order = rows.map((r) => r.i).reverse(); // the winner's line on top
  return `<div class="ov-chart"><h3>${esc(L('Points by turn'))}</h3><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(L('Points by turn'))}">
    <path d="M${x0} ${Y(V.vpTarget)}H${x1}" class="goal"/><path d="M${x0} ${y0}H${x1}" class="axis"/><text x="${x0 - 5}" y="${Y(V.vpTarget) + 4}" text-anchor="end">${V.vpTarget}</text><text x="${x0 - 5}" y="${y0 + 4}" text-anchor="end">0</text>
    <text x="${x0}" y="${H - 3}">${t0}</text><text x="${x1}" y="${H - 3}" text-anchor="end">${t1}</text>
    ${order.map((i) => `<path d="${line(i)}" class="edge${i === V.winner ? ' w' : ''}"/><path d="${line(i)}" class="ln${i === V.winner ? ' w' : ''}" stroke="${esc(pcol(i))}"/>`).join('')}</svg></div>`;
}

export function overHtml(V, me, { nm, pcol, delta, host, off }) {
  if (off) return `<button class="btn pri over-back" data-a="overhide">${esc(L('Show the results'))}</button>`;
  const w = V.winner, won = me != null && w === me;
  const rows = V.players.map((p, i) => ({ i, vp: p.vpTotal ?? p.vp, parts: p.vpParts || [] })).sort((a, b) => (b.i === w) - (a.i === w) || b.vp - a.vp);
  const before = V.ending?.before?.[w], now = V.players[w]?.vpParts || [];
  const last = before ? gained(before, now) : [];
  return `<div class="over panel${won ? ' won' : ''}" role="dialog" aria-label="${esc(L('{who} wins!', { who: nm(w) }))}"><h2>${esc(won ? L('YOU WON!') : L('{who} wins!', { who: nm(w) }))}</h2>
    ${last.length ? `<p class="ov-last">${esc(L('On the last turn, {who} went from {a} to {b} points:', { who: nm(w), a: totalOf(before), b: totalOf(now) }))} ${last.map((x) => partHtml(x)).join(' ')}</p>` : ''}
    <div class="ov-rows">${rows.map((r) => `<div class="ov-row${r.i === w ? ' first' : ''}" style="--pc:${esc(pcol(r.i))}"><div class="ov-n"><b>${esc(nm(r.i))}</b>${delta(r.i)}</div><div class="ov-t">${r.vp}</div><div class="ov-ps">${r.parts.map((x) => partHtml(x)).join('')}</div></div>`).join('')}</div>
    ${chart(V, rows, pcol)}
    <div class="ov-go"><button class="btn" data-a="overhide">${esc(L('Look at the board'))}</button>${host ? `<button class="btn pri" data-a="rematch">${esc(L('Rematch (back to the room)'))}</button>` : `<span class="dim">${esc(L('The host can start a rematch.'))}</span>`}</div></div>`;
}

/** The lobby's board: wins per player, then each game, which opens to show everyone's points. open: the games unfolded. */
export function tallyHtml(games, open = new Set()) {
  const wins = new Map(), played = new Map();
  for (const g of games) g.p.forEach((p, i) => { played.set(p.n, (played.get(p.n) || 0) + 1); wins.set(p.n, (wins.get(p.n) || 0) + (i === g.w ? 1 : 0)); });
  const top = [...wins].sort((a, b) => b[1] - a[1] || played.get(a[0]) - played.get(b[0]));
  const row = (g, p, i) => `<div class="ty-r${i === g.w ? ' first' : ''}"><b>${esc(p.n)}</b><span class="ty-v">${p.vp}</span><span class="ov-ps">${p.parts.map(([k, n, vp]) => partHtml({ k, n, vp })).join('')}</span></div>`;
  return `<ul class="ty-w">${top.map(([n, k]) => `<li><b>${esc(n)}</b> <span>${esc(L('{a} of {b} won', { a: k, b: played.get(n) }))}</span></li>`).join('')}</ul>
    ${games.map((g, k) => ({ g, k })).reverse().map(({ g, k }) => `<div class="ty-g"><details data-k="${k}"${open.has(k) ? ' open' : ''}><summary>${esc(L('Game {n}: {who} won with {b} points', { n: k + 1, who: g.p[g.w].n, b: g.p[g.w].vp }))}</summary>${g.p.map((p, i) => ({ p, i })).sort((a, b) => (b.i === g.w) - (a.i === g.w) || b.p.vp - a.p.vp).map(({ p, i }) => row(g, p, i)).join('')}</details>${g.replay ? `<button class="btn small" type="button" data-replay="${k}">${esc(L('Watch replay'))}</button>` : ''}</div>`).join('')}`;
}

const COLORS = ['#e39a2d', '#c0392b', '#2e5fb8', '#2f9e6a', '#7d3c98', '#ffd54a', '#ffffff'];
/** Two bursts from the lower corners and a shower from above; about six seconds, and nothing under it is blocked. */
export function confetti(root) {
  const c = document.createElement('canvas'), g = c.getContext?.('2d'); if (!g) return;
  c.className = 'g-confetti'; c.setAttribute('aria-hidden', 'true'); root.append(c);
  const W = c.width = innerWidth, H = c.height = innerHeight, R = Math.random, bits = [];
  const bit = (x, y, vx, vy, at) => bits.push({ x, y, vx, vy, at, s: 7 + R() * 9, a: R() * 6, va: (R() - 0.5) * 0.3, c: COLORS[Math.floor(R() * COLORS.length)] });
  const k = Math.sqrt(H / 800);
  for (let i = 0; i < 130; i++) for (const side of [0, 1]) bit(side ? W : 0, H, (side ? -1 : 1) * (3 + R() * 14) * Math.sqrt(W / 1200), -(12 + R() * 16) * k, R() < 0.5 ? 0 : 900);
  for (let i = 0; i < 160; i++) bit(R() * W, -20, (R() - 0.5) * 3, 1 + R() * 3, R() * 3000);
  const t0 = performance.now(); let was = t0;
  const step = (t) => {
    const dt = Math.min(3, (t - was) / 16.7); was = t;
    g.clearRect(0, 0, W, H);
    for (const b of bits) {
      if (t - t0 < b.at) continue;
      b.vy = Math.min(b.vy + 0.32 * dt, 4.5); b.vx *= 1 - 0.012 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.a += b.va * dt;
      g.save(); g.translate(b.x, b.y); g.rotate(b.a); g.scale(1, Math.abs(Math.cos(b.a * 2)) * 0.8 + 0.2); g.fillStyle = b.c; g.fillRect(-b.s / 2, -b.s / 3, b.s, b.s * 0.66); g.restore();
    }
    if (t - t0 < 7000 && c.isConnected) requestAnimationFrame(step); else c.remove();
  };
  requestAnimationFrame(step);
}
