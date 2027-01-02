// Looking a few rounds ahead: what each player can build over the next 1-3
// rounds, given their cards, what they produce on each dice roll (at the real
// odds), and their bank rates (2:1 ports, 3:1 ports, 4:1). Used to judge
// trades: a trade changes both players' next few rounds, and the learned model
// then scores where everyone ends up.
//
// rollout(bot, w, { rounds, samples, seed }) -> { value, seats: [stats per seat] }
//   value: my average win probability after `rounds` simulated rounds
//   stats: { vp, city: [P(by round 1..R)], settlement: [...], dev: [...] }
//   buildNow: the current player first finishes their turn (builds what they can)
//
// The simulation is deliberately simple and fast: dice, production
// (the robber stays put), discards on 7, and a greedy builder for every seat
// (city, then settlement, then road toward a spot, then action card), trading
// spare cards at the seat's best bank rate to finish a build.

import { RES, TERRAIN_RES, pips, scaleFor, LARGEST_ARMY_MIN } from '../constants.js';
import * as R from '../rules.js';
import { CONST } from './weights.js';
import { featureRows, boardInfo, vpScale, islandsOf } from './features.js';
import { handOf } from './sim.js';
import { winProbs, beside } from './brain.js';
import { K, loadFor, noteCheck } from './fast.js';

const COST = {
  city: [0, 0, 0, 2, 3],
  settlement: [1, 1, 1, 1, 0],
  road: [1, 1, 0, 0, 0],
  devCard: [0, 0, 1, 1, 1],
  ship: [1, 0, 1, 0, 0],
  harbor: [0, 0, 0, 2, 2],
};
const RI = Object.fromEntries(RES.map((r, i) => [r, i]));
const P_SUM = Array.from({ length: 13 }, (_, s) => (s < 2 ? 0 : (6 - Math.abs(s - 7)) / 36));
const P7 = [1, 2, 3, 4, 5].map((k) => 1 - (5 / 6) ** k);

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const roll = (r) => 2 + Math.floor(r() * 6) + Math.floor(r() * 6);

/** Resources a vertex yields on each dice sum: [sum] -> [5 counts]. */
function vertexYield(w, v, mult = 1) {
  const out = Array.from({ length: 13 }, () => [0, 0, 0, 0, 0]);
  for (const hid of w.board.vertices[v].hexes) {
    if (hid === w.robber) continue;
    const h = w.board.hexes[hid];
    const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
    if (r && RI[r] !== undefined) out[h.number][RI[r]] += mult;
  }
  return out;
}
const pipValue = (y) => y.reduce((t, row, s) => t + P_SUM[s] * row.reduce((a, b) => a + b, 0), 0);
// A vertex's yields depend only on the board and the robber: kept per board, so the many
// positions of one decision (each candidate move, each trade) share them. Rows are read-only.
const yieldMemo = new WeakMap(); // board -> Map(robber hex -> Map(vertex -> { y, v }))
function yieldAt(w, v) {
  let byRobber = yieldMemo.get(w.board);
  if (!byRobber) yieldMemo.set(w.board, byRobber = new Map());
  let at = byRobber.get(w.robber);
  if (!at) byRobber.set(w.robber, at = new Map());
  let e = at.get(v);
  if (!e) { const y = vertexYield(w, v); at.set(v, e = { y, v: pipValue(y) }); }
  return e;
}
const perRoll = (y) => RES.map((_, i) => y.reduce((t, row, s) => t + P_SUM[s] * row[i], 0));

// Lab (bot.ph, next.js; set on the view as w.ph): module consistency fixes, a bit each.
export const PH_DECK = 2, PH_DEV = 4, PH_ROAD = 8, PH_EXH = 16, PH_BLOCK = 32, PH_WILD = 64, PH_SHIP = 256, PH_JUNCTION = 512;
const exHarbors = (w) => !!((w.ph & PH_EXH) && w.config && w.config.modules && w.config.modules.explorers); // PH_EXH: explorers has harbor settlements (2 grain + 2 ore, +1 point) instead of cities
function spotFree(w, info, x) {
  if (!info.land[x] || w.buildings[x]) return false;
  if ((w.ph & PH_BLOCK) && w.vblocked && w.vblocked[x]) return false; // nobody may settle there (raids' conquered corners, a damaged road)
  for (const a of w.board.vertices[x].adj) if (w.buildings[a]) return false;
  return true;
}

/**
 * Seafaring (PH_SHIP): spots by road or ship steps (up to 3) from q's roads, ships and buildings. A spot
 * whose path crosses open water is reached by ships (wood + wool a step); a first settlement on a new island
 * on the islands map scores its +2 (bonus). Spots with a bonus come first at equal distance.
 */
function spotsSea(w, q, info) {
  const B = w.board, ships = w.ships || {}, net = new Set();
  for (const e in w.roads) if (w.roads[e] === q) for (const x of B.edges[e].v) net.add(x);
  for (const e in ships) if (ships[e] && ships[e].p === q) for (const x of B.edges[e].v) net.add(x);
  for (const k in w.buildings) if (w.buildings[k].p === q) net.add(Number(k));
  const m = w.config && w.config.modules, isl = m && m.seaMap === 'islands' ? islandsOf(B) : null;
  const mine = new Set();
  if (isl) for (const k in w.buildings) if (w.buildings[k].p === q && isl[k] >= 0) mine.add(isl[k]);
  const dist = new Map(), wet = new Map();
  let layer = [...net];
  for (const x of layer) { dist.set(x, 0); wet.set(x, false); }
  for (let d = 1; d <= 3; d++) {
    const nxt = [];
    for (const x of layer) {
      const b = w.buildings[x];
      if (b && b.p !== q) continue;
      for (const nb of B.vertices[x].adj) {
        if (dist.has(nb)) continue;
        const e = info.edge(x, nb);
        if (e === undefined || w.roads[e] !== undefined || (ships[e] && ships[e].p !== q)) continue;
        if (w.eblocked && w.eblocked[e]) continue;
        const hs = B.edges[e].hexes, land = hs.some((h) => R.isLandHex(B.hexes[h])), water = hs.some((h) => R.isWaterHex(B.hexes[h]));
        if (!land && !water) continue;
        if (!land && w.pirate != null && hs.includes(w.pirate)) continue;
        dist.set(nb, d); wet.set(nb, wet.get(x) || !land);
        nxt.push(nb);
      }
    }
    layer = nxt;
  }
  const out = [];
  for (const [x, d] of dist) if (spotFree(w, info, x)) { const e = yieldAt(w, x); out.push({ d, y: e.y, v: e.v, x, ship: wet.get(x), isl: isl ? isl[x] : -1, ib: isl && isl[x] >= 0 && !mine.has(isl[x]) ? 2 : 0, jb: junctionAt(w, x) }); }
  out.sort((a, b) => a.d - b.d || (b.ib + b.jb) - (a.ib + a.jb) || b.v - a.v);
  return out;
}
/** PH_JUNCTION: a caravan junction is worth 1 point to whoever settles there (modsim.js). */
const junctionAt = (w, x) => ((w.ph & PH_JUNCTION) && w.cv && w.cv.junctions[x] ? 1 : 0);

const NOWAY = [-1, -1, -1];
/** Settlement spots by road distance (0, 1, 2) from seat q's network, best first. */
function spotsOf(w, q, info) {
  if ((w.ph & PH_SHIP) && w.sea) return spotsSea(w, q, info);
  const net = new Set();
  for (const e in w.roads) if (w.roads[e] === q) for (const x of w.board.edges[e].v) net.add(x);
  for (const k in w.buildings) if (w.buildings[k].p === q) net.add(Number(k));
  const dist = new Map(), way = new Map(); // way: the edges on the way to a corner [first, second, the corner between] (bot.roadLayer)
  let layer = [...net];
  for (const x of layer) dist.set(x, 0);
  for (let d = 1; d <= 2; d++) {
    const nxt = [];
    for (const x of layer) {
      const b = w.buildings[x];
      if (b && b.p !== q) continue;
      for (const nb of w.board.vertices[x].adj) {
        if (dist.has(nb)) continue;
        const e = info.edge(x, nb);
        if (e === undefined || (w.roads[e] !== undefined && w.roads[e] !== q) || !info.land[nb]) continue;
        if ((w.ph & PH_BLOCK) && w.roads[e] === undefined && w.eblocked && w.eblocked[e]) continue; // no road may go there (rivers, wagons, raids, explorers)
        dist.set(nb, d);
        way.set(nb, d === 1 ? [e, -1, -1] : [way.get(x)[0], e, x]);
        nxt.push(nb);
      }
    }
    layer = nxt;
  }
  const out = [];
  const jn = (w.ph & PH_JUNCTION) && w.cv;
  for (const [x, d] of dist) if (spotFree(w, info, x)) { const e = yieldAt(w, x); out.push(jn ? { d, y: e.y, v: e.v, x, jb: junctionAt(w, x) } : { d, y: e.y, v: e.v, x }); }
  for (const s of out) { s.d0 = s.d; s.way = way.get(s.x) || NOWAY; }
  out.sort(jn ? (a, b) => a.d - b.d || b.jb - a.jb || b.v - a.v : (a, b) => a.d - b.d || b.v - a.v);
  return out;
}

/** Everything the simulation needs about one seat, from the view. */
function seatModel(w, q, info) {
  const yieldBySum = Array.from({ length: 13 }, () => [0, 0, 0, 0, 0]);
  const upgrades = [];
  for (const k in w.buildings) {
    const b = w.buildings[k];
    if (b.p !== q) continue;
    const e = yieldAt(w, Number(k)), mult = b.kind === 'city' ? 2 : 1;
    for (let s = 2; s <= 12; s++) for (let i = 0; i < 5; i++) yieldBySum[s][i] += mult * e.y[s][i];
    if (b.kind === 'settlement') upgrades.push({ y: e.y, v: e.v, x: Number(k) });
  }
  upgrades.sort((a, b) => b.v - a.v);
  let hb = false;
  if (exHarbors(w)) { // PH_EXH: the upgrades are harbor settlements on coastal settlements, at most 4
    const B = w.board, sea = (h) => B.hexes[h] && B.hexes[h].terrain === 'sea';
    let held = 0;
    for (const k in w.buildings) if (w.buildings[k].p === q && w.buildings[k].kind === 'harbor') held++;
    const coast = upgrades.filter((u) => B.vertices[u.x].hexes.some(sea) && B.vertices[u.x].edges.some((e) => B.edges[e].hexes.some(sea)));
    upgrades.length = 0; upgrades.push(...coast.slice(0, Math.max(0, 4 - held)));
    hb = true;
  }
  const rates = R.bankRates(w, q);
  const pl = w.players[q];
  const h = handOf(w, q);
  return {
    hand: RES.map((r) => h[r] || 0),
    yieldBySum,
    upgrades,
    spots: spotsOf(w, q, info),
    rates: RES.map((r) => rates[r] || 4),
    pieces: hb ? { ...(pl.piecesLeft || {}), city: 4 } : { ...(pl.piecesLeft || {}) },
    hb,
  };
}

// bot.roadLayer: what a settlement and a road in the simulation do to everybody's spots.
/** A settlement of seat q on v: no spot next to it any more, and nobody else's road goes through it. */
function settled(all, q, v, board) {
  const adj = board.vertices[v].adj;
  for (const o of all) o.spots = o.spots.filter((s) => !(s.x === v || adj.includes(s.x) || (o.q !== q && s.way[2] === v)));
}
/** One road of seat st towards its spot near: other spots of its own on the same way come nearer, the others lose theirs. */
function layRoad(st, near) {
  if (!st.all) { near.d--; st.pieces.road--; st.roads++; return; }
  const e = near.way[near.d0 - near.d];
  near.d--; st.pieces.road--; st.roads++;
  for (const s of st.spots) if (s !== near && s.d > 0 && s.way[s.d0 - s.d] === e) s.d--;
  for (const o of st.all) if (o !== st) o.spots = o.spots.filter((s) => s.way[0] !== e && s.way[1] !== e);
}

/** Pay `cost` from hand, trading spare cards at the seat's rates if short. Returns false if impossible. */
function afford(hand, cost, rates) {
  let short = 0;
  for (let i = 0; i < 5; i++) short += Math.max(0, cost[i] - hand[i]);
  if (short > 0) {
    let can = 0;
    for (let i = 0; i < 5; i++) can += Math.floor(Math.max(0, hand[i] - cost[i]) / rates[i]);
    if (can < short) return false;
    // Cheapest conversions first (a seat's rates never change during a rollout: the order is kept on them).
    const order = rates.order || (rates.order = [0, 1, 2, 3, 4].sort((a, b) => rates[a] - rates[b]));
    for (let i = 0; i < 5 && short > 0; i++) {
      while (hand[i] < cost[i] && short > 0) {
        const j = order.find((k) => hand[k] - cost[k] >= rates[k]);
        hand[j] -= rates[j];
        hand[i]++;
        short--;
      }
    }
  }
  for (let i = 0; i < 5; i++) hand[i] -= cost[i];
  return true;
}

function discardHalf(hand) {
  let n = hand.reduce((a, b) => a + b, 0);
  if (n <= 7) return;
  let lose = Math.floor(n / 2);
  while (lose-- > 0) {
    let i = 0;
    for (let k = 1; k < 5; k++) if (hand[k] > hand[i]) i = k;
    hand[i]--;
  }
}

// ---------------------------------------------------------------- knights, the robber and Largest Army (bot.fkForecast, lab flag fk)
// With bot.fkForecast the simulation also plays knights and moves the robber, base game only:
//   - a 7 or a knight moves the robber by the hard bot's rule (the hex that hurts the others most,
//     weighted by (their points + 1)^2, never one of the mover's own), and the mover steals one card
//     from the richest-in-points seat there; the robbed hex then produces nothing until it moves;
//   - a seat plays a knight at the start of its turn (before the dice) when it holds one and either
//     the robber sits on one of its hexes or the knight takes Largest Army; the award (+2) moves;
//   - who holds knights: my own cards are known (a card my search only supposes I bought, guess: true
//     in sim.js buyDev, is a knight at the unseen deck's odds); an opponent's unplayed cards are
//     knights at the unseen deck's odds, after its expected hidden points (w.hidden) are set aside;
//     a card bought in the simulation is a knight at the deck's odds.
// Every random draw here comes from its own stream, indexed by sample, seat and turn (fkU), so a
// candidate move that changes one draw leaves the dice and every other draw of the sample alone
// (common random numbers, needed by the early stopping in racePick).
// Both versions of the rollout run these same functions, on the same numbers (the hands are passed
// as an array of arrays HA and offsets HO: plain = each seat's own array, typed = one array).
const fkBoards = new WeakMap(); // board -> { nh, num, res, pip, pr }
const fkWts = new WeakMap(); // terms -> the weights the events change
function modulesOn(w) {
  const m = w.config && w.config.modules;
  if (m) for (const k in m) if (m[k] === true) return true;
  return !!w.sea;
}
function fkWeights(terms) {
  let o = fkWts.get(terms);
  if (!o) {
    o = { vp: 0, txv: 0, pxv: 0, devs: 0, kn: 0, ag: 0, rob: 0 };
    const key = { vp: 'vp', tprod_x_vp: 'txv', prod_x_vp: 'pxv', devs_hidden: 'devs', knights: 'kn', army_gap: 'ag', robbed: 'rob' };
    for (const [nm, wt] of terms) if (key[nm]) o[key[nm]] = wt;
    fkWts.set(terms, o);
  }
  return o;
}
/** A uniform number in [0, 1) from (seed, sample, stream index): no state, so draws never shift each other. */
function fkU(a, k, i) {
  let h = (a ^ Math.imul(k + 1, 0x9E3779B1) ^ Math.imul(i + 7, 0x85EBCA77)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85EBCA6B); h = Math.imul(h ^ (h >>> 13), 0xC2B2AE35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** What the events need to know about a position, or null when they are off here. */
function fkModel(bot, w, seed) {
  // bot.fkMods (lab): also in module games with the base game's cards, robber and awards (next.js fkModulesOk); a robber not yet on the board is off every hex.
  if (!(bot.fkForecast >= 1) || !w.devEnabled || (!bot.fkMods && (w.robber == null || modulesOn(w)))) return null;
  const n = w.players.length, me = w.you, hexes = w.board.hexes;
  let B = fkBoards.get(w.board);
  if (!B) {
    const nh = hexes.length;
    B = { nh, num: new Int32Array(nh), res: new Int32Array(nh).fill(-1), pip: new Float64Array(nh), pr: new Float64Array(nh) };
    for (let h = 0; h < nh; h++) {
      const x = hexes[h], r = x && x.number ? TERRAIN_RES[x.terrain] : null;
      if (r && RI[r] !== undefined) { B.num[h] = x.number; B.res[h] = RI[r]; B.pip[h] = pips(x.number); B.pr[h] = pips(x.number) / 36; }
    }
    B.prodHexes = Int32Array.from([...B.res.keys()].filter((h) => B.res[h] >= 0)); // the hexes the robber may want, in order
    fkBoards.set(w.board, B);
  }
  const nh = B.nh, hw0 = new Float64Array(n * nh);
  for (const k in w.buildings) {
    const b = w.buildings[k], mult = b.kind === 'city' ? 2 : 1;
    for (const hid of w.board.vertices[k].hexes) if (hid >= 0 && hid < nh) hw0[b.p * nh + hid] += mult;
  }
  const deck = scaleFor(n).deck;
  let mineK = 0, mineVp = 0, guess = 0, sold = 0, unseen = w.deckCount || 0, mineR = 0, mineY = 0, mineM = 0;
  for (const c of w.dev || []) {
    if (c.type === 'victoryPoint') mineVp++;
    else if (c.type === 'soldier') { if (c.guess) guess++; else mineK++; }
    else if (c.type === 'roadBuilding') mineR++; else if (c.type === 'yearOfPlenty') mineY++; else if (c.type === 'monopoly') mineM++;
  }
  const kn0 = new Float64Array(n), vpPub = new Float64Array(n), pOppK = new Float64Array(n), pNV = new Float64Array(n), devN = new Int32Array(n);
  for (let q = 0; q < n; q++) {
    const pl = w.players[q];
    kn0[q] = pl.soldiers || 0; sold += kn0[q]; vpPub[q] = pl.vp || 0;
    if (q !== me) { devN[q] = pl.devCount || 0; unseen += devN[q]; }
  }
  const unseenK = Math.max(0, deck.soldier - sold - mineK);
  const other = Math.max(0, unseen - Math.max(0, deck.victoryPoint - mineVp));
  const fK = other > 0 ? Math.min(1, unseenK / other) : 0; // a card known not to be points is a knight
  for (let q = 0; q < n; q++) if (q !== me && devN[q] > 0) { pNV[q] = Math.max(0, 1 - ((w.hidden && w.hidden[q]) || 0) / devN[q]); pOppK[q] = fK * pNV[q]; }
  const la = w.awards && w.awards.largestArmy;
  // fk=2: the other action cards too. Unseen cards that are not points: knights as above, the rest
  // split between road building, year of plenty and monopoly by what of them I haven't seen myself.
  const cards = bot.fkForecast >= 2;
  const oR = Math.max(0, (deck.roadBuilding || 0) - mineR), oY = Math.max(0, (deck.yearOfPlenty || 0) - mineY), oM = Math.max(0, (deck.monopoly || 0) - mineM), oT = oR + oY + oM;
  const rest = oT > 0 ? 1 - fK : 0; // of a card known not to be points
  const cR = fK + rest * (oT > 0 ? oR / oT : 0), cY = cR + rest * (oT > 0 ? oY / oT : 0), cM = cY + rest * (oT > 0 ? oM / oT : 0); // cumulative: knight < fK <= road building < cR <= ...
  const dS = unseen > 0 ? other / unseen : 0; // a card from the deck: not points with this chance
  // bot.fkRob (lab flag rblN): who the robber treats as the leader. 0: visible points. 1: plus each
  // seat's expected hidden points. 2: visible points scaled by the win model's chance for the seat.
  const rw = new Float64Array(n).fill(1), hv = new Float64Array(n);
  if (bot.fkRob === 1) for (let q = 0; q < n; q++) hv[q] = q === me ? mineVp : (w.hidden && w.hidden[q]) || 0;
  else if (bot.fkRob === 2) { const P = winProbs(bot, w, { asIfEnded: false }); for (let q = 0; q < n; q++) rw[q] = Math.max(0.05, P[q] * n); }
  return {
    ...B, n, me, hw0, kn0, vpPub, rw, hv, pOppK, pNV, devN, mineK, guess, fK, cards, cR, cY, cM, dS, mineR, mineY, mineM,
    pDrawK: unseen > 0 ? Math.min(1, unseenK / unseen) : 0,
    la0: la != null && la >= 0 ? la : -1, rob0: w.robber ?? -1, robTot: !!bot.robTot && !modulesOn(w), noAwards: !!w.noAwards,
    friendly: !!(w.config && w.config.variants && w.config.variants.friendlyRobber),
    vh: w.board.vertices, seed: (seed * 7919 + 17) ^ 0x2545F491, wt: fkWeights(bot.terms),
  };
}
/** Per-sample state of the events (one for the typed rollout, one per plain rollout). */
function fkState(nmax) {
  return {
    kH: new Float64Array(nmax), kP: new Float64Array(nmax), laD: new Float64Array(nmax), nBuy: new Int32Array(nmax), hw: new Float64Array(0), laH: -1, rob: -1,
    rH: new Float64Array(nmax), yH: new Float64Array(nmax), mH: new Float64Array(nmax), oP: new Float64Array(nmax), last: new Int32Array(nmax), // fk=2: other cards held, played; the turn slot of the last card played
  };
}
/** One unseen card that is not points, by uniform u (fk=2): 0 knight, 1 road building, 2 year of plenty, 3 monopoly, -1 nothing. */
function fkKind(F, u) { return u < F.fK ? 0 : u < F.cR ? 1 : u < F.cY ? 2 : u < F.cM ? 3 : -1; }
function fkGive(S, q, kind) { if (kind === 0) S.kH[q]++; else if (kind === 1) S.rH[q]++; else if (kind === 2) S.yH[q]++; else if (kind === 3) S.mH[q]++; }
function fkReset(F, S, k) {
  const n = F.n;
  if (S.hw.length < F.hw0.length) S.hw = new Float64Array(F.hw0.length);
  S.hw.set(F.hw0);
  for (let q = 0; q < n; q++) {
    S.kP[q] = 0; S.laD[q] = 0; S.nBuy[q] = 0;
    // One draw per unseen card; with fk=2 it also says which other card it is (a knight stays a knight).
    const cards = F.cards;
    if (cards) { S.oP[q] = 0; S.last[q] = -1; }
    let c = 0;
    if (q === F.me) {
      c = F.mineK;
      if (cards) { S.rH[q] = F.mineR; S.yH[q] = F.mineY; S.mH[q] = F.mineM; }
      for (let j = 0; j < F.guess; j++) {
        const u = fkU(F.seed, k, (4 << 16) | j);
        if (u < F.fK) c++;
        else if (cards) { const kd = fkKind(F, u); if (kd > 0) fkGive(S, q, kd); }
      }
    } else {
      if (cards) { S.rH[q] = 0; S.yH[q] = 0; S.mH[q] = 0; }
      const nv = F.pNV[q], pk = F.pOppK[q]; // the chance a card is not points; is a knight
      for (let j = 0; j < F.devN[q]; j++) {
        const u = fkU(F.seed, k, (1 << 16) | (q << 8) | (j & 255));
        if (u < pk) c++;
        else if (cards && u < nv) { const kd = fkKind(F, u / nv); if (kd > 0) fkGive(S, q, kd); }
      }
    }
    S.kH[q] = c;
  }
  S.laH = F.la0; S.rob = F.rob0;
  fkStats.samples++;
}
const fkVp = (F, S, CV, o) => F.vpPub[o] + CV[o] + S.laD[o];
const fkLead = (F, S, CV, o) => fkVp(F, S, CV, o) + F.hv[o]; // the robber's view of a seat's points
const FK_V2 = new Float64Array(64); // per seat: (points + 1)^2, the robber's weighting
/** Seat q moves the robber and steals (draw number ev of the sample). */
function fkRobber(F, S, q, HA, HO, CV, ev, k) {
  const nh = F.nh, n = F.n, hw = S.hw;
  let best = -1, bs = 0;
  const ph = F.prodHexes, pips = F.pip, mine = q * nh, rob = S.rob, V2 = FK_V2;
  for (let o = 0; o < n; o++) { const v = fkVp(F, S, CV, o); V2[o] = F.friendly && v <= 2 ? -1 : (v + F.hv[o] + 1) * (v + F.hv[o] + 1) * F.rw[o]; } // -1: protected (friendly robber)
  for (let t = 0; t < ph.length; t++) {
    const h = ph[t];
    if (h === rob || hw[mine + h] > 0) continue;
    let sc = 0, prot = false;
    for (let o = 0, at = h; o < n; o++, at += nh) {
      const wg = hw[at]; // none of q's own here
      if (!(wg > 0)) continue;
      if (V2[o] < 0) { prot = true; break; }
      sc += V2[o] * wg * pips[h];
    }
    if (!prot && sc > bs) { bs = sc; best = h; }
  }
  S.rob = best; // -1: off every producing hex
  fkStats.robber++;
  if (best < 0) return;
  let vic = -1, vv = -1, vn = 0;
  for (let o = 0; o < n; o++) {
    if (o === q || !(hw[o * nh + best] > 0)) continue;
    const H = HA[o], b = HO[o];
    let tot = 0;
    for (let i = 0; i < 5; i++) if (H[b + i] > 0) tot += H[b + i];
    if (!(tot > 0)) continue;
    const v = fkLead(F, S, CV, o) * F.rw[o];
    if (v > vv || (v === vv && tot > vn)) { vic = o; vv = v; vn = tot; }
  }
  if (vic < 0) return;
  const Hv = HA[vic], vb = HO[vic], Hm = HA[q], mb = HO[q];
  let u = fkU(F.seed, k, (2 << 16) | ev) * vn, i = 0;
  for (; i < 4; i++) { const c = Hv[vb + i] > 0 ? Hv[vb + i] : 0; if (u < c) break; u -= c; }
  while (i > 0 && !(Hv[vb + i] > 0)) i--;
  const amt = Math.min(1, Hv[vb + i]);
  Hv[vb + i] -= amt; Hm[mb + i] += amt;
  fkStats.steals++;
}
/** The start of seat q's turn (turn slot `slot` of the sample): a knight, if it pays. */
function fkTurnStart(F, S, q, HA, HO, CV, slot, k) {
  if (!(S.kH[q] >= 1)) return;
  const kn = F.kn0[q] + S.kP[q] + 1, h = S.laH;
  const blocked = S.rob >= 0 && S.hw[q * F.nh + S.rob] > 0;
  const gain = !F.noAwards && h !== q && kn >= LARGEST_ARMY_MIN && (h < 0 || kn > F.kn0[h] + S.kP[h]);
  if (!blocked && !gain) return;
  S.kH[q]--; S.kP[q]++; fkStats.knights++;
  if (F.cards) S.last[q] = slot;
  if (gain) { fkStats.army++; if (h >= 0) S.laD[h] -= 2; S.laD[q] += 2; S.laH = q; }
  fkRobber(F, S, q, HA, HO, CV, slot * 2 + 1, k);
}
/** A roll of s (not 7): the hex the robber left produces again, the one it is on does not. */
function fkProduce(F, S, s, HA, HO) {
  const rob = S.rob, r0 = F.rob0, nh = F.nh, n = F.n;
  if (rob === r0) return;
  if (rob >= 0 && F.num[rob] === s) { const i = F.res[rob]; for (let x = 0; x < n; x++) HA[x][HO[x] + i] -= S.hw[x * nh + rob]; }
  if (r0 >= 0 && r0 < nh && F.res[r0] >= 0 && F.num[r0] === s) { const i = F.res[r0]; for (let x = 0; x < n; x++) HA[x][HO[x] + i] += S.hw[x * nh + r0]; }
}
/** Seat q put a settlement, or a city on one, at vertex x. */
function fkBuilt(F, S, q, x) { for (const hid of F.vh[x].hexes) if (hid >= 0 && hid < F.nh) S.hw[q * F.nh + hid] += 1; }
/** Seat q bought an action card: a knight at the deck's odds (playable from its next turn). */
function fkBuy(F, S, q, k) {
  const u = fkU(F.seed, k, (3 << 16) | (q << 8) | (S.nBuy[q]++ & 255));
  if (!F.cards) { if (u < F.pDrawK) S.kH[q]++; return; }
  if (F.dS > 0 && u < F.dS) fkGive(S, q, fkKind(F, u / F.dS));
}
const FK_CITY = [0, 0, 0, 2, 3], FK_SETTLE = [1, 1, 1, 1, 0], FK_DEV = [0, 0, 1, 1, 1];
function fkShort(H, b, cost) { let m = 0; for (let i = 0; i < 5; i++) if (H[b + i] < cost[i]) m += Math.ceil(cost[i] - H[b + i]); return m; }
/**
 * fk=2, after seat q's roll (turn slot `slot`), if it played no knight this turn: monopoly when the
 * others hold 3 or more of a kind (the kind they hold most of), else year of plenty when it completes
 * a build (city, settlement, card: the first that 1-2 cards complete), else road building toward
 * the next spot. Returns 1 when road building is played (the caller lays the two roads: nearRoad).
 * canCity / canSettle: the seat has a settlement to upgrade and a city left / a free spot and a settlement left.
 */
function fkCardsTurn(F, S, q, HA, HO, slot, canCity, canSettle, nearRoad) {
  if (S.last[q] === slot) return 0;
  const n = F.n, H = HA[q], b = HO[q];
  if (S.mH[q] >= 1) {
    let br = -1, bt = 0;
    for (let i = 0; i < 5; i++) { let t = 0; for (let o = 0; o < n; o++) if (o !== q) { const x = HA[o][HO[o] + i]; if (x > 0) t += x; } if (t > bt) { bt = t; br = i; } }
    if (bt >= 3) {
      for (let o = 0; o < n; o++) if (o !== q) { const x = HA[o][HO[o] + br]; if (x > 0) HA[o][HO[o] + br] = 0; }
      H[b + br] += bt;
      S.mH[q]--; S.oP[q]++; S.last[q] = slot; fkStats.mono++;
      return 0;
    }
  }
  if (S.yH[q] >= 1) {
    const cost = canCity && fkShort(H, b, FK_CITY) <= 2 ? FK_CITY : canSettle && fkShort(H, b, FK_SETTLE) <= 2 ? FK_SETTLE : fkShort(H, b, FK_DEV) <= 2 ? FK_DEV : null;
    if (cost && fkShort(H, b, cost) > 0) {
      let left = 2;
      for (let i = 0; i < 5 && left > 0; i++) while (H[b + i] < cost[i] && left > 0) { H[b + i]++; left--; }
      if (left > 0) H[b + (H[b + 3] < H[b + 4] ? 3 : 4)] += left; // a spare: wheat or ore, whichever is shorter
      S.yH[q]--; S.oP[q]++; S.last[q] = slot; fkStats.yop++;
      return 0;
    }
  }
  if (S.rH[q] >= 1 && nearRoad) { S.rH[q]--; S.oP[q]++; S.last[q] = slot; fkStats.rb++; return 1; }
  return 0;
}
/** The change in seat q's score from the fixed terms the events move (knights, army gap, robbed). */
function fkFixed(F, S, q, agF, robF) {
  const n = F.n, kn = F.kn0[q] + S.kP[q];
  let om = 0;
  for (let o = 0; o < n; o++) if (o !== q) { const x = F.kn0[o] + S.kP[o]; if (x > om) om = x; }
  const ag = Math.max(-3, Math.min(3, kn - om));
  let d = F.wt.kn * S.kP[q] + F.wt.ag * (ag - agF);
  if (S.rob !== F.rob0) d += F.wt.rob * ((S.rob >= 0 ? S.hw[q * F.nh + S.rob] * F.pr[S.rob] : 0) - robF);
  return d;
}
/** The change in the building terms of a seat that built nothing: Largest Army's points (dvp) and played cards. */
const fkPlayed = (F, S, q) => S.kP[q] + (F.cards ? S.oP[q] : 0);
function fkUnbuilt(F, dvp, played, tT, pT) { return F.wt.vp * dvp + F.wt.txv * tT * dvp + F.wt.pxv * pT * dvp - F.wt.devs * played; }
/** How often the events happened (research). */
export const fkStats = { samples: 0, robber: 0, steals: 0, knights: 0, army: 0, mono: 0, yop: 0, rb: 0 };
let FKC = null; // the rollout running now, for the builders: { F, S, k }
const FKO = { F: null, S: null, k: 0 }; // the typed rollout's (reused)

/** One greedy turn for a seat: build what it can, best first. */
function buildTurn(st, round, stats, deck) {
  for (let guard = 0; guard < 6; guard++) {
    if (st.hb) { // PH_EXH: a harbor settlement on a coastal settlement, no change in production
      if (st.pieces.city > 0 && st.upgrades.length && afford(st.hand, COST.harbor, st.rates)) {
        st.upgrades.shift(); st.pieces.city--; st.vp++;
        stats.cityAt = Math.min(stats.cityAt, round);
        continue;
      }
    } else if (st.pieces.city > 0 && st.upgrades.length && afford(st.hand, COST.city, st.rates)) {
      const u = st.upgrades.shift();
      for (let s = 2; s <= 12; s++) for (let i = 0; i < 5; i++) st.yieldBySum[s][i] += u.y[s][i];
      if (FKC) fkBuilt(FKC.F, FKC.S, st.q, u.x);
      st.pieces.city--; st.pieces.settlement++; st.vp++; st.cities++;
      stats.cityAt = Math.min(stats.cityAt, round);
      continue;
    }
    const spot = st.spots.find((x) => x.d === 0);
    if (spot && st.pieces.settlement > 0 && afford(st.hand, COST.settlement, st.rates)) {
      st.spots.splice(st.spots.indexOf(spot), 1);
      if (spot.jb) st.vp += spot.jb; // PH_JUNCTION
      if (spot.ib) { st.vp += spot.ib; for (const o of st.spots) if (o.ib && o.isl === spot.isl) o.ib = 0; } // PH_SHIP: a new island's +2
      for (let s = 2; s <= 12; s++) for (let i = 0; i < 5; i++) st.yieldBySum[s][i] += spot.y[s][i];
      if (!st.hb) { st.upgrades.push({ y: spot.y, v: spot.v, x: spot.x }); st.upgrades.sort((a, b) => b.v - a.v); }
      if (st.all) settled(st.all, st.q, spot.x, st.board);
      if (FKC) fkBuilt(FKC.F, FKC.S, st.q, spot.x);
      st.pieces.settlement--; st.vp++; st.settled++;
      stats.settleAt = Math.min(stats.settleAt, round);
      continue;
    }
    const near = !spot && st.spots.find((x) => x.d > 0);
    if (near && near.ship) { // PH_SHIP: toward it by ship
      if (st.pieces.ship > 0 && afford(st.hand, COST.ship, st.rates)) { near.d--; st.pieces.ship--; st.roads++; continue; }
    } else if (near && st.pieces.road > 0 && afford(st.hand, COST.road, st.rates)) {
      layRoad(st, near);
      continue;
    }
    if (deck.n > 0 && st.hand[2] >= 1 && st.hand[3] >= 1 && st.hand[4] >= 1 && afford(st.hand, COST.devCard, st.rates)) {
      deck.n--; st.devs++;
      if (FKC) fkBuy(FKC.F, FKC.S, st.q, FKC.k);
      stats.devAt = Math.min(stats.devAt, round);
      continue;
    }
    break;
  }
}

/**
 * Simulate `rounds` rounds from the end of w.current's turn. Returns my
 * average win probability at the end and per-seat build odds.
 */
export function rollout(bot, w, opts = {}) {
  // The typed-array version gives the same numbers; null: a position the kernel does not model.
  if (bot.fast === true) { const r = rolloutFast(bot, w, opts); if (r) return r; }
  const out = rolloutPlain(bot, w, opts);
  if (bot.fast === 'check') {
    const r = rolloutFast(bot, w, opts);
    if (r) {
      noteCheck('rollout', out.value, r.value);
      noteCheck('rollout seats', out.seats.flatMap((x) => [x.vp, ...x.city, ...x.settlement, ...x.dev]), r.seats.flatMap((x) => [x.vp, ...x.city, ...x.settlement, ...x.dev]));
    }
  }
  return out;
}

// What the simulation changes in a seat's features: the hand terms in every sample, the building
// terms when the seat builds or buys (the names set in the scoring code of rolloutPlain).
const HAND_TERMS = new Set(['hand_n', 'hand_over7', 'hand_wood', 'hand_brick', 'hand_sheep', 'hand_wheat', 'hand_ore', 'can_city', 'can_settle', 'can_dev', 'can_road', 'miss_city', 'miss_settle', 'miss_dev', 'discard_exp']);
const BUILT_TERMS = new Set(['vp', 'n_cities', 'devs_hidden', 'settle_left0', 'tprod_wood', 'tprod_brick', 'tprod_sheep', 'tprod_wheat', 'tprod_ore', 'prod_wood', 'prod_brick', 'prod_sheep', 'prod_wheat', 'prod_ore', 'prod_div', 'tprod_x_vp', 'prod_x_vp', 'bnodes', 'bnode_best']);
const partsOf = new WeakMap(); // terms -> { fixed, built, hand }: the model's terms in their own order, split three ways
function termParts(terms) {
  let p = partsOf.get(terms);
  if (!p) {
    p = { fixed: [], built: [], hand: [] };
    for (const t of terms) (HAND_TERMS.has(t[0]) ? p.hand : BUILT_TERMS.has(t[0]) ? p.built : p.fixed).push(t);
    partsOf.set(terms, p);
  }
  return p;
}

// Special build variant: after each turn every other seat may build with the
// cards it holds (no bank trades), in turn order (engine.js 'window' phase).
const NO_TRADE = [99, 99, 99, 99, 99];
function windowOn(bot, w) { return !!w.specialBuild && bot.sbForecast === true; }
function windowPlain(st, q, round, marks, deck) {
  const n = st.length;
  for (let t = 1; t < n; t++) {
    const x = st[(q + t) % n], r = x.rates;
    x.rates = NO_TRADE;
    buildTurn(x, round, marks[(q + t) % n], deck);
    x.rates = r;
  }
}

function rolloutPlain(bot, w, { rounds = 2, samples = 160, seed = 1, buildNow = false } = {}) {
  const sbw = windowOn(bot, w);
  const n = w.players.length;
  const info = boardInfo(w.board);
  const base = w.players.map((_, q) => seatModel(w, q, info));
  const me = w.you;
  const start = w.nextRoller ?? (w.current + 1) % n;
  const FB = featureRows(w, me, { current: start, hidden: w.hidden, hands: w.est }), seats = base.map((_, q) => q); // the features at the start
  const vsc = vpScale(w);
  // The score of a seat is summed in three parts: the terms the simulation never changes, those
  // that change when the seat builds, those of its hand. The first one or two are the same in
  // every sample and are summed once (the typed-array version below does exactly the same sums).
  setTerms(bot.terms);
  const sum = (s, q, at, wt, m) => { for (let t = 0; t < m; t++) s += (FB[q * NFK + at[t]] || 0) * wt[t]; return s; };
  const sumFixed = seats.map((q) => sum((w.skillOff && w.skillOff[q]) || 0, q, iFix, wFix, nFix));
  const thin = seats.map((q) => beside(bot, w, q, (j, k) => FB[j * NFK + FX[k]])); // what the win model adds, as it is at the start
  const sumStatic = sumFixed.map((s, q) => s + thin[q]);
  const sumUnbuilt = sumFixed.map((s, q) => sum(s, q, iBuilt, wBuilt, nBuilt) + thin[q]);
  const cost = CONST.DISCARD_COST * bot.persona.discard_fear, won = vsc * (w.vpTarget || 10) - 1e-9;
  const r = rng(seed * 7919 + 17);
  // Event deck: the odds of the rolls ahead (dice.js); otherwise two dice.
  const cum = w.diceP ? w.diceP.reduce((a, x, i) => { a.push((a[i - 1] || 0) + x); return a; }, []) : null;
  const rollNow = cum ? () => { const u = r() * cum[12]; let k = 2; while (k < 12 && cum[k] < u) k++; return k; } : () => roll(r);
  const agg = w.players.map(() => ({ vp: 0, city: Array(rounds).fill(0), settlement: Array(rounds).fill(0), dev: Array(rounds).fill(0) }));
  let value = 0;
  const F = fkModel(bot, w, seed), S = F ? fkState(n) : null, HO = new Array(n).fill(0); // knights and the robber (bot.fkForecast)
  const saved = FKC;
  // PH_WILD: production the rebuild from base yields leaves out (gold tiles, fishing grounds), kept per seat.
  const wild = (w.ph & PH_WILD) && w.config && w.config.modules && (w.config.modules.seafarers || w.config.modules.fishing)
    ? seats.map((q) => perRoll(base[q].yieldBySum).map((x, i) => Math.max(0, (FB[q * NFK + iPr + i] || 0) - x))) : null;
  const noDev = (w.ph & PH_DEV) && !w.devEnabled, exh = exHarbors(w);
  // The seats as the simulation changes them: made once, put back to the start before every sample.
  const st = base.map((b, q) => ({
    hand: [...b.hand], yieldBySum: b.yieldBySum.map((row) => [...row]), upgrades: [...b.upgrades],
    spots: [], rates: b.rates, pieces: { ...b.pieces }, vp: 0, cities: 0, settled: 0, roads: 0, devs: 0, q, hb: !!b.hb,
  }));
  if (bot.roadLayer) for (const x of st) { x.all = st; x.board = w.board; }
  const spots = base.map((b) => b.spots.map((x) => ({ ...x }))), marks = st.map(() => ({ cityAt: 99, settleAt: 99, devAt: 99 }));
  const HA = st.map((x) => x.hand), CV = st.map((x) => x.vp), LGS = new Array(n);
  const cvNow = () => { for (let q = 0; q < n; q++) CV[q] = st[q].vp; return CV; };
  const reset = (x, b, own, m) => {
    for (let i = 0; i < 5; i++) x.hand[i] = b.hand[i];
    if (x.vp) { // it built: its production and its settlements changed
      for (let s = 2; s <= 12; s++) for (let i = 0; i < 5; i++) x.yieldBySum[s][i] = b.yieldBySum[s][i];
      x.upgrades = b.upgrades.slice();
    }
    for (let i = 0; i < own.length; i++) { own[i].d = b.spots[i].d; if (own[i].ib !== undefined) own[i].ib = b.spots[i].ib; }
    x.spots = own.slice();
    Object.assign(x.pieces, b.pieces);
    x.vp = x.cities = x.settled = x.roads = x.devs = 0;
    m.cityAt = m.settleAt = m.devAt = 99;
  };
  for (let k = 0; k < samples; k++) {
    for (let q = 0; q < n; q++) reset(st[q], base[q], spots[q], marks[q]);
    if (F) { fkReset(F, S, k); FKC = { F, S, k }; }
    const deck = { n: (w.ph & PH_DECK) && !w.devEnabled ? 0 : w.deckCount || 0 }; // PH_DECK: no cards to buy where the game has none
    if (buildNow) buildTurn(st[w.current], 0, marks[w.current], deck); // the rest of the current turn
    if (sbw) windowPlain(st, w.current, 0, marks, deck);
    if (w.pairedOn && w.nextRoller === undefined) buildTurn(st[(w.current + 3) % n], 0, marks[(w.current + 3) % n], deck); // the paired phase after this turn
    for (let round = 0; round < rounds; round++) {
      for (let t = 0; t < n; t++) {
        const q = (start + t) % n;
        if (F) fkTurnStart(F, S, q, HA, HO, cvNow(), round * n + t, k);
        const s = rollNow();
        if (s === 7) { for (const x of st) discardHalf(x.hand); if (F) fkRobber(F, S, q, HA, HO, cvNow(), (round * n + t) * 2, k); }
        else { for (const x of st) { const y = x.yieldBySum[s]; for (let i = 0; i < 5; i++) x.hand[i] += y[i]; } if (F) fkProduce(F, S, s, HA, HO); }
        if (F && F.cards && S.rH[q] + S.yH[q] + S.mH[q] >= 1) {
          const x = st[q], zero = x.spots.some((sp) => sp.d === 0);
          if (fkCardsTurn(F, S, q, HA, HO, round * n + t, x.pieces.city > 0 && x.upgrades.length > 0, zero && x.pieces.settlement > 0, !zero && x.pieces.road > 0 && x.spots.some((sp) => sp.d > 0))) {
            for (let r2 = 0; r2 < 2 && x.pieces.road > 0; r2++) { // road building: two free roads toward the next spot
              if (x.spots.some((sp) => sp.d === 0)) break;
              const near = x.spots.find((sp) => sp.d > 0);
              if (!near) break;
              layRoad(x, near);
            }
          }
        }
        buildTurn(st[q], round, marks[q], deck);
        if (sbw) windowPlain(st, q, round, marks, deck);
        if (w.pairedOn) buildTurn(st[(q + 3) % n], round, marks[(q + 3) % n], deck); // paired Action phase
      }
    }
    FKC = saved;
    // Score the end position with the learned model (the features a sample changed in GS, as runRollout does).
    for (let q = 0; q < n; q++) {
      const x = st[q], fo = q * NFK;
      let s = sumUnbuilt[q], vp = FB[fo + iVp];
      const dvp = F ? vsc * S.laD[q] : 0;
      if (x.vp || x.devs) {
        vp += vsc * (x.vp + (q === me ? 0 : 0.2 * x.devs)); // features are on the 10-point scale
        if (F) vp += dvp;
        GS[iVp] = vp;
        GS[iCit] = FB[fo + iCit] + x.cities;
        GS[iDevs] = FB[fo + iDevs] + x.devs;
        if (F) GS[iDevs] -= fkPlayed(F, S, q);
        GS[iSl0] = x.pieces.settlement === 0 ? 1 : 0;
        let tot = 0, div = 0;
        for (let i = 0; i < 5; i++) {
          let t = 0;
          for (let sum = 2; sum <= 12; sum++) t += P_SUM[sum] * x.yieldBySum[sum][i];
          if (wild) t += wild[q][i];
          GS[iTp + i] = t; GS[iPr + i] = t; tot += t; if (t > 0) div++;
        }
        GS[iDiv] = div;
        GS[iTxv] = tot * vp;
        GS[iPxv] = tot * vp;
        if (F && F.robTot && F.rob0 >= 0 && F.rob0 < F.nh && F.res[F.rob0] >= 0) { const back = S.hw[q * F.nh + F.rob0] * F.pr[F.rob0]; GS[iTp + F.res[F.rob0]] += back; GS[iTxv] = (tot + back) * vp; } // the robbed hex counts in total production
        let left = 0, first = 0;
        for (const sp of x.spots) if (sp.d === 0) { if (!left) first = sp.v; left++; }
        GS[iBn] = Math.min(left, 4);
        GS[iBb] = first;
        s = sumStatic[q];
        for (let t = 0; t < nBuilt; t++) s += (GS[iBuilt[t]] || 0) * wBuilt[t];
        if (F) s += fkFixed(F, S, q, FB[fo + iAg] || 0, FB[fo + iRob] || 0);
      } else if (F) {
        s += fkFixed(F, S, q, FB[fo + iAg] || 0, FB[fo + iRob] || 0);
        const tT = (FB[fo + iTp] || 0) + (FB[fo + iTp + 1] || 0) + (FB[fo + iTp + 2] || 0) + (FB[fo + iTp + 3] || 0) + (FB[fo + iTp + 4] || 0);
        const pT = (FB[fo + iPr] || 0) + (FB[fo + iPr + 1] || 0) + (FB[fo + iPr + 2] || 0) + (FB[fo + iPr + 3] || 0) + (FB[fo + iPr + 4] || 0);
        s += fkUnbuilt(F, dvp, fkPlayed(F, S, q), tT, pT);
        vp += dvp;
      }
      if (vp >= won) { LGS[q] = 1e3; continue; }
      const h = x.hand, h0 = h[0], h1 = h[1], h2 = h[2], h3 = h[3], h4 = h[4], ore = exh ? 2 : 3;
      const hn = 0 + h0 + h1 + h2 + h3 + h4;
      GS[iHn] = hn; GS[iH7] = Math.max(0, hn - 7);
      GS[iHw] = Math.min(h0, 4); GS[iHw + 1] = Math.min(h1, 4); GS[iHw + 2] = Math.min(h2, 4); GS[iHw + 3] = Math.min(h3, 4); GS[iHw + 4] = Math.min(h4, 4);
      GS[iCc] = h3 >= 2 && h4 >= ore ? 1 : 0;
      GS[iCs] = h0 && h1 && h2 && h3 ? 1 : 0;
      GS[iCd] = !noDev && h2 && h3 && h4 ? 1 : 0;
      GS[iCr] = h0 && h1 ? 1 : 0;
      GS[iMc] = Math.max(0, 2 - h3) + Math.max(0, ore - h4);
      GS[iMs] = 0 + Math.max(0, 1 - h0) + Math.max(0, 1 - h1) + Math.max(0, 1 - h2) + Math.max(0, 1 - h3);
      GS[iMd] = noDev ? 0 : 0 + Math.max(0, 1 - h2) + Math.max(0, 1 - h3) + Math.max(0, 1 - h4);
      const rel = (q - start + n) % n;
      const dexp = hn > 7 ? Math.floor(hn / 2) * P7[Math.min(4, rel)] : 0;
      GS[iDx] = dexp;
      for (let t = 0; t < nHand; t++) s += (GS[iHand[t]] || 0) * wHand[t];
      LGS[q] = s - cost * dexp;
    }
    const m = Math.max(...LGS);
    let z = 0, mine = 0;
    for (let q = 0; q < n; q++) { const e = Math.exp(LGS[q] - m); if (q === me) mine = e; z += e; }
    value += mine / z;
    st.forEach((x, q) => {
      const a = agg[q];
      a.vp += x.vp;
      for (let rr = 0; rr < rounds; rr++) {
        if (marks[q].cityAt <= rr) a.city[rr]++;
        if (marks[q].settleAt <= rr) a.settlement[rr]++;
        if (marks[q].devAt <= rr) a.dev[rr]++;
      }
    });
  }
  return {
    value: value / samples,
    seats: agg.map((a) => ({ vp: a.vp / samples, city: a.city.map((x) => x / samples), settlement: a.settlement.map((x) => x / samples), dev: a.dev.map((x) => x / samples) })),
  };
}

// ---------------------------------------------------------------- the same rollout on typed arrays
// Same simulation, same dice, same sums in the same order as rolloutPlain: the
// two give identical numbers (checked in games by bot.fast === 'check').
// Far faster: nothing is allocated per sample; what depends only on the board
// and the pieces (each seat's yields, upgrade and building spots, rates) is
// kept between calls, since a trade changes hands only; between samples only
// what the last sample changed is put back; and a seat's score is the part
// summed once per rollout plus the terms the sample changed.
//
// A rollout is prepared into a context (openRollout), then samples are run in
// ranges (runRollout), so a caller can compare candidates sample by sample
// and stop early (next.js forecastPick); rolloutFast runs them all at once.
const NFK = K.N_FEATURES, FX = K.FEATURE_INDEX;
const MAXS = 8, MAXR = 8;
const COSTS = { city: Float64Array.from(COST.city), settlement: Float64Array.from(COST.settlement), road: Float64Array.from(COST.road), devCard: Float64Array.from(COST.devCard) };
const GS = new Float64Array(NFK); // the features a sample changed, for the seat being scored
const hnd = new Float64Array(MAXS * 5), yl = new Float64Array(MAXS * 65), pcs = new Float64Array(MAXS * 3);
const cVp = new Float64Array(MAXS), cCit = new Float64Array(MAXS), cDev = new Float64Array(MAXS);
const mCity = new Int32Array(MAXS), mSettle = new Int32Array(MAXS), mDev = new Int32Array(MAXS);
const dirtyY = new Uint8Array(MAXS), dirtyL = new Uint8Array(MAXS); // the seat's yields / lists differ from the context's start
const LG = new Float64Array(MAXS), TP = new Float64Array(5);
const CAP = 64; // upgrades or spots per seat
const upV = new Float64Array(MAXS * CAP), upY = new Int32Array(MAXS * CAP), upN = new Int32Array(MAXS);
const spD = new Int32Array(MAXS * CAP), spV = new Float64Array(MAXS * CAP), spY = new Int32Array(MAXS * CAP), spN = new Int32Array(MAXS);
const spI = new Int32Array(MAXS * CAP); // the spot's place in the seat's list at the start (its way: seat.spW)
let LAY = false, SEATS = 0, BOARD = null; // bot.roadLayer, for buildTurnF
const upX = new Int32Array(MAXS * CAP), spX = new Int32Array(MAXS * CAP); // the vertices (for the robber: bot.fkForecast)
const FKS = fkState(MAXS), HAF = new Array(MAXS).fill(hnd), HOF = Array.from({ length: MAXS }, (_, q) => q * 5); // the events' state, the hands as fkRobber takes them
const iAg = FX.army_gap, iRob = FX.robbed;
// The model's terms split as in termParts, as index and weight arrays.
let tRef = null, nFix = 0, nBuilt = 0, nHand = 0;
let iFix = new Int32Array(0), wFix = new Float64Array(0), iBuilt = new Int32Array(0), wBuilt = new Float64Array(0), iHand = new Int32Array(0), wHand = new Float64Array(0);
let SM = null, smBoard = null, smBuildings = null, smRoads = null, smRobber = null, smN = 0, smPh = 0;
let dice = new Uint8Array(0), diceSeed = NaN, diceN = 0, diceOdds = null;
let deckN = 0;
const iVp = FX.vp, iCit = FX.n_cities, iDevs = FX.devs_hidden, iSl0 = FX.settle_left0, iTp = FX.tprod_wood, iPr = FX.prod_wood, iDiv = FX.prod_div, iTxv = FX.tprod_x_vp, iPxv = FX.prod_x_vp, iBn = FX.bnodes, iBb = FX.bnode_best;
const iHn = FX.hand_n, iH7 = FX.hand_over7, iHw = FX.hand_wood, iCc = FX.can_city, iCs = FX.can_settle, iCd = FX.can_dev, iCr = FX.can_road, iMc = FX.miss_city, iMs = FX.miss_settle, iMd = FX.miss_dev, iDx = FX.discard_exp;

function setTerms(terms) {
  if (terms === tRef) return;
  tRef = terms;
  const p = termParts(terms);
  const fill = (list) => {
    const ok = list.filter(([name]) => FX[name] !== undefined); // not a feature: adds nothing, as in rolloutPlain
    return [Int32Array.from(ok.map(([name]) => FX[name])), Float64Array.from(ok.map(([, wt]) => wt)), ok.length];
  };
  [iFix, wFix, nFix] = fill(p.fixed); [iBuilt, wBuilt, nBuilt] = fill(p.built); [iHand, wHand, nHand] = fill(p.hand);
}

// The playouts of one decision come back to the same pieces again and again, each time as new objects: models are also
// kept by the kernel's hash of the pieces (not with w.ph, which looks at more than those).
const KEPT = 128, kept = new Array(KEPT).fill(null);
/** What the simulation needs of the pieces on the board. w is the position the kernel has just loaded. */
function staticModel(w) {
  const n = w.players.length;
  if (SM && smBoard === w.board && smBuildings === w.buildings && smRoads === w.roads && smRobber === w.robber && smN === n && smPh === (w.ph | 0)) return SM;
  const { board, lo, hi } = K.piecesKey(), robber = w.robber ?? -1, at0 = (lo ^ Math.imul(robber + 2, 0x9E3779B1)) >>> 25;
  const k = w.ph ? null : kept[at0];
  if (k && k.lo === lo && k.hi === hi && k.robber === robber && k.n === n && k.board === board) return useModel(w, n, k.sm);
  const info = boardInfo(w.board);
  const models = w.players.map((_, q) => seatModel(w, q, info));
  let ny = n;
  for (const m of models) ny += m.upgrades.length + m.spots.length;
  const Y = new Float64Array(ny * 65);
  let at = 0;
  const put = (y) => { const o = at * 65; for (let s = 2; s <= 12; s++) for (let i = 0; i < 5; i++) Y[o + s * 5 + i] = y[s][i]; return at++ * 65; };
  for (const m of models) put(m.yieldBySum); // the seats' own yields first, in one block
  const seats = models.map((m) => ({
    upV: m.upgrades.map((u) => u.v), upY: m.upgrades.map((u) => put(u.y)), upX: m.upgrades.map((u) => u.x),
    spD: m.spots.map((x) => x.d), spV: m.spots.map((x) => x.v), spY: m.spots.map((x) => put(x.y)), spX: m.spots.map((x) => x.x), spW: Int32Array.from(m.spots.flatMap((x) => x.way || NOWAY)),
    rates: Float64Array.from(m.rates), order: Int32Array.from([0, 1, 2, 3, 4].sort((a, b) => m.rates[a] - m.rates[b])),
  }));
  if (seats.some((x) => x.upV.length + x.spV.length > CAP)) return null;
  const sm = { seats, Y, base: Y.subarray(0, n * 65) };
  if (!w.ph) kept[at0] = { board, lo, hi, robber, n, sm };
  return useModel(w, n, sm);
}
function useModel(w, n, sm) {
  SM = sm;
  smBoard = w.board; smBuildings = w.buildings; smRoads = w.roads; smRobber = w.robber; smN = n; smPh = w.ph | 0;
  return SM;
}

function affordF(hb, cost, rates, order) {
  const H = hnd; // (one read: this runs more than anything else here)
  let short = 0;
  for (let i = 0; i < 5; i++) { const d = cost[i] - H[hb + i]; if (d > 0) short += d; }
  if (short > 0) {
    let can = 0;
    for (let i = 0; i < 5; i++) { const d = H[hb + i] - cost[i]; if (d >= rates[i]) can += Math.floor(d / rates[i]); } // whole numbers: in any order
    if (can < short) return false;
    for (let i = 0; i < 5 && short > 0; i++) {
      while (hnd[hb + i] < cost[i] && short > 0) {
        let j = -1;
        for (let t = 0; t < 5; t++) { const k = order[t]; if (hnd[hb + k] - cost[k] >= rates[k]) { j = k; break; } }
        if (j < 0) return false; // cannot happen (can >= short)
        hnd[hb + j] -= rates[j];
        hnd[hb + i]++;
        short--;
      }
    }
  }
  for (let i = 0; i < 5; i++) hnd[hb + i] -= cost[i];
  return true;
}

/** Take spot j out of a seat's list. */
function dropSpot(o, j) {
  const ub = o * CAP, m = --spN[o];
  for (; j < m; j++) { const a = ub + j; spD[a] = spD[a + 1]; spV[a] = spV[a + 1]; spY[a] = spY[a + 1]; spX[a] = spX[a + 1]; spI[a] = spI[a + 1]; }
  dirtyL[o] = 1;
}
/** settled and layRoad above, on the arrays. */
function settledF(sm, q, v) {
  const adj = BOARD.vertices[v].adj;
  for (let o = 0; o < SEATS; o++) {
    const ub = o * CAP, W = sm.seats[o].spW;
    for (let j = spN[o] - 1; j >= 0; j--) { const x = spX[ub + j]; if (x === v || adj.includes(x) || (o !== q && W[spI[ub + j] * 3 + 2] === v)) dropSpot(o, j); }
  }
}
function layRoadF(sm, q, ni) {
  const ub = q * CAP, seat = sm.seats[q], W = seat.spW, D0 = seat.spD, i0 = spI[ub + ni], e = W[i0 * 3 + D0[i0] - spD[ub + ni]];
  spD[ub + ni]--; pcs[q * 3 + 2]--;
  dirtyL[q] = 1;
  if (!LAY) return;
  for (let j = 0; j < spN[q]; j++) if (j !== ni && spD[ub + j] > 0) { const i = spI[ub + j]; if (W[i * 3 + D0[i] - spD[ub + j]] === e) spD[ub + j]--; }
  for (let o = 0; o < SEATS; o++) if (o !== q) {
    const V = sm.seats[o].spW, ob = o * CAP;
    for (let j = spN[o] - 1; j >= 0; j--) { const i = spI[ob + j] * 3; if (V[i] === e || V[i + 1] === e) dropSpot(o, j); }
  }
}

function buildTurnF(sm, q, round, noTrade) {
  const hb = q * 5, yb = q * 65, ub = q * CAP, pb = q * 3, Y = sm.Y, seat = sm.seats[q], rates = noTrade ? NO_TRADE : seat.rates, order = seat.order;
  for (let guard = 0; guard < 6; guard++) {
    if (pcs[pb] > 0 && upN[q] && affordF(hb, COSTS.city, rates, order)) {
      const yo = upY[ub];
      if (FKC) fkBuilt(FKC.F, FKC.S, q, upX[ub]);
      const m = --upN[q];
      for (let j = 0; j < m; j++) { upV[ub + j] = upV[ub + j + 1]; upY[ub + j] = upY[ub + j + 1]; upX[ub + j] = upX[ub + j + 1]; }
      for (let j = 10; j < 65; j++) yl[yb + j] += Y[yo + j];
      pcs[pb]--; pcs[pb + 1]++; cVp[q]++; cCit[q]++;
      dirtyY[q] = 1; dirtyL[q] = 1;
      if (round < mCity[q]) mCity[q] = round;
      continue;
    }
    let si = -1;
    const ns = spN[q];
    for (let j = 0; j < ns; j++) if (spD[ub + j] === 0) { si = j; break; }
    if (si >= 0 && pcs[pb + 1] > 0 && affordF(hb, COSTS.settlement, rates, order)) {
      const yo = spY[ub + si], v = spV[ub + si], vx = spX[ub + si];
      if (FKC) fkBuilt(FKC.F, FKC.S, q, vx);
      for (let j = si; j < ns - 1; j++) { spD[ub + j] = spD[ub + j + 1]; spV[ub + j] = spV[ub + j + 1]; spY[ub + j] = spY[ub + j + 1]; spX[ub + j] = spX[ub + j + 1]; spI[ub + j] = spI[ub + j + 1]; }
      spN[q] = ns - 1;
      if (LAY) settledF(sm, q, vx);
      for (let j = 10; j < 65; j++) yl[yb + j] += Y[yo + j];
      // upgrades stay sorted best first; a new one goes after its equals (as a stable sort leaves it)
      let m = upN[q], at = 0;
      while (at < m && upV[ub + at] >= v) at++;
      for (let j = m; j > at; j--) { upV[ub + j] = upV[ub + j - 1]; upY[ub + j] = upY[ub + j - 1]; upX[ub + j] = upX[ub + j - 1]; }
      upV[ub + at] = v; upY[ub + at] = yo; upX[ub + at] = vx; upN[q] = m + 1;
      pcs[pb + 1]--; cVp[q]++;
      dirtyY[q] = 1; dirtyL[q] = 1;
      if (round < mSettle[q]) mSettle[q] = round;
      continue;
    }
    let ni = -1;
    if (si < 0) for (let j = 0; j < ns; j++) if (spD[ub + j] > 0) { ni = j; break; }
    if (ni >= 0 && pcs[pb + 2] > 0 && affordF(hb, COSTS.road, rates, order)) {
      layRoadF(sm, q, ni);
      continue;
    }
    if (deckN > 0 && hnd[hb + 2] >= 1 && hnd[hb + 3] >= 1 && hnd[hb + 4] >= 1 && affordF(hb, COSTS.devCard, rates, order)) {
      deckN--; cDev[q]++;
      if (FKC) fkBuy(FKC.F, FKC.S, q, FKC.k);
      if (round < mDev[q]) mDev[q] = round;
      continue;
    }
    break;
  }
}

// ---- contexts: one prepared rollout each; reused, so nothing is allocated once the pool has grown
const pool = [];
let poolUsed = 0;
function newContext() {
  return {
    FB: new Float64Array(MAXS * NFK), hnd0: new Float64Array(MAXS * 5), pcs0: new Float64Array(MAXS * 3),
    sumStatic: new Float64Array(MAXS), sumUnbuilt: new Float64Array(MAXS),
    aVp: new Float64Array(MAXS), aCity: new Float64Array(MAXS * MAXR), aSettle: new Float64Array(MAXS * MAXR), aDev: new Float64Array(MAXS * MAXR),
    vals: new Float64Array(256), // my win probability at the end of each sample
    fk: null, sm: null, n: 0, me: 0, start: 0, cur: 0, vsc: 1, won: 0, cost: 0, deck0: 0, rounds: 0, samples: 0, buildNow: false, done: 0, diceSeed: 0, diceP: null,
  };
}

/**
 * Prepare a rollout of w: a context for runRollout, or null when the kernel
 * does not model the position. Contexts come from a pool: call closeRollouts()
 * when the decision is made.
 */
export function openRollout(bot, w, { rounds = 2, samples = 160, seed = 1, buildNow = false } = {}) {
  const n = w.players.length;
  if (n > MAXS || rounds > MAXR || !loadFor(bot, w, bot.persona)) return null;
  const sm = staticModel(w);
  if (!sm) return null;
  if (poolUsed === pool.length) pool.push(newContext());
  const c = pool[poolUsed++];
  if (c.vals.length < samples) c.vals = new Float64Array(samples);
  c.layer = !!bot.roadLayer; c.board = w.board;
  c.sm = sm; c.n = n; c.me = w.you; c.cur = w.current; c.start = w.nextRoller ?? (w.current + 1) % n; c.paired = !!w.pairedOn; c.pairedNow = c.paired && w.nextRoller === undefined; c.vsc = vpScale(w);
  c.rounds = rounds; c.samples = samples; c.buildNow = buildNow; c.done = 0; c.window = windowOn(bot, w);
  K.featuresAll(c.start, c.FB);
  setTerms(bot.terms);
  c.cost = CONST.DISCARD_COST * bot.persona.discard_fear;
  c.diceSeed = seed * 7919 + 17;
  c.diceP = w.diceP || null; // event deck: the odds of the rolls ahead (dice.js)
  needDice(c.diceSeed, samples * rounds * n, c.diceP);
  for (let q = 0; q < n; q++) {
    const h = handOf(w, q), pc = w.players[q].piecesLeft || {};
    for (let i = 0; i < 5; i++) c.hnd0[q * 5 + i] = h[RES[i]] || 0;
    c.pcs0[q * 3] = pc.city === undefined ? NaN : pc.city; c.pcs0[q * 3 + 1] = pc.settlement === undefined ? NaN : pc.settlement; c.pcs0[q * 3 + 2] = pc.road === undefined ? NaN : pc.road;
    // The parts of the score no sample changes (summed as rolloutPlain sums them).
    const fo = q * NFK, FB = c.FB;
    let s = (w.skillOff && w.skillOff[q]) || 0;
    for (let t = 0; t < nFix; t++) s += (FB[fo + iFix[t]] || 0) * wFix[t];
    const thin = bot.roadThin || bot.winGaps ? K.BESIDE[q] : 0; // what the win model adds, as it is at the start (featuresAll has just worked it out)
    c.sumStatic[q] = s + thin;
    for (let t = 0; t < nBuilt; t++) s += (FB[fo + iBuilt[t]] || 0) * wBuilt[t];
    c.sumUnbuilt[q] = s + thin;
    c.aVp[q] = 0;
    for (let rr = 0; rr < rounds; rr++) { c.aCity[q * MAXR + rr] = 0; c.aSettle[q * MAXR + rr] = 0; c.aDev[q * MAXR + rr] = 0; }
  }
  c.won = c.vsc * (w.vpTarget || 10) - 1e-9;
  c.deck0 = (w.ph & PH_DECK) && !w.devEnabled ? 0 : w.deckCount || 0;
  c.fk = fkModel(bot, w, seed); // knights and the robber (bot.fkForecast)
  return c;
}

/**
 * The dice of a seed, the same for every rollout that uses it: sample k rolls
 * dice[k * rounds * seats ...]. dp: the event deck's odds (w.diceP: one array
 * per decision, shared by every position looked at from it), drawn as
 * rolloutPlain draws them: one number per roll from the cumulative odds.
 */
function needDice(dseed, total, dp) {
  if (diceSeed === dseed && diceN >= total && diceOdds === dp) return;
  if (dice.length < total) dice = new Uint8Array(total);
  const r = rng(dseed);
  if (dp) {
    const cum = dp.reduce((a, x, i) => { a.push((a[i - 1] || 0) + x); return a; }, []);
    for (let i = 0; i < total; i++) { const u = r() * cum[12]; let k = 2; while (k < 12 && cum[k] < u) k++; dice[i] = k; }
  } else for (let i = 0; i < total; i++) dice[i] = roll(r);
  diceSeed = dseed; diceN = total; diceOdds = dp;
}

/** Give every context back (the end of a decision's rollouts). */
export function closeRollouts() { poolUsed = 0; }

/** Run samples [c.done, upTo) of a prepared rollout; c.vals[k] is my win probability at the end of sample k. */
export function runRollout(c, upTo) {
  const { sm, n, me, start, FB, hnd0, pcs0, rounds, vsc, won, cost, vals } = c;
  needDice(c.diceSeed, c.samples * rounds * n, c.diceP);
  for (let q = 0; q < n; q++) { dirtyY[q] = 1; dirtyL[q] = 1; } // the working arrays may hold another rollout
  let di = c.done * rounds * n;
  LAY = c.layer; SEATS = n; BOARD = c.board;
  const F = c.fk, S = FKS, saved = FKC;
  if (F) { FKO.F = F; FKO.S = S; }
  for (let k = c.done; k < upTo; k++) {
    hnd.set(hnd0); pcs.set(pcs0);
    if (F) { fkReset(F, S, k); FKO.k = k; FKC = FKO; }
    for (let q = 0; q < n; q++) {
      if (dirtyY[q]) { const o = q * 65; const base = sm.base; for (let j = 10; j < 65; j++) yl[o + j] = base[o + j]; dirtyY[q] = 0; }
      if (dirtyL[q]) {
        const seat = sm.seats[q], ub = q * CAP;
        const nu = seat.upV.length, ns = seat.spV.length;
        for (let j = 0; j < nu; j++) { upV[ub + j] = seat.upV[j]; upY[ub + j] = seat.upY[j]; upX[ub + j] = seat.upX[j]; }
        for (let j = 0; j < ns; j++) { spD[ub + j] = seat.spD[j]; spV[ub + j] = seat.spV[j]; spY[ub + j] = seat.spY[j]; spX[ub + j] = seat.spX[j]; spI[ub + j] = j; }
        upN[q] = nu; spN[q] = ns;
        dirtyL[q] = 0;
      }
      cVp[q] = 0; cCit[q] = 0; cDev[q] = 0; mCity[q] = 99; mSettle[q] = 99; mDev[q] = 99;
    }
    deckN = c.deck0;
    if (c.buildNow) buildTurnF(sm, c.cur, 0); // the rest of the current turn
    if (c.window) for (let t = 1; t < n; t++) buildTurnF(sm, (c.cur + t) % n, 0, true);
    if (c.paired && c.pairedNow) buildTurnF(sm, (c.cur + 3) % n, 0); // the paired phase after this turn
    for (let round = 0; round < rounds; round++) {
      for (let t = 0; t < n; t++) {
        const q = (start + t) % n;
        if (F) fkTurnStart(F, S, q, HAF, HOF, cVp, round * n + t, k);
        const s = dice[di++];
        if (s === 7) {
          for (let x = 0; x < n; x++) {
            const hb = x * 5;
            const cnt = 0 + hnd[hb] + hnd[hb + 1] + hnd[hb + 2] + hnd[hb + 3] + hnd[hb + 4];
            if (cnt <= 7) continue;
            let lose = Math.floor(cnt / 2);
            while (lose-- > 0) {
              let i = 0;
              for (let cc = 1; cc < 5; cc++) if (hnd[hb + cc] > hnd[hb + i]) i = cc;
              hnd[hb + i]--;
            }
          }
          if (F) fkRobber(F, S, q, HAF, HOF, cVp, (round * n + t) * 2, k);
        } else {
          const so = s * 5;
          for (let x = 0; x < n; x++) { const hb = x * 5, yo = x * 65 + so; hnd[hb] += yl[yo]; hnd[hb + 1] += yl[yo + 1]; hnd[hb + 2] += yl[yo + 2]; hnd[hb + 3] += yl[yo + 3]; hnd[hb + 4] += yl[yo + 4]; }
          if (F) fkProduce(F, S, s, HAF, HOF);
        }
        if (F && F.cards && S.rH[q] + S.yH[q] + S.mH[q] >= 1) {
          const ub = q * CAP, pb = q * 3, ns = spN[q];
          let zero = false, near = false;
          for (let j = 0; j < ns; j++) { if (spD[ub + j] === 0) zero = true; else if (spD[ub + j] > 0) near = true; }
          if (fkCardsTurn(F, S, q, HAF, HOF, round * n + t, pcs[pb] > 0 && upN[q] > 0, zero && pcs[pb + 1] > 0, !zero && pcs[pb + 2] > 0 && near)) {
            for (let r2 = 0; r2 < 2 && pcs[pb + 2] > 0; r2++) { // road building: two free roads toward the next spot
              let z = false, ni = -1;
              for (let j = 0; j < spN[q]; j++) { if (spD[ub + j] === 0) { z = true; break; } if (ni < 0 && spD[ub + j] > 0) ni = j; }
              if (z || ni < 0) break;
              layRoadF(sm, q, ni);
            }
          }
        }
        buildTurnF(sm, q, round);
        if (c.window) for (let t = 1; t < n; t++) buildTurnF(sm, (q + t) % n, round, true);
        if (c.paired) buildTurnF(sm, (q + 3) % n, round); // paired Action phase
      }
    }
    FKC = saved;
    // Score the end position with the learned model.
    for (let q = 0; q < n; q++) {
      const fo = q * NFK, hb = q * 5, ub = q * CAP;
      let s, vp;
      const dvp = F ? vsc * S.laD[q] : 0;
      if (cVp[q] || cDev[q]) {
        vp = FB[fo + iVp] + vsc * (cVp[q] + (q === me ? 0 : 0.2 * cDev[q]));
        if (F) vp += dvp;
        GS[iVp] = vp;
        GS[iCit] = FB[fo + iCit] + cCit[q];
        GS[iDevs] = FB[fo + iDevs] + cDev[q];
        if (F) GS[iDevs] -= fkPlayed(F, S, q);
        GS[iSl0] = pcs[q * 3 + 1] === 0 ? 1 : 0;
        let tot = 0, div = 0;
        for (let i = 0; i < 5; i++) {
          let t = 0;
          for (let sum = 2; sum <= 12; sum++) t += P_SUM[sum] * yl[q * 65 + sum * 5 + i];
          TP[i] = t;
        }
        for (let i = 0; i < 5; i++) { GS[iTp + i] = TP[i]; GS[iPr + i] = TP[i]; tot += TP[i]; if (TP[i] > 0) div++; }
        GS[iDiv] = div;
        GS[iTxv] = tot * vp;
        GS[iPxv] = tot * vp;
        if (F && F.robTot && F.rob0 >= 0 && F.rob0 < F.nh && F.res[F.rob0] >= 0) { const back = S.hw[q * F.nh + F.rob0] * F.pr[F.rob0]; GS[iTp + F.res[F.rob0]] += back; GS[iTxv] = (tot + back) * vp; } // the robbed hex counts in total production, as in features.js
        let left = 0, first = 0;
        for (let j = 0; j < spN[q]; j++) if (spD[ub + j] === 0) { if (!left) first = spV[ub + j]; left++; }
        GS[iBn] = Math.min(left, 4);
        GS[iBb] = left ? first : 0;
        s = c.sumStatic[q];
        for (let t = 0; t < nBuilt; t++) s += (GS[iBuilt[t]] || 0) * wBuilt[t];
        if (F) s += fkFixed(F, S, q, FB[fo + iAg] || 0, FB[fo + iRob] || 0);
      } else {
        s = c.sumUnbuilt[q]; vp = FB[fo + iVp];
        if (F) {
          s += fkFixed(F, S, q, FB[fo + iAg] || 0, FB[fo + iRob] || 0);
          const tT = (FB[fo + iTp] || 0) + (FB[fo + iTp + 1] || 0) + (FB[fo + iTp + 2] || 0) + (FB[fo + iTp + 3] || 0) + (FB[fo + iTp + 4] || 0);
          const pT = (FB[fo + iPr] || 0) + (FB[fo + iPr + 1] || 0) + (FB[fo + iPr + 2] || 0) + (FB[fo + iPr + 3] || 0) + (FB[fo + iPr + 4] || 0);
          s += fkUnbuilt(F, dvp, fkPlayed(F, S, q), tT, pT);
          vp += dvp;
        }
      }
      if (vp >= won) { LG[q] = 1e3; continue; }
      const h0 = hnd[hb], h1 = hnd[hb + 1], h2 = hnd[hb + 2], h3 = hnd[hb + 3], h4 = hnd[hb + 4];
      const hn = 0 + h0 + h1 + h2 + h3 + h4;
      GS[iHn] = hn; GS[iH7] = Math.max(0, hn - 7);
      GS[iHw] = Math.min(h0, 4); GS[iHw + 1] = Math.min(h1, 4); GS[iHw + 2] = Math.min(h2, 4); GS[iHw + 3] = Math.min(h3, 4); GS[iHw + 4] = Math.min(h4, 4);
      GS[iCc] = h3 >= 2 && h4 >= 3 ? 1 : 0;
      GS[iCs] = h0 && h1 && h2 && h3 ? 1 : 0;
      GS[iCd] = h2 && h3 && h4 ? 1 : 0;
      GS[iCr] = h0 && h1 ? 1 : 0;
      GS[iMc] = Math.max(0, 2 - h3) + Math.max(0, 3 - h4);
      GS[iMs] = 0 + Math.max(0, 1 - h0) + Math.max(0, 1 - h1) + Math.max(0, 1 - h2) + Math.max(0, 1 - h3);
      GS[iMd] = 0 + Math.max(0, 1 - h2) + Math.max(0, 1 - h3) + Math.max(0, 1 - h4);
      const rel = (q - start + n) % n;
      const dexp = hn > 7 ? Math.floor(hn / 2) * P7[Math.min(4, rel)] : 0;
      GS[iDx] = dexp;
      for (let t = 0; t < nHand; t++) s += (GS[iHand[t]] || 0) * wHand[t];
      LG[q] = s - cost * dexp;
    }
    let m = LG[0];
    for (let q = 1; q < n; q++) if (LG[q] > m) m = LG[q];
    let z = 0, mine = 0;
    for (let q = 0; q < n; q++) { const e = Math.exp(LG[q] - m); if (q === me) mine = e; z += e; }
    vals[k] = mine / z;
    for (let q = 0; q < n; q++) {
      c.aVp[q] += cVp[q];
      const o = q * MAXR;
      for (let rr = 0; rr < rounds; rr++) {
        if (mCity[q] <= rr) c.aCity[o + rr]++;
        if (mSettle[q] <= rr) c.aSettle[o + rr]++;
        if (mDev[q] <= rr) c.aDev[o + rr]++;
      }
    }
  }
  c.done = upTo;
}

/** The result of a rollout that ran all its samples, in rolloutPlain's form. */
function resultOf(c) {
  const { n, rounds, samples, vals } = c;
  let value = 0;
  for (let k = 0; k < samples; k++) value += vals[k];
  const seats = [];
  for (let q = 0; q < n; q++) {
    const o = q * MAXR, city = [], settlement = [], dev = [];
    for (let rr = 0; rr < rounds; rr++) { city.push(c.aCity[o + rr] / samples); settlement.push(c.aSettle[o + rr] / samples); dev.push(c.aDev[o + rr] / samples); }
    seats.push({ vp: c.aVp[q] / samples, city, settlement, dev });
  }
  return { value: value / samples, seats };
}

// ---- stopping early
// Rollouts of one decision share their dice, so two of them can be compared sample by sample:
// the difference between two candidates is known far more sharply than either value, and a
// candidate that is behind beyond doubt need not be run to the end.
export const RACE_BLOCK = 24; // samples between looks
// A rollout is given up when its paired difference is negative by RACE_Z standard errors, where the
// spread of one sample's difference counts as at least RACE_SD (in win probability). The floor is
// what makes stopping safe: two moves often differ in nothing for most dice and by a lot for a few
// (a win, a robbed hand), so a block of samples without such a jump shows almost no spread and looks
// certain when it is not. Measured by replaying the rules on the full forecasts of 10,000 games
// (318,000 move choices): z = 3 without the floor (the first version) changed 366 choices and lost
// games in paired play (0 won, 6 lost in 3,500); z = 4 with the 0.08 floor changes 1 choice in
// 10,000 games and still skips 27% of the samples (the first version: 41%).
export const RACE_Z = 4;
export const RACE_SD = 0.08;
/** The standard error early stopping uses: the measured one, floored (m samples). */
export const raceSe = (se, m) => Math.max(se, RACE_SD / Math.sqrt(m));

/** Mean and standard error of a[k] - b[k] over the first m samples: [mean, se]. */
export function pairedDiff(a, b, m, out) {
  let sd = 0, sd2 = 0;
  for (let k = 0; k < m; k++) { const d = a[k] - b[k]; sd += d; sd2 += d * d; }
  const mean = sd / m;
  out[0] = mean; out[1] = Math.sqrt(Math.max(0, sd2 / m - mean * mean) / (m - 1));
  return out;
}
const PD = [0, 0];

/**
 * rollout() that also keeps its per-sample values (result.vals), for
 * rolloutAgainst. Without the kernel (check mode, positions it does not
 * model) it is rollout() and there are no vals.
 */
export function rolloutKept(bot, w, opts = {}) {
  if (bot.fast !== true) return rollout(bot, w, opts);
  const used = poolUsed;
  const c = openRollout(bot, w, opts);
  if (!c) return rolloutPlain(bot, w, opts);
  runRollout(c, c.samples);
  const out = resultOf(c);
  out.vals = c.vals.slice(0, c.samples);
  poolUsed = used;
  return out;
}

/**
 * A rollout that is only needed if it beats another: compared sample by
 * sample with `ref` (the vals of a rolloutKept with the same rounds, samples
 * and seed), it stops as soon as  base + mix * (its value - ref's value)  is
 * below `floor` beyond doubt. Returns the full result, or
 * { stopped: true, diff, samples } with the mean difference so far.
 */
export function rolloutAgainst(bot, w, opts, ref, base, mix, floor) {
  if (bot.fast !== true || !ref) return rollout(bot, w, opts);
  const used = poolUsed;
  const c = openRollout(bot, w, opts);
  if (!c) return rolloutPlain(bot, w, opts);
  const S = c.samples;
  let out = null;
  for (let upTo = Math.min(S, RACE_BLOCK); ; upTo = Math.min(S, upTo + RACE_BLOCK)) {
    runRollout(c, upTo);
    if (upTo >= S) { out = resultOf(c); break; }
    pairedDiff(c.vals, ref, upTo, PD);
    if (base + mix * (PD[0] + RACE_Z * raceSe(PD[1], upTo)) < floor) { out = { stopped: true, diff: PD[0], samples: upTo }; raceStats.stopped++; raceStats.saved += S - upTo; break; }
  }
  raceStats.runs++; raceStats.samples += S;
  poolUsed = used;
  return out;
}
/** How often early stopping applied (research). */
export const raceStats = { runs: 0, stopped: 0, samples: 0, saved: 0 };

function rolloutFast(bot, w, opts) {
  const used = poolUsed;
  const c = openRollout(bot, w, opts);
  if (!c) return null;
  runRollout(c, c.samples);
  const out = resultOf(c);
  poolUsed = used; // give the context back; any the caller holds stay
  return out;
}
