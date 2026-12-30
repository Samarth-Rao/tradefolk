// Opening placement: what makes a pair of starting settlements good.
//
// The general win model (weights.js) is fitted on whole games, where opening
// positions are a small share, and it sees an opening only through production,
// owned harbors and the spots a seat can reach. This module describes an
// opening in more detail and scores it with weights fitted on openings alone
// (catanai/research/opening_fit.mjs, from games with varied openings):
//
//   production by resource, their spread over the five resources and over the
//   dice numbers; pairs that build things (ore with wheat for cities, wood
//   with brick for roads and settlements); how scarce each produced resource
//   is on this board; harbors owned or one or two roads away and how much of
//   their resource the seat produces (port fit); robber exposure (how much
//   rides on one hex); the best spots still reachable, and whether an
//   opponent can reach them too (the race for them); the cards the second
//   settlement starts with; turn order.
//
// It is a conditional logit like the main model: each seat gets a score, and
// P(seat wins) is the softmax over seats. So taking or cutting off a spot an
// opponent was heading for counts for me exactly as much as it lowers their
// score: blocking needs no special rule. An opponent heavy in wood and brick
// with room to expand scores high on the expansion terms (the road race), and
// the placement that takes their best spots away is rewarded.
//
//   openingFeatures(w) -> [{ name: value }] per seat
//   openingProbs(model, w) -> P(win) per seat      (model: { weights: { name: w } })
//   openingScores(model, w) -> the weighted sums themselves (for a model fitted on top of the general one)
//
// w is a view or a hypothetical copy of one (board, buildings, roads, players,
// current). Works on partial openings too (one settlement placed, or none).

import { RES, TERRAIN_RES, pips } from '../constants.js';

const RI = Object.fromEntries(RES.map((r, i) => [r, i]));
const isLand = (h) => !!h && h.terrain !== 'sea' && h.terrain !== 'fog';

// ---------------------------------------------------------------- board facts (cached per board object)
const cache = new WeakMap();
function boardFacts(board) {
  let b = cache.get(board);
  if (b) return b;
  const V = board.vertices.length;
  const yieldOf = []; // vertex -> [5 pips/36 by resource]
  const value = new Float64Array(V); // total pips/36
  const land = new Uint8Array(V);
  const supply = [0, 0, 0, 0, 0]; // pips/36 of each resource on the whole board
  for (const h of board.hexes) {
    const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
    if (r && RI[r] !== undefined) supply[RI[r]] += pips(h.number) / 36;
  }
  for (const vx of board.vertices) {
    const y = [0, 0, 0, 0, 0];
    let val = 0;
    for (const hid of vx.hexes) {
      const h = board.hexes[hid];
      if (isLand(h)) land[vx.id] = 1;
      const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
      if (!r || RI[r] === undefined) continue;
      const p = pips(h.number) / 36;
      y[RI[r]] += p; val += p;
    }
    yieldOf[vx.id] = y; value[vx.id] = val;
  }
  const harbor = board.vertices.map((vx) => (vx.harbor != null && board.harbors[vx.harbor] ? board.harbors[vx.harbor].type : null));
  b = { yieldOf, value, land, supply, harbor };
  cache.set(board, b);
  return b;
}

const free = (w, b, x) => {
  if (!b.land[x] || w.buildings[x]) return false;
  for (const a of w.board.vertices[x].adj) if (w.buildings[a]) return false;
  return true;
};

/** Vertices seat q can settle after 0, 1 or 2 more roads: Map(vertex -> roads needed). */
function reachOf(w, b, q) {
  const dist = new Map();
  for (const e in w.roads) if (w.roads[e] === q) for (const x of w.board.edges[e].v) dist.set(x, 0);
  for (const k in w.buildings) if (w.buildings[k].p === q) dist.set(Number(k), 0);
  let layer = [...dist.keys()];
  for (let d = 1; d <= 2; d++) {
    const nxt = [];
    for (const x of layer) {
      const bd = w.buildings[x];
      if (bd && bd.p !== q) continue;
      const vx = w.board.vertices[x];
      for (let j = 0; j < vx.adj.length; j++) {
        const nb = vx.adj[j], e = vx.edges[j];
        if (dist.has(nb) || !b.land[nb]) continue;
        if (w.roads[e] !== undefined && w.roads[e] !== q) continue;
        dist.set(nb, d);
        nxt.push(nb);
      }
    }
    layer = nxt;
  }
  return dist;
}

export const OPENING_NAMES = [
  'o_wood', 'o_brick', 'o_sheep', 'o_wheat', 'o_ore', 'o_total', 'o_div', 'o_numbers', 'o_maxhex',
  'o_ore_wheat', 'o_wood_brick', 'o_dev3', 'o_weakest', 'o_scarce',
  'o_port3', 'o_port2fit', 'o_near3', 'o_near2fit',
  'o_spot1', 'o_spot2', 'o_spots', 'o_uncontested', 'o_race', 'o_wb_room',
  'o_start', 'o_start_road', 'o_rel1', 'o_rel2', 'o_rel3', 'o_twins',
];

/**
 * Opening features for every seat. opts.start: { seat: [5 counts] } starting
 * cards (the second settlement's); taken from w.hand / w.est when not given.
 */
export function openingFeatures(w, opts = {}) {
  const b = boardFacts(w.board);
  const n = w.players.length;
  const reach = [];
  for (let q = 0; q < n; q++) reach.push(reachOf(w, b, q));
  const first = opts.first ?? 0; // the seat that moves first after setup
  const out = [];
  for (let q = 0; q < n; q++) {
    const t = [0, 0, 0, 0, 0];
    const numbers = new Set();
    const hexPips = new Map();
    const ports = new Set();
    let nSett = 0;
    for (const k in w.buildings) {
      const bd = w.buildings[k];
      if (bd.p !== q) continue;
      nSett++;
      const mult = bd.kind === 'city' ? 2 : 1;
      const y = b.yieldOf[k];
      for (let i = 0; i < 5; i++) t[i] += y[i] * mult;
      for (const hid of w.board.vertices[k].hexes) {
        const h = w.board.hexes[hid];
        const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
        if (!r || RI[r] === undefined) continue;
        numbers.add(h.number);
        hexPips.set(hid, (hexPips.get(hid) || 0) + (pips(h.number) / 36) * mult);
      }
      if (b.harbor[k]) ports.add(b.harbor[k]);
    }
    const total = t[0] + t[1] + t[2] + t[3] + t[4];
    let maxhex = 0;
    for (const v of hexPips.values()) if (v > maxhex) maxhex = v;
    let scarce = 0;
    for (let i = 0; i < 5; i++) if (b.supply[i] > 0) scarce += t[i] / b.supply[i];
    let port2fit = 0;
    for (const p of ports) if (p !== 'any' && RI[p] !== undefined) port2fit += t[RI[p]];
    // Spots I can still take, best first, and harbors on the way.
    const spots = [];
    let near3 = 0, near2fit = 0;
    for (const [x, d] of reach[q]) {
      if (!free(w, b, x)) continue;
      let contested = false;
      for (let o = 0; o < n && !contested; o++) if (o !== q && reach[o].has(x) && reach[o].get(x) <= d) contested = true;
      spots.push({ v: b.value[x], d, contested });
      const hb = b.harbor[x];
      if (hb && !ports.has(hb)) {
        if (hb === 'any') near3 = 1;
        else if (RI[hb] !== undefined) near2fit = Math.max(near2fit, t[RI[hb]]);
      }
    }
    spots.sort((x, y) => y.v - x.v);
    const unc = spots.filter((x) => !x.contested);
    // Starting cards: given, or my own hand, or my estimate of theirs (their count is public).
    const start = opts.start ? opts.start[q] : null;
    const hand = start || RES.map((r) => { const h = q === w.you ? w.hand : w.est && w.est[q]; return (h && h[r]) || 0; });
    let nStart = hand[0] + hand[1] + hand[2] + hand[3] + hand[4];
    if (!start && q !== w.you && w.players[q] && typeof w.players[q].handCount === 'number') nStart = w.players[q].handCount;
    const rel = (q - first + n) % n;
    out.push({
      o_wood: t[0], o_brick: t[1], o_sheep: t[2], o_wheat: t[3], o_ore: t[4],
      o_total: total,
      o_div: t.filter((x) => x > 0).length,
      o_numbers: numbers.size,
      o_maxhex: maxhex,
      o_ore_wheat: Math.sqrt(t[4] * t[3]),
      o_wood_brick: Math.sqrt(t[0] * t[1]),
      o_dev3: Math.cbrt(t[2] * t[3] * t[4]),
      o_weakest: Math.min(t[0], t[1], t[2], t[3], t[4]),
      o_scarce: scarce,
      o_port3: ports.has('any') ? 1 : 0,
      o_port2fit: port2fit,
      o_near3: near3,
      o_near2fit: near2fit,
      o_spot1: spots.length ? spots[0].v : 0,
      o_spot2: spots.length > 1 ? spots[1].v : 0,
      o_spots: Math.min(spots.length, 8),
      o_uncontested: unc.length ? unc[0].v : 0,
      o_race: spots.length && spots[0].contested ? spots[0].v : 0, // my best spot is one an opponent reaches as soon as I do
      o_wb_room: Math.sqrt(t[0] * t[1]) * (spots.length ? spots[0].v : 0), // wood and brick with somewhere to go
      o_start: nStart,
      o_start_road: hand[0] >= 1 && hand[1] >= 1 ? 1 : 0,
      o_rel1: rel === 1 ? 1 : 0, o_rel2: rel === 2 ? 1 : 0, o_rel3: rel === 3 ? 1 : 0,
      o_twins: nSett, // settlements placed so far (2 once the opening is complete)
    });
  }
  return out;
}

/** P(each seat wins) from features already computed (openingFeatures). */
export function openingProbsOf(model, feats) {
  const xs = feats.map((f) => { let s = 0; for (const k in model.weights) s += (f[k] || 0) * model.weights[k]; return s; });
  const m = Math.max(...xs);
  const e = xs.map((x) => Math.exp(x - m));
  const z = e.reduce((a, c) => a + c, 0);
  return e.map((x) => x / z);
}

/** Each seat's opening score (the model's weighted sum, before the softmax). */
export function openingScores(model, w, opts = {}) {
  return openingFeatures(w, opts).map((f) => { let s = 0; for (const k in model.weights) s += (f[k] || 0) * model.weights[k]; return s; });
}

/** P(each seat wins) by an opening model { weights: { name: weight } }. */
export function openingProbs(model, w, opts = {}) {
  return openingProbsOf(model, openingFeatures(w, opts));
}
