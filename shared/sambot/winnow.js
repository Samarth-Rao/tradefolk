// Can a player reach the winning score this turn? Used to refuse trades (and
// counters) that would hand the player whose turn it is the game. The win
// model is smooth and misses "with this card they win right now", which the
// trade audit (catanai/web/tradeaudit.mjs) caught: about 1 accepted trade in
// 450 let the offerer win on the spot, usually with a hidden victory point.
//
// winNowChance(w, q, hand) estimates P(q reaches the target this turn) from:
//   - visible points;
//   - what q can build with `hand` (cities, settlements, roads toward Longest
//     Road), paying the rest at their bank rates, greedily;
//   - a knight for Largest Army, if they hold an unplayed card;
//   - hidden victory-point cards, from my per-card belief (brain.js hiddenVp).
// It's a quick estimate (greedy, one move order), not a search.

import * as R from '../rules.js';
import { build, canPay } from './sim.js';
import { RES } from '../constants.js';

const KNIGHT_SHARE = 14 / 20; // knights among the non-VP action cards
const VP_CARDS = 5;

function choose(n, k) { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i; return c; }
/** P(Binomial(n, p) >= k). */
function atLeast(n, p, k) {
  if (k <= 0) return 1;
  if (k > n || p <= 0) return 0;
  let s = 0;
  for (let i = k; i <= n; i++) s += choose(n, i) * p ** i * (1 - p) ** (n - i);
  return Math.min(1, s);
}

function ratesOf(w, q) {
  try { return R.bankRates(w, q) || {}; } catch { return {}; }
}

/** The hand after paying `cost`, trading surplus at the bank if needed, or null. */
function payWith(h, cost, rates) {
  const out = { ...h };
  let short = 0;
  for (const r in cost) { const d = (cost[r] || 0) - (out[r] || 0); if (d > 0) short += d; }
  for (const r in cost) out[r] = (out[r] || 0) - (cost[r] || 0);
  if (short === 0) return out;
  // Cover each shortfall from the cheapest surplus.
  const surplus = RES.filter((r) => (out[r] || 0) > 0).sort((a, b) => (rates[a] || 4) - (rates[b] || 4));
  for (const r of RES) {
    while ((out[r] || 0) < 0) {
      const src = surplus.find((s) => (out[s] || 0) >= (rates[s] || 4));
      if (!src) return null;
      out[src] -= rates[src] || 4;
      out[r] += 1;
    }
  }
  return out;
}

function withHand(x, q, hand) { x.est = { ...x.est, [q]: hand }; return x; }

/** Most points q can have after building this turn with `hand`: every order of
 * up to 4 builds (the best-scoring city, the best-scoring settlement, the
 * longest-reaching road). */
export function reachNow(w, q, hand, opts = {}) {
  const rates = ratesOf(w, q);
  const start = withHand({ ...w, est: { ...w.est } }, q, { ...hand });
  let best = start.players[q].vp || 0;
  const ends = opts.ends; // when given, collects [points, cards bought] at every node
  const devCost = opts.buy && w.devEnabled !== false && w.costs && w.costs.devCard;
  const deck = w.deckCount || 0;
  const roadsOn = !w.noAwards && !w.noRoads && w.awards;
  const dfs = (x, depth, bought = 0) => {
    best = Math.max(best, x.players[q].vp || 0);
    if (ends) ends.push([x.players[q].vp || 0, bought]);
    if (depth === 0 || !x.costs) return;
    const h = x.est[q], pieces = x.players[q].piecesLeft || {};
    if (devCost && bought < deck) {
      const paid = payWith(h, devCost, rates);
      if (paid) dfs(withHand({ ...x, est: { ...x.est } }, q, paid), depth - 1, bought + 1);
    }
    for (const kind of ['city', 'settlement']) {
      if (!x.costs[kind] || !(pieces[kind] > 0)) continue;
      const paid = payWith(h, x.costs[kind], rates);
      if (!paid) continue;
      // The spot that scores most (harbour, island or module bonuses), first on ties.
      let pick = null, pv = -1;
      for (const at of kind === 'city' ? R.legalCities(x, q) : R.legalSettlements(x, q)) {
        const y = build(x, q, kind, at, { free: true });
        if ((y.players[q].vp || 0) > pv) { pv = y.players[q].vp || 0; pick = y; }
      }
      if (pick) dfs(withHand(pick, q, paid), depth - 1, bought);
    }
    if (roadsOn && x.awards.longestRoad !== q && pieces.road > 0 && x.costs.road) {
      const paid = payWith(h, x.costs.road, rates);
      if (!paid) return;
      let next = null, bl = -1;
      for (const e of R.legalRoads(x, q)) {
        const y = build(x, q, 'road', e, { free: true });
        if (y.players[q].roadLen > bl) { bl = y.players[q].roadLen; next = y; }
      }
      if (next) dfs(withHand(next, q, paid), depth - 1, bought);
    }
  };
  dfs(start, 4);
  return best;
}

/** Level with the holder of Largest Army in knights played, could q buy an action card with `hand`? One more knight takes it. */
export function nearsArmy(w, q, hand) {
  const from = w.awards && !w.noAwards ? w.awards.largestArmy : null, cost = w.costs && w.costs.devCard;
  if (from == null || from === q || !cost || w.devEnabled === false || !(w.deckCount > 0)) return false;
  return (w.players[q].soldiers || 0) >= (w.players[from].soldiers || 0) && !!payWith(hand, cost, ratesOf(w, q));
}

/** Could q, holding `hand`, take Longest Road from its holder in one turn: by roads of their own, or by a settlement that cuts the holder's? */
export function takesRoad(w, q, hand) {
  const from = w.awards && !w.noAwards && !w.noRoads ? w.awards.longestRoad : null;
  if (from == null || from === q || !w.costs || !w.costs.road) return false;
  const rates = ratesOf(w, q);
  const go = (x, h, left) => {
    if (x.awards.longestRoad !== from) return true;
    const pieces = x.players[q].piecesLeft || {};
    const house = pieces.settlement > 0 && x.costs.settlement && payWith(h, x.costs.settlement, rates);
    if (house) for (const at of R.legalSettlements(x, q)) {
      if (!x.board.vertices[at].edges.some((e) => x.roads[e] === from || (x.ships && x.ships[e] && x.ships[e].p === from))) continue;
      if (build(x, q, 'settlement', at, { free: true }).awards.longestRoad !== from) return true;
    }
    const paid = left > 0 && pieces.road > 0 && payWith(h, x.costs.road, rates);
    if (!paid) return false;
    const next = R.legalRoads(x, q).map((e) => build(x, q, 'road', e, { free: true }));
    if (next.some((y) => y.awards.longestRoad !== from)) return true;
    if (!payWith(paid, x.costs.road, rates) && !payWith(paid, x.costs.settlement || x.costs.road, rates)) return false;
    // Every next road for the first, then only the longest: two roads can join up, more are a line.
    next.sort((a, b) => b.players[q].roadLen - a.players[q].roadLen);
    return next.slice(0, left === ROADS_DEEP ? next.length : 2).some((y) => go(y, paid, left - 1));
  };
  return go(w, hand, ROADS_DEEP);
}
const ROADS_DEEP = 4;

/**
 * P(q wins this turn) holding `hand`. hiddenP: my belief that each of their
 * action cards is a victory point (brain.js hiddenVp gives n * p).
 */
// Memo per position: w.pk is replaced whenever pieces change (sim.js), so it identifies the board.
const memo = new WeakMap();
export function winNowChance(w, q, hand, opts = {}) {
  const token = w.pk;
  if (token && typeof token === 'object') {
    let m = memo.get(token);
    if (!m) { m = new Map(); memo.set(token, m); }
    let key = `${w.turn}|${q}|${opts.buy ? 1 : 0}|${w.players[q].vp}|${w.players[q].devCount}|${(w.hidden && w.hidden[q]) || 0}|${w.deckCount}|${w.players[q].soldiers || 0}|${w.awards ? `${w.awards.largestArmy}/${w.awards.longestRoad}` : ''}|${w.turnFlags && w.turnFlags.devPlayed ? 1 : 0}|`;
    for (const r of RES) key += (hand[r] || 0) + ',';
    const hit = m.get(key);
    if (hit !== undefined) return hit;
    const v = winNowRaw(w, q, hand, opts);
    if (m.size < 4096) m.set(key, v);
    return v;
  }
  return winNowRaw(w, q, hand, opts);
}

function winNowRaw(w, q, hand, opts) {
  const target = w.vpTarget || 10;
  const pl = w.players[q];
  const n = pl.devCount || 0;
  const visible = pl.vp || 0;
  if (visible + n + 6 < target) return 0; // can't be close: skip the work
  if (opts.buy) return winNowBuying(w, q, hand, target, n);
  const reach = reachNow(w, q, hand);
  const p = n > 0 ? Math.min(0.999, ((w.hidden && w.hidden[q]) || 0) / n) : 0;
  const tail = (need) => atLeast(n, p, need);
  let army = 0;
  if (!w.noAwards && n > 0 && w.awards && w.awards.largestArmy !== q && !(w.turnFlags && w.turnFlags.devPlayed)) {
    const holder = w.awards.largestArmy;
    const need = holder != null ? w.players[holder].soldiers + 1 : 3;
    if ((pl.soldiers || 0) + 1 >= need) army = 1 - (1 - (1 - p) * KNIGHT_SHARE) ** n;
  }
  const need = target - reach;
  // With a knight played, one card is a knight, not a point: n - 1 cards left to hold points.
  return army * atLeast(Math.max(0, n - 1), p, need - 2) + (1 - army) * tail(need);
}

/** P(a fresh action card is a victory point), from what I can't see. */
export function deckVpChance(w) {
  const deck = w.deckCount || 0;
  if (deck <= 0) return 0;
  const mine = (w.dev || []).filter((c) => c.type === 'victoryPoint').length;
  let held = 0; // VP cards I expect in the other players' hands
  for (const k in w.hidden || {}) if (Number(k) !== w.you) held += w.hidden[k] || 0;
  return Math.min(1, Math.max(0, VP_CARDS - mine - held) / deck);
}

/** winNowChance where q may also buy action cards this turn, each a VP card with
 * deckVpChance. Best over every build order (the player sees each card before
 * the next choice, so this slightly understates them). */
function winNowBuying(w, q, hand, target, n) {
  const ends = [];
  reachNow(w, q, hand, { buy: true, ends });
  const p = n > 0 ? Math.min(0.999, ((w.hidden && w.hidden[q]) || 0) / n) : 0;
  const pd = deckVpChance(w);
  let best = 0;
  const seen = new Set();
  for (const [vp, b] of ends) {
    const key = vp * 8 + b;
    if (seen.has(key)) continue;
    seen.add(key);
    const need = target - vp;
    // Held cards and bought cards: sum of two binomials reaching `need`.
    let pr = 0;
    for (let k = 0; k <= b; k++) pr += choose(b, k) * pd ** k * (1 - pd) ** (b - k) * atLeast(n, p, need - k);
    if (pr > best) best = pr;
  }
  return Math.min(1, best);
}

/**
 * How much a trade raises the current player's chance of winning on the spot.
 * w: before; q: the player whose turn it is; handBefore/handAfter: their hand.
 */
export function winNowGain(w, q, handBefore, handAfter, opts = {}) {
  if (q !== w.current && !opts.offTurn) return 0;
  const a = winNowChance(w, q, handAfter, opts);
  if (a <= 0) return 0;
  return a - winNowChance(w, q, handBefore, opts);
}
