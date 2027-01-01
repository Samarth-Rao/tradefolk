// Hypothetical moves on a player's view, for SamBot's search. Works on a
// light copy of the view (fork) and never touches the real game. Opponents'
// hands are estimates (w.est), since a view only shows their card counts.

import { RES, COMMODITIES, LONGEST_ROAD_MIN, LARGEST_ARMY_MIN, HARBORMASTER_MIN } from '../constants.js';
import * as R from '../rules.js';
import { islandsOf } from './features.js';

export const handSize = (h) => RES.reduce((t, r) => t + Math.max(0, (h && h[r]) || 0), 0);
export const canPay = (h, cost) => !!h && Object.keys(cost || {}).every((r) => (h[r] || 0) >= cost[r]);
export const addCards = (h, c, sign = 1) => { const o = { ...h }; for (const r in c) o[r] = (o[r] || 0) + sign * c[r]; return o; };

export function fork(w) {
  const est = {};
  for (const k in w.est) est[k] = { ...w.est[k] };
  return {
    ...w,
    buildings: { ...w.buildings },
    roads: { ...w.roads },
    ships: w.ships ? { ...w.ships } : w.ships,
    hand: { ...(w.hand || {}) },
    bank: { ...(w.bank || {}) },
    awards: { ...(w.awards || {}) },
    players: w.players.map((pl) => ({ ...pl, piecesLeft: { ...(pl.piecesLeft || {}) } })),
    dev: w.dev ? [...w.dev] : [],
    turnFlags: { ...(w.turnFlags || {}) },
    est,
  };
}

/**
 * A copy for moves that change cards and counts only (trades, purchases,
 * steals, the robber): the pieces on the board are shared with w, not copied.
 * Nothing may change w.buildings, w.roads or w.ships in place (build() and
 * moveShip() work on full forks). Sharing them lets the fast kernel and the
 * forecast see "same pieces as before" at a glance.
 */
export function forkCards(w) {
  const est = {};
  for (const k in w.est) est[k] = { ...w.est[k] };
  return {
    ...w,
    hand: { ...(w.hand || {}) },
    bank: { ...(w.bank || {}) },
    awards: { ...(w.awards || {}) },
    players: w.players.map((pl) => ({ ...pl, piecesLeft: { ...(pl.piecesLeft || {}) } })),
    dev: w.dev ? [...w.dev] : [],
    turnFlags: { ...(w.turnFlags || {}) },
    est,
  };
}

/** Cards held by seat q in this hypothetical: real for me, estimated for others. */
export function handOf(w, q) {
  return q === w.you ? w.hand : w.est[q] || {};
}

function setHand(w, q, h) {
  if (q === w.you) w.hand = h;
  else w.est[q] = h;
  w.players[q].handCount = Math.max(0, (w.players[q].handCount || 0) + handSize(h) - handSize(handOf(w, q)));
}

export function giveCards(w, q, cards, sign = 1) {
  const before = handOf(w, q);
  const after = addCards(before, cards, sign);
  for (const r of RES) if ((after[r] || 0) < 0) after[r] = 0;
  const delta = handSize(after) - handSize(before);
  if (q === w.you) w.hand = after;
  else w.est[q] = after;
  w.players[q].handCount = Math.max(0, (w.players[q].handCount || 0) + delta);
}

function addVp(w, q, n) {
  w.players[q].vp = (w.players[q].vp || 0) + n;
  if (q === w.you) w.vpTotal = (w.vpTotal || 0) + n;
}

// ---------------------------------------------------------------- longest road and largest army
export function roadLen(w, p) {
  if (w.ships) for (const e in w.ships) if (w.ships[e].p === p) return routeLen(w, p);
  // Runs for every road a search tries, so it works on flat arrays: mark[e] = 1 my road, 2 my road in use.
  const { edges, vertices } = w.board, list = [];
  if (mark.length < edges.length) mark = new Uint8Array(edges.length);
  for (const e in w.roads) if (w.roads[e] === p) { const k = +e; list.push(k); mark[k] = 1; }
  const all = list.length;
  if (!all) return 0;
  let best = 0;
  const walk = (at, len) => {
    if (len > best) best = len;
    if (best === all || R.vertexBlocks(w, at, p)) return; // no trail is longer than every road
    const es = vertices[at].edges;
    for (let i = 0; i < es.length; i++) {
      const f = es[i];
      if (mark[f] !== 1) continue;
      mark[f] = 2;
      const ev = edges[f].v;
      walk(ev[0] === at ? ev[1] : ev[0], len + 1);
      mark[f] = 1;
    }
  };
  for (let i = 0; i < all && best < all; i++) {
    const e = list[i], ev = edges[e].v;
    mark[e] = 2;
    walk(ev[1], 1);
    walk(ev[0], 1);
    mark[e] = 1;
  }
  for (let i = 0; i < all; i++) mark[list[i]] = 0;
  return best;
}
let mark = new Uint8Array(256); // roadLen's scratch, all 0 between calls

/** Seafaring: longest route of roads and ships (they join only at the player's own building). */
function routeLen(w, p) {
  const mine = new Map();
  for (const e in w.roads) if (w.roads[e] === p) mine.set(Number(e), 0);
  for (const e in w.ships) if (w.ships[e].p === p) mine.set(Number(e), 1);
  const own = (v) => w.buildings[v] && w.buildings[v].p === p;
  let best = 0;
  const used = new Set();
  const walk = (e, at, len) => {
    if (len > best) best = len;
    if (R.vertexBlocks(w, at, p)) return;
    for (const f of w.board.vertices[at].edges) {
      if (used.has(f) || !mine.has(f) || (mine.get(f) !== mine.get(e) && !own(at))) continue;
      used.add(f);
      const ev = w.board.edges[f].v;
      walk(f, ev[0] === at ? ev[1] : ev[0], len + 1);
      used.delete(f);
    }
  };
  for (const [e] of mine) {
    const ev = w.board.edges[e].v;
    for (const end of ev) { used.add(e); walk(e, ev[0] === end ? ev[1] : ev[0], 1); used.delete(e); }
  }
  return best;
}

function moveAward(w, key, to) {
  const from = w.awards[key];
  if (from === to) return;
  if (from != null) addVp(w, from, -2);
  if (to != null) addVp(w, to, 2);
  w.awards[key] = to;
}

export function updateRoads(w, seats = null) {
  for (const q of seats || w.players.map((_, i) => i)) w.players[q].roadLen = roadLen(w, q) + ((w.lenBonus && w.lenBonus[q]) || 0);
  if (w.noAwards) return; // the scenario has no Longest Road
  const holder = w.awards.longestRoad;
  const held = holder != null ? w.players[holder].roadLen : LONGEST_ROAD_MIN - 1;
  let best = holder;
  let bestLen = Math.max(held, LONGEST_ROAD_MIN - 1);
  w.players.forEach((pl, q) => { if (pl.roadLen > bestLen) { best = q; bestLen = pl.roadLen; } });
  if (best !== holder) moveAward(w, 'longestRoad', best);
}

export function updateArmy(w, q) {
  if (w.noAwards) return;
  const holder = w.awards.largestArmy;
  const need = holder != null ? w.players[holder].soldiers + 1 : LARGEST_ARMY_MIN;
  if (holder !== q && w.players[q].soldiers >= need) moveAward(w, 'largestArmy', q);
}

// ---------------------------------------------------------------- moves
export function build(w, q, kind, at, { free = false } = {}) {
  const x = fork(w);
  if (kind !== 'devCard') x.pk = { parent: w.pk, kind, q }; // pieces changed (features.js cache)
  if (!free) giveCards(x, q, x.costs[kind], -1);
  const pl = x.players[q];
  if (kind === 'road') {
    x.roads[at] = q;
    pl.piecesLeft.road = (pl.piecesLeft.road || 0) - 1;
    updateRoads(x, [q]);
  } else if (kind === 'ship') {
    x.ships[at] = { p: q, turn: x.turn };
    pl.piecesLeft.ship = (pl.piecesLeft.ship || 0) - 1;
    updateRoads(x, [q]);
  } else if (kind === 'settlement') {
    const bonus = islandBonus(x, q, at);
    x.buildings[at] = { p: q, kind: 'settlement' };
    pl.piecesLeft.settlement = (pl.piecesLeft.settlement || 0) - 1;
    addVp(x, q, 1 + bonus);
    if (bonus) pl.islandVp = (pl.islandVp || 0) + bonus;
    updateRoads(x); // a settlement can cut someone's road
    updateHarbormaster(x);
  } else if (kind === 'city') {
    x.buildings[at] = { p: q, kind: 'city' };
    pl.piecesLeft.city = (pl.piecesLeft.city || 0) - 1;
    pl.piecesLeft.settlement = (pl.piecesLeft.settlement || 0) + 1;
    addVp(x, q, 1);
    updateHarbormaster(x);
  }
  if (x.onBuilt) x.onBuilt(x, q, kind, at); // module effects (modsim.js), e.g. coins for building by a river
  return x;
}

/** Harbormaster variant: 2 VP for the most harbor points (settlement 1, city 2; at least 3). */
export function updateHarbormaster(w) {
  if (!(w.config && w.config.variants && w.config.variants.harbormaster)) return;
  const pts = w.players.map(() => 0);
  for (const v in w.buildings) if (w.board.vertices[v].harbor != null) pts[w.buildings[v].p] += w.buildings[v].kind === 'settlement' ? 1 : 2;
  const holder = w.awards.harbormaster;
  const max = Math.max(...pts);
  if (holder != null && pts[holder] >= HARBORMASTER_MIN && pts[holder] === max) return;
  const leaders = pts.map((x, i) => [x, i]).filter(([x]) => x === max && x >= HARBORMASTER_MIN);
  moveAward(w, 'harbormaster', leaders.length === 1 ? leaders[0][1] : null);
}

/** Seafaring islands map: +2 VP for a first settlement on an island (never in setup). */
export function islandBonus(w, q, at) {
  const m = w.config && w.config.modules;
  if (!m || !m.seafarers || m.seaMap !== 'islands' || w.phase === 'setup') return 0;
  const isl = islandsOf(w.board);
  const k = isl[at];
  if (k == null || k < 0) return 0;
  for (const v in w.buildings) if (w.buildings[v].p === q && isl[v] === k) return 0;
  return 2;
}

/** Move one of q's ships (once per turn). */
export function moveShip(w, q, from, to) {
  const x = fork(w);
  x.pk = { parent: w.pk, kind: 'ship', q }; // pieces changed (features.js cache)
  const sh = x.ships[from];
  delete x.ships[from];
  x.ships[to] = sh;
  x.turnFlags.shipMoved = true;
  updateRoads(x, [q]);
  return x;
}

export function bankTrade(w, q, give, get) {
  const x = forkCards(w);
  giveCards(x, q, give, -1);
  giveCards(x, q, get, 1);
  for (const r in give) x.bank[r] = (x.bank[r] || 0) + give[r];
  for (const r in get) x.bank[r] = (x.bank[r] || 0) - get[r];
  return x;
}

/** Seat a gives `give` to seat b and gets `get` back. */
export function playerTrade(w, a, b, give, get) {
  const x = forkCards(w);
  giveCards(x, a, give, -1);
  giveCards(x, b, give, 1);
  giveCards(x, b, get, -1);
  giveCards(x, a, get, 1);
  if (w.ct) for (const r of COMMODITIES) { const d = (get[r] || 0) - (give[r] || 0); if (d) { x.players[a].handCount += d; x.players[b].handCount = Math.max(0, x.players[b].handCount - d); } } // giveCards counts resources only
  return x;
}

/** Buying a development card: [[view, probability]] for "a VP card" and "anything else". */
export function buyDev(w, q, pVp) {
  const base = forkCards(w);
  giveCards(base, q, base.costs.devCard, -1);
  base.deckCount = Math.max(0, (base.deckCount || 0) - 1);
  base.players[q].devCount = (base.players[q].devCount || 0) + 1;
  const vp = forkCards(base);
  vp.dev.push({ type: 'victoryPoint', turn: w.turn });
  vp.vpTotal = (vp.vpTotal || 0) + 1;
  const other = forkCards(base);
  other.dev.push({ type: 'soldier', turn: w.turn, guess: true }); // not known to be a knight: only "not a VP card" (forecast.js fkModel)
  return [[vp, pVp], [other, 1 - pVp]];
}

function spendDev(x, q, type) {
  const i = x.dev.findIndex((c) => c.type === type && c.turn < x.turn);
  if (i >= 0) x.dev.splice(i, 1);
  x.players[q].devCount = Math.max(0, (x.players[q].devCount || 0) - 1);
  x.turnFlags.devPlayed = (x.turnFlags.devPlayed || 0) + 1;
}

export function playSoldier(w, q) {
  const x = forkCards(w);
  spendDev(x, q, 'soldier');
  x.players[q].soldiers = (x.players[q].soldiers || 0) + 1;
  updateArmy(x, q);
  return x;
}

export function playYearOfPlenty(w, q, cards) {
  const x = forkCards(w);
  spendDev(x, q, 'yearOfPlenty');
  giveCards(x, q, cards, 1);
  for (const r in cards) x.bank[r] = (x.bank[r] || 0) - cards[r];
  return x;
}

export function playMonopoly(w, q, res) {
  const x = forkCards(w);
  spendDev(x, q, 'monopoly');
  let take = 0;
  x.players.forEach((_, o) => {
    if (o === q) return;
    const k = Math.round(handOf(x, o)[res] || 0);
    if (k > 0) { giveCards(x, o, { [res]: k }, -1); take += k; }
  });
  if (take) giveCards(x, q, { [res]: take }, 1);
  return x;
}

export function playRoadBuilding(w, q) {
  const x = forkCards(w);
  spendDev(x, q, 'roadBuilding');
  return x;
}

/** Robber to `hex`, then a steal from `victim` (or null): [[view, probability]]. */
export function robberTo(w, q, hex, victim) {
  const x = forkCards(w);
  x.pk = { parent: w.pk, kind: R.isLandHex(w.board.hexes[hex]) ? 'robber' : 'pirate', q };
  if (R.isLandHex(w.board.hexes[hex])) x.robber = hex;
  else x.pirate = hex; // Seafaring: a water hex takes the pirate
  return stealOuts(x, q, victim);
}

/** q takes a random card from victim (in place on a fork): [[view, probability]]. */
export function stealOuts(x, q, victim) {
  if (victim == null) return [[x, 1]];
  const h = handOf(x, victim);
  const total = handSize(h);
  if (total <= 0) {
    // Unknown cards: one card of the victim's likeliest kind, value-wise.
    if ((x.players[victim].handCount || 0) <= 0) return [[x, 1]];
    return [[x, 1]];
  }
  const out = [];
  for (const r of RES) {
    const n = h[r] || 0;
    if (n <= 0) continue;
    const y = forkCards(x);
    giveCards(y, victim, { [r]: 1 }, -1);
    giveCards(y, q, { [r]: 1 }, 1);
    out.push([y, n / total]);
  }
  return out;
}

/** Seats with buildings on a hex (other than q) that hold cards. */
export function victimsAt(w, q, hex) {
  const out = new Set();
  const h = w.board.hexes[hex];
  if (!R.isLandHex(h)) return R.stealVictims(w, q, hex); // the pirate robs ships
  for (const k of h.corners || []) {
    const b = w.buildings[k];
    if (b && b.p !== q && (w.players[b.p].handCount || 0) > 0) out.add(b.p);
  }
  return [...out];
}

export function discard(w, q, cards) {
  const x = forkCards(w);
  giveCards(x, q, cards, -1);
  for (const r in cards) x.bank[r] = (x.bank[r] || 0) + cards[r];
  return x;
}
