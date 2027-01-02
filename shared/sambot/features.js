// SamBot's position features, computed from a player's view (no hidden info).
// A faithful port of catanai/src/sam_features.py, so the weights trained in the
// bot lab apply here. Resource names map wood/brick/wool/grain/stone to the
// model's wood/brick/sheep/wheat/ore.
//
// features(w, me, { current, hidden, hands }) -> [{name: value}] per seat
//   w:       a view (or a hypothetical copy of one, see sim.js)
//   current: seat whose turn it is for the turn-order features
//   hidden:  {seat: expected hidden VP} for opponents
//   hands:   {seat: expected hand} for opponents (their cards are not visible)
// me = -1 scores every seat from `hidden` and `hands` (the bot lab's data
// generator passes true values there).

import { RES, TERRAIN_RES, pips } from '../constants.js';

export const BASE_NAMES = ['vp', 'prod_wood', 'prod_brick', 'prod_sheep', 'prod_wheat', 'prod_ore', 'prod_div', 'robbed', 'port3', 'port2_prod', 'hand_n', 'hand_over7', 'can_city', 'can_settle', 'can_dev', 'can_road', 'hand_wood', 'hand_brick', 'hand_sheep', 'hand_wheat', 'hand_ore', 'n_cities', 'settle_left0', 'bnodes', 'bnode_best', 'reach1_best', 'reach2_best', 'reach_n', 'road_len', 'road_gap', 'knights', 'army_gap', 'devs_hidden', 'turn_rel1', 'turn_rel2', 'turn_rel3', 'prod_x_vp', 'tprod_wood', 'tprod_brick', 'tprod_sheep', 'tprod_wheat', 'tprod_ore', 'miss_city', 'miss_settle', 'miss_dev', 'tprod_x_vp'];
export const MODEL_RES = { wood: 'wood', brick: 'brick', wool: 'sheep', grain: 'wheat', stone: 'ore' };
const prob = (n) => (n ? pips(n) / 36 : 0);
const probDice = prob;
const resOf = (h) => (h && h.number ? TERRAIN_RES[h.terrain] || null : null);
const isGold = (h) => !!(h && h.number && h.terrain === 'gold'); // Seafaring: any resource you choose
const LANDLESS = new Set(['sea', 'fog']);

/** VP features are on the base game's 10-point scale: other targets (14 on the islands map, 13 with knights...) are scaled to it. */
export const vpScale = (w) => 10 / ((w && w.vpTarget) || 10);
const seaOn = (w) => !!(w.config && w.config.modules && w.config.modules.seafarers);

// ---------------------------------------------------------------- static board info (cached per board)
const boards = new WeakMap();
export function boardInfo(board) {
  let b = boards.get(board);
  if (b) return b;
  const nodeValue = [];
  const land = [];
  const edgeOf = new Map();
  for (const vx of board.vertices) {
    let val = 0;
    let isLand = false;
    for (const hid of vx.hexes) {
      const h = board.hexes[hid];
      if (h && !LANDLESS.has(h.terrain)) isLand = true;
      const r = resOf(h);
      if (r || isGold(h)) val += prob(h.number);
      else if (h && (h.fishing || h.terrain === 'lake')) val += fishProb({}, h) * FISH_CARD;
    }
    nodeValue[vx.id] = val;
    land[vx.id] = isLand;
  }
  // Edge between two vertices: each vertex's (neighbour, edge) pairs, searched linearly (3 at most).
  const nbs = board.vertices.map(() => []);
  for (const e of board.edges) {
    const [a, c] = e.v;
    edgeOf.set(a < c ? `${a}-${c}` : `${c}-${a}`, e.id);
    nbs[a].push(c, e.id); nbs[c].push(a, e.id);
  }
  const edge = (a, c) => { const l = nbs[a]; if (l) for (let k = 0; k < l.length; k += 2) if (l[k] === c) return l[k + 1]; return undefined; };
  b = { nodeValue, land, edgeOf, edge };
  boards.set(board, b);
  return b;
}

/** Seafaring: island id of each vertex (connected land as far as the board shows), or -1. */
export function islandsOf(board) {
  const b = boardInfo(board);
  if (b.island) return b.island;
  const hexIsl = new Map();
  const land = (h) => h && !LANDLESS.has(h.terrain);
  const byKey = new Map(board.hexes.map((h) => [`${h.q},${h.r}`, h]));
  const NB = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
  let n = 0;
  for (const h of board.hexes) {
    if (!land(h) || hexIsl.has(h.id)) continue;
    const stack = [h];
    hexIsl.set(h.id, n);
    while (stack.length) {
      const c = stack.pop();
      for (const [dq, dr] of NB) {
        const x = byKey.get(`${c.q + dq},${c.r + dr}`);
        if (land(x) && !hexIsl.has(x.id)) { hexIsl.set(x.id, n); stack.push(x); }
      }
    }
    n++;
  }
  b.island = board.vertices.map((vx) => { for (const hid of vx.hexes) if (hexIsl.has(hid)) return hexIsl.get(hid); return -1; });
  return b.island;
}

const COM_TERRAIN = { forest: 1, pasture: 1, mountains: 1 };
/** What stands on the board by seat: { b: vertices, r: road edges, s: ship edges }, each in the order of the position's object. One pass instead of one a seat. */
function piecesBySeat(w) {
  const at = w.players.map(() => ({ b: [], r: [], s: [] }));
  for (const k in w.buildings) { const o = at[w.buildings[k].p]; if (o) o.b.push(+k); }
  for (const e in w.roads) { const o = at[w.roads[e]]; if (o) o.r.push(+e); }
  if (w.ships && seaOn(w)) for (const e in w.ships) { const o = at[w.ships[e].p]; if (o) o.s.push(+e); }
  return at;
}

/** Production of seat i: robber-aware and total, per Tradefolk resource. own: piecesBySeat(w)[i]. */
export function production(w, i, own = piecesBySeat(w)[i]) {
  const prod = {};
  const tprod = {};
  let robbed = 0, comG = 0, comR = 0;
  const prob = w.diceP ? (n) => w.diceP[n] || 0 : probDice; // event deck: the odds of the rolls ahead (dice.js)
  for (const k of own.b) {
    const bd = w.buildings[k];
    const mult = bd.kind === 'city' ? 2 : 1;
    for (const hid of w.board.vertices[k].hexes) {
      const h = w.board.hexes[hid];
      const r = resOf(h);
      if (!r || !MODEL_RES[r]) continue;
      // Knights (lab, modown.js): a city there yields 1 resource + 1 commodity, the commodity worth w.comCity of a wild card.
      const com = w.comCity != null && mult === 2 && COM_TERRAIN[h.terrain];
      if (com) { const q = prob(h.number) * w.comCity; if (hid === w.robber) comR += q; else comG += q; }
      const p = prob(h.number) * (com ? 1 : mult);
      tprod[r] = (tprod[r] || 0) + p;
      if (hid === w.robber) robbed += p;
      else prod[r] = (prod[r] || 0) + p;
    }
  }
  if (comG + comR > 0) spreadWild(prod, tprod, comG, comR);
  if (seaOn(w)) addGold(w, own, prod, tprod);
  if (fishOn(w)) addFish(w, own, prod, tprod);
  return { prod, tprod, robbed };
}

// Fishermen scenario: fishing grounds (sea, numbered) and the lake (2, 3, 11, 12) pay fish tokens,
// about 1.9 fish each; 4 fish buy a resource, 7 an action card, so a token is worth about half a card.
const fishOn = (w) => !!(w.config && w.config.modules && w.config.modules.fishing);
const FISH_CARD = 0.45;
const LAKE_P = (1 + 2 + 2 + 1) / 36;
export function fishProb(w, h) {
  if (!h) return 0;
  if (h.fishing && h.number) return w.diceP ? w.diceP[h.number] || 0 : pips(h.number) / 36;
  if (h.terrain === 'lake') return LAKE_P;
  return 0;
}
function addFish(w, own, prod, tprod) {
  let g = 0, gr = 0;
  for (const k of own.b) {
    const bd = w.buildings[k];
    for (const hid of w.board.vertices[k].hexes) {
      const p = fishProb(w, w.board.hexes[hid]) * (bd.kind === 'settlement' ? 1 : 2) * FISH_CARD;
      if (!p) continue;
      if (hid === w.robber) gr += p; else g += p;
    }
  }
  spreadWild(prod, tprod, g, gr);
}

/** Gold tiles pay a resource of the player's choice: credit it where they produce least. */
function addGold(w, own, prod, tprod) {
  let g = 0, gr = 0;
  for (const k of own.b) {
    const bd = w.buildings[k];
    for (const hid of w.board.vertices[k].hexes) {
      const h = w.board.hexes[hid];
      if (!isGold(h)) continue;
      const p = (w.diceP ? w.diceP[h.number] || 0 : prob(h.number)) * (bd.kind === 'city' ? 2 : 1);
      if (hid === w.robber) gr += p; else g += p;
    }
  }
  spreadWild(prod, tprod, g, gr);
}

/** Production of "any resource" (gold, fish): credit it where the player produces least. */
function spreadWild(prod, tprod, g, gr) {
  if (g + gr <= 0) return;
  const need = RES.map((r) => 1 / (0.03 + (tprod[r] || 0)));
  const z = need.reduce((a, b) => a + b, 0);
  RES.forEach((r, k) => {
    tprod[r] = (tprod[r] || 0) + ((g + gr) * need[k]) / z;
    prod[r] = (prod[r] || 0) + (g * need[k]) / z;
  });
}

function occupiedBy(w, x) {
  const b = w.buildings[x];
  return b ? b.p : -1;
}

function buildable(w, info, x) {
  if (!info.land[x] || w.buildings[x]) return false;
  if (w.vblocked && w.vblocked[x]) return false;
  for (const a of w.board.vertices[x].adj) if (w.buildings[a]) return false;
  return true;
}

/** Settlement spots reachable with 0, 1 and 2 more roads (sam_features.expansion). */
export function expansion(w, i, info = boardInfo(w.board), own = piecesBySeat(w)[i]) {
  // "Seen" vertices are marked with this call's stamp (no Set per call).
  const V = w.board.vertices, nV = V.length;
  if (!info.mark || info.mark.length < nV || info.tick > 2e9) { info.mark = new Int32Array(nV); info.tick = 0; }
  const mark = info.mark, tick = ++info.tick;
  const zero = [];
  const add = (x) => { if (mark[x] !== tick) { mark[x] = tick; zero.push(x); } };
  for (const e of own.r) { const v = w.board.edges[e].v; add(v[0]); add(v[1]); }
  for (const x of own.b) add(x);
  const sea = seaOn(w) && w.ships;
  if (sea) for (const e of own.s) { const v = w.board.edges[e].v; add(v[0]); add(v[1]); }
  const best = [0, 0, 0];
  let nNow = 0;
  let nReach = 0;
  let layer = [];
  for (const x of zero) {
    if (buildable(w, info, x)) {
      nNow++; nReach++;
      if (info.nodeValue[x] > best[0]) best[0] = info.nodeValue[x];
    }
    const o = occupiedBy(w, x);
    if (o === -1 || o === i) layer.push(x);
  }
  for (let level = 1; level <= 2; level++) {
    const nxt = [];
    for (const x of layer) {
      for (const nb of V[x].adj) {
        if (mark[nb] === tick) continue;
        const e = info.edge(x, nb);
        if (e === undefined) continue;
        const owner = w.roads[e];
        if (sea) { if (!passable(w, e, i)) continue; } // Seafaring: ships cross water
        else if ((owner !== undefined && owner !== i) || !info.land[nb]) continue;
        else if ((w.ph & 32) && owner === undefined && w.eblocked && w.eblocked[e]) continue; // lab (forecast.js PH_BLOCK): edges no road may take
        mark[nb] = tick;
        const o = occupiedBy(w, nb);
        if (o !== -1 && o !== i) continue;
        nxt.push(nb);
        if (buildable(w, info, nb)) {
          nReach++;
          if (info.nodeValue[nb] > best[level]) best[level] = info.nodeValue[nb];
        }
      }
    }
    layer = nxt;
  }
  return { nNow, best0: best[0], best1: best[1], best2: best[2], nReach };
}

/** The production of seat i's best settlement (what a city there adds). */
export function bestUpgrade(w, i) {
  const V = w.board.vertices, H = w.board.hexes;
  let best = 0;
  for (const k in w.buildings) {
    if (w.buildings[k].p !== i || w.buildings[k].kind !== 'settlement') continue;
    let y = 0;
    for (const h of V[k].hexes) { const r = resOf(H[h]); if (r && MODEL_RES[r]) y += w.diceP ? w.diceP[H[h].number] || 0 : probDice(H[h].number); }
    if (y > best) best = y;
  }
  return best;
}

/** Open settlement spots at the end of seat i's roads where another seat's road ends too. */
export function sharedSpots(w, i, info = boardInfo(w.board)) {
  const ends = new Set(), theirs = new Set();
  for (const e in w.roads) for (const x of w.board.edges[e].v) (w.roads[e] === i ? ends : theirs).add(x);
  let k = 0;
  for (const x of ends) if (theirs.has(x) && buildable(w, info, x)) k++;
  return k;
}

/** Can seat i extend over edge e (own piece there, or free for a road on land or a ship on water)? */
function passable(w, e, i) {
  const r = w.roads[e];
  if (r !== undefined) return r === i;
  const sh = w.ships[e];
  if (sh) return sh.p === i;
  if (w.eblocked && w.eblocked[e]) return false;
  const hs = w.board.edges[e].hexes;
  if (hs.some((h) => !LANDLESS.has(w.board.hexes[h].terrain))) return true;
  return !(w.pirate != null && hs.includes(w.pirate));
}

function harborsOf(w, own) {
  const out = new Set();
  for (const k of own.b) {
    const hb = w.board.vertices[k].harbor;
    if (hb != null && w.board.harbors[hb]) out.add(w.board.harbors[hb].type);
  }
  return out;
}

const P7 = [1, 2, 3, 4, 5].map((k) => 1 - (5 / 6) ** k);

// Each seat's piece-dependent features (production, harbors, expansion, cities) depend only on the
// pieces, robber, pirate and blocked spots. A position carries a token, w.pk, that every change to
// those replaces (index.js prepare, sim.js build / moveShip / robberTo, modsim.js, modplay.js);
// positions that share a token share these numbers. No token, no caching.
const pieceCache = new WeakMap();
let cacheOn = true;
/** Lab: turn the per-position cache off (to check it changes nothing). */
export function setPieceCache(on) { cacheOn = !!on; }

// A token may name the position it came from and the change: { parent, kind, q } (sim.js). Then a seat's
// numbers the change can't touch are taken from the parent's entry, when it has one:
//   road, ship, pirate, bridge: production, harbors and cities stay; expansion is redone (it can block paths);
//   settlement or city by q: everyone else's production, harbors and cities stay; a city changes no expansion;
//   robber: expansion and harbors stay; production is redone.
function seatPieces(w, i, info, tok, own) {
  const prev = tok && tok.parent ? (pieceCache.get(tok.parent) || [])[i] : undefined;
  const k = prev && tok.kind;
  const keepProd = !!k && (k === 'road' || k === 'ship' || k === 'pirate' || ((k === 'settlement' || k === 'city') && tok.q !== i));
  const keepEx = !!k && (k === 'robber' || k === 'city');
  let prod, tprod, robbed, prodTotal, tprodTotal, ports, cities;
  if (keepProd) ({ prod, tprod, robbed, prodTotal, tprodTotal, ports, cities } = prev);
  else {
    ({ prod, tprod, robbed } = production(w, i, own));
    prodTotal = RES.reduce((t, r) => t + (prod[r] || 0), 0);
    tprodTotal = RES.reduce((t, r) => t + (tprod[r] || 0), 0);
    if (k === 'robber') ({ ports, cities } = prev);
    else {
      ports = harborsOf(w, own);
      cities = 0;
      for (const b of own.b) if (w.buildings[b].kind === 'city') cities++;
    }
  }
  const port2 = keepProd ? prev.port2 : [...ports].reduce((t, r) => t + (r !== 'any' ? prod[r] || 0 : 0), 0);
  const ex = keepEx ? prev.ex : expansion(w, i, info, own);
  return { prod, tprod, robbed, prodTotal, tprodTotal, ports, port3: ports.has('any') ? 1 : 0, port2, ex, cities };
}

export const ROW = BASE_NAMES.length + 1; // numbers per seat in featureRows: BASE_NAMES and discard_exp
export const ROW_AT = Object.fromEntries([...BASE_NAMES, 'discard_exp'].map((nm, i) => [nm, i]));

/** Feature maps for every seat, from `me`'s point of view. */
export function features(w, me, opts) {
  const rows = featureRows(w, me, opts);
  return w.players.map((_, i) => { const f = {}; for (const k in ROW_AT) f[k] = rows[i * ROW + ROW_AT[k]]; return f; });
}

/** The same as one array, seat after seat, into `out` when it is given (this runs for every position the plain search looks at). */
export function featureRows(w, me, { current = w.current, hidden = {}, hands = {} } = {}, out = null) {
  const n = w.players.length;
  if (!out) out = new Float64Array(n * ROW);
  const info = boardInfo(w.board);
  const sc = vpScale(w);
  let pc = null;
  if (cacheOn && w.pk) { pc = pieceCache.get(w.pk); if (!pc) { pc = []; pieceCache.set(w.pk, pc); } }
  const adj = w.vpAdj ? w.vpAdj(w) : null; // module points the board doesn't show yet, in expectation (modown.js)
  // Lab (forecast.js PH_DEV, PH_ROAD): no card terms where the game has no action cards, no road terms where it has no awards.
  const noDev = (w.ph & 4) && !w.devEnabled, noRoad = (w.ph & 8) && w.noAwards;
  // Lab (ph0): module gold buys a card for 2, twice a turn (rivers, explorers, wagons, raids): up to 2 wild cards in can_* / miss_*.
  const gold = w.ph & 1 ? (w.rv ? w.rv.gold : w.ex ? w.ex.gold : w.goldPub) : null;
  const cityOre = (w.ph & 16) && w.config && w.config.modules && w.config.modules.explorers ? 2 : 3; // lab (forecast.js PH_EXH): explorers' harbor settlement, 2 grain + 2 ore
  let own = null;
  for (let i = 0, o = 0; i < n; i++) {
    const pl = w.players[i];
    const vp = sc * ((i === me ? (w.vpTotal ?? pl.vp ?? 0) : (pl.vp || 0) + (hidden[i] || 0)) + (adj ? adj[i] : 0));
    let sp = pc && pc[i];
    if (!sp) { own ??= piecesBySeat(w); sp = seatPieces(w, i, info, pc ? w.pk : null, own[i]); if (pc) pc[i] = sp; }
    const { prod, tprod, prodTotal, tprodTotal, ex } = sp;
    const h = i === me ? w.hand || {} : hands[i] || {};
    const wood = h.wood || 0, brick = h.brick || 0, wool = h.wool || 0, grain = h.grain || 0, stone = h.stone || 0;
    const wild = gold ? Math.min(2, Math.floor((gold[i] || 0) / 2)) : 0;
    const missCity = 0 + Math.max(0, 2 - grain) + Math.max(0, cityOre - stone);
    const missSettle = 0 + Math.max(0, 1 - wood) + Math.max(0, 1 - brick) + Math.max(0, 1 - wool) + Math.max(0, 1 - grain);
    const missDev = 0 + Math.max(0, 1 - wool) + Math.max(0, 1 - grain) + Math.max(0, 1 - stone);
    const missRoad = 0 + Math.max(0, 1 - wood) + Math.max(0, 1 - brick);
    // Every card in hand counts toward a 7 (module cards too, e.g. commodities); my own limit may be raised (city walls).
    let handN = 0;
    if (i === me) { for (const r in h) { const k = h[r]; if (k > 0) handN += k; } } else handN = pl.handCount || 0;
    const limit = i === me && w.handLimit > 0 ? w.handLimit : 7;
    const road = pl.roadLen || 0, army = pl.soldiers || 0;
    let othersRoad = 0;
    let othersArmy = 0;
    for (let j = 0; j < n; j++) if (j !== i) { othersRoad = Math.max(othersRoad, w.players[j].roadLen || 0); othersArmy = Math.max(othersArmy, w.players[j].soldiers || 0); }
    const rel = (i - current + n) % n;
    // Lab (relFix, next.js ROOT_RELFIX): 5-8 players. Bit 1: rolls before my next turn capped at 5 (as forecast.js), not 1 for seats 4+ on; bit 2: turn_rel3 for every seat 3+ on.
    const k7 = 1 + (w.relFix & 1 ? Math.min(rel, 4) : rel === 1 ? 1 : rel === 2 ? 2 : rel === 3 ? 3 : 0);
    const p0 = prod.wood || 0, p1 = prod.brick || 0, p2 = prod.wool || 0, p3 = prod.grain || 0, p4 = prod.stone || 0;
    // In the order of BASE_NAMES.
    out[o++] = vp;
    out[o++] = p0; out[o++] = p1; out[o++] = p2; out[o++] = p3; out[o++] = p4; // prod_*
    out[o++] = (p0 > 0 ? 1 : 0) + (p1 > 0 ? 1 : 0) + (p2 > 0 ? 1 : 0) + (p3 > 0 ? 1 : 0) + (p4 > 0 ? 1 : 0); // prod_div
    out[o++] = sp.robbed; out[o++] = sp.port3; out[o++] = sp.port2;
    out[o++] = handN; out[o++] = Math.max(0, handN - limit); // hand_n, hand_over7
    out[o++] = (wild ? missCity <= wild : grain >= 2 && stone >= cityOre) ? 1 : 0; // can_*
    out[o++] = (wild ? missSettle <= wild : wood >= 1 && brick >= 1 && wool >= 1 && grain >= 1) ? 1 : 0;
    out[o++] = !noDev && (wild ? missDev <= wild : wool >= 1 && grain >= 1 && stone >= 1) ? 1 : 0;
    out[o++] = (wild ? missRoad <= wild : wood >= 1 && brick >= 1) ? 1 : 0;
    out[o++] = Math.min(wood, 4); out[o++] = Math.min(brick, 4); out[o++] = Math.min(wool, 4); out[o++] = Math.min(grain, 4); out[o++] = Math.min(stone, 4); // hand_*
    out[o++] = sp.cities;
    out[o++] = pl.piecesLeft && pl.piecesLeft.settlement === 0 ? 1 : 0; // settle_left0
    out[o++] = Math.min(ex.nNow, 4); out[o++] = ex.best0; out[o++] = ex.best1; out[o++] = ex.best2; out[o++] = Math.min(ex.nReach, 10); // bnodes, bnode_best, reach*
    out[o++] = noRoad ? 0 : road; out[o++] = noRoad ? 0 : Math.max(-5, Math.min(5, road - othersRoad));
    out[o++] = army; out[o++] = Math.max(-3, Math.min(3, army - othersArmy));
    out[o++] = i === me ? (w.dev ? w.dev.length : pl.devCount || 0) : pl.devCount || 0; // devs_hidden
    out[o++] = rel === 1 ? 1 : 0; out[o++] = rel === 2 ? 1 : 0; out[o++] = rel === 3 || (rel > 3 && (w.relFix & 2)) ? 1 : 0; // turn_rel*
    out[o++] = prodTotal * vp;
    out[o++] = tprod.wood || 0; out[o++] = tprod.brick || 0; out[o++] = tprod.wool || 0; out[o++] = tprod.grain || 0; out[o++] = tprod.stone || 0; // tprod_*
    out[o++] = Math.max(0, missCity - wild); out[o++] = Math.max(0, missSettle - wild); out[o++] = noDev ? 0 : Math.max(0, missDev - wild); // miss_*
    out[o++] = tprodTotal * vp;
    out[o++] = handN > limit ? Math.floor(handN / 2) * P7[k7 - 1] : 0; // discard_exp
  }
  return out;
}
