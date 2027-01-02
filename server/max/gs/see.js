// What Good Settler's network sees of a game: the 1,084 numbers of its docs/observation.md. From a seat's view of our game. Its own observation shows the kinds of the cards left in the deck, which no
// seat can know; here they are those to be expected. Kinds of cards in its order: brick, lumber, wool, grain, ore.
import { HEX, EDGE, PORT } from './places.js';
import { OBS } from './net.js';
export const KIND = { brick: 0, wood: 1, wool: 2, grain: 3, stone: 4 }; // ours
const TERR = { hills: 0, forest: 1, pasture: 2, fields: 3, mountains: 4 }, DEV2 = { soldier: 0, victoryPoint: 1, roadBuilding: 2, yearOfPlenty: 3, monopoly: 4 }, DECK = [14, 5, 2, 2, 2];
const ROW = [[-2, 0, 3], [-1, -1, 4], [0, -2, 5], [1, -2, 4], [2, -2, 3]], AT = ROW.flatMap(([r, q, n]) => Array.from({ length: n }, (_, i) => [q + i, r]));
const total = (h) => { let n = 0; for (const k in h) n += h[k] || 0; return n; };
const TILE = {}; AT.forEach(([q, r], h) => { TILE[`${q},${r}`] = h; }); // the number of a hex by its place
/** The cards expected in the deck: own = mine by kind, gone = played by kind. */
function deckOf(o, own, gone, left) { let sum = 0; const u = [0, 0, 0, 0, 0]; for (let i = 0; i < 5; i++) sum += u[i] = Math.max(0, DECK[i] - gone[i] - own[i]); for (let i = 0; i < 5; i++) o[1037 + i] = u[i] * (left / Math.max(1, sum)) / 25; }

const SIDE = [[0, -1], [1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0]], OURS = [1, 2, 5, 4, 3, 0], PERM = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]], maps = new WeakMap(); // the neighbours NW NE E SE SW W; our corners N NE SE S SW NW in their order
/** Our board in its numbers: { node, edge, hex (ours to its), fixed (numbers 800 to 986), ports (null: where its own are) }; null: not the base board. Its harbors have fixed places: ours fit straight, turned or mirrored, or the network is told where they are. */
export function mapOf(board) { let m = maps.get(board); if (m === undefined) maps.set(board, m = fit(board)); return m; }
function fit(board) {
  const land = board.hexes.filter((h) => h.terrain !== 'sea'); if (land.length !== 19) return null; const span = (k) => { const l = land.map((h) => h[k]); return (Math.min(...l) + Math.max(...l)) / 2; }, mq = span('q'), mr = span('r'), cube = land.map((h) => [h.q - mq, h.r - mr, mq + mr - h.q - h.r]); if (cube.some((c) => TILE[`${c[0]},${c[1]}`] === undefined)) return null;
  const spot = []; AT.forEach(([q, r], h) => { for (let c = 0; c < 6; c++) { const d = SIDE[c], e = SIDE[(c + 1) % 6], x = 3 * q + d[0] + e[0], y = 3 * r + d[1] + e[1]; spot[HEX[h][OURS[c]]] = [x, y, -x - y]; } }); const find = new Map(spot.map((p, n) => [`${p}`, n]));
  const harbor = new Map(); for (const h of board.harbors) for (const v of h.vertices) harbor.set(v, h); const count = new Map(); for (const h of land) h.corners.forEach((c, i) => { const d = h.corners[(i + 1) % 6], k = c < d ? `${c},${d}` : `${d},${c}`; count.set(k, (count.get(k) || 0) + 1); });
  for (let z = 0; z < 13; z++) { const t = z % 12, turn = (p) => PERM[t >> 1].map((i) => (t & 1 ? -1 : 1) * p[i]), node = {}, back = [], edge = {}, hex = {};
    land.forEach((h, i) => { const x = turn(cube[i]), from = HEX[TILE[`${cube[i][0]},${cube[i][1]}`]]; hex[h.id] = TILE[`${x[0]},${x[1]}`]; h.corners.forEach((v, c) => { const n = find.get(`${turn(spot[from[OURS[c]]])}`); node[v] = n; back[n] = v; }); });
    const way = new Map(EDGE.map(([a, b], e) => [a < b ? a * 54 + b : b * 54 + a, e])); for (const e of board.edges) { const a = node[e.v[0]], b = node[e.v[1]]; if (a === undefined || b === undefined) continue; const k = way.get(a < b ? a * 54 + b : b * 54 + a); if (k !== undefined) edge[e.id] = k; } if (Object.keys(edge).length !== 72) return null;
    let ports = null, at = PORT; const on = (n) => harbor.get(back[n]); if (z < 12) { if (harbor.size !== 18 || !PORT.every(([a, b]) => on(a) && on(a) === on(b))) continue; }
    else { ports = at = []; const used = new Set(); for (const [a, b] of EDGE) { const x = on(a), y = on(b), u = back[a], v = back[b]; if (!x || used.has(a) || used.has(b) || !y || y.type !== x.type || count.get(u < v ? `${u},${v}` : `${v},${u}`) !== 1) continue; if (ports.length === 9) return null; used.add(a).add(b); ports.push([a, b]); } if (2 * ports.length !== harbor.size) return null; while (ports.length < 9) ports.push([-1, -1]); }
    const fixed = new Float32Array(187); for (const h of land) { fixed[6 * hex[h.id] + (TERR[h.terrain] ?? 5)] = 1; fixed[114 + hex[h.id]] = (h.number || 0) / 12; } at.forEach(([a], i) => { if (a >= 0) { const h = on(a); fixed[133 + 6 * i + (KIND[h.type] ?? 5)] = 1; } });
    const dock = {}; for (const [v, h] of harbor) dock[v] = KIND[h.type] ?? 5; return { node, edge, hex, fixed, ports, dock }; }
  return null;
}
/** Seat me's view of our engine's game (viewFor) into o. played: the progress cards played so far, by our names (tracker.js counts them). */
export function observeView(v, me, m, played = {}, o = new Float32Array(OBS)) {
  o.fill(0); o.set(m.fixed, 800); const rel = (q) => (q - me) & 3, ns = [0, 0, 0, 0], nc = [0, 0, 0, 0], nr = [0, 0, 0, 0], setup = v.phase === 'setup', cur = v.current; let roads = 0, towns = 0;
  for (const e in v.roads) { const q = v.roads[e]; if (q == null) continue; const r = rel(q); nr[r]++; roads++; o[512 + 4 * m.edge[e] + r] = 1; }
  for (const k in v.buildings) { const b = v.buildings[k], r = rel(b.p), c = b.kind === 'city' ? 1 : 0; (c ? nc : ns)[r]++; towns++; o[80 + 8 * m.node[k] + 2 * r + c] = 1; if (m.dock[k] !== undefined) o[16 * r + 8 + m.dock[k]] = 1; }
  const first = roads <= 8 && towns <= 8, lr = v.awards.longestRoad ?? null, la = v.awards.largestArmy ?? null; let offer = null;
  if (v.phase === 'main') for (const t of v.trades || []) if (t.from === cur && (me !== cur ? !t.responses[me] && !(t.to && !t.to.includes(me)) : Object.values(t.responses).includes('accept'))) { offer = t; break; }
  const own = [0, 0, 0, 0, 0], fresh = [0, 0, 0, 0, 0], gone = [0, 0, played.roadBuilding || 0, played.yearOfPlenty || 0, played.monopoly || 0]; for (const c of v.dev || []) { const i = DEV2[c.type]; own[i]++; if (c.turn >= v.turn && i !== 1 && !setup) fresh[i]++; }
  for (let q = 0; q < 4; q++) { const p = v.players[q], r = rel(q), i = 16 * r; gone[0] += p.soldiers || 0;
    o[i] = (ns[r] + 2 * nc[r] + 2 * (lr === q) + 2 * (la === q) + (r ? 0 : own[1])) / 10; o[i + 1] = (r ? p.handCount || 0 : total(v.hand)) / 25; o[i + 2] = (p.devCount || 0) / 10; o[i + 3] = (p.soldiers || 0) / 10; o[i + 4] = (first ? 0 : p.roadLen || 0) / 15; o[i + 5] = (5 - ns[r]) / 5; o[i + 6] = (4 - nc[r]) / 4; o[i + 7] = (15 - nr[r]) / 15;
    o[i + 14] = (v.phase === 'discard' ? v.pending?.need?.[q] || 0 : 0) / 10; o[i + 15] = q === (offer ? me : cur) ? 1 : 0; }
  for (const k in KIND) { const i = KIND[k]; o[64 + i] = (v.hand[k] || 0) / 19; o[1032 + i] = (v.bank[k] || 0) / 19; if (offer) { o[1062 + i] = (offer.give[k] || 0) / 19; o[1067 + i] = (offer.get[k] || 0) / 19; } } for (let i = 0; i < 5; i++) { o[69 + i] = (own[i] - fresh[i]) / 10; o[74 + i] = fresh[i] / 10; } o[79] = v.turnFlags?.devPlayed ? 1 : 0;
  if (m.hex[v.robber] !== undefined) o[987 + m.hex[v.robber]] = 1; o[1006 + (!setup ? 2 : roads >= 4 ? 1 : 0)] = 1; o[1010 + (offer ? 7 : { discard: 1, robber: 2, steal: 3, roadBuilding: 6 }[v.phase] || 0)] = 1; o[1018 + (v.dice && !setup && v.phase !== 'roll' ? v.dice[0] + v.dice[1] : 0)] = 1; o[1031] = Math.max(0, v.turn - 1) / 400; deckOf(o, own, gone, v.deckCount || 0);
  o[1042 + (lr === null ? 4 : rel(lr))] = 1; o[1047 + (la === null ? 4 : rel(la))] = 1; o[1052 + (-me & 3)] = 1; o[1056] = v.phase === 'roadBuilding' ? (v.pending?.left || 0) / 2 : 0; o[1057 + (offer ? rel(offer.from) : 4)] = 1;
  for (let r = 1; r < 4; r++) { const q = (me + r) & 3; o[1072 + 4 * (r - 1) + (!offer ? 0 : q === offer.from ? 3 : offer.responses[q] === 'accept' ? 1 : offer.responses[q] || me === cur ? 2 : 0)] = 1; }
  return o;
}
