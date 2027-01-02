// SamBot's fast core: the same win model, moves and turn search as brain.js,
// features.js, sim.js and index.js, on flat typed arrays instead of copied view
// objects. It gives the same numbers bit for bit (every sum is taken in the
// same order), which is how it is tested: catanai/research/test_kernel.mjs
// compares values against the plain code, and whole games played with either
// come out identical (catanai/research/pbench.mjs).
//
// What makes it fast:
//   - the board is compiled once into index arrays;
//   - a position is a "frame" of numbers; a hypothetical move copies the frame
//     (one small memmove) and changes a few entries: no garbage;
//   - each seat's costly features (production, harbors, where it can expand)
//     and its model score are kept in the frame and recomputed only when a
//     move touches them: a bank trade re-scores one seat and rescans nothing;
//   - the turn search remembers positions it has seen (a transposition table),
//     so the many move orders that reach one position are searched once.
//
// The kernel holds one position at a time (not re-entrant): load(w), then
// push()/pop() around hypothetical moves. It models the base game's pieces;
// load() returns false for anything else (ships, module pieces, blocked edges
// or vertices, module cards, scenario awards, modules other than the event deck,
// whose dice odds it uses) and the caller uses the plain code path.
//
// Written C-style on purpose: catanai/research/wasm/kernel.c is a port of it.

import { RES, TERRAIN_RES, pips, LONGEST_ROAD_MIN, LARGEST_ARMY_MIN, PIECE_LIMITS } from '../constants.js';
import { BASE_NAMES } from './features.js';

const NR = 5;
const MAXP = 8;
const MAXD = 48; // frames: search depth plus robber, steal and trade layers
const RI = Object.fromEntries(RES.map((r, i) => [r, i]));
const isLand = (h) => !!h && h.terrain !== 'sea' && h.terrain !== 'fog';

// ---------------------------------------------------------------- frame layout
// Globals first, then one block per seat.
const G_BANK = 0, G_ROBBER = 5, G_LR = 6, G_LA = 7, G_DECK = 8, G_VPME = 9, G_DEVN = 10, G_MYVPC = 11, G_DEVPLAYED = 12, G_NVPB = 13, G_NOTHB = 14, G_HLO = 15, G_HHI = 16, G_LCUR = 17, G_LDC = 18, G_MONO = 19;
const GN = 20;
const SS = 36; // numbers per seat
const S_H = 0, S_HC = 5, S_VP = 6, S_RL = 7, S_SO = 8, S_DC = 9, S_PR = 10, S_PS = 11, S_PC = 12, S_VALID = 13;
const S_TP = 14, S_PRD = 19, S_ROB = 24, S_PMASK = 25, S_PSEQ = 26, S_NCIT = 27, S_EXN = 28, S_EXB0 = 29, S_EXB1 = 30, S_EXB2 = 31, S_EXR = 32, S_LOGIT = 33, S_UP = 34, S_BOTH = 35;
// S_VALID bits: 1 production and harbors, 2 expansion, 4 model score
const FS = GN + MAXP * SS;
const F = new Float64Array(MAXD * FS);
let fp = 0, depthNow = 0, fLen = FS;

// ---------------------------------------------------------------- compiled board
let B = null;
let nV = 0, nE = 0;
let vAdj, vEdge, eA, eB, eLand, vLand, vHarbor, nodeValue, vpStart, vpHex, vpRes, vpProb, zLo, zHi, zRoad = 0;
// Pieces on the board (changed in place, undone on pop).
let bOwner = new Int8Array(0), bKind = new Uint8Array(0), rOwner = new Int8Array(0);
let seen = new Int32Array(0), usedE = new Uint8Array(0), qA = new Int16Array(0), qB = new Int16Array(0), qZ = new Int16Array(0), mineE = new Int16Array(0);
let stamp = 0;
const undoIdx = new Int32Array(8192), undoVal = new Int32Array(8192), undoMark = new Int32Array(MAXD + 1);
let undoTop = 0;

const boardsByObject = new WeakMap();
const boardsBySig = new Map();
function boardSig(board) {
  let s = `${board.hexes.length}:${board.vertices.length}:${board.edges.length}|`;
  for (const h of board.hexes) s += (h.terrain || '') + (h.number || 0) + ',';
  for (const hb of board.harbors || []) s += (hb ? hb.type : '') + ';';
  for (const vx of board.vertices) if (vx.harbor != null) s += vx.id + '.' + vx.harbor + ' ';
  return s;
}

function compile(board) {
  const V = board.vertices.length, E = board.edges.length;
  const c = {
    nV: V, nE: E,
    vAdj: new Int16Array(V * 3).fill(-1), vEdge: new Int16Array(V * 3).fill(-1),
    eA: new Int16Array(E), eB: new Int16Array(E), eLand: new Uint8Array(E), vLand: new Uint8Array(V),
    vHarbor: new Int8Array(V).fill(-1), nodeValue: new Float64Array(V),
    vpStart: new Int16Array(V + 1), vpHex: null, vpRes: null, vpProb: null,
    ok: true,
  };
  const hx = [], hr = [], hp = [], hn = [];
  board.vertices.forEach((vx, i) => { if (vx.id !== i) c.ok = false; });
  board.edges.forEach((e, i) => { if (e.id !== i) c.ok = false; });
  for (const vx of board.vertices) {
    const v = vx.id;
    if (vx.adj.length > 3 || vx.edges.length !== vx.adj.length) c.ok = false;
    for (let j = 0; j < vx.adj.length && j < 3; j++) {
      c.vAdj[v * 3 + j] = vx.adj[j]; c.vEdge[v * 3 + j] = vx.edges[j];
      const ev = board.edges[vx.edges[j]] && board.edges[vx.edges[j]].v; // the j-th edge must lead to the j-th neighbour
      if (!ev || !((ev[0] === v && ev[1] === vx.adj[j]) || (ev[1] === v && ev[0] === vx.adj[j]))) c.ok = false;
    }
    let val = 0, land = 0;
    c.vpStart[v] = hx.length;
    for (const hid of vx.hexes) {
      const h = board.hexes[hid];
      if (isLand(h)) land = 1;
      const r = h && h.number ? TERRAIN_RES[h.terrain] || null : null;
      const gold = !!(h && h.number && h.terrain === 'gold');
      if (gold || (h && (h.fishing || h.terrain === 'lake'))) c.ok = false; // production the kernel does not model
      if (r || gold) val += pips(h.number) / 36;
      if (!r || RI[r] === undefined) continue;
      hx.push(hid); hr.push(RI[r]); hp.push(pips(h.number) / 36); hn.push(h.number);
    }
    c.nodeValue[v] = val;
    c.vLand[v] = land;
    if (vx.harbor != null && board.harbors[vx.harbor]) {
      const t = board.harbors[vx.harbor].type;
      c.vHarbor[v] = t === 'any' ? 5 : RI[t] !== undefined ? RI[t] : 6;
    }
  }
  c.vpStart[V] = hx.length;
  c.vpHex = Int16Array.from(hx); c.vpRes = Int8Array.from(hr); c.vpProb = Float64Array.from(hp);
  c.vpNum = Int8Array.from(hn); c.vpDice = new Float64Array(hp.length); // dice odds other than two plain dice (dice.js), filled per load
  for (const e of board.edges) {
    c.eA[e.id] = e.v[0]; c.eB[e.id] = e.v[1];
    c.eLand[e.id] = e.hexes.some((h) => isLand(board.hexes[h])) ? 1 : 0;
  }
  // Fixed random numbers for hashing who has which piece where.
  c.zRoad = 2 * V * MAXP;
  const nz = c.zRoad + E * MAXP;
  c.zLo = new Int32Array(nz); c.zHi = new Int32Array(nz);
  let a = 0x2545F491;
  const next = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) | 0; };
  for (let i = 0; i < nz; i++) { c.zLo[i] = next(); c.zHi[i] = next(); }
  return c;
}

function useBoard(board) {
  let c = boardsByObject.get(board);
  if (!c) {
    const sig = boardSig(board);
    c = boardsBySig.get(sig);
    if (!c) {
      if (boardsBySig.size > 64) boardsBySig.clear();
      c = compile(board);
      boardsBySig.set(sig, c);
    }
    boardsByObject.set(board, c);
  }
  if (!c.ok) return false;
  if (B !== c) {
    B = c; nV = c.nV; nE = c.nE;
    ({ vAdj, vEdge, eA, eB, eLand, vLand, vHarbor, nodeValue, vpStart, vpHex, vpRes, vpProb, zLo, zHi, zRoad } = c);
    if (bOwner.length < nV) { bOwner = new Int8Array(nV); bKind = new Uint8Array(nV); seen = new Int32Array(nV); qA = new Int16Array(nV); qB = new Int16Array(nV); qZ = new Int16Array(nV); }
    if (rOwner.length < nE) { rOwner = new Int8Array(nE); usedE = new Uint8Array(nE); mineE = new Int16Array(nE); }
    f0Robber = -2; f0N = -1; lastBuildings = null; // nothing kept for this board yet
    if (++memoGen >= 1 << 19) { memoGen = 1; memoK.fill(0); }
  }
  return true;
}

// ---------------------------------------------------------------- per-position constants
let nextR = -1; // seat that rolls after my turn when paired turns change it (-1: me + 1)
let n = 4, me = 0, current = 0, vpTarget = 10, vpSc = 1, devEnabled = 1, noRoads = 0, noBank = 0, hasRates0 = 0, hasSkill = 0;
const hidden = new Float64Array(MAXP), skillOff = new Float64Array(MAXP);
const COST = new Float64Array(4 * NR); // road, settlement, city, action card
const C_ROAD = 0, C_SETT = 5, C_CITY = 10, C_DEV = 15;
const rates0 = new Float64Array(NR), hr0 = new Float64Array(NR), ratesNow = new Float64Array(NR);
// arr*: the pieces now in the arrays (and the objects they were read from); f0*: the position whose
// production and expansion are kept in frame 0.
let arrLo = 0, arrHi = 0, arrN = 0, lastBuildings = null, lastRoads = null, lastCosts = null;
let f0Lo = 0, f0Hi = 0, f0Robber = -2, f0N = 0;
const f0Dice = new Float64Array(13); let f0HasDice = false; // the dice odds frame 0's production was computed with
let vBlk = new Uint8Array(0), f0Blk = 0; // spots nobody may settle (w.vblocked: the event deck's damaged roads), and their hash for frame 0
const cntS = new Int32Array(MAXP), cntC = new Int32Array(MAXP), cntR = new Int32Array(MAXP);

// ---------------------------------------------------------------- model
const NF = BASE_NAMES.length + 1; // + discard_exp
const FI = Object.fromEntries(BASE_NAMES.map((nm, i) => [nm, i]));
FI.discard_exp = NF - 1;
const FV = new Float64Array(NF);
let termIdx = new Int32Array(0), termW = new Float64Array(0), nTerms = 0, termsRef = null;
let discardCost = 0.1;
let relFix = 0; // lab (w.relFix, next.js ROOT_RELFIX): 5-8 players' turn order in the features (features.js)
const P7 = [1, 2, 3, 4, 5].map((k) => 1 - (5 / 6) ** k);
const LOG = new Float64Array(MAXP);

/** terms: [[featureName, weight]] as brain.js modelTerms() gives them (order kept, so sums match bit for bit). */
export function setModel(terms) {
  if (terms === termsRef) return;
  termsRef = terms;
  if (termIdx.length < terms.length) { termIdx = new Int32Array(terms.length); termW = new Float64Array(terms.length); }
  nTerms = 0;
  for (const [name, wt] of terms) {
    if (FI[name] === undefined) continue; // not a feature: adds nothing, as in brain.js
    termIdx[nTerms] = FI[name]; termW[nTerms] = wt; nTerms++;
  }
}
export function setDiscardCost(x) { discardCost = x; }
let thin = null; // bot.roadThin
/** What Longest Road held by a thin lead counts less (next.js ROOT_ROADTHIN), or null. */
export function setRoadThin(x) { thin = x || null; }
let gaps = null; // bot.winGaps
/** The sizes of the terms in gapSum (next.js ROOT_WINGAPS), or null. */
export function setWinGaps(x) { gaps = x || null; }

/**
 * What the linear win model misses, by a scan of the bot's own games for "won minus its own win chance" (catanai/research/ideas/round11-Q.md).
 * K: the size of each part [short of Longest Road, short of Largest Army, awards held early, room to grow, where the points come from].
 * s: the sum so far; vp: points with hidden ones; pts: those of them that are cards; rl, so: roads and knights, oR, oA: the most among the
 * others; hR, hA: holds the award; dc: action cards; pr, ps, pc: roads, settlements and cities left; exN: spots to settle on now;
 * b1, b2: the best spot one and two roads away; T: production of a turn with the robbed hex.
 * K[5] to K[10], what a later scan found on top of those: a good settlement to make a city of (up: the best one's production; low: the lesser
 * of my grain and stone), the production curve again, the awards by lead again, open spots a rival's road ends at too (both), my Monopoly
 * cards in hand (mono), and most of K[3]'s cost of having no spot given back, which also charged the settlement that takes the last one.
 */
export function gapSum(K, s, vp, pts, rl, so, oR, oA, hR, hA, dc, pr, ps, pc, exN, b1, b2, T, up, low, both, mono) {
  const b = vp < 6 ? 0 : vp < 8 ? 1 : 2;
  if (K.length > 5) {
    let x = 0;
    if (pc > 0 && up > 0) x += K[5] * 4 * up * low;
    x += K[6] * (2.1 * T - T * T);
    if (hR) { const g = rl - oR; if (g <= 1) x += K[7] * (b === 0 ? 0.25 : b === 1 ? 0.35 : -0.15); else if (g >= 3 && b === 1) x -= K[7] * 0.3; }
    if (hA && b === 1 && so <= oA) x += K[7] * 0.4;
    x -= K[8] * 0.15 * both;
    x += K[9] * 0.25 * mono;
    if (ps <= 0 || exN <= 0) x += K[10] * 0.07;
    s += x;
  }
  if (!hR) {
    const k = Math.max(5, oR + 1) - rl;
    if (k === 1 && pr >= 1) s += K[0] * (b === 0 ? 0.15 : 0.5); else if (k === 2 && pr >= 2) s += K[0] * 0.2;
  }
  if (!hA && dc > 0 && Math.max(3, oA + 1) - so === 1) s += K[1] * (b === 1 ? 0.4 : 0.25);
  if (hA && b < 2) s -= K[2] * (b === 0 || so <= oA ? 0.5 : 0.2);
  if (hR && b === 0) { const g = rl - oR; s -= K[2] * (g >= 3 ? 0.5 : g === 2 ? 0.2 : 0); }
  if (!(ps > 0 && exN > 0)) s -= K[3] * (0.1 + (ps < 5 && pc > 0 ? 0 : 0.4) + (ps <= 0 || (b1 <= 0 && b2 <= 0) ? 0.15 : 0));
  return s + K[4] * (0.25 * (vp - (hR ? 2 : 0) - (hA ? 2 : 0) - pts) - 0.6 * T * T + 0.3 * T);
}

// ---------------------------------------------------------------- loading a position
const costVec = (c, at) => {
  for (let i = 0; i < NR; i++) COST[at + i] = 0;
  for (const r in c || {}) { if (!c[r]) continue; if (RI[r] === undefined) return false; COST[at + RI[r]] = c[r]; }
  return true;
};
const KERNEL_MODULES = new Set(['events']);
const empty = (o) => { if (!o) return true; for (const k in o) if (o[k] !== undefined && o[k] !== false && o[k] !== null) return false; return true; };

/**
 * Load the view-like position w (what index.js prepare(), sim.js or brain.js
 * asSeat() build) as frame 0. Returns false if the position has anything the
 * kernel does not model: use the plain code then.
 */
export function load(w) {
  if (!w || !w.board || !w.players || !termsRef) return false;
  const np = w.players.length;
  if (np > MAXP || np < 2) return false;
  const cfg = w.config;
  if (cfg && ((cfg.variants && cfg.variants.harbormaster) || (cfg.modules && cfg.modules.seafarers))) return false;
  // Any scenario module: its rules (extra production, effects of building, extra pieces) are not modelled here.
  // Except the event deck: it only changes the dice odds (w.diceP, below) and blocks spots (handled below).
  if (cfg && cfg.modules) for (const k in cfg.modules) if (cfg.modules[k] === true && !KERNEL_MODULES.has(k)) return false;
  if (w.sea || w.noAwards || !empty(w.ships) || !empty(w.vpieces) || !empty(w.eblocked)) return false;
  if (w.lenBonus) for (const x of w.lenBonus) if (x) return false;
  if (w.onBuilt) return false;
  if (typeof w.vpTotal !== 'number' || !(w.vpTarget > 0) || !Array.isArray(w.dev)) return false;
  if (!useBoard(w.board)) return false;
  if (w.costs !== lastCosts || !lastCosts) {
    const costs = w.costs || {};
    lastCosts = null;
    if (!costVec(costs.road, C_ROAD) || !costVec(costs.settlement, C_SETT) || !costVec(costs.city, C_CITY) || !costVec(costs.devCard, C_DEV)) return false;
    lastCosts = w.costs || null;
  }
  const you = w.you;
  const hand = w.hand || {};
  for (const r in hand) if (hand[r] && RI[r] === undefined) return false; // cards the model does not know
  // Pieces, with a hash of who has what where. The same buildings and roads
  // objects as last time mean the same pieces (sim.js never changes them in
  // place once a position exists), so the arrays are already right.
  let hLo = 0, hHi = 0;
  if (depthNow === 0 && w.buildings === lastBuildings && w.roads === lastRoads && np === arrN) { hLo = arrLo; hHi = arrHi; } else {
    lastBuildings = null;
    bOwner.fill(-1, 0, nV); bKind.fill(0, 0, nV); rOwner.fill(-1, 0, nE);
    cntS.fill(0); cntC.fill(0); cntR.fill(0);
    for (const k in w.buildings) {
      const b = w.buildings[k], v = +k;
      const kind = b.kind === 'settlement' ? 1 : b.kind === 'city' ? 2 : 0;
      if (!kind || !(v < nV) || !(b.p < np)) return false; // a module's own kind of building
      bOwner[v] = b.p; bKind[v] = kind;
      const z = (v * 2 + kind - 1) * MAXP + b.p;
      hLo ^= zLo[z]; hHi ^= zHi[z];
      if (kind === 1) cntS[b.p]++; else cntC[b.p]++;
    }
    for (const k in w.roads) {
      const e = +k, q = w.roads[k];
      if (!(e < nE) || !(q < np)) return false;
      rOwner[e] = q;
      const z = zRoad + e * MAXP + q;
      hLo ^= zLo[z]; hHi ^= zHi[z];
      cntR[q]++;
    }
    lastBuildings = w.buildings; lastRoads = w.roads; arrLo = hLo; arrHi = hHi; arrN = np;
  }
  // The rules count pieces on the board; the search counts down what the view says is left. They must agree.
  const mine = w.players[you].piecesLeft;
  if (!mine || mine.road !== PIECE_LIMITS.road - cntR[you] || mine.settlement !== PIECE_LIMITS.settlement - cntS[you] || mine.city !== PIECE_LIMITS.city - cntC[you]) return false;

  relFix = w.relFix | 0;
  n = np; me = you; current = w.current; nextR = w.nextRoller ?? -1; vpTarget = w.vpTarget; vpSc = 10 / w.vpTarget;
  devEnabled = w.devEnabled ? 1 : 0; noRoads = w.noRoads ? 1 : 0; noBank = w.noBank ? 1 : 0;
  fp = 0; depthNow = 0; undoTop = 0; undoMark[0] = 0; mvTop = 0; fLen = GN + n * SS;
  const robber = w.robber == null ? -1 : w.robber;
  // Same pieces and robber as the last load: each seat's production and expansion (kept in frame 0) still hold.
  // Blocked spots (no settling there): rules.js legalSettlements and features.js buildable skip them.
  if (vBlk.length < nV) vBlk = new Uint8Array(nV); else vBlk.fill(0, 0, nV);
  let blk = 0;
  for (const k in w.vblocked || {}) {
    if (!w.vblocked[k]) continue;
    const v = +k;
    if (!(v >= 0 && v < nV)) return false;
    if (!vBlk[v]) { vBlk[v] = 1; blk ^= Math.imul(v + 1, 0x9E3779B1); }
  }
  // Dice odds (event deck, wagons): production uses them, as features.js production does.
  const dp = w.diceP;
  let sameDice = !!dp === f0HasDice;
  if (dp) {
    for (let k = 0; k < 13; k++) { const x = dp[k] || 0; if (f0Dice[k] !== x) { sameDice = false; f0Dice[k] = x; } }
    if (!sameDice || vpProb !== B.vpDice) { const vd = B.vpDice, vn = B.vpNum; for (let j = 0; j < vd.length; j++) vd[j] = dp[vn[j]] || 0; vpProb = vd; }
  } else vpProb = B.vpProb;
  f0HasDice = !!dp;
  const samePieces = hLo === f0Lo && hHi === f0Hi && n === f0N && blk === f0Blk;
  const keep = samePieces ? (robber === f0Robber && sameDice ? 3 : 2) : 0; // expansion does not depend on the robber or the dice
  memoOn = !dp && !blk;
  f0Blk = blk;
  f0Lo = hLo; f0Hi = hHi; f0Robber = robber; f0N = n;
  for (let q = 0; q < n; q++) {
    const o = GN + q * SS, pl = w.players[q];
    const h = q === me ? hand : (w.est && w.est[q]) || {};
    for (let i = 0; i < NR; i++) F[o + S_H + i] = h[RES[i]] || 0;
    F[o + S_HC] = pl.handCount || 0;
    F[o + S_VP] = pl.vp || 0;
    F[o + S_RL] = pl.roadLen || 0;
    F[o + S_SO] = pl.soldiers || 0;
    F[o + S_DC] = pl.devCount || 0;
    const pc = pl.piecesLeft || {};
    // Unknown counts (never in a real view) become NaN: "=== 0" and "> 0" are false, as for undefined.
    F[o + S_PR] = pc.road === undefined ? NaN : pc.road; F[o + S_PS] = pc.settlement === undefined ? NaN : pc.settlement; F[o + S_PC] = pc.city === undefined ? NaN : pc.city;
    F[o + S_VALID] = F[o + S_VALID] & keep;
    hidden[q] = (w.hidden && w.hidden[q]) || 0;
    skillOff[q] = (w.skillOff && w.skillOff[q]) || 0;
  }
  hasSkill = w.skillOff ? 1 : 0;
  for (let i = 0; i < NR; i++) F[G_BANK + i] = (w.bank && w.bank[RES[i]]) || 0;
  F[G_ROBBER] = robber;
  F[G_LR] = w.awards && w.awards.longestRoad != null ? w.awards.longestRoad : -1;
  F[G_LA] = w.awards && w.awards.largestArmy != null ? w.awards.largestArmy : -1;
  F[G_DECK] = w.deckCount || 0;
  F[G_VPME] = w.vpTotal;
  F[G_DEVN] = w.dev.length;
  let myVp = 0, mono = 0;
  for (const c of w.dev) if (c.type === 'victoryPoint') myVp++; else if (c.type === 'monopoly') mono++;
  F[G_MYVPC] = myVp; F[G_MONO] = mono;
  F[G_DEVPLAYED] = (w.turnFlags && w.turnFlags.devPlayed) || 0;
  F[G_NVPB] = 0; F[G_NOTHB] = 0; F[G_HLO] = hLo; F[G_HHI] = hHi; F[G_LCUR] = -1; F[G_LDC] = 0;
  hasRates0 = w.rates0 ? 1 : 0;
  for (let i = 0; i < NR; i++) {
    rates0[i] = hasRates0 ? (w.rates0[RES[i]] ?? 4) : 4;
    hr0[i] = w.hr0 ? (w.hr0[RES[i]] ?? 4) : 4;
  }
  ttNow++; ttCount = 0; // remembered positions belong to one loaded position
  if (ttNow > 0x3fffffff) { ttGen.fill(0); ttNow = 1; }
  aborted = 0;
  if (netShare > 0) netLoad(w);
  return true;
}

/** The loaded position's board, and its pieces as the two halves of a 64-bit hash: what depends on them alone can be kept by these. */
export const piecesKey = () => ({ board: B, lo: f0Lo, hi: f0Hi });

// ---------------------------------------------------------------- frames
export function push() {
  if (depthNow + 2 >= MAXD) throw new Error('kernel: frame stack overflow');
  F.copyWithin(fp + FS, fp, fp + fLen);
  fp += FS; depthNow++;
  undoMark[depthNow] = undoTop;
}
export function pop() {
  const mark = undoMark[depthNow];
  while (undoTop > mark) {
    undoTop--;
    const i = undoIdx[undoTop], v = undoVal[undoTop];
    if (i < nV) { bOwner[i] = (v >> 2) - 1; bKind[i] = v & 3; } else rOwner[i - nV] = v - 1;
  }
  fp -= FS; depthNow--;
}
function setBuilding(v, q, kind) {
  undoIdx[undoTop] = v; undoVal[undoTop] = ((bOwner[v] + 1) << 2) | bKind[v]; undoTop++;
  bOwner[v] = q; bKind[v] = kind;
}
function setRoad(e, q) {
  undoIdx[undoTop] = nV + e; undoVal[undoTop] = rOwner[e] + 1; undoTop++;
  rOwner[e] = q;
}
function invalidate(bits) {
  for (let q = 0; q < n; q++) { const o = fp + GN + q * SS + S_VALID; F[o] = F[o] & ~bits; }
}

// ---------------------------------------------------------------- cached features
// What computeProd and computeExp found, by the pieces' hash (64 bits), the seat and the robber (0: expansion): a
// search, and the decisions after it, come back to the same pieces many times. One board at a time (useBoard).
const MEMO = 8192, PROD_AT = [S_TP, S_TP + 1, S_TP + 2, S_TP + 3, S_TP + 4, S_PRD, S_PRD + 1, S_PRD + 2, S_PRD + 3, S_PRD + 4, S_ROB, S_PMASK, S_PSEQ, S_NCIT, S_UP], NPROD = PROD_AT.length;
const memoLo = new Int32Array(MEMO), memoHi = new Int32Array(MEMO), memoK = new Int32Array(MEMO), memoV = new Float64Array(MEMO * NPROD);
let memoOn = false, memoHit = false, memoGen = 1;
function memoAt(q, rob) { // the entry's place, now this key's; memoHit: it held it already
  const lo = F[fp + G_HLO] | 0, hi = F[fp + G_HHI] | 0, k = (memoGen << 12) | (rob << 3) | q;
  const i = (Math.imul(lo ^ Math.imul(k, 0x9E3779B1), 0x85EBCA6B) >>> 19);
  memoHit = memoLo[i] === lo && memoHi[i] === hi && memoK[i] === k;
  if (!memoHit) { memoLo[i] = lo; memoHi[i] = hi; memoK[i] = k; }
  return i;
}
/** Production, robbed share, harbors and cities of seat q (features.js production, harborsOf). o: the seat's block. */
function computeProd(q, o) {
  const m = memoOn ? memoAt(q, (F[fp + G_ROBBER] + 2) | 0) : -1;
  if (m >= 0 && memoHit) { for (let i = 0; i < NPROD; i++) F[o + PROD_AT[i]] = memoV[m * NPROD + i]; F[o + S_VALID] = F[o + S_VALID] | 1; return; }
  let t0 = 0, t1 = 0, t2 = 0, t3 = 0, t4 = 0, p0 = 0, p1 = 0, p2 = 0, p3 = 0, p4 = 0, robbed = 0, mask = 0, seq = 0, nseq = 0, cities = 0, up = 0;
  const robber = F[fp + G_ROBBER];
  for (let v = 0; v < nV; v++) {
    if (bOwner[v] !== q) continue;
    const mult = bKind[v] === 2 ? 2 : 1;
    if (mult === 2) cities++;
    const hb = vHarbor[v];
    if (hb >= 0 && !(mask & (1 << hb))) { mask |= 1 << hb; seq += hb * 8 ** nseq; nseq++; }
    let y = 0;
    for (let j = vpStart[v], je = vpStart[v + 1]; j < je; j++) {
      const p = vpProb[j] * mult;
      y += p;
      const blocked = vpHex[j] === robber;
      if (blocked) robbed += p;
      switch (vpRes[j]) {
        case 0: t0 += p; if (!blocked) p0 += p; break;
        case 1: t1 += p; if (!blocked) p1 += p; break;
        case 2: t2 += p; if (!blocked) p2 += p; break;
        case 3: t3 += p; if (!blocked) p3 += p; break;
        default: t4 += p; if (!blocked) p4 += p;
      }
    }
    if (mult === 1 && y > up) up = y;
  }
  F[o + S_TP] = t0; F[o + S_TP + 1] = t1; F[o + S_TP + 2] = t2; F[o + S_TP + 3] = t3; F[o + S_TP + 4] = t4;
  F[o + S_PRD] = p0; F[o + S_PRD + 1] = p1; F[o + S_PRD + 2] = p2; F[o + S_PRD + 3] = p3; F[o + S_PRD + 4] = p4;
  F[o + S_ROB] = robbed; F[o + S_PMASK] = mask; F[o + S_PSEQ] = seq + nseq * 2097152; F[o + S_NCIT] = cities; F[o + S_UP] = up;
  F[o + S_VALID] = F[o + S_VALID] | 1;
  if (m >= 0) for (let i = 0; i < NPROD; i++) memoV[m * NPROD + i] = F[o + PROD_AT[i]];
}

function buildable(x) {
  if (!vLand[x] || bOwner[x] !== -1 || vBlk[x]) return false;
  const a = x * 3;
  const a0 = vAdj[a], a1 = vAdj[a + 1], a2 = vAdj[a + 2];
  if (a0 >= 0 && bOwner[a0] !== -1) return false;
  if (a1 >= 0 && bOwner[a1] !== -1) return false;
  if (a2 >= 0 && bOwner[a2] !== -1) return false;
  return true;
}

function rivalRoad(x, q) { // another seat's road ends at x
  for (let a = x * 3, z = a + 3; a < z; a++) { const e = vEdge[a]; if (e >= 0 && rOwner[e] !== -1 && rOwner[e] !== q) return true; }
  return false;
}

/** Settlement spots seat q reaches with 0, 1 and 2 more roads (features.js expansion). */
function computeExp(q, o) {
  const m = memoOn ? memoAt(q, 0) : -1;
  if (m >= 0 && memoHit) { const a = m * NPROD; F[o + S_BOTH] = memoV[a + 5]; F[o + S_EXN] = memoV[a]; F[o + S_EXB0] = memoV[a + 1]; F[o + S_EXB1] = memoV[a + 2]; F[o + S_EXB2] = memoV[a + 3]; F[o + S_EXR] = memoV[a + 4]; F[o + S_VALID] = F[o + S_VALID] | 2; return; }
  stamp++;
  let nz = 0;
  for (let e = 0; e < nE; e++) {
    if (rOwner[e] !== q) continue;
    const a = eA[e], b = eB[e];
    if (seen[a] !== stamp) { seen[a] = stamp; qZ[nz++] = a; }
    if (seen[b] !== stamp) { seen[b] = stamp; qZ[nz++] = b; }
  }
  for (let v = 0; v < nV; v++) if (bOwner[v] === q && seen[v] !== stamp) { seen[v] = stamp; qZ[nz++] = v; }
  let nNow = 0, nReach = 0, b0 = 0, b1 = 0, b2 = 0, nl = 0, both = 0;
  for (let i = 0; i < nz; i++) {
    const x = qZ[i];
    if (buildable(x)) { nNow++; nReach++; if (nodeValue[x] > b0) b0 = nodeValue[x]; if (rivalRoad(x, q)) both++; }
    const ow = bOwner[x];
    if (ow === -1 || ow === q) qA[nl++] = x;
  }
  let layer = qA, nxt = qB;
  for (let level = 1; level <= 2; level++) {
    let nn = 0;
    for (let i = 0; i < nl; i++) {
      const x = layer[i], a = x * 3;
      for (let j = 0; j < 3; j++) {
        const nb = vAdj[a + j];
        if (nb < 0 || seen[nb] === stamp) continue;
        const owner = rOwner[vEdge[a + j]];
        if ((owner !== -1 && owner !== q) || !vLand[nb]) continue;
        seen[nb] = stamp;
        const ow = bOwner[nb];
        if (ow !== -1 && ow !== q) continue;
        nxt[nn++] = nb;
        if (buildable(nb)) {
          nReach++;
          const val = nodeValue[nb];
          if (level === 1) { if (val > b1) b1 = val; } else if (val > b2) b2 = val;
        }
      }
    }
    const t = layer; layer = nxt; nxt = t; nl = nn;
  }
  F[o + S_EXN] = nNow; F[o + S_EXB0] = b0; F[o + S_EXB1] = b1; F[o + S_EXB2] = b2; F[o + S_EXR] = nReach; F[o + S_BOTH] = both;
  F[o + S_VALID] = F[o + S_VALID] | 2;
  if (m >= 0) { const a = m * NPROD; memoV[a + 5] = both; memoV[a] = nNow; memoV[a + 1] = b0; memoV[a + 2] = b1; memoV[a + 3] = b2; memoV[a + 4] = nReach; }
}

// ---------------------------------------------------------------- the win model
export let evals = 0, seatEvals = 0; // counted for reports

let sink = null; // when set, every seat's feature values are copied here (featuresAll)
/** What roadThin and winGaps added to each seat's score the last time it was worked out: for every seat after featuresAll (brain.js beside). */
export const BESIDE = new Float64Array(MAXP);

/** Each seat's model score into LOG (features.js features + brain.js logits). Scores of untouched seats are reused. */
function evalLogits(asIfEnded, curSeat = -1) {
  const cur = curSeat >= 0 ? curSeat : asIfEnded ? (nextR >= 0 ? nextR : (me + 1) % n) : current;
  const stale = sink !== null || F[fp + G_LCUR] !== cur || F[fp + G_LDC] !== discardCost;
  if (stale) { F[fp + G_LCUR] = cur; F[fp + G_LDC] = discardCost; }
  evals++;
  for (let q = 0; q < n; q++) {
    const o = fp + GN + q * SS;
    const valid = F[o + S_VALID];
    if (!stale && (valid & 4)) { LOG[q] = F[o + S_LOGIT]; continue; }
    seatEvals++;
    if (!(valid & 1)) computeProd(q, o);
    if (!(valid & 2)) computeExp(q, o);
    const vp = vpSc * (q === me ? F[fp + G_VPME] : F[o + S_VP] + hidden[q]);
    const p0 = F[o + S_PRD], p1 = F[o + S_PRD + 1], p2 = F[o + S_PRD + 2], p3 = F[o + S_PRD + 3], p4 = F[o + S_PRD + 4];
    const t0 = F[o + S_TP], t1 = F[o + S_TP + 1], t2 = F[o + S_TP + 2], t3 = F[o + S_TP + 3], t4 = F[o + S_TP + 4];
    const prodTotal = 0 + p0 + p1 + p2 + p3 + p4;
    const tprodTotal = 0 + t0 + t1 + t2 + t3 + t4;
    const mask = F[o + S_PMASK];
    let port2 = 0;
    if (mask & 31) {
      // 2:1 harbors in the order the buildings give them (the order of a sum matters to its last bit).
      let seq = F[o + S_PSEQ];
      const cnt = Math.floor(seq / 2097152);
      seq -= cnt * 2097152;
      for (let k = 0; k < cnt; k++) { const t = seq % 8; seq = (seq - t) / 8; port2 += t < 5 ? F[o + S_PRD + t] : 0; }
    }
    const c0 = F[o + S_H], c1 = F[o + S_H + 1], c2 = F[o + S_H + 2], c3 = F[o + S_H + 3], c4 = F[o + S_H + 4];
    const handN = q === me ? 0 + c0 + c1 + c2 + c3 + c4 : F[o + S_HC];
    let othersRoad = 0, othersArmy = 0;
    for (let j = 0; j < n; j++) {
      if (j === q) continue;
      const oj = fp + GN + j * SS;
      if (F[oj + S_RL] > othersRoad) othersRoad = F[oj + S_RL];
      if (F[oj + S_SO] > othersArmy) othersArmy = F[oj + S_SO];
    }
    const rl = F[o + S_RL], kn = F[o + S_SO];
    const rel = (q - cur + n) % n;
    const devs = q === me ? F[fp + G_DEVN] : F[o + S_DC];
    const k7 = 1 + (relFix & 1 ? (rel < 4 ? rel : 4) : rel === 1 ? 1 : rel === 2 ? 2 : rel === 3 ? 3 : 0); // lab relFix: see features.js
    const exN = F[o + S_EXN], exR = F[o + S_EXR];
    FV[0] = vp;
    FV[1] = p0; FV[2] = p1; FV[3] = p2; FV[4] = p3; FV[5] = p4;
    FV[6] = (p0 > 0 ? 1 : 0) + (p1 > 0 ? 1 : 0) + (p2 > 0 ? 1 : 0) + (p3 > 0 ? 1 : 0) + (p4 > 0 ? 1 : 0);
    FV[7] = F[o + S_ROB];
    FV[8] = mask & 32 ? 1 : 0;
    FV[9] = port2;
    FV[10] = handN;
    FV[11] = handN - 7 > 0 ? handN - 7 : 0;
    FV[12] = c3 >= 2 && c4 >= 3 ? 1 : 0;
    FV[13] = c0 >= 1 && c1 >= 1 && c2 >= 1 && c3 >= 1 ? 1 : 0;
    FV[14] = c2 >= 1 && c3 >= 1 && c4 >= 1 ? 1 : 0;
    FV[15] = c0 >= 1 && c1 >= 1 ? 1 : 0;
    FV[16] = c0 < 4 ? c0 : 4; FV[17] = c1 < 4 ? c1 : 4; FV[18] = c2 < 4 ? c2 : 4; FV[19] = c3 < 4 ? c3 : 4; FV[20] = c4 < 4 ? c4 : 4;
    FV[21] = F[o + S_NCIT];
    FV[22] = F[o + S_PS] === 0 ? 1 : 0;
    FV[23] = exN < 4 ? exN : 4;
    FV[24] = F[o + S_EXB0]; FV[25] = F[o + S_EXB1]; FV[26] = F[o + S_EXB2];
    FV[27] = exR < 10 ? exR : 10;
    FV[28] = rl;
    FV[29] = Math.max(-5, Math.min(5, rl - othersRoad));
    FV[30] = kn;
    FV[31] = Math.max(-3, Math.min(3, kn - othersArmy));
    FV[32] = devs;
    FV[33] = rel === 1 ? 1 : 0; FV[34] = rel === 2 ? 1 : 0; FV[35] = rel === 3 || (rel > 3 && relFix & 2) ? 1 : 0;
    FV[36] = prodTotal * vp;
    FV[37] = t0; FV[38] = t1; FV[39] = t2; FV[40] = t3; FV[41] = t4;
    FV[42] = Math.max(0, 2 - c3) + Math.max(0, 3 - c4);
    FV[43] = 0 + Math.max(0, 1 - c0) + Math.max(0, 1 - c1) + Math.max(0, 1 - c2) + Math.max(0, 1 - c3);
    FV[44] = 0 + Math.max(0, 1 - c2) + Math.max(0, 1 - c3) + Math.max(0, 1 - c4);
    FV[45] = tprodTotal * vp;
    const dexp = handN > 7 ? Math.floor(handN / 2) * P7[k7 - 1] : 0;
    FV[46] = dexp;
    if (sink !== null) sink.set(FV, q * NF);
    let s = 0;
    for (let t = 0; t < nTerms; t++) s += FV[termIdx[t]] * termW[t];
    s -= discardCost * dexp;
    if (thin !== null || gaps !== null) {
      const pts = q === me ? F[fp + G_VPME] : F[o + S_VP] + hidden[q], hR = F[fp + G_LR] === q;
      let x = 0;
      if (thin !== null && hR && pts < thin[2]) { const g = rl - othersRoad; x = g <= 1 ? thin[0] : g === 2 ? thin[1] : 0; }
      if (gaps !== null) x = gapSum(gaps, x, pts, q === me ? F[fp + G_MYVPC] : hidden[q], rl, kn, othersRoad, othersArmy, hR, F[fp + G_LA] === q, devs, F[o + S_PR], F[o + S_PS], F[o + S_PC], exN, F[o + S_EXB1], F[o + S_EXB2], t0 + t1 + t2 + t3 + t4, F[o + S_UP], Math.min(t3, t4), F[o + S_BOTH], q === me ? F[fp + G_MONO] : 0);
      BESIDE[q] = x;
      s += x;
    }
    if (hasSkill) s += skillOff[q];
    F[o + S_LOGIT] = s;
    F[o + S_VALID] = F[o + S_VALID] | 4;
    LOG[q] = s;
  }
}

// ---------------------------------------------------------------- a second judge, for the server's Max (server/max/judge.js)
// A small network that judges positions beside the win model. It is given from outside, so that the page never fetches it: useJudge({ ROWS, NET_FEATURES, netForward }).
let ROWS = null, NET_FEATURES = 0, netForward = null;
export function useJudge(j) { ROWS = j ? j.ROWS : null; NET_FEATURES = j ? j.NET_FEATURES : 0; netForward = j ? j.netForward : null; }
let netShare = 0, netHere = false; // how much of a win chance comes from it (next.js net), and whether it knows the loaded position
const netP = new Float64Array(MAXP), ownNow = new Float64Array(5), OWN = { soldier: 0, roadBuilding: 1, yearOfPlenty: 2, monopoly: 3, victoryPoint: 4 };
let playKnight = 0, turnNow = 0;
export function setNet(share) { netShare = share > 0 && ROWS ? share : 0; }
/** What the judge needs of a position beside the frame. It was trained on the base game to 10 points, at 4 seats; 3 play by it too. */
function netLoad(w) {
  netHere = memoOn && (n === 3 || n === 4) && vpTarget === 10 && devEnabled === 1;
  if (!netHere) return;
  ownNow.fill(0); playKnight = 0; turnNow = w.turn || 0;
  for (const c of w.dev) { if (!c.guess && OWN[c.type] !== undefined) ownNow[OWN[c.type]]++; if (c.type === 'soldier' && c.turn < w.turn) playKnight = 1; }
}
const nodeBit = (M, v) => (M[v >> 5] >>> (v & 31)) & 1;
const near0 = Array.from({ length: MAXP }, () => new Int32Array(8)), near1 = Array.from({ length: MAXP }, () => new Int32Array(8));
/**
 * What the pieces alone say of seat q's room to grow, kept by the pieces' hash; the place in memoV: [second best spot I can settle now,
 * the best nobody else reaches, how many others reach too, the best one road away nobody else reaches, any spot now, any one road away].
 */
function netRoom(q) {
  const m = memoAt(q, 510) * NPROD;
  if (memoHit) return m;
  const words = (nV + 31) >> 5;
  for (let j = 0; j < n; j++) { // near0: open corners at seat j's road ends, near1: those one step from where it can walk
    const a = near0[j], b = near1[j];
    a.fill(0); b.fill(0); stamp++;
    for (let e = 0; e < nE; e++) if (rOwner[e] === j) { seen[eA[e]] = stamp; seen[eB[e]] = stamp; }
    for (let v = 0; v < nV; v++) {
      const ends = seen[v] === stamp, own = bOwner[v] === j;
      if (ends && buildable(v)) a[v >> 5] |= 1 << (v & 31);
      if (!ends && !own) continue;
      if (bOwner[v] !== -1 && !own) continue; // somebody else's building: no way through
      b[v >> 5] |= 1 << (v & 31);
      for (let i = v * 3, z = i + 3; i < z; i++) { const u = vAdj[i]; if (u >= 0) b[u >> 5] |= 1 << (u & 31); }
    }
    for (let v = 0; v < nV; v++) if (nodeBit(b, v) && (nodeBit(a, v) || !buildable(v))) b[v >> 5] &= ~(1 << (v & 31));
  }
  let a = 0, b = 0, alone = 0, shared = 0, next = 0, s0 = 0, s1 = 0;
  for (let v = 0; v < nV; v++) {
    const now = nodeBit(near0[q], v), one = nodeBit(near1[q], v);
    if (!now && !one) continue;
    let rival = 0;
    for (let j = 0; j < n; j++) if (j !== q) rival |= nodeBit(near0[j], v) | nodeBit(near1[j], v);
    const val = nodeValue[v];
    if (now) { s0 = 1; if (val > a) { b = a; a = val; } else if (val > b) b = val; if (rival) shared++; else if (val > alone) alone = val; }
    if (one) { s1 = 1; if (!rival && val > next) next = val; }
  }
  if (words > 8) throw new Error('kernel: board too large for the judge');
  memoV[m] = b; memoV[m + 1] = alone; memoV[m + 2] = shared; memoV[m + 3] = next; memoV[m + 4] = s0; memoV[m + 5] = s1;
  return m;
}
const ROAD_SETT = Float64Array.of(2, 2, 1, 1, 0), WAITS = Float64Array.of(1, 2, 3.5, 5, 7, 10, 14, 20, 32);
let etaH = 0, etaP = 0, etaMask = 0;
function etaOk(cost, c, T) { // after T rolls: the hand and its production at etaH and etaP, the rest at my bank rates, pay for it
  let lack = 0, spare = 0;
  for (let r = 0; r < NR; r++) {
    const d = F[etaH + r] + F[etaP + r] * T - cost[c + r];
    if (d < 0) lack -= d; else spare += d / (etaMask >> r & 1 ? 2 : etaMask & 32 ? 3 : 4);
  }
  return spare >= lack - 1e-9;
}
function eta(cost, c) { // exp(-T / 6), T: rolls until it can be paid
  if (etaOk(cost, c, 0)) return 1;
  let lo = 0;
  for (let i = 0; i < 9; i++) {
    const g = WAITS[i];
    if (etaOk(cost, c, g)) { const m = (lo + g) / 2; return Math.exp(-(etaOk(cost, c, m) ? (lo + m) / 2 : (m + g) / 2) / 6); }
    lo = g;
  }
  return 0;
}
/** Every seat's features for the judge into its ROWS. cur: the seat that rolls next. */
function netRows(cur) {
  let t1 = 0, t2 = 0;
  for (let q = 0; q < n; q++) {
    const o = fp + GN + q * SS, v = F[o + S_VALID];
    if (!(v & 1)) computeProd(q, o);
    if (!(v & 2)) computeExp(q, o);
    const vp = q === me ? F[fp + G_VPME] : F[o + S_VP] + hidden[q];
    if (vp > t1) { t2 = t1; t1 = vp; } else if (vp > t2) t2 = vp;
  }
  const mid = Math.max(0, Math.min(1, (t1 - 4) / 2)), late = Math.max(0, Math.min(1, (t1 - 6) / 2)), deck = F[fp + G_DECK];
  for (let q = 0; q < n; q++) {
    const o = fp + GN + q * SS, mine = q === me, R = ROWS, room = netRoom(q);
    let k = q * NET_FEATURES;
    const pts = mine ? F[fp + G_VPME] : F[o + S_VP] + hidden[q], vp = vpSc * pts;
    const p0 = F[o + S_PRD], p1 = F[o + S_PRD + 1], p2 = F[o + S_PRD + 2], p3 = F[o + S_PRD + 3], p4 = F[o + S_PRD + 4];
    const t0 = F[o + S_TP], r1 = F[o + S_TP + 1], r2 = F[o + S_TP + 2], r3 = F[o + S_TP + 3], r4 = F[o + S_TP + 4];
    const pT = p0 + p1 + p2 + p3 + p4, tT = t0 + r1 + r2 + r3 + r4, mask = F[o + S_PMASK];
    let port2 = 0;
    if (mask & 31) {
      let seq = F[o + S_PSEQ];
      const cnt = Math.floor(seq / 2097152);
      seq -= cnt * 2097152;
      for (let i = 0; i < cnt; i++) { const t = seq % 8; seq = (seq - t) / 8; port2 += t < 5 ? F[o + S_PRD + t] : 0; }
    }
    const c0 = F[o + S_H], c1 = F[o + S_H + 1], c2 = F[o + S_H + 2], c3 = F[o + S_H + 3], c4 = F[o + S_H + 4];
    const handN = mine ? c0 + c1 + c2 + c3 + c4 : F[o + S_HC];
    let oR = 0, oA = 0, ov = 0, hot = 0, un = 0;
    for (let j = 0; j < n; j++) {
      if (j === q) continue;
      const oj = fp + GN + j * SS, v = j === me ? F[fp + G_VPME] : F[oj + S_VP] + hidden[j];
      if (F[oj + S_RL] > oR) oR = F[oj + S_RL];
      if (F[oj + S_SO] > oA) oA = F[oj + S_SO];
      if (v > ov) ov = v;
      if (v >= vpTarget - 2) hot++;
      un += j === me ? F[fp + G_DEVN] : F[oj + S_DC];
    }
    const rl = F[o + S_RL], kn = F[o + S_SO], rel = (q - cur + n) % n, devs = mine ? F[fp + G_DEVN] : F[o + S_DC], exN = F[o + S_EXN], exR = F[o + S_EXR];
    const pr = F[o + S_PR], ps = F[o + S_PS], pc = F[o + S_PC], hR = F[fp + G_LR] === q, hA = F[fp + G_LA] === q;
    // the linear model's own features, in its order (evalLogits)
    R[k++] = vp; R[k++] = p0; R[k++] = p1; R[k++] = p2; R[k++] = p3; R[k++] = p4;
    R[k++] = (p0 > 0 ? 1 : 0) + (p1 > 0 ? 1 : 0) + (p2 > 0 ? 1 : 0) + (p3 > 0 ? 1 : 0) + (p4 > 0 ? 1 : 0);
    R[k++] = F[o + S_ROB]; R[k++] = mask & 32 ? 1 : 0; R[k++] = port2; R[k++] = handN; R[k++] = handN > 7 ? handN - 7 : 0;
    R[k++] = c3 >= 2 && c4 >= 3 ? 1 : 0; R[k++] = c0 >= 1 && c1 >= 1 && c2 >= 1 && c3 >= 1 ? 1 : 0; R[k++] = c2 >= 1 && c3 >= 1 && c4 >= 1 ? 1 : 0; R[k++] = c0 >= 1 && c1 >= 1 ? 1 : 0;
    R[k++] = c0 < 4 ? c0 : 4; R[k++] = c1 < 4 ? c1 : 4; R[k++] = c2 < 4 ? c2 : 4; R[k++] = c3 < 4 ? c3 : 4; R[k++] = c4 < 4 ? c4 : 4;
    R[k++] = F[o + S_NCIT]; R[k++] = ps === 0 ? 1 : 0; R[k++] = exN < 4 ? exN : 4; R[k++] = F[o + S_EXB0]; R[k++] = F[o + S_EXB1]; R[k++] = F[o + S_EXB2]; R[k++] = exR < 10 ? exR : 10;
    R[k++] = rl; R[k++] = Math.max(-5, Math.min(5, rl - oR)); R[k++] = kn; R[k++] = Math.max(-3, Math.min(3, kn - oA)); R[k++] = devs;
    R[k++] = rel === 1 ? 1 : 0; R[k++] = rel === 2 ? 1 : 0; R[k++] = rel === 3 ? 1 : 0; R[k++] = pT * vp;
    R[k++] = t0; R[k++] = r1; R[k++] = r2; R[k++] = r3; R[k++] = r4;
    R[k++] = Math.max(0, 2 - c3) + Math.max(0, 3 - c4);
    R[k++] = Math.max(0, 1 - c0) + Math.max(0, 1 - c1) + Math.max(0, 1 - c2) + Math.max(0, 1 - c3);
    R[k++] = Math.max(0, 1 - c2) + Math.max(0, 1 - c3) + Math.max(0, 1 - c4);
    R[k++] = tT * vp; R[k++] = handN > 7 ? Math.floor(handN / 2) * P7[rel] : 0;
    // what the linear model adds beside them, the awards, the points
    let x = 0;
    if (thin !== null && hR && pts < thin[2]) { const g = rl - oR; x = g <= 1 ? thin[0] : g === 2 ? thin[1] : 0; }
    if (gaps !== null) x = gapSum(gaps, x, pts, mine ? F[fp + G_MYVPC] : hidden[q], rl, kn, oR, oA, hR, hA, devs, pr, ps, pc, exN, F[o + S_EXB1], F[o + S_EXB2], tT, F[o + S_UP], Math.min(r3, r4), F[o + S_BOTH], mine ? F[fp + G_MONO] : 0);
    R[k++] = x; R[k++] = hR ? 1 : 0; R[k++] = hA ? 1 : 0; R[k++] = mine ? 1 : 0;
    for (let t = 3; t <= 8; t++) R[k++] = Math.max(0, Math.min(1, pts - t));
    R[k++] = ov; R[k++] = pts - ov;
    for (let r = 0; r < NR; r++) R[k++] = mask >> r & 1 ? F[o + S_PRD + r] : 0;
    R[k++] = pr / 15; R[k++] = ps / 5; R[k++] = pc / 4;
    const s0 = memoV[room + 4], s1 = memoV[room + 5], town = ps < 5;
    R[k++] = memoV[room]; R[k++] = memoV[room + 1]; R[k++] = memoV[room + 2]; R[k++] = memoV[room + 3];
    etaH = o + S_H; etaP = o + S_PRD; etaMask = mask;
    R[k++] = town && pc > 0 ? eta(COST, C_CITY) : 0; R[k++] = s0 && ps > 0 ? eta(COST, C_SETT) : 0;
    R[k++] = !s0 && s1 && ps > 0 && pr > 0 ? eta(ROAD_SETT, 0) : 0; R[k++] = deck > 0 ? eta(COST, C_DEV) : 0;
    R[k++] = F[o + S_UP];
    R[k++] = hR ? 0 : Math.max(0, 5 - Math.max(0, Math.max(5, oR + 1) - rl)); R[k++] = hA ? 0 : Math.max(0, 4 - Math.max(0, Math.max(3, oA + 1) - kn));
    for (let t = 0; t < 5; t++) R[k++] = mine ? ownNow[t] : 0;
    R[k++] = mine ? playKnight : 0;
    R[k++] = deck / 25; R[k++] = turnNow / 60; R[k++] = mine ? 0 : hidden[q]; R[k++] = pT; R[k++] = tT;
    R[k++] = hot; R[k++] = Math.min(r3, r4); R[k++] = Math.min(t0, r1); R[k++] = 1 / Math.max(1, vpTarget - pts);
    // the table: its top score, by range; cards nobody has shown; boxed in
    const T = tT * vp / Math.max(1, vp);
    R[k++] = t1; R[k++] = t1 - t2; R[k++] = un; R[k++] = T * mid; R[k++] = T * late; R[k++] = pts * mid; R[k++] = pts * late; R[k++] = exR === 0 ? 1 : 0;
  }
}
/** Each seat's chance by the judge into out. */
export function netProbs(asIfEnded, out) { netRows(asIfEnded ? (me + 1) % n : current); return netForward(n, out); }

/** P(I win) for the current frame (brain.js value). */
export function value(asIfEnded) {
  if (F[fp + G_VPME] >= vpTarget) return 1;
  if (netShare > 0 && netHere) { const v = netProbs(asIfEnded, netP)[me]; return netShare >= 1 ? v : (1 - netShare) * linear(asIfEnded) + netShare * v; }
  return linear(asIfEnded);
}
function linear(asIfEnded) {
  evalLogits(asIfEnded);
  let m = LOG[0];
  for (let q = 1; q < n; q++) if (LOG[q] > m) m = LOG[q];
  let z = 0, mine = 0;
  for (let q = 0; q < n; q++) { const e = Math.exp(LOG[q] - m); if (q === me) mine = e; z += e; }
  return mine / z;
}

/** P(each seat wins) into out[0..n-1] (brain.js winProbs). */
export function probs(asIfEnded, out) {
  if (F[fp + G_VPME] >= vpTarget) { for (let q = 0; q < n; q++) out[q] = q === me ? 1 : 0; return out; }
  evalLogits(asIfEnded);
  let m = LOG[0];
  for (let q = 1; q < n; q++) if (LOG[q] > m) m = LOG[q];
  let z = 0;
  for (let q = 0; q < n; q++) { const e = Math.exp(LOG[q] - m); out[q] = e; z += e; }
  for (let q = 0; q < n; q++) out[q] /= z;
  if (netShare > 0 && netHere) { netProbs(asIfEnded, netP); for (let q = 0; q < n; q++) out[q] = (1 - netShare) * out[q] + netShare * netP[q]; }
  return out;
}

export const N_FEATURES = NF;
export const FEATURE_INDEX = FI;
/** Every seat's feature values (features.js features with `cur` to move) into out[q * N_FEATURES + i]. */
export function featuresAll(cur, out) {
  sink = out;
  evalLogits(false, cur);
  sink = null;
  return out;
}

// ---------------------------------------------------------------- moves on the current frame (sim.js)
/** Cards to or from a seat's hand: never below zero, and the card count follows (sim.js giveCards). */
function give5(q, c0, c1, c2, c3, c4, sign) {
  const o = fp + GN + q * SS;
  let before = 0, after = 0;
  for (let i = 0; i < NR; i++) {
    const c = i === 0 ? c0 : i === 1 ? c1 : i === 2 ? c2 : i === 3 ? c3 : c4;
    const h = F[o + S_H + i];
    before += h > 0 ? h : 0;
    let x = c ? h + sign * c : h;
    if (x < 0) x = 0;
    F[o + S_H + i] = x;
    after += x > 0 ? x : 0;
  }
  const hc = F[o + S_HC] + (after - before);
  F[o + S_HC] = hc > 0 ? hc : 0;
  F[o + S_VALID] = F[o + S_VALID] & ~4;
}
const giveCost = (q, at, sign) => give5(q, COST[at], COST[at + 1], COST[at + 2], COST[at + 3], COST[at + 4], sign);
function give1(q, r, k, sign) {
  const o = fp + GN + q * SS;
  let before = 0, after = 0;
  for (let i = 0; i < NR; i++) { const h = F[o + S_H + i]; before += h > 0 ? h : 0; }
  let x = F[o + S_H + r] + sign * k;
  if (x < 0) x = 0;
  F[o + S_H + r] = x;
  for (let i = 0; i < NR; i++) { const h = F[o + S_H + i]; after += h > 0 ? h : 0; }
  const hc = F[o + S_HC] + (after - before);
  F[o + S_HC] = hc > 0 ? hc : 0;
  F[o + S_VALID] = F[o + S_VALID] & ~4;
}

function addVp(q, k) {
  const o = fp + GN + q * SS;
  F[o + S_VP] += k;
  F[o + S_VALID] = F[o + S_VALID] & ~4;
  if (q === me) F[fp + G_VPME] += k;
}

function walk(at, len, p, best) {
  if (len > best) best = len;
  const ow = bOwner[at];
  if (ow !== -1 && ow !== p) return best;
  const a = at * 3;
  for (let j = 0; j < 3; j++) {
    const f = vEdge[a + j];
    if (f < 0 || usedE[f] || rOwner[f] !== p) continue;
    usedE[f] = 1;
    best = walk(eA[f] === at ? eB[f] : eA[f], len + 1, p, best);
    usedE[f] = 0;
  }
  return best;
}
/** Longest chain of seat p's roads (sim.js roadLen). */
function roadLenOf(p) {
  const k = memoOn ? memoAt(p, 511) : -1; // the pieces' hash must be up to date: see build
  if (k >= 0 && memoHit) return memoV[k * NPROD];
  let m = 0;
  for (let e = 0; e < nE; e++) if (rOwner[e] === p) mineE[m++] = e;
  let best = 0;
  for (let i = 0; i < m; i++) {
    const e = mineE[i];
    usedE[e] = 1;
    best = walk(eB[e], 1, p, best);
    best = walk(eA[e], 1, p, best);
    usedE[e] = 0;
  }
  if (k >= 0) memoV[k * NPROD] = best;
  return best;
}

function moveAward(slot, to) {
  const from = F[fp + slot];
  if (from === to) return;
  if (from !== -1) addVp(from, -2);
  if (to !== -1) addVp(to, 2);
  F[fp + slot] = to;
}
function updateRoads(only) {
  if (only >= 0) F[fp + GN + only * SS + S_RL] = roadLenOf(only);
  else for (let q = 0; q < n; q++) F[fp + GN + q * SS + S_RL] = roadLenOf(q);
  const holder = F[fp + G_LR];
  const held = holder !== -1 ? F[fp + GN + holder * SS + S_RL] : LONGEST_ROAD_MIN - 1;
  let best = holder;
  let bestLen = Math.max(held, LONGEST_ROAD_MIN - 1);
  for (let q = 0; q < n; q++) { const l = F[fp + GN + q * SS + S_RL]; if (l > bestLen) { best = q; bestLen = l; } }
  if (best !== holder) moveAward(G_LR, best);
}

/** kind: 0 road, 1 settlement, 2 city (sim.js build). */
export function build(q, kind, at, free) {
  const o = fp + GN + q * SS;
  if (kind === 0) {
    if (!free) giveCost(q, C_ROAD, -1);
    const z = zRoad + at * MAXP + q;
    setRoad(at, q);
    F[fp + G_HLO] = F[fp + G_HLO] ^ zLo[z]; F[fp + G_HHI] = F[fp + G_HHI] ^ zHi[z];
    F[o + S_PR] -= 1;
    updateRoads(q);
    invalidate(6); // everyone's expansion and score (road race)
  } else if (kind === 1) {
    if (!free) giveCost(q, C_SETT, -1);
    const z = (at * 2) * MAXP + q;
    setBuilding(at, q, 1);
    F[fp + G_HLO] = F[fp + G_HLO] ^ zLo[z]; F[fp + G_HHI] = F[fp + G_HHI] ^ zHi[z];
    F[o + S_PS] -= 1;
    addVp(q, 1);
    updateRoads(-1); // a settlement can cut someone's road
    invalidate(6);
    F[o + S_VALID] = F[o + S_VALID] & ~1;
  } else {
    if (!free) giveCost(q, C_CITY, -1);
    const z0 = (at * 2 + (bKind[at] === 2 ? 1 : 0)) * MAXP + q, had = bOwner[at] === q;
    setBuilding(at, q, 2);
    F[o + S_PC] -= 1;
    F[o + S_PS] += 1;
    addVp(q, 1);
    F[o + S_VALID] = F[o + S_VALID] & ~5;
    const z = (at * 2 + 1) * MAXP + q;
    let lo = F[fp + G_HLO] ^ zLo[z], hi = F[fp + G_HHI] ^ zHi[z];
    if (had) { lo ^= zLo[z0]; hi ^= zHi[z0]; }
    F[fp + G_HLO] = lo; F[fp + G_HHI] = hi;
  }
}

/** Seat q gives k cards of g to the bank for one r (sim.js bankTrade). */
export function bankTrade(q, g, k, r) {
  give1(q, g, k, -1);
  give1(q, r, 1, 1);
  F[fp + G_BANK + g] += k;
  F[fp + G_BANK + r] -= 1;
}

const T5a = new Float64Array(NR), T5b = new Float64Array(NR);
export const cards5 = (obj, out) => { for (let i = 0; i < NR; i++) out[i] = (obj && obj[RES[i]]) || 0; return out; };
/** Seat a gives `give` to seat b and gets `get` (5-vectors) (sim.js playerTrade). */
export function playerTrade(a, b, give, get) {
  give5(a, give[0], give[1], give[2], give[3], give[4], -1);
  give5(b, give[0], give[1], give[2], give[3], give[4], 1);
  give5(b, get[0], get[1], get[2], get[3], get[4], -1);
  give5(a, get[0], get[1], get[2], get[3], get[4], 1);
}
export function playerTradeObj(a, b, give, get) { playerTrade(a, b, cards5(give, T5a), cards5(get, T5b)); }

/** Chance that the next action card is a victory point card (index.js pVpCard). */
export function pVpCard() {
  let unseen = F[fp + G_DECK];
  for (let q = 0; q < n; q++) if (q !== me) unseen += F[fp + GN + q * SS + S_DC];
  return unseen > 0 ? Math.max(0, Math.min(1, (5 - F[fp + G_MYVPC]) / unseen)) : 0;
}
/** I buy an action card; vp: it turns out to be a victory point (sim.js buyDev, one branch). */
export function buyDev(vp) {
  giveCost(me, C_DEV, -1);
  F[fp + G_DECK] = Math.max(0, F[fp + G_DECK] - 1);
  F[fp + GN + me * SS + S_DC] += 1;
  F[fp + G_DEVN] += 1;
  if (vp) { F[fp + G_MYVPC] += 1; F[fp + G_VPME] += 1; F[fp + G_NVPB] += 1; } else F[fp + G_NOTHB] += 1;
}

/** I play an action card; found: a playable one of that kind was in my hand (sim.js spendDev). */
function spendDev(found) {
  if (found) F[fp + G_DEVN] -= 1;
  const o = fp + GN + me * SS;
  F[o + S_DC] = Math.max(0, F[o + S_DC] - 1);
  F[o + S_VALID] = F[o + S_VALID] & ~4;
  F[fp + G_DEVPLAYED] += 1;
}
export function playSoldier(found) {
  spendDev(found);
  const o = fp + GN + me * SS;
  F[o + S_SO] += 1;
  invalidate(4); // army race
  const holder = F[fp + G_LA];
  const need = holder !== -1 ? F[fp + GN + holder * SS + S_SO] + 1 : LARGEST_ARMY_MIN;
  if (holder !== me && F[o + S_SO] >= need) moveAward(G_LA, me);
}
export function playYearOfPlenty(found, a, b) {
  spendDev(found);
  if (a === b) give1(me, a, 2, 1);
  else { T5a.fill(0); T5a[a] = 1; T5a[b] = 1; give5(me, T5a[0], T5a[1], T5a[2], T5a[3], T5a[4], 1); }
  F[fp + G_BANK + a] -= 1; F[fp + G_BANK + b] -= 1;
}
export function playMonopoly(found, r) {
  spendDev(found);
  if (found) F[fp + G_MONO] -= 1;
  let take = 0;
  for (let q = 0; q < n; q++) {
    if (q === me) continue;
    const k = Math.round(F[fp + GN + q * SS + S_H + r] || 0);
    if (k > 0) { give1(q, r, k, -1); take += k; }
  }
  if (take) give1(me, r, take, 1);
}
export function playRoadBuilding(found) { spendDev(found); }

export function setRobber(hex) {
  F[fp + G_ROBBER] = hex;
  invalidate(5);
}
/** One card of resource r from victim to thief. */
export function stealCard(thief, victim, r) {
  give1(victim, r, 1, -1);
  give1(thief, r, 1, 1);
}
export function discardCard(q, r) {
  give1(q, r, 1, -1);
  F[fp + G_BANK + r] += 1;
}

// ---------------------------------------------------------------- reading the current frame
/** Seat q gains k cards of resource r from nowhere (the starting cards of a second settlement). */
export function gain(q, r, k) { give1(q, r, k, 1); }
export const handOf = (q, r) => F[fp + GN + q * SS + S_H + r];
export const bankOf = (r) => F[fp + G_BANK + r];
export const seats = () => n;
export const seatMe = () => me;
export const frameDepth = () => depthNow;

/** Robber on `hex`, then a card from `victim` (or -1): my expected value (sim.js robberTo, averaged as index.js does). */
export function robberValue(hex, victim, asIfEnded) {
  push();
  setRobber(hex);
  let v;
  let total = 0;
  if (victim >= 0) { const o = fp + GN + victim * SS + S_H; for (let i = 0; i < NR; i++) total += F[o + i] > 0 ? F[o + i] : 0; }
  if (victim < 0 || total <= 0) v = 0 + 1 * value(asIfEnded);
  else {
    v = 0;
    for (let r = 0; r < NR; r++) {
      const k = F[fp + GN + victim * SS + S_H + r];
      if (k <= 0) continue;
      push();
      stealCard(me, victim, r);
      v += (k / total) * value(asIfEnded);
      pop();
    }
  }
  pop();
  return v;
}

// ---------------------------------------------------------------- my moves this turn (index.js moves)
const MV = new Int32Array(MAXD * 3 * 256);
let mvTop = 0;
const M_ROAD = 0, M_SETT = 1, M_CITY = 2, M_DEV = 3, M_BANK = 4;
export const MOVE = { ROAD: M_ROAD, SETT: M_SETT, CITY: M_CITY, DEV: M_DEV, BANK: M_BANK };

function myRates() {
  const o = fp + GN + me * SS;
  if (!(F[o + S_VALID] & 1)) computeProd(me, o);
  const mask = F[o + S_PMASK];
  for (let r = 0; r < NR; r++) {
    const now = mask & (1 << r) ? 2 : mask & 32 ? 3 : 4;
    ratesNow[r] = hasRates0 ? Math.min(rates0[r], now < hr0[r] ? now : 99) : now;
  }
}
const canPay = (h, at) => F[h] >= COST[at] && F[h + 1] >= COST[at + 1] && F[h + 2] >= COST[at + 2] && F[h + 3] >= COST[at + 3] && F[h + 4] >= COST[at + 4];
function anchor(v) {
  const b = bOwner[v];
  if (b !== -1) return b === me;
  const a = v * 3;
  for (let j = 0; j < 3; j++) { const f = vEdge[a + j]; if (f >= 0 && rOwner[f] === me) return true; }
  return false;
}
/** My builds, an action-card purchase and bank trades, in index.js order, onto the move stack. Returns how many. */
function genMoves() {
  const o = fp + GN + me * SS, h = o + S_H, start = mvTop;
  if (F[o + S_PC] > 0 && canPay(h, C_CITY)) {
    for (let v = 0; v < nV; v++) if (bOwner[v] === me && bKind[v] === 1) { MV[mvTop] = M_CITY; MV[mvTop + 1] = v; mvTop += 3; }
  }
  if (F[o + S_PS] > 0 && canPay(h, C_SETT)) {
    for (let v = 0; v < nV; v++) {
      if (!buildable(v)) continue;
      const a = v * 3;
      for (let j = 0; j < 3; j++) { const f = vEdge[a + j]; if (f >= 0 && rOwner[f] === me) { MV[mvTop] = M_SETT; MV[mvTop + 1] = v; mvTop += 3; break; } }
    }
  }
  if (F[o + S_PR] > 0 && !noRoads && canPay(h, C_ROAD)) {
    for (let e = 0; e < nE; e++) {
      if (rOwner[e] !== -1 || !eLand[e]) continue;
      if (anchor(eA[e]) || anchor(eB[e])) { MV[mvTop] = M_ROAD; MV[mvTop + 1] = e; mvTop += 3; }
    }
  }
  if (devEnabled && F[fp + G_DECK] > 0 && canPay(h, C_DEV)) { MV[mvTop] = M_DEV; mvTop += 3; }
  if (!noBank) {
    myRates();
    for (let g = 0; g < NR; g++) {
      const k = ratesNow[g];
      if (!k || F[h + g] < k) continue;
      for (let r = 0; r < NR; r++) if (r !== g && F[fp + G_BANK + r] > 0) { MV[mvTop] = M_BANK; MV[mvTop + 1] = g * 8 + r; MV[mvTop + 2] = k; mvTop += 3; }
    }
  }
  return (mvTop - start) / 3;
}

/** My legal roads from the current frame (rules.js legalRoads outside setup) into out; returns how many. */
export function legalRoads(out) {
  let k = 0;
  if (!(F[fp + GN + me * SS + S_PR] > 0)) return 0;
  for (let e = 0; e < nE; e++) {
    if (rOwner[e] !== -1 || !eLand[e]) continue;
    if (anchor(eA[e]) || anchor(eB[e])) out[k++] = e;
  }
  return k;
}

// ---------------------------------------------------------------- remembered positions (transposition table)
// Within one loaded position, a position reached in the turn search is fixed
// by: who has which piece where (hashed), my hand, the bank, the action cards
// bought in the line (victory point or not) and who holds the longest road.
// Everything else follows from those. The remaining depth is part of the key:
// a stored value is the exact value of that depth-limited search.
const TT_BITS = 18, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const ttA = new Int32Array(TT_SIZE), ttB = new Int32Array(TT_SIZE), ttH = new Int32Array(TT_SIZE), ttK = new Int32Array(TT_SIZE), ttM = new Int32Array(TT_SIZE), ttGen = new Int32Array(TT_SIZE);
const ttV = new Float64Array(TT_SIZE);
let ttNow = 1, ttCount = 0, ttOn = 1;
export let ttHits = 0, nodes = 0;
let nodeLimit = Infinity, aborted = 0, deadline = Infinity;
let kA = 0, kB = 0, kH = 0, kK = 0, kM = 0;

export function setTT(on) { ttOn = on ? 1 : 0; }

/** Sets the key of the current frame; false if it does not fit (hands or bank piles over 63, part cards). */
function ttKey(depth) {
  const h = fp + GN + me * SS + S_H;
  kH = 0; kK = 0;
  for (let i = 0; i < NR; i++) {
    const c = F[h + i], b = F[fp + G_BANK + i];
    if (!(c >= 0 && c <= 63 && c === Math.floor(c) && b >= 0 && b <= 63 && b === Math.floor(b))) return false;
    kH |= c << (6 * i); kK |= b << (6 * i);
  }
  const nv = F[fp + G_NVPB], no = F[fp + G_NOTHB];
  if (nv > 7 || no > 31 || depth > 255) return false;
  kA = F[fp + G_HLO] | 0; kB = F[fp + G_HHI] | 0;
  kM = nv | (no << 3) | ((F[fp + G_LR] + 1) << 8) | (depth << 12);
  return true;
}
function ttSlot() {
  let x = kA ^ Math.imul(kH, 0x9E3779B1) ^ Math.imul(kK, 0x85EBCA77) ^ Math.imul(kM, 0xC2B2AE3D) ^ Math.imul(kB, 0x27D4EB2F);
  x ^= x >>> 15; x = Math.imul(x, 0x2C1B3C6D); x ^= x >>> 12;
  return x & TT_MASK;
}

// ---------------------------------------------------------------- turn search (index.js search)
function applyMove(i) {
  const t = MV[i], a = MV[i + 1];
  if (t === M_BANK) bankTrade(me, a >> 3, MV[i + 2], a & 7);
  else build(me, t, a, false);
}

/** Best value I can reach this turn with up to `depth` more of my moves. */
export function search(depth) {
  nodes++;
  if (nodes >= nodeLimit || ((nodes & 127) === 0 && deadline !== Infinity && Date.now() > deadline)) aborted = 1;
  let a = 0, b = 0, h = 0, k = 0, m = 0, keyed = false;
  if (ttOn && ttKey(depth)) {
    keyed = true; a = kA; b = kB; h = kH; k = kK; m = kM;
    let s = ttSlot();
    for (let i = 0; i < 8; i++, s = (s + 1) & TT_MASK) {
      if (ttGen[s] !== ttNow) break;
      if (ttA[s] === a && ttB[s] === b && ttH[s] === h && ttK[s] === k && ttM[s] === m) { ttHits++; return ttV[s]; }
    }
  }
  let best = value(true);
  if (depth > 0 && best < 1 && !aborted) {
    const start = mvTop;
    const cnt = genMoves();
    for (let i = 0; i < cnt; i++) {
      const at = start + i * 3;
      let v;
      if (MV[at] === M_DEV) {
        const pv = pVpCard();
        push(); buyDev(true); v = 0 + pv * search(depth - 1); pop();
        push(); buyDev(false); v += (1 - pv) * search(depth - 1); pop();
      } else {
        push(); applyMove(at); v = 0 + 1 * search(depth - 1); pop();
      }
      if (v > best) best = v;
    }
    mvTop = start;
  }
  // A search cut short by the clock is not the value of this depth: do not remember it.
  if (keyed && !aborted && ttCount < TT_SIZE * 0.7) {
    kA = a; kB = b; kH = h; kK = k; kM = m;
    let s = ttSlot();
    for (let i = 0; i < 8; i++, s = (s + 1) & TT_MASK) {
      if (ttGen[s] === ttNow) continue;
      ttA[s] = a; ttB[s] = b; ttH[s] = h; ttK[s] = k; ttM[s] = m; ttV[s] = best; ttGen[s] = ttNow; ttCount++;
      break;
    }
  }
  return best;
}

/** Limits for the searches that follow: stop at a wall-clock time and/or after so many more nodes. */
export function setLimits(deadlineAt = Infinity, nodeMax = Infinity) { deadline = deadlineAt; nodeLimit = nodeMax === Infinity ? Infinity : nodes + nodeMax; aborted = 0; }
export const wasAborted = () => aborted === 1;
export function resetCounters() { nodes = 0; evals = 0; seatEvals = 0; ttHits = 0; }
export const counters = () => ({ nodes, evals, seatEvals, ttHits, ttCount });

// ---------------------------------------------------------------- root helpers
/** Value right after one of my moves, action cards averaged over what they may be (index.js myTurn, first pass). */
export function moveValue(type, a, k, r) {
  let v;
  if (type === M_DEV) {
    const pv = pVpCard();
    push(); buyDev(true); v = 0 + pv * value(true); pop();
    push(); buyDev(false); v += (1 - pv) * value(true); pop();
  } else {
    push();
    if (type === M_BANK) bankTrade(me, a, k, r); else build(me, type, a, false);
    v = 0 + 1 * value(true);
    pop();
  }
  return v;
}
/** Value of one of my moves searched `depth` more moves deep. */
export function moveSearch(type, a, k, r, depth) {
  let v;
  if (type === M_DEV) {
    const pv = pVpCard();
    push(); buyDev(true); v = 0 + pv * search(depth); pop();
    push(); buyDev(false); v += (1 - pv) * search(depth); pop();
  } else {
    push();
    if (type === M_BANK) bankTrade(me, a, k, r); else build(me, type, a, false);
    v = 0 + 1 * search(depth);
    pop();
  }
  return v;
}
/** Number of moves I have from the current frame (for reports). */
export function countMoves() { const s = mvTop; const c = genMoves(); mvTop = s; return c; }

// ---------------------------------------------------------------- for the C port's benchmark (catanai/research/wasm)
/** Everything the kernel holds for the loaded position, as copies, in the order kernel.c's k_ptr() numbers them. */
export function dumpState() {
  const f0 = F.slice(0, fLen);
  for (let q = 0; q < n; q++) f0[GN + q * SS + S_VALID] = 0; // nothing precomputed
  f0[G_LCUR] = -1;
  return [vAdj.slice(0, nV * 3), vEdge.slice(0, nV * 3), eA.slice(0, nE), eB.slice(0, nE), eLand.slice(0, nE), vLand.slice(0, nV), vHarbor.slice(0, nV), nodeValue.slice(0, nV),
    vpStart.slice(0, nV + 1), vpHex.slice(), vpRes.slice(), vpProb.slice(), zLo.slice(), zHi.slice(), bOwner.slice(0, nV), bKind.slice(0, nV), rOwner.slice(0, nE), f0,
    COST.slice(), rates0.slice(), hr0.slice(), hidden.slice(), skillOff.slice(), termIdx.slice(0, nTerms), termW.slice(0, nTerms),
    Float64Array.from([nV, nE, n, me, current, vpTarget, vpSc, devEnabled, noRoads, noBank, hasRates0, hasSkill, nTerms, discardCost, zRoad, ...P7])];
}
/** Load a dumpState() result back as the current position. */
export function restoreState(d) {
  const sc = d[25];
  nV = sc[0]; nE = sc[1]; n = sc[2]; me = sc[3]; current = sc[4]; vpTarget = sc[5]; vpSc = sc[6]; devEnabled = sc[7]; noRoads = sc[8]; noBank = sc[9];
  hasRates0 = sc[10]; hasSkill = sc[11]; nTerms = sc[12]; discardCost = sc[13]; zRoad = sc[14];
  [vAdj, vEdge, eA, eB, eLand, vLand, vHarbor, nodeValue, vpStart, vpHex, vpRes, vpProb, zLo, zHi] = d;
  B = null; lastBuildings = null; f0Robber = -2; termsRef = null; vBlk.fill(0);
  if (bOwner.length < nV) { bOwner = new Int8Array(nV); bKind = new Uint8Array(nV); seen = new Int32Array(nV); qA = new Int16Array(nV); qB = new Int16Array(nV); qZ = new Int16Array(nV); }
  if (rOwner.length < nE) { rOwner = new Int8Array(nE); usedE = new Uint8Array(nE); mineE = new Int16Array(nE); }
  bOwner.set(d[14]); bKind.set(d[15]); rOwner.set(d[16]);
  F.set(d[17]); COST.set(d[18]); rates0.set(d[19]); hr0.set(d[20]); hidden.set(d[21]); skillOff.set(d[22]);
  if (termIdx.length < nTerms) { termIdx = new Int32Array(nTerms); termW = new Float64Array(nTerms); }
  termIdx.set(d[23]); termW.set(d[24]);
  fp = 0; depthNow = 0; undoTop = 0; undoMark[0] = 0; mvTop = 0; fLen = GN + n * SS;
  ttNow++; ttCount = 0; aborted = 0; deadline = Infinity; nodeLimit = Infinity;
}
