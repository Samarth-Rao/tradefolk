// Hard bot. Scores every candidate move by the position it leads to and plays the best one.
// The scoring follows the value-function approach of the open-source Catanatron project
// (production, room to expand, VP, hand quality), rewritten from scratch for this engine's views.
// It only reads what the player could see. Module-specific choices fall back to the normal bot.
import { RES, TERRAIN_RES, pips, LONGEST_ROAD_MIN, LARGEST_ARMY_MIN } from './constants.js';
import * as R from './rules.js';

const W = { vp: 1000, prod: 3000, variety: 330, reach0: 700, reach1: 450, nodes: 40, road: 12, roadRace: 45, card: 8, harbor2: 1500, harbor3: 120, fog: 300 };
const CLOSE = [0.5, 0.3, 0.16, 0.08, 0.035]; // worth of holding a build's cards, by cards still missing
const RW = { wood: 1, brick: 1, wool: 0.85, grain: 1.05, stone: 1, gold: 1.15 };

const sum = (o) => Object.values(o || {}).reduce((t, x) => t + (x || 0), 0);
const add = (a, b) => { const o = { ...a }; for (const k in b) o[k] = (o[k] || 0) + b[k]; return o; };
const sub = (a, b) => { const o = { ...a }; for (const k in b) o[k] = (o[k] || 0) - b[k]; return o; };
const afford = (h, c) => { for (const k in c) if (!((h[k] || 0) >= c[k])) return false; return true; };
const missing = (h, c) => { let t = 0; for (const k in c) t += Math.max(0, c[k] - (h[k] || 0)); return t; };
const landHexOf = (w, ids) => ids.some((h) => R.isLandHex(w.board.hexes[h]));
const hexKind = (h) => (!h || !h.number || !R.isLandHex(h) ? null : TERRAIN_RES[h.terrain] || (h.terrain === 'gold' ? 'gold' : null));

// ---------------------------------------------------------------- per-decision context
function context(v, p) {
  const n = v.players.length;
  const tot = {}; // board-wide pips per resource -> scarcity
  for (const h of v.board.hexes) { const r = hexKind(h); if (r && r !== 'gold') tot[r] = (tot[r] || 0) + pips(h.number); }
  const avg = RES.reduce((t, r) => t + (tot[r] || 0), 0) / RES.length || 1;
  const wr = {};
  for (const r of [...RES, 'gold']) wr[r] = RW[r] * (r === 'gold' ? 1 : Math.max(0.75, Math.min(1.4, avg / (tot[r] || avg * 0.6))));
  const c = { v, p, n, wr, spots: new Map(), have: new Set(), others: [] };
  for (const k in v.buildings) if (v.buildings[k].p === p) for (const hid of v.board.vertices[k].hexes) { const r = hexKind(v.board.hexes[hid]); if (r) c.have.add(r); }
  for (let i = 0; i < n; i++) if (i !== p) c.others.push(i);
  c.othersLen = Math.max(0, ...c.others.map((i) => v.players[i].roadLen || 0));
  c.othersArmy = Math.max(0, ...c.others.map((i) => v.players[i].soldiers || 0));
  c.myLen = v.players[p].roadLen || 0;
  c.pieces = v.players[p].piecesLeft || {};
  c.p7 = 1 - Math.pow(5 / 6, n); // chance a 7 comes before my next turn
  c.devEV = 0.6 * W.vp * 0.2 + 150;
  // A module can forbid new roads until something is fixed (e.g. a damaged road): it then offers a *.repair action.
  c.noRoads = ((v.ui && v.ui.actions) || []).some((d) => d.action && /\.repair$/.test(d.action.type || ''));
  c.weight = (o) => { const vp = v.players[o].vp || 0, t = v.vpTarget || 10; return 0.5 + 1.5 * (vp / t) + (vp >= t - 2 ? 1.5 : 0); };
  // Results that don't depend on the hand, shared with the what-if copies devPlay makes for other hands.
  c.memo = { prod: null, city: undefined, options: null };
  return c;
}

// Value of a settlement spot in probability units (expected cards per roll, weighted).
function spotVal(c, id) {
  if (c.spots.has(id)) return c.spots.get(id);
  const v = c.v, vert = v.board.vertices[id];
  let s = 0; const types = new Set();
  for (const hid of vert.hexes) { const h = v.board.hexes[hid], r = hexKind(h); if (!r || hid === v.robber) continue; s += pips(h.number) / 36 * c.wr[r]; types.add(r); }
  for (const r of types) if (!c.have.has(r)) s += 0.06;
  if (vert.harbor != null && v.board.harbors[vert.harbor]) { const t = v.board.harbors[vert.harbor].type; s += t === 'any' ? 0.02 : (c.have.has(t) || types.has(t) ? 0.04 : 0.01); }
  c.spots.set(id, s);
  return s;
}
const spotOk = (w, id) => !R.vertexOccupied(w, id) && R.distanceOk(w, id) && !(w.vblocked && w.vblocked[id]) && landHexOf(w, w.board.vertices[id].hexes);

function production(c, w, p) {
  const out = {};
  for (const k in w.buildings) {
    const b = w.buildings[k]; if (b.p !== p) continue;
    const mult = b.kind === 'city' ? 2 : 1;
    for (const hid of w.board.vertices[k].hexes) { if (hid === w.robber) continue; const h = w.board.hexes[hid], r = hexKind(h); if (r) out[r] = (out[r] || 0) + pips(h.number) / 36 * mult; }
  }
  return out;
}
function prodScore(c, prod) {
  let s = 0, kinds = 0;
  for (const r in prod) { s += prod[r] * c.wr[r]; if (prod[r] > 0) kinds += r === 'gold' ? 0 : 1; }
  return W.prod * s + W.variety * kinds;
}

// Where my network could put a settlement now (d0) or after one more road (d1).
function reach(c, w, p) {
  const net = new Set(), mine = (e) => w.roads[e] === p || (w.ships[e] && w.ships[e].p === p);
  for (const e in w.roads) if (w.roads[e] === p) for (const x of w.board.edges[e].v) net.add(x);
  for (const e in w.ships) if (w.ships[e] && w.ships[e].p === p) for (const x of w.board.edges[e].v) net.add(x);
  const sea = !!w.config.modules.seafarers;
  const d0 = [], d1 = new Map(); let fog = 0;
  for (const x of net) {
    if (R.vertexBlocks(w, x, p)) continue;
    if (spotOk(w, x)) d0.push(spotVal(c, x));
    for (const f of w.board.vertices[x].edges) {
      if (mine(f) || w.roads[f] !== undefined || w.ships[f] !== undefined || (w.eblocked && w.eblocked[f])) continue;
      const ed = w.board.edges[f];
      if (!sea && !landHexOf(w, ed.hexes)) continue;
      if (ed.hexes.some((h) => w.board.hexes[h].terrain === 'fog')) fog = 1;
      const y = ed.v[0] === x ? ed.v[1] : ed.v[0];
      if (spotOk(w, y)) d1.set(y, spotVal(c, y));
    }
  }
  d0.sort((a, b) => b - a);
  const d1s = [...d1.values()].sort((a, b) => b - a);
  return { r0: d0[0] || 0, r1: (d1s[0] || 0) + 0.5 * (d1s[1] || 0), d1best: d1s[0] || 0, nodes: Math.min(d0.length, 3), fog };
}

// Longest trail of my roads/ships (they join only at my own building). Runs once per road candidate, so
// it works on flat arrays indexed by edge / vertex id (kind[e]: 1 = my road, 2 = my ship).
function roadLen(w, p) {
  const { edges, vertices } = w.board;
  const kind = new Uint8Array(edges.length), list = [];
  for (const e in w.roads) if (w.roads[e] === p) { kind[e] = 1; list.push(Number(e)); }
  for (const e in w.ships) if (w.ships[e] && w.ships[e].p === p) { if (!kind[e]) list.push(Number(e)); kind[e] = 2; }
  if (!list.length) return 0;
  const own = new Uint8Array(vertices.length), blk = new Uint8Array(vertices.length), used = new Uint8Array(edges.length);
  for (const x in w.buildings) if (w.buildings[x].p === p) own[x] = 1;
  const blocked = (x) => (blk[x] || (blk[x] = R.vertexBlocks(w, x, p) ? 1 : 2)) === 1;
  let best = 0;
  const walk = (e, at, len) => {
    if (len > best) best = len;
    if (blocked(at)) return;
    for (const f of vertices[at].edges) {
      if (used[f] || !kind[f] || (kind[f] !== kind[e] && !own[at])) continue;
      used[f] = 1; const ev = edges[f].v; walk(f, ev[0] === at ? ev[1] : ev[0], len + 1); used[f] = 0;
    }
  };
  for (const e of list) { const ev = edges[e].v; used[e] = 1; walk(e, ev[1], 1); walk(e, ev[0], 1); used[e] = 0; }
  return best;
}

// Board part of the value (everything except the hand).
function boardValue(c, w, dvp = 0, roadChanged = false) {
  const v = c.v, p = c.p;
  let vp = (v.vpTotal || v.players[p].vp || 0) + dvp;
  const len = roadChanged ? roadLen(w, p) : c.myLen;
  if (roadChanged && v.awards.longestRoad !== p && len >= LONGEST_ROAD_MIN && len > c.othersLen) vp += 2;
  if (vp >= v.vpTarget) return { val: 1e8 + vp, rc: { r0: 0, r1: 0, d1best: 0, nodes: 0, fog: 0 }, prod: {} };
  // Roads and ships leave production alone (no candidate moves the robber).
  const prod = w.buildings !== v.buildings ? production(c, w, p) : c.memo.prod || (c.memo.prod = production(c, w, p));
  const rc = reach(c, w, p);
  let val = W.vp * vp + prodScore(c, prod) + W.reach0 * rc.r0 + W.reach1 * rc.r1 + W.nodes * rc.nodes + W.fog * rc.fog * 0.3;
  val += len * (Math.max(len, c.othersLen) >= 4 ? W.roadRace : W.road);
  for (const k in w.buildings) {
    if (w.buildings[k].p !== p) continue;
    const hb = w.board.vertices[k].harbor; if (hb == null || !w.board.harbors[hb]) continue;
    const t = w.board.harbors[hb].type;
    val += t === 'any' ? W.harbor3 : W.harbor2 * (prod[t] || 0);
  }
  return { val, rc, prod };
}

// What holding these cards is worth: progress toward the best builds, minus robber risk.
function targets(c, rc) {
  const v = c.v, p = c.p, out = [];
  if (c.pieces.city > 0) {
    if (c.memo.city === undefined) { // a city adds its spot's production once more
      let best = -1;
      for (const id of R.legalCities(v, p)) best = Math.max(best, spotVal(c, id));
      c.memo.city = best;
    }
    if (c.memo.city >= 0) out.push({ cost: v.costs.city, val: W.vp + W.prod * c.memo.city });
  }
  if (c.pieces.settlement > 0) {
    if (rc.r0 > 0) out.push({ cost: v.costs.settlement, val: W.vp + W.prod * rc.r0 });
    else if (rc.d1best > 0 && c.pieces.road > 0) out.push({ cost: add(v.costs.road, v.costs.settlement), val: 0.8 * (W.vp + W.prod * rc.d1best) });
  }
  if (v.devEnabled && v.deckCount > 0) out.push({ cost: v.costs.devCard, val: c.devEV * 2 });
  return out;
}
function handValue(c, h, tg) {
  let cards = 0;
  for (const r of c.v.res || RES) cards += Math.max(0, h[r] || 0);
  let a = 0, b = 0; // the best and second-best build in reach (every target's value is positive)
  for (const t of tg) { const x = t.val * CLOSE[Math.min(4, missing(h, t.cost))]; if (x > a) { b = a; a = x; } else if (x > b) b = x; }
  const lim = c.v.handLimit || 7;
  let s = a + 0.25 * b + W.card * Math.min(cards, lim);
  if (cards > lim) s -= c.p7 * (60 + 35 * (cards - lim));
  return s;
}

// ---------------------------------------------------------------- candidates
const withB = (w, at, p, kind) => ({ ...w, buildings: { ...w.buildings, [at]: { p, kind } } });
const withR = (w, e, p) => ({ ...w, roads: { ...w.roads, [e]: p } });
const withS = (w, e, p) => ({ ...w, ships: { ...w.ships, [e]: { p } } });

function buildOptions(c, roadsOnly = false) {
  const v = c.v, p = c.p, opts = [];
  const push = (kind, at, b) => opts.push({ act: { type: 'build', kind, at }, b, cost: v.costs[kind] });
  if (!roadsOnly) {
    if (c.pieces.city > 0) for (const at of R.legalCities(v, p)) push('city', at, boardValue(c, withB(v, at, p, 'city'), 1));
    if (c.pieces.settlement > 0) for (const at of R.legalSettlements(v, p)) push('settlement', at, boardValue(c, withB(v, at, p, 'settlement'), 1));
  }
  if (c.pieces.road > 0 && !c.noRoads) for (const at of R.legalRoads(v, p)) push('road', at, boardValue(c, withR(v, at, p), 0, true));
  if (v.config.modules.seafarers && c.pieces.ship > 0) for (const at of R.legalShips(v, p)) push('ship', at, boardValue(c, withS(v, at, p), 0, true));
  return opts;
}
const isPath = (o) => o.act.kind === 'road' || o.act.kind === 'ship';

// Best plan of (up to two bank trades) + (one build or nothing) for a given hand.
function bestPlan(c, base, opts, hand, depth) {
  const v = c.v, rates = v.rates || R.bankRates(v, c.p), types = v.res || RES;
  const scoreHand = (h) => {
    let best = { s: base.val + handValue(c, h, base.tg), act: null };
    for (const o of opts) {
      if (!afford(h, o.cost)) continue;
      const s = o.b.val + handValue(c, sub(h, o.cost), o.tg);
      if (s > best.s) best = { s, act: o.act };
    }
    return best;
  };
  let best = { ...scoreHand(hand), trades: [] };
  const bank = v.bank || {};
  const step = (h, trades, d) => {
    for (const g of types) {
      const k = rates[g]; if (!k || (h[g] || 0) < k) continue;
      for (const r of types) {
        if (r === g || !(bank[r] > 0)) continue;
        const h2 = add(sub(h, { [g]: k }), { [r]: 1 });
        const tr = [...trades, { type: 'bankTrade', give: { [g]: k }, get: { [r]: 1 } }];
        const sc = scoreHand(h2); sc.s -= 4 * tr.length;
        if (sc.s > best.s + 1) best = { ...sc, trades: tr };
        if (d > 1) step(h2, tr, d - 1);
      }
    }
  };
  if (depth > 0) step(hand, [], depth);
  return best;
}

// Every move I could make, with its board value. Doesn't depend on the hand, so it's worked out once a decision.
function options(c) {
  if (c.memo.options) return c.memo.options;
  const v = c.v, b0 = boardValue(c, v);
  const base = { val: b0.val, tg: targets(c, b0.rc) };
  const opts = buildOptions(c);
  for (const o of opts) o.tg = isPath(o) && o.b.rc ? targets(c, o.b.rc) : base.tg;
  if (v.devEnabled && v.deckCount > 0) opts.push({ act: { type: 'buyDev' }, b: { val: b0.val + c.devEV }, cost: v.costs.devCard, tg: base.tg });
  return (c.memo.options = { base, opts });
}
// The best plan for my hand: { s, act, trades }.
function evaluateAll(c, noTrade = false) {
  const { base, opts } = options(c);
  return bestPlan(c, base, opts, c.v.hand || {}, noTrade ? 0 : 2);
}

// ---------------------------------------------------------------- robber
function robberChoice(c) {
  const v = c.v, p = c.p;
  let best = null, bs = -Infinity;
  for (const id of R.legalRobberHexes(v, p)) {
    const h = v.board.hexes[id];
    let s = 0;
    if (R.isLandHex(h)) {
      const pp = pips(h.number) / 36;
      let steal = 0;
      for (const k of h.corners) {
        const b = v.buildings[k]; if (!b) continue;
        const m = b.kind === 'city' ? 2 : 1;
        if (b.p === p) s -= W.prod * pp * m * 1.6;
        else { s += W.prod * pp * m * 0.5 * c.weight(b.p); if (v.players[b.p].handCount > 0) steal = Math.max(steal, 60 * c.weight(b.p)); }
      }
      s += steal;
    } else {
      for (const e of h.sides || []) { const sh = v.ships[e]; if (!sh) continue; s += sh.p === p ? -200 : 80 * c.weight(sh.p) + (v.players[sh.p].handCount > 0 ? 40 : 0); }
    }
    if (s > bs) { bs = s; best = id; }
  }
  return { hex: best, gain: bs };
}

function myBlocked(c) {
  const v = c.v; if (v.robber == null) return 0;
  const h = v.board.hexes[v.robber]; if (!R.isLandHex(h)) return 0;
  let s = 0;
  for (const k of h.corners) { const b = v.buildings[k]; if (b && b.p === c.p) s += pips(h.number) / 36 * (b.kind === 'city' ? 2 : 1); }
  return s;
}

// ---------------------------------------------------------------- development cards
const playable = (v, t) => (v.dev || []).some((x) => x.type === t && x.turn < v.turn);

function devPlay(c, phase) {
  const v = c.v, p = c.p;
  if (!v.devEnabled || (v.turnFlags && v.turnFlags.devPlayed >= 1)) return null;
  // Soldier: free my hex, hurt the leader, take the army award.
  if (playable(v, 'soldier')) {
    const army = (v.players[p].soldiers || 0) + 1;
    let gain = W.prod * myBlocked(c) * 1.5;
    if (v.awards.largestArmy !== p && army >= LARGEST_ARMY_MIN && army > c.othersArmy) gain += 2 * W.vp + ((v.vpTotal || 0) + 2 >= v.vpTarget ? 1e7 : 0);
    gain += Math.max(0, robberChoice(c).gain) * 0.6;
    if ((phase === 'roll' && (myBlocked(c) > 0.05 || gain >= 2 * W.vp)) || (phase === 'main' && gain > 320)) return { type: 'playDev', card: 'soldier' };
  }
  if (phase !== 'main') return null;
  const now = evaluateAll(c, true).s;
  const types = RES.filter((r) => (v.res || RES).includes(r));
  if (playable(v, 'yearOfPlenty')) {
    let best = null, bg = 140;
    for (let i = 0; i < types.length; i++) for (let j = i; j < types.length; j++) {
      const a = types[i], b = types[j], take = add({ [a]: 1 }, { [b]: 1 });
      if ((v.bank[a] || 0) < (a === b ? 2 : 1) || (v.bank[b] || 0) < 1) continue;
      const cc = { ...c, v: { ...v, hand: add(v.hand, take) } };
      const g = evaluateAll(cc, true).s - now;
      if (g > bg) { bg = g; best = take; }
    }
    if (best) return { type: 'playDev', card: 'yearOfPlenty', cards: best };
  }
  if (playable(v, 'monopoly')) {
    let best = null, bg = 200;
    const others = c.others.map((o) => { const pr = production(c, v, o); return { o, pr, tot: sum(pr) || 1 }; });
    for (const r of types) {
      let take = 0;
      for (const { o, pr, tot } of others) take += v.players[o].handCount * ((pr[r] || 0) / tot * 0.7 + 0.3 / types.length);
      if (take < 2) continue;
      const cc = { ...c, v: { ...v, hand: add(v.hand, { [r]: Math.round(take) }) } };
      const g = evaluateAll(cc).s - now;
      if (g > bg) { bg = g; best = r; }
    }
    if (best) return { type: 'playDev', card: 'monopoly', res: best };
  }
  if (playable(v, 'roadBuilding') && c.pieces.road > 0) {
    const { base: { val: base }, opts: all } = options(c);
    const opts = all.filter(isPath).sort((a, b) => b.b.val - a.b.val);
    if (opts.length && opts[0].b.val - base + (opts[1] ? Math.max(0, opts[1].b.val - base) : 0) > 150) return { type: 'playDev', card: 'roadBuilding' };
  }
  return null;
}

// ---------------------------------------------------------------- setup
function setupSettlement(c) {
  const v = c.v, p = c.p, round = v.pending.round || 1;
  let best = null, bs = -Infinity;
  for (const id of R.legalSettlements(v, p)) {
    let s = spotVal(c, id) * 36; // in pips
    const types = new Set();
    for (const hid of v.board.vertices[id].hexes) { const r = hexKind(v.board.hexes[hid]); if (r) types.add(r); }
    if (round >= 2) {
      const all = new Set([...c.have, ...types]);
      if (!all.has('brick') && !all.has('wood')) s -= 2;
      if (!all.has('grain') && !all.has('stone')) s -= 1.5;
      for (const r of types) if (!c.have.has(r)) s += 1;
    } else {
      let nb = 0; // room to grow: best free spot two steps away
      for (const a of v.board.vertices[id].adj) for (const b of v.board.vertices[a].adj) if (b !== id && spotOk(v, b)) nb = Math.max(nb, spotVal(c, b) * 36);
      s += 0.15 * nb;
    }
    if (s > bs) { bs = s; best = id; }
  }
  return best;
}
function setupRoad(c) {
  const v = c.v, p = c.p, roads = R.legalRoads(v, p);
  if (!roads.length || v.config.modules.seafarers) return undefined; // islands: the normal bot handles ships and fog
  const from = v.pending.vertex;
  let best = null, bs = -Infinity;
  for (const e of roads) {
    const ev = v.board.edges[e].v, a = ev[0] === from ? ev[1] : ev[0];
    let s = 0;
    for (const b of v.board.vertices[a].adj) if (b !== from && spotOk(v, b)) s = Math.max(s, spotVal(c, b));
    if (s > bs) { bs = s; best = e; }
  }
  return best == null ? undefined : { type: 'placeRoad', edge: best };
}

// ---------------------------------------------------------------- entry
export function strongAction(v, p, base) {
  if (v.ui && v.ui.prompt) return undefined; // module decisions: normal bot
  const c = context(v, p);
  switch (v.phase) {
    case 'setup': {
      if (v.current !== p || !v.pending) return undefined;
      if (v.pending.step === 'settlement') { const at = setupSettlement(c); return at == null ? undefined : { type: 'placeSettlement', vertex: at }; }
      return setupRoad(c);
    }
    case 'roll': {
      if (v.current !== p) return undefined;
      return devPlay(c, 'roll') || { type: 'roll' };
    }
    case 'robber': {
      if (v.current !== p) return undefined;
      const r = robberChoice(c);
      return r.hex == null ? undefined : { type: 'moveRobber', hex: r.hex };
    }
    case 'steal': {
      if (v.current !== p) return undefined;
      const vic = (v.pending.victims || []).filter((o) => v.players[o].handCount > 0);
      if (!vic.length) return undefined;
      vic.sort((a, b) => c.weight(b) * 10 + v.players[b].handCount - (c.weight(a) * 10 + v.players[a].handCount));
      return { type: 'steal', victim: vic[0] };
    }
    case 'discard': {
      let n = v.pending.need && v.pending.need[p]; if (!n) return undefined;
      const tg = targets(c, boardValue(c, v).rc);
      let h = { ...v.hand }; const out = {};
      const types = (v.res || RES).filter((r) => h[r] > 0);
      while (n-- > 0) {
        let br = null, bs = -Infinity;
        for (const r of types) { if (!(h[r] > 0)) continue; const s = handValue(c, sub(h, { [r]: 1 }), tg); if (s > bs) { bs = s; br = r; } }
        if (!br) break;
        h = sub(h, { [br]: 1 }); out[br] = (out[br] || 0) + 1;
      }
      return { type: 'discard', cards: out };
    }
    case 'gold': {
      let n = v.pending.need && v.pending.need[p]; if (!n) return undefined;
      const tg = targets(c, boardValue(c, v).rc), bank = { ...v.bank };
      let h = { ...v.hand }; const out = {};
      while (n-- > 0) {
        let br = null, bs = -Infinity;
        for (const r of RES) { if (!(bank[r] > 0)) continue; const s = handValue(c, add(h, { [r]: 1 }), tg); if (s > bs) { bs = s; br = r; } }
        if (!br) break;
        h = add(h, { [br]: 1 }); bank[br]--; out[br] = (out[br] || 0) + 1;
      }
      return { type: 'chooseGold', cards: out };
    }
    case 'roadBuilding': {
      if (v.current !== p) return undefined;
      const opts = buildOptions(c, true).sort((a, b) => b.b.val - a.b.val);
      return opts.length ? opts[0].act : { type: 'skip' };
    }
    case 'window': {
      if (!v.pending || v.pending.order[v.pending.idx] !== p) return undefined;
      const plan = evaluateAll(c, true);
      return plan.act || base.moduleMain(v, p, true) || { type: 'windowDone' };
    }
    case 'main': {
      if (v.current !== p) return respond(c);
      const dp = devPlay(c, 'main'); if (dp) return dp;
      const plan = evaluateAll(c);
      const first = plan.trades.length ? plan.trades[0] : plan.act;
      const vpMove = plan.act && (plan.act.kind === 'city' || plan.act.kind === 'settlement');
      if (first && vpMove) return first;
      const mm = base.moduleMain(v, p, false); if (mm) return mm;
      if (first) return first;
      const mv = shipMove(c); if (mv) return mv;
      return { type: 'endTurn' };
    }
  }
  return undefined;
}

function respond(c) {
  const v = c.v, p = c.p, t = v.trade;
  if (!t || t.from === p || (t.to && !t.to.includes(p)) || (t.responses && t.responses[p])) return null;
  if (!afford(v.hand, t.get)) return { type: 'respondTrade', accept: false, id: t.id };
  const tg = targets(c, boardValue(c, v).rc);
  const gain = handValue(c, sub(add(v.hand, t.give), t.get), tg) - handValue(c, v.hand, tg);
  const theirs = v.players[t.from].vp || 0;
  const ok = gain > 30 && theirs < v.vpTarget - 2;
  return { type: 'respondTrade', accept: ok, id: t.id };
}

function shipMove(c) {
  const v = c.v, p = c.p;
  if (!v.config.modules.seafarers || (v.turnFlags && v.turnFlags.shipMoved)) return null;
  const b0 = boardValue(c, v).val;
  let best = null, bg = 60;
  for (const e of R.movableShips(v, p)) {
    const ships = { ...v.ships }; delete ships[e];
    for (const to of R.shipTargets(v, p, e)) {
      const w = { ...v, ships: { ...ships, [to]: { p } } };
      const g = boardValue(c, w, 0, true).val - b0;
      if (g > bg) { bg = g; best = { type: 'moveShip', from: e, to }; }
    }
  }
  return best;
}
