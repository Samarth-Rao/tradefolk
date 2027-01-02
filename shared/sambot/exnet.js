// A learned judge of positions for the expansions, beside the linear win model (brain.js winProbs): every seat's features go
// through the same small network, which also sees the sum of the others' first layer; a softmax over the seats gives each one's chance.
// It reads the position, the view's public module state and the viewer's own cards; of the others only what trackHands and comHands count.
// The weights are given from outside (useExNet), so that the page never fetches them. Option xnet: its share of every win chance.
import { RES, COMMODITIES, TERRAIN_RES } from '../constants.js';
import { featureRows, ROW, ROW_AT, boardInfo, islandsOf } from './features.js';
import { comHands } from './tracker.js';
import { N } from '../names.js';

let NETS = {};
/** { key: network } with key as exKey gives it. */
export function useExNet(nets) { NETS = nets || {}; for (const k in NETS) NETS[k] = ready(NETS[k]); }
export const exHas = (key) => !!NETS[key];
/** The modules on, with their maps, as one key: knights, knights+seafarers:islands, explorers:full, ... */
export function exKey(view) {
  const m = (view.config && view.config.modules) || {};
  return Object.keys(m).filter((k) => m[k] === true).sort().map((k) => (k === 'seafarers' ? `${k}:${m.seaMap}` : k === 'explorers' ? `${k}:${m.exScenario}` : k)).join('+');
}

const TRACKS = ['science', 'trade', 'politics'], COM_AT = { forest: 0, pasture: 1, mountains: 2 }; // paper, cloth, coin: TRACKS' order
const DECK = {};
for (const [i, l] of ['alchemist crane engineer inventor irrigation medicine mining printer roadBuilding smith', 'commercialHarbor masterMerchant merchantCard merchantFleet resourceMonopoly tradeMonopoly', 'bishop constitution deserter diplomat intrigue saboteur spy warlord wedding'].entries()) for (const c of l.split(' ')) DECK[c] = i;

/** What the judge needs of the view beside the position, kept on w (every copy has it). */
export function exPrepare(w, view) {
  const m = view.mod || {}, n = view.players.length, x = { key: exKey(view), me: w.you, kn: null, ra: null, ep: null, sea: !!(view.config.modules || {}).seafarers, memo: new WeakMap() };
  if (m.knights) {
    const k = m.knights, own = [0, 0, 0];
    for (const c of k.prog || []) own[DECK[c]]++;
    x.kn = { barb: k.barb || 0, attacked: k.attacked ? 1 : 0, imp: k.imp, vpCards: k.vpCards || [], defender: k.defender || [], merchant: k.merchant ? k.merchant.p : -1, cards: k.progCounts || [], own, coms: comHands(view, w.you) };
  }
  if (m.raids) {
    const r = m.raids, tag = (q, h) => { const t = (view.players[q].tags || []).find((z) => z.hint === h); return t ? Number(t.value) || 0 : 0; };
    const kn = view.players.map(() => [0, 0]), castle = new Set(r.castleEdges);
    for (const e in r.knights) kn[r.knights[e].p][castle.has(+e) ? 1 : 0]++;
    const coast = new Set(r.coast), by = {}; // knights on the edges of each coastal hex, by seat
    let sum = 0, full = 0; for (const h of r.coast) { const b = r.barb[h] || 0; sum += b; if (b >= r.thresh) full++; by[h] = view.players.map(() => 0); for (const e of view.board.hexes[h].sides) { const k = r.knights[e]; if (k) by[h][k.p]++; } }
    x.ra = { barb: r.barb, thresh: r.thresh, coast, by, kn, sum, full, nc: r.coast.length, gold: view.players.map((_, q) => tag(q, N('gold')) || (q === w.you ? r.gold : 0)), pris: view.players.map((_, q) => ((view.players[q].vpParts || []).find((z) => z.k === 'prisoner') || {}).n || 0), hand: (r.hand || []).length };
  }
  if (m.explorers) {
    const e = m.explorers, B = view.board, z = view.players.map(() => ({ ships: 0, settler: 0, crew: 0, fish: 0, spice: 0, lair: 0, vil: 0 }));
    for (const sh of e.ships) { const o = z[sh.p]; o.ships++; for (const c of sh.cargo) { const k = typeof c === 'string' ? c : c.kind || ''; if (k === 'settler' || k === 'crew' || k === 'spice') o[k]++; else o.fish++; } }
    let fog = 0, lairs = 0, hauls = 0, sacks = 0; for (const h of B.hexes) if (h.terrain === 'fog') fog++;
    for (const h in e.lairs) { const l = e.lairs[h]; if (l.captured) continue; lairs++; for (const q of l.crews || []) z[q].lair++; }
    for (const h in e.shoals) if (e.shoals[h].haul) hauls++;
    for (const h in e.villages) { sacks += e.villages[h].sacks; for (const q of e.villages[h].crews || []) z[q].vil++; }
    x.ep = { z, gold: e.gold, store: e.store, track: e.track, cards: e.cards, fog: fog / B.hexes.length, lairs, hauls, sacks, left: e.hauls || 0, pirate: e.pirateOwner };
  }
  if (m.wagons) {
    const g = m.wagons, B = view.board, trade = B.hexes.filter((h) => WA_KIND[h.terrain] !== undefined), sea = new Set();
    const land = (id) => { const h = B.hexes[id]; return h && h.terrain !== 'sea' && h.terrain !== 'fog'; };
    for (const h of trade) for (const e of h.sides) if (B.edges[e].hexes.every((i) => i === h.id || !land(i))) sea.add(e); // the engine's closed paths
    x.wa = { trade, barb: new Set(g.barb || []), ok: B.edges.map((e) => !sea.has(e.id) && e.hexes.some(land)), stacks: trade.map((h) => g.stacks[h.id] || 0), cargo: g.cargo, pos: g.pos, moved: g.moved, done: g.tokens.map((t) => Object.values(t).reduce((a, b) => a + b, 0)), deck: g.deck, memo: new WeakMap() };
    w.wgd = { gold: g.gold.slice(), level: g.level.slice(), cards: (g.handCounts || view.players.map(() => 0)).slice(), own: WA_CARDS.map((c) => (g.hand || []).filter((z) => z.type === c).length) }; // what a move of this turn can change, so read from the position
  }
  w.xn = x;
}
// wagons: the trade hexes by kind, where each good goes, movement points by level
const WA_CARDS = ['knight', 'roadBuilding', 'swiftJourney', 'victoryPoint'], WA_MIX = [16 / 25, 3 / 25, 3 / 25, 3 / 25], WA_KIND = { castle: 0, quarry: 1, glassworks: 2 }, WA_DEST = { glass: 0, marble: 0, tools: 1, sand: 2 }, WA_MPS = [4, 5, 6, 7, 7];
/** Seat q's path costs to the plaza of a trade hex from every corner: movement points + tolls / 64. */
function waDist(w, q, hex) {
  const a = w.xn.wa, B = w.board, d = new Float64Array(B.vertices.length).fill(1e9), line = [];
  for (const v of hex.corners) { d[v] = 2; line.push(v); }
  for (let i = 0; i < line.length; i++) { // label correcting: a corner comes back when it got cheaper
    const u = line[i];
    for (const e of B.vertices[u].edges) {
      if (!a.ok[e]) continue;
      const z = B.edges[e].v, t = z[0] === u ? z[1] : z[0], road = w.roads[e], c = d[u] + (road === undefined ? 2 : road === q ? 1 : 1 + 1 / 64) + (a.barb.has(e) ? 2 : 0);
      if (c < d[t] - 1e-9) { d[t] = c; line.push(t); }
    }
  }
  return d;
}
/** Each seat's trips with these roads: { job: points still to go for the delivery under way, load: of them to the loading place, hop: the mean trip between two kinds, toll: its tolls }. */
function waTrips(w) {
  const a = w.xn.wa, was = a.memo.get(w.roads);
  if (was) return was;
  const out = w.players.map((_, q) => {
    const D = a.trade.map((h) => waDist(w, q, h)), K = a.trade.map((h) => WA_KIND[h.terrain]), hh = (i, j) => { let b = 1e9; for (const c of a.trade[i].corners) b = Math.min(b, D[j][c]); return b + 2; };
    const to = (from, k) => { let b = 1e9; for (let j = 0; j < K.length; j++) if (K[j] === k) b = Math.min(b, from(j)); return b; };
    let tolls = 0, pairs = 0;
    const load = K.map((k, i) => { let t = 0; for (let z = 0; z < 3; z++) if (z !== k) { const c = to((j) => hh(i, j), z), m = Math.floor(c + 1e-6); t += m; tolls += (c - m) * 64; pairs++; } return t / 2; }); // after loading at i: half the goods go to each other kind
    let hop = 0; for (const l of load) hop += l / K.length;
    const o = a.pos[q], from = !o ? () => 20 : o.h != null ? (j) => (a.trade[j].id === o.h ? 0 : Math.min(...B6(w, o.h).map((c) => D[j][c])) + 2) : (j) => D[j][o.v];
    let job = 1e9, ld = 0;
    if (a.cargo[q]) job = to(from, WA_DEST[a.cargo[q]]); else for (let j = 0; j < K.length; j++) if (a.stacks[j] > 0) { const c = from(j) + load[j]; if (c < job) { job = c; ld = from(j); } }
    return { job: Math.min(job, 40), load: ld, hop, toll: Math.round(tolls) / pairs };
  });
  a.memo.set(w.roads, out);
  return out;
}
const B6 = (w, h) => w.board.hexes[h].corners;
const TR = ['lairs', 'fish', 'spice'];

const GEN = 49, KN = 62, RA = 19, EP = 34, SEA = 10, WA = 34;
/** Numbers a seat for this module set. */
export const exSize = (x) => ROW + GEN + (x.kn ? KN : 0) + (x.ra ? RA : 0) + (x.ep ? EP : 0) + (x.sea ? SEA : 0) + (x.wa ? WA : 0);
export const exNames = (x) => [...Object.keys(ROW_AT), ...Array.from({ length: GEN }, (_, i) => 'g' + i), ...[['k', x.kn ? KN : 0], ['r', x.ra ? RA : 0], ['e', x.ep ? EP : 0], ['s', x.sea ? SEA : 0], ['w', x.wa ? WA : 0]].flatMap(([l, c]) => Array.from({ length: c }, (_, i) => l + i))];

const prob = (w, n) => (n ? (w.diceP ? w.diceP[n] || 0 : (6 - Math.abs(7 - n)) / 36) : 0);
const LAND = (h) => h && h.terrain !== 'sea' && h.terrain !== 'fog';
/** What the pieces alone say, seat after seat: { city, free, walls, metro[3], com[3] production, comAll[3], ports, rooms... }, kept by the pieces' token. */
function pieces(w) {
  const memo = w.xn.memo, tok = w.pk;
  if (tok) { const p = memo.get(tok); if (p) return p; }
  const B = w.board, n = w.players.length, info = boardInfo(B), out = [];
  for (let q = 0; q < n; q++) out.push({ city: 0, free: 0, walls: 0, metro: [0, 0, 0], com: [0, 0, 0], comAll: [0, 0, 0], ports: 0, up: 0, s0: 0, s1: 0, second: 0, alone: 0, shared: 0, next: 0, gold: 0, hb: 0, far: 0, threat: 0, lost: 0, safe: 0, isl: new Set(), shp: 0, newNow: 0, newNext: 0, sides: 0 });
  const isl = w.xn.sea ? islandsOf(B) : null, ra = w.xn.ra;
  for (const k in w.buildings) {
    const b = w.buildings[k], o = out[b.p], vx = B.vertices[k];
    if (!o) continue;
    const city = b.kind === 'city';
    if (b.kind === 'harbor') o.hb++;
    if (w.xn.ep && !vx.hexes.some((h) => B.hexes[h].home)) o.far++;
    if (isl && isl[k] >= 0) o.isl.add(isl[k]);
    if (ra) for (const hid of vx.hexes) if (ra.coast.has(hid)) { const bb = ra.barb[hid] || 0, d = (city ? 2 : 1), kn = ra.by[hid].reduce((a, c) => a + c, 0); if (bb >= ra.thresh) o.lost += d; else o.threat += d * bb / ra.thresh; if (kn > bb) o.safe += d; o.sides += d; }
    if (city) { o.city++; if (b.wall) o.walls++; if (b.metro) o.metro[TRACKS.indexOf(b.metro)] = 1; else o.free++; }
    let y = 0;
    for (const hid of vx.hexes) {
      const h = B.hexes[hid], p = h ? prob(w, h.number) : 0;
      if (!p) continue;
      const c = COM_AT[h.terrain];
      if (city && c !== undefined) { o.comAll[c] += p; if (hid !== w.robber) o.com[c] += p; }
      if (h.terrain === 'gold') o.gold += p * (city ? 2 : 1);
      if (!city && TERRAIN_RES[h.terrain]) y += p;
    }
    if (y > o.up) o.up = y;
    if (vx.harbor != null && B.harbors[vx.harbor]) { const t = B.harbors[vx.harbor].type; o.ports |= t === 'any' ? 32 : 1 << RES.indexOf(t); }
  }
  // room to grow: corners I can settle now, or one road away, and whether somebody else gets there as well
  const V = B.vertices, nV = V.length, now = new Uint8Array(nV), one = new Uint8Array(nV), ends = Array.from({ length: n }, () => new Set());
  const open = (x) => { if (w.buildings[x] || !info.land[x] || (w.vblocked && w.vblocked[x])) return false; for (const a of V[x].adj) if (w.buildings[a]) return false; return true; };
  for (const e in w.roads) { const s = ends[w.roads[e]]; if (s) for (const v of B.edges[e].v) s.add(v); }
  if (w.ships) for (const e in w.ships) { const s = ends[w.ships[e].p]; if (s) out[w.ships[e].p].shp++; if (s) for (const v of B.edges[e].v) s.add(v); }
  for (const k in w.buildings) if (ends[w.buildings[k].p]) ends[w.buildings[k].p].add(+k);
  const free = new Int8Array(nV).fill(-1), isOpen = (x) => (free[x] < 0 ? (free[x] = open(x) ? 1 : 0) : free[x]) === 1;
  for (let q = 0; q < n; q++) for (const v of ends[q]) {
    const b = w.buildings[v];
    if (b && b.p !== q) continue;
    if (isOpen(v)) now[v] |= 1 << q;
    for (const u of V[v].adj) if (!ends[q].has(u) && isOpen(u)) { const e = info.edge(v, u); if (e !== undefined && w.roads[e] === undefined && !(w.ships && w.ships[e])) one[u] |= 1 << q; }
  }
  for (let v = 0; v < nV; v++) {
    const a = now[v], b = one[v], all = a | b;
    if (!all) continue;
    const val = info.nodeValue[v];
    for (let q = 0; q < n; q++) {
      const bit = 1 << q;
      if (!(all & bit)) continue;
      const o = out[q], rival = (all & ~bit) !== 0;
      if (isl && isl[v] >= 0 && !o.isl.has(isl[v])) { if (a & bit) o.newNow = Math.max(o.newNow, val + 0.01); else o.newNext = Math.max(o.newNext, val + 0.01); }
      if (a & bit) { if (val > o.s0) { o.second = o.s0; o.s0 = val; } else if (val > o.second) o.second = val; if (rival) o.shared++; else if (val > o.alone) o.alone = val; }
      else { o.s1 = 1; if (!rival && val > o.next) o.next = val; }
    }
  }
  if (tok) memo.set(tok, out);
  return out;
}

// exp(-T / 6), T: rolls until hand h and production p (five resources each, at the harbour rates of `ports`) pay for c
const WAITS = [1, 2, 3.5, 5, 7, 10, 14, 20, 32], H = new Float64Array(5), P = new Float64Array(5);
function pays(c, ports, T) {
  let lack = 0, spare = 0;
  for (let r = 0; r < 5; r++) { const d = H[r] + P[r] * T - c[r]; if (d < 0) lack -= d; else spare += d / ((ports >> r) & 1 ? 2 : ports & 32 ? 3 : 4); }
  return spare >= lack - 1e-9;
}
function eta(c, ports) {
  if (pays(c, ports, 0)) return 1;
  let lo = 0;
  for (const g of WAITS) { if (pays(c, ports, g)) { const m = (lo + g) / 2; return Math.exp(-(pays(c, ports, m) ? (lo + m) / 2 : (m + g) / 2) / 6); } lo = g; }
  return 0;
}
const C_CITY = [0, 0, 0, 2, 3], C_SETT = [1, 1, 1, 1, 0], C_ROADSETT = [2, 2, 1, 1, 0], C_KNIGHT = [0, 0, 1, 0, 1], C_WAKE = [0, 0, 0, 1, 0], C_DEV = [0, 0, 1, 1, 1], C_HARBOR = [0, 0, 0, 2, 2], C_SHIP = [1, 0, 1, 0, 0], C_CREW = [0, 0, 1, 0, 1], C_BAG1 = [1, 0, 1, 0, 1], C_BAG2 = [2, 0, 1, 0, 1];
const scratch = new Float64Array(8 * ROW), act = new Float64Array(8), idle = new Float64Array(8), cnt = new Int32Array(8 * 4);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Every seat's features into out (exSize a seat). current: the seat that rolls next, or whose turn it is (mid: it has rolled already). */
export function exRows(w, current, mid, out) {
  const x = w.xn, n = w.players.length, me = w.you, kn = x.kn, pc = pieces(w), target = w.vpTarget || 10, sea = !!w.ships;
  const base = featureRows(w, me, { current, hidden: w.hidden, hands: w.est }, scratch);
  const pts = (q) => (q === me ? w.vpTotal || 0 : (w.players[q].vp || 0) + ((w.hidden && w.hidden[q]) || 0));
  let t1 = 0, t2 = 0;
  for (let q = 0; q < n; q++) { const v = pts(q); if (v > t1) { t2 = t1; t1 = v; } else if (v > t2) t2 = v; }
  let cities = 0, strong = 0;
  const owner = [-1, -1, -1];
  if (kn) {
    act.fill(0); idle.fill(0); cnt.fill(0);
    for (const v in w.vpieces) { const k = w.vpieces[v]; if (k.kind !== 'knight') continue; cnt[k.p * 4 + k.level]++; if (k.active) { act[k.p] += k.level; cnt[k.p * 4]++; } else idle[k.p] += k.level; }
    for (let q = 0; q < n; q++) { cities += pc[q].city; strong += act[q]; for (let t = 0; t < 3; t++) if (pc[q].metro[t]) owner[t] = q; }
  }
  let o = 0;
  const trips = x.wa ? waTrips(w) : null;
  for (let q = 0; q < n; q++) {
    const b = q * ROW, c = pc[q], pl = w.players[q], mine = q === me, v = pts(q), A = w.awards || {}, left = pl.piecesLeft || {};
    for (let i = 0; i < ROW; i++) out[o++] = base[b + i];
    const h = (mine ? w.hand : w.est[q]) || {}, rel = (q - current + n) % n;
    let ov = 0, oR = 0, hot = 0;
    for (let j = 0; j < n; j++) if (j !== q) { const z = pts(j); if (z > ov) ov = z; if (z >= target - 2) hot++; oR = Math.max(oR, w.players[j].roadLen || 0); }
    let pT = 0;
    for (let r = 0; r < 5; r++) { H[r] = h[RES[r]] || 0; P[r] = base[b + 1 + r]; pT += P[r]; }
    const tT = base[b + ROW_AT.tprod_wood] + base[b + ROW_AT.tprod_brick] + base[b + ROW_AT.tprod_sheep] + base[b + ROW_AT.tprod_wheat] + base[b + ROW_AT.tprod_ore];
    const hR = A.longestRoad === q, hA = A.largestArmy === q, rl = pl.roadLen || 0, mid1 = clamp((t1 - target + 6) / 2, 0, 1), late = clamp((t1 - target + 4) / 2, 0, 1), g0 = o;
    out[o++] = mine ? 1 : 0; out[o++] = v; for (let k = 7; k >= 2; k--) out[o++] = clamp(v - (target - k), 0, 1);
    out[o++] = 1 / Math.max(1, target - v); out[o++] = v - ov; out[o++] = ov; out[o++] = t1; out[o++] = t1 - t2; out[o++] = hot;
    out[o++] = v * mid1; out[o++] = v * late; out[o++] = tT * mid1; out[o++] = tT * late; out[o++] = pT; out[o++] = tT;
    out[o++] = hR ? 1 : 0; out[o++] = hA ? 1 : 0; out[o++] = hR ? 0 : Math.max(0, 5 - Math.max(0, Math.max(5, oR + 1) - rl));
    for (let r = 0; r < 5; r++) out[o++] = (c.ports >> r) & 1 ? P[r] : 0;
    out[o++] = (left.road || 0) / 15; out[o++] = (left.settlement || 0) / 5; out[o++] = (left.city || 0) / 4;
    out[o++] = c.second; out[o++] = c.alone; out[o++] = c.shared; out[o++] = c.next; out[o++] = c.up;
    const sl = left.settlement || 0, town = sl < 5;
    out[o++] = town && left.city > 0 ? eta(C_CITY, c.ports) : 0; out[o++] = c.s0 > 0 && sl > 0 ? eta(C_SETT, c.ports) : 0; out[o++] = !c.s0 && c.s1 && sl > 0 && left.road > 0 ? eta(C_ROADSETT, c.ports) : 0;
    out[o++] = w.devEnabled && !kn ? eta(C_DEV, c.ports) : 0;
    out[o++] = (w.turn || 0) / 60; out[o++] = mid ? 1 : 0; out[o++] = mid && rel === 0 ? 1 : 0; out[o++] = rel === 0 ? 1 : 0;
    out[o++] = Math.min(base[b + ROW_AT.tprod_wheat], base[b + ROW_AT.tprod_ore]); out[o++] = Math.min(base[b + ROW_AT.tprod_wood], base[b + ROW_AT.tprod_brick]);
    out[o++] = sea && left.ship != null ? (15 - left.ship) / 15 : 0; out[o++] = pl.islandVp || 0; out[o++] = c.gold;
    if (o - g0 !== GEN) throw new Error('exnet GEN ' + (o - g0));
    if (kn) {
      const k0 = o, im = kn.imp[q] || {}, cm = mine ? w.hand : kn.coms[q] || {}, limit = (pl.handLimit || 7), own = mine && x.me === me;
      let lowO = 99, hiO = 0, maxI = 0, sumI = 0;
      for (let j = 0; j < n; j++) if (j !== q) { if (pc[j].free > 0 && act[j] < lowO) lowO = act[j]; if (act[j] > hiO) hiO = act[j]; }
      const near = kn.barb / 7, hold = strong >= cities, lose = c.free > 0 && !hold && act[q] <= lowO ? 1 : 0, best = act[q] > 0 && hold && act[q] > hiO ? 1 : 0, all = act[q] + idle[q];
      out[o++] = act[q]; out[o++] = idle[q]; out[o++] = cnt[q * 4]; out[o++] = cnt[q * 4 + 1]; out[o++] = cnt[q * 4 + 2]; out[o++] = cnt[q * 4 + 3];
      out[o++] = lowO === 99 ? 0 : clamp(act[q] - lowO, -3, 3); out[o++] = clamp(act[q] - hiO, -4, 4); out[o++] = lose; out[o++] = lose * near; out[o++] = best; out[o++] = best * near;
      out[o++] = c.free > 0 && all <= (lowO === 99 ? 0 : lowO) ? near : 0; // behind even with the sleeping ones awake
      out[o++] = near; out[o++] = near * near; out[o++] = clamp(strong - cities, -6, 6); out[o++] = clamp(strong - cities, -6, 6) * near; out[o++] = kn.attacked; out[o++] = cities;
      out[o++] = c.free; out[o++] = c.free * near; out[o++] = c.walls;
      let mets = 0, ready = 0;
      for (let t = 0; t < 3; t++) {
        const l = im[TRACKS[t]] || 0, have = cm[COMMODITIES[t]] || 0;
        let top = 0;
        for (let j = 0; j < n; j++) if (j !== q) top = Math.max(top, (kn.imp[j] || {})[TRACKS[t]] || 0);
        out[o++] = l; out[o++] = l >= 3 ? 1 : 0; out[o++] = c.metro[t]; out[o++] = Math.min(6, have); out[o++] = c.com[t]; out[o++] = c.comAll[t];
        const lack = l >= 5 ? 9 : Math.max(0, l + 1 - have), e = l >= 5 || !c.city ? 0 : lack === 0 ? 1 : c.com[t] > 0 ? Math.exp(-lack / c.com[t] / 6) : 0;
        out[o++] = e; out[o++] = owner[t] === -1 ? Math.max(0, l - 1) * (l >= top ? 1 : 0.5) : owner[t] === q ? (l === 5 || top < 3 ? 1 : 0) : l - top >= 0 && top < 5 ? 1 : 0;
        mets += c.metro[t]; if (e === 1) ready++; maxI = Math.max(maxI, l); sumI += l;
      }
      out[o++] = mets; out[o++] = ready; out[o++] = sumI; out[o++] = maxI; out[o++] = maxI >= 3 && !mets && c.free > 0 ? maxI - 2 : 0;
      out[o++] = kn.cards[q] || 0; for (let t = 0; t < 3; t++) out[o++] = own ? kn.own[t] : 0;
      out[o++] = kn.vpCards[q] || 0; out[o++] = kn.defender[q] || 0; out[o++] = kn.merchant === q ? 1 : 0; out[o++] = limit - 7;
      const hn = mine ? RES.reduce((s, r) => s + (h[r] || 0), 0) + COMMODITIES.reduce((s, r) => s + (h[r] || 0), 0) : pl.handCount || 0;
      out[o++] = Math.max(0, hn - limit); out[o++] = eta(C_KNIGHT, c.ports); out[o++] = idle[q] > 0 ? eta(C_WAKE, c.ports) : 0;
      if (o - k0 !== KN) throw new Error('exnet KN ' + (o - k0));
    }
    if (x.ra) { // raids: the coast, the landed, the knights, prisoners and gold
      const k0 = o, r = x.ra, a = r.kn[q], all = r.kn.reduce((t, k) => t + k[0] + k[1], 0);
      let top = 0; for (let j = 0; j < n; j++) if (j !== q) top = Math.max(top, r.pris[j]);
      out[o++] = a[0]; out[o++] = a[1]; out[o++] = a[0] + a[1] - (all - a[0] - a[1]) / (n - 1); out[o++] = all; out[o++] = r.sum / r.nc; out[o++] = r.full; out[o++] = c.threat; out[o++] = c.lost; out[o++] = c.safe; out[o++] = c.sides;
      out[o++] = r.pris[q]; out[o++] = r.pris[q] % 2; out[o++] = r.pris[q] - top; out[o++] = Math.min(8, r.gold[q]); out[o++] = mine && x.me === me ? r.hand : 0; out[o++] = c.city; out[o++] = eta(C_DEV, c.ports); out[o++] = a[0] * late; out[o++] = c.threat * late;
      if (o - k0 !== RA) throw new Error('exnet RA ' + (o - k0));
    }
    if (x.ep) { // explorers: ships and their loads, gold, the missions
      const k0 = o, e = x.ep, z = e.z[q], stl = e.store[q] || {}, g = (w.ex && w.ex.gold ? w.ex.gold : e.gold)[q] || 0;
      out[o++] = z.ships; out[o++] = z.settler; out[o++] = z.crew; out[o++] = z.fish; out[o++] = z.spice; out[o++] = z.lair; out[o++] = z.vil; out[o++] = stl.settler || 0; out[o++] = stl.crew || 0; out[o++] = Math.min(12, g); out[o++] = Math.max(0, 2 - g);
      for (const t of TR) { const v = e.track[t][q]; let top = 0; for (let j = 0; j < n; j++) if (j !== q) top = Math.max(top, e.track[t][j]); out[o++] = v; out[o++] = e.cards[t] === q ? 1 : 0; out[o++] = clamp(v - top, -3, 3); out[o++] = v * late; }
      out[o++] = c.hb; out[o++] = c.far; out[o++] = e.fog; out[o++] = e.lairs; out[o++] = e.hauls; out[o++] = e.sacks / 8; out[o++] = e.left / 6; out[o++] = e.pirate === q ? 1 : 0;
      out[o++] = eta(C_HARBOR, c.ports); out[o++] = eta(C_SHIP, c.ports); out[o++] = eta(C_CREW, c.ports);
      if (o - k0 !== EP) throw new Error('exnet EP ' + (o - k0));
    }
    if (x.sea) { // the islands: ships, islands reached, spots on a new island now and one step away
      const k0 = o; let others = 0; for (let j = 0; j < n; j++) if (j !== q) others = Math.max(others, pc[j].isl.size);
      out[o++] = c.shp; out[o++] = c.isl.size; out[o++] = c.isl.size - others; out[o++] = c.newNow; out[o++] = c.newNext; out[o++] = c.newNow > 0 ? eta(C_SETT, c.ports) : 0; out[o++] = c.newNow > 0 ? 1 : 0; out[o++] = c.newNext > 0 ? 1 : 0; out[o++] = eta(C_SHIP, c.ports); out[o++] = (pl.islandVp || 0) * late;
      if (o - k0 !== SEA) throw new Error('exnet SEA ' + (o - k0));
    }
    if (x.wa) { // wagons: the delivery under way, the trips between the trade hexes, gold, baggage, cards
      const k0 = o, a = x.wa, t = trips[q], g = w.wgd.gold[q], lv = w.wgd.level[q], mps = WA_MPS[lv - 1], my = mine && x.me === me, free = mid && rel === 0 && !a.moved[q];
      const turns = (d, m) => Math.max(1, Math.ceil(d / m - 0.02)), T = turns(t.job, mps) + (free || rel !== 0 || !mid ? 0 : 1), rate = Math.min(1, mps / t.hop), next = Math.min(1, WA_MPS[Math.min(4, lv)] / t.hop);
      let top = 0, fast = 0; for (let j = 0; j < n; j++) if (j !== q) { top = Math.max(top, a.done[j]); fast = Math.max(fast, Math.min(1, WA_MPS[w.wgd.level[j] - 1] / trips[j].hop)); }
      let left = 0, empty = 0; for (const s of a.stacks) { left += s; if (!s) empty++; }
      out[o++] = Math.min(12, g) / 4; out[o++] = g >= 2 ? 1 : 0; out[o++] = g >= 4 ? 1 : 0; out[o++] = g === 0 ? 1 : 0;
      out[o++] = lv / 2; out[o++] = lv >= 2 ? 1 : 0; out[o++] = lv >= 3 ? 1 : 0; out[o++] = lv >= 4 ? 1 : 0; out[o++] = lv === 5 ? 1 : 0; out[o++] = lv < 5 ? eta(lv < 3 ? C_BAG1 : C_BAG2, c.ports) : 0; out[o++] = lv === 4 ? eta(C_BAG2, c.ports) : 0;
      out[o++] = a.done[q] / 3; out[o++] = clamp(a.done[q] - top, -4, 4) / 2; out[o++] = a.cargo[q] ? 1 : 0; out[o++] = t.job / 8; out[o++] = 1 / T; out[o++] = T === 1 ? 1 : 0; out[o++] = T === 2 ? 1 : 0; out[o++] = Math.exp(-T / 3); out[o++] = late / T;
      out[o++] = t.hop / 8; out[o++] = rate; out[o++] = next - rate; out[o++] = rate - fast; out[o++] = rate * late; out[o++] = rate * mid1; out[o++] = t.toll / 2; out[o++] = Math.max(0, t.toll - g) / 2;
      out[o++] = (w.wgd.cards[q] || 0) / 2; for (let j = 0; j < 4; j++) out[o++] = my ? w.wgd.own[j] : 0; out[o++] = left / 18 - empty / 3;
      if (o - k0 !== WA) throw new Error('exnet WA ' + (o - k0));
    }
  }
  return out;
}

// ---------------------------------------------------------------- the network
/** net: { nf, h1, h2, mean, scale, straight, W, b1, U, b2, u }: as server/max/judge.js, mean and scale folded in. */
function ready(N) {
  if (N.w1) return N;
  const { nf, h1 } = N, w1 = new Float64Array(nf), W = new Float64Array(nf * h1), b1 = Float64Array.from(N.b1);
  for (let f = 0; f < nf; f++) { w1[f] = N.straight[f] * N.scale[f]; for (let k = 0; k < h1; k++) { const z = N.W[f * h1 + k] * N.scale[f]; W[f * h1 + k] = z; b1[k] -= N.mean[f] * z; } }
  const KEEP = 4, MAXN = 8;
  return { ...N, w1, W, b1, U: Float64Array.from(N.U), b2: Float64Array.from(N.b2), u: Float64Array.from(N.u), KEEP, rows: new Float64Array(MAXN * nf), seenRow: new Float64Array(MAXN * KEEP * nf).fill(NaN), A: new Float64Array(MAXN * KEEP * h1), S: new Float64Array(MAXN * KEEP), turn: new Uint8Array(MAXN), at: new Int32Array(MAXN), sum: new Float64Array(h1), T: new Float64Array(N.h2), H: new Float64Array(N.h2), L: new Float64Array(MAXN) };
}
function firstLayer(N, q) {
  const { nf, h1, KEEP, rows, seenRow, A, w1, W, b1 } = N, r0 = q * nf;
  for (let j = 0; j < KEEP; j++) { const s = (q * KEEP + j) * nf; let i = nf - 1; while (i >= 0 && seenRow[s + i] === rows[r0 + i]) i--; if (i < 0) return q * KEEP + j; }
  const j = N.turn[q] = (N.turn[q] + 1) % KEEP, e = q * KEEP + j, a = e * h1, s = e * nf;
  let t = 0;
  for (let k = 0; k < h1; k++) A[a + k] = b1[k];
  for (let f = 0; f < nf; f++) { const x = rows[r0 + f]; seenRow[s + f] = x; if (x === 0) continue; t += x * w1[f]; for (let k = 0, g = f * h1; k < h1; k++) A[a + k] += x * W[g + k]; }
  for (let k = 0; k < h1; k++) if (!(A[a + k] > 0)) A[a + k] = 0;
  N.S[e] = t;
  return e;
}
export function exForward(N, n, out) {
  const { h1, h2, A, at, sum, T, H: Q, L, U, b2, u } = N;
  sum.fill(0);
  for (let q = 0; q < n; q++) { const a = (at[q] = firstLayer(N, q)) * h1; for (let i = 0; i < h1; i++) sum[i] += A[a + i]; }
  for (let k = 0; k < h2; k++) T[k] = b2[k];
  for (let i = 0; i < h1; i++) if (sum[i] !== 0) { const x = sum[i] / 3, g = (h1 + i) * h2; for (let k = 0; k < h2; k++) T[k] += x * U[g + k]; }
  for (let q = 0; q < n; q++) {
    const a = at[q] * h1;
    for (let k = 0; k < h2; k++) Q[k] = T[k];
    for (let i = 0; i < h1; i++) { const x = A[a + i]; if (x === 0) continue; const y = -x / 3, g = i * h2, h = (h1 + i) * h2; for (let k = 0; k < h2; k++) Q[k] += x * U[g + k] + y * U[h + k]; }
    let t = 0;
    for (let k = 0; k < h2; k++) if (Q[k] > 0) t += Q[k] * u[k];
    L[q] = N.S[at[q]] + t;
  }
  let m = L[0], z = 0;
  for (let q = 1; q < n; q++) if (L[q] > m) m = L[q];
  for (let q = 0; q < n; q++) { out[q] = Math.exp(L[q] - m); z += out[q]; }
  for (let q = 0; q < n; q++) out[q] /= z;
  return out;
}
/** p (the linear model's chances) with `share` of the judge's mixed in, in place. */
const P2 = new Float64Array(8);
export function exMix(w, asIfEnded, share, p) {
  const N = NETS[w.xn.key], n = w.players.length;
  if (!N || n !== 4) return p; // taught at four seats
  exRows(w, asIfEnded ? (w.nextRoller ?? (w.you + 1) % n) : w.current, !asIfEnded && w.phase !== 'roll' ? 1 : 0, N.rows);
  exForward(N, n, P2);
  for (let q = 0; q < n; q++) p[q] = (1 - share) * p[q] + share * P2[q];
  return p;
}

// ---------------------------------------------------------------- wagons: baggage and cards against my own moves
/** The module bot buys the next baggage card as soon as it can, and a card with six or more in hand. Here the judge says: the better of the two, if it beats `bar`
 *  (the worth of my own best move, or of ending the turn). valueOf(position); null = neither. By rule: `keep`, the costs of the settlement and city I could
 *  build now, one of which must stay payable, and the last baggage card, a point, is never left lying. */
export function exWagon(w, view, valueOf, fork, bar, keep = []) {
  const g = w.wgd, me = w.you;
  if (!g) return null;
  let best = null, bv = bar;
  for (const d of (view.ui && view.ui.actions) || []) {
    const t = d.action && d.action.type;
    if ((t !== 'wagons.upgrade' && t !== 'wagons.buy') || d.enabled === false || !d.cost || !Object.keys(d.cost).every((c) => (w.hand[c] || 0) >= d.cost[c])) continue;
    const left = { ...w.hand }; for (const c in d.cost) left[c] -= d.cost[c];
    if (keep.length && !keep.some((k) => Object.keys(k).every((c) => (left[c] || 0) >= k[c]))) continue;
    const paid = () => { const x = fork(w); let k = 0; for (const c in d.cost) { x.hand[c] -= d.cost[c]; x.bank[c] = (x.bank[c] || 0) + d.cost[c]; k += d.cost[c]; } x.players[me].handCount = Math.max(0, (x.players[me].handCount || 0) - k); return x; };
    const points = (x) => { x.vpTotal = (x.vpTotal || 0) + 1; };
    let v = 0;
    if (t === 'wagons.upgrade') {
      const x = paid(), level = g.level.slice(); level[me]++; x.wgd = { ...g, level };
      if (level[me] === 5) { points(x); x.players[me].vp = (x.players[me].vp || 0) + 1; }
      v = valueOf(x) + (level[me] === 5 ? 1 : 0);
    } else for (let j = 0; j < 4; j++) {
      const x = paid(), cards = g.cards.slice(), own = g.own.slice(); cards[me]++; own[j]++; x.wgd = { ...g, cards, own };
      if (j === 3) points(x);
      v += WA_MIX[j] * valueOf(x);
    }
    if (v > bv) { bv = v; best = { ...d.action }; }
  }
  return best;
}
