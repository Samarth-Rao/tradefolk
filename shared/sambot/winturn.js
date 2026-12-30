// A forced win on my own turn. The turn search (index.js) looks 3 moves ahead and counts every bank
// trade as a move, so it misses wins that take more: trade, trade, trade, city. In 4,000 paired games
// against three hard bots the bot lost 41 games it could have won on the spot (catanai/research/
// REPORT.md, section 23). winLine finds such a line by a small exact search and index.js myTurn
// plays it, one action a call.
//
// What a line may hold: cities, settlements and roads (for Longest Road, or to open a settlement
// spot), each on a legal place as the position stands after the builds before it. The whole line is
// paid from my hand: what one build lacks is bought at the bank with cards no build of the line
// needs, so the trades can come in any order. It does not buy action cards (their kind is luck) and
// does not trade with players. Whoever is on turn wins on reaching the target, so every action of
// the line is safe to play.
//
// Cost: the search is bounded by a work budget shared by all calls of one decision (a position looked
// at or a road tried costs 1); a line it has no budget left to find is simply not played.

import * as R from '../rules.js';
import { RES, LONGEST_ROAD_MIN } from '../constants.js';
import { build, canPay } from './sim.js';

export const WORK = 150; // positions and roads one decision may look at

const size = (cost) => { let n = 0; for (const r in cost) n += cost[r]; return n; };
const add = (a, c) => { const o = { ...a }; for (const r in c) o[r] = (o[r] || 0) + c[r]; return o; };

// The positions a search reaches do not depend on the hand (every build in it is free; pays() counts the
// cards), so calls that try other hands on one board share them. A node: a position, its legal places
// and the positions after its builds, each worked out once.
const nodeOf = (x) => ({ x, city: undefined, sett: undefined, setts: -1, roads: null, kids: new Map(), trades: null });
// The positions of a line follow from the pieces, my points and Longest Road (in the base game): calls on one position
// share them, and so do later decisions while the pieces objects are the same ones (they are never changed in place).
const roots = new WeakMap(); // w.roads -> nodes
function rootOf(w) {
  if (!w.roads || w.sea || w.onBuilt || w.ph || w.noAwards || w.noRoads || w.lenBonus) return nodeOf(w);
  let l = roots.get(w.roads);
  if (!l) roots.set(w.roads, l = []);
  const lr = w.awards ? w.awards.longestRoad : null;
  for (const { x, node } of l) if (x.buildings === w.buildings && x.you === w.you && x.vpTotal === w.vpTotal && x.vpTarget === w.vpTarget && x.board === w.board && (x.awards ? x.awards.longestRoad : null) === lr && x.phase === w.phase && x.pending === w.pending && x.vblocked === w.vblocked) return node;
  const node = nodeOf(w);
  if (l.length >= 8) l.shift();
  l.push({ x: w, node });
  return node;
}
function kid(nd, me, kind, at) {
  const key = kind[0] + at; // c, s, r + place
  let k = nd.kids.get(key);
  if (!k) nd.kids.set(key, k = nodeOf(build(nd.x, me, kind, at, { free: true })));
  return k;
}
const cityAt = (nd, me) => { if (nd.city === undefined) nd.city = R.legalCities(nd.x, me)[0] ?? null; return nd.city; };
function look(nd, me) { if (nd.setts < 0) { const l = R.legalSettlements(nd.x, me); nd.setts = l.length; nd.sett = l[0] ?? null; } return nd; }
const roadsAt = (nd, me) => nd.roads || (nd.roads = R.legalRoads(nd.x, me));

const roadsCount = (w) => !w.noAwards && !w.noRoads && !!w.awards && w.awards.longestRoad !== w.you;
// Lab (w.ph & PH_SPOT, forecast.js): where a settlement may score more than 1 (a new island +2, a caravan junction +1),
// the bound allows 3 points a build, and each settlement is tried on the spots that score most (spotFor).
const spotsVary = (w) => (w.ph & 128) && (w.sea || w.onBuilt);
/** The fewest cards any winning line from here can cost (a bound that needs no search); Infinity: too far, or won already. */
function leastCards(w) {
  const me = w.you, costs = w.costs, need = (w.vpTarget || 10) - (w.vpTotal || 0);
  if (!costs || !costs.road || !costs.settlement || !costs.city || need <= 0 || need > 5) return Infinity;
  // A point costs a settlement or a city, Longest Road (2 points) its roads.
  const perPoint = Math.min(size(costs.settlement), size(costs.city));
  let least = (spotsVary(w) ? Math.ceil(need / 3) : need) * perPoint;
  if (roadsCount(w)) {
    const holder = w.awards.longestRoad;
    const reach = Math.max(LONGEST_ROAD_MIN, holder != null ? (w.players[holder].roadLen || 0) + 1 : 0);
    const roads = Math.max(1, reach - (w.players[me].roadLen || 0));
    least = Math.min(least, roads * size(costs.road) + Math.max(0, need - 2) * perPoint);
  }
  return least;
}

/**
 * The first action (a build or a bank trade) of a line that wins this turn, or null.
 * w: my own position (w.you, w.hand, w.vpTotal: my points with my victory-point cards);
 * rates: my bank rates by resource; maxBuilds: the longest line looked at; budget: { n } work left
 * for this decision (shared between calls).
 */
export function winLine(w, rates, maxBuilds = 6, budget = { n: WORK }, root = null, hand = w.hand) { // root: nodeOf(a position that differs from w in my hand only); hand: another hand than w's
  const me = w.you, target = w.vpTarget || 10, costs = w.costs;
  const least = hand ? leastCards(w) : Infinity;
  if (least === Infinity) return null;
  const H = {};
  let cards = 0;
  for (const r of RES) { H[r] = Math.floor((hand[r] || 0) + 1e-9); cards += H[r]; }
  if (cards < least) return null;
  const roadsOn = roadsCount(w), spotVp = spotsVary(w);
  // Can my hand pay `sum` (the cost of several builds), buying what it lacks with what `sum` leaves over?
  const pays = (sum) => {
    let spare = 0, short = 0;
    for (const r of RES) {
      const d = H[r] - (sum[r] || 0);
      if (d >= 0) { const k = rates && rates[r]; if (k > 0) spare += Math.floor(d / k); } else { if ((w.bank[r] || 0) < -d) return false; short -= d; }
    }
    return short <= spare;
  };
  const dfs = (nd, sum, left) => { // the builds of a winning line from the node's position, or null
    const x = nd.x;
    if ((x.vpTotal || 0) >= target) return [];
    if (left <= 0 || budget.n <= 0) return null;
    budget.n--;
    const pieces = x.players[me].piecesLeft || {};
    const opts = [];
    if (pieces.city > 0) { const s2 = add(sum, costs.city); if (pays(s2)) { const at = cityAt(nd, me); if (at !== null) opts.push(['city', at, s2]); } }
    if (pieces.settlement > 0) { const s2 = add(sum, costs.settlement); if (pays(s2)) { const at = spotVp ? spotFor(x, me, budget) : look(nd, me).sett; if (at !== undefined && at !== null) opts.push(['settlement', at, s2]); } }
    if (pieces.road > 0 && !x.noRoads) {
      const s2 = add(sum, costs.road);
      // A road only where it can matter: Longest Road still within the line, or no place for a settlement yet.
      const holder = x.awards ? x.awards.longestRoad : null;
      const reach = Math.max(LONGEST_ROAD_MIN, holder != null && holder !== me ? (x.players[holder].roadLen || 0) + 1 : 0);
      const award = roadsOn && holder !== me && reach - (x.players[me].roadLen || 0) <= left;
      const spot = pieces.settlement > 0 && left >= 2 && look(nd, me).setts === 0;
      if ((award || spot) && pays(s2)) {
        let far = null, fv = -1, open = null, ov = 0;
        for (const e of roadsAt(nd, me)) {
          if (--budget.n < 0) break;
          const ny = kid(nd, me, 'road', e), y = ny.x;
          const v = (y.vpTotal || 0) * 100 + (y.players[me].roadLen || 0);
          if (award && v > fv) { fv = v; far = e; }
          if (spot) { const o = look(ny, me).setts; if (o > ov) { ov = o; open = e; } }
        }
        if (far !== null) opts.push(['road', far, s2]);
        if (open !== null && open !== far) opts.push(['road', open, s2]);
      }
    }
    for (const [kind, at, s2] of opts) {
      const rest = dfs(kid(nd, me, kind, at), s2, left - 1);
      if (rest) return [{ kind, at }, ...rest];
    }
    return null;
  };
  const line = dfs(root || rootOf(w), {}, maxBuilds);
  if (!line || !line.length) return null;
  const first = costs[line[0].kind];
  if (canPay(H, first)) return { type: 'build', kind: line[0].kind, at: line[0].at };
  // One bank trade toward the first build, paid with a card the whole line leaves over.
  const total = line.reduce((t, b) => add(t, costs[b.kind]), {});
  const lack = RES.find((r) => H[r] < (first[r] || 0));
  const src = RES.filter((r) => rates && rates[r] > 0 && H[r] - (total[r] || 0) >= rates[r]).sort((a, b) => rates[a] - rates[b])[0];
  if (!lack || !src) return null;
  return { type: 'bankTrade', give: { [src]: rates[src] }, get: { [lack]: 1 } };
}

/** The legal settlement spot (of the first SPOT_TRIES) that gives me the most points (module points via build: islandBonus, onBuilt). */
const SPOT_TRIES = 6;
function spotFor(x, me, budget) {
  const spots = R.legalSettlements(x, me);
  if (spots.length <= 1) return spots[0];
  let best = spots[0], bv = -Infinity;
  for (let i = 0; i < spots.length && i < SPOT_TRIES; i++) {
    if (--budget.n < 0) break;
    const v = build(x, me, 'settlement', spots[i], { free: true }).vpTotal || 0;
    if (v > bv) { bv = v; best = spots[i]; }
  }
  return best;
}

const getLists = [];
/** Every way to get m cards. */
function getsOf(m) {
  if (getLists[m]) return getLists[m];
  const gets = [];
  const pick = (from, left, got) => { // every multiset of m kinds
    if (left === 0) { gets.push({ ...got }); return; }
    for (let i = from; i < RES.length; i++) { got[RES[i]] = (got[RES[i]] || 0) + 1; pick(i, left - 1, got); if (--got[RES[i]] === 0) delete got[RES[i]]; }
  };
  pick(0, m, {});
  return (getLists[m] = gets);
}

/**
 * Player trades that complete a winning line this turn: [{ give, get }], up to `maxGet` cards got (one
 * card where one is enough, else two, else three) for one or two cards of one kind given, the fewest
 * given first. A line I can play without a trade is winLine's; this is for the
 * turns when one card from another player is all that is missing. Offered to the table, such a trade
 * costs nothing if nobody takes it (index.js winOffer).
 */
export function winTrades(w, rates, maxBuilds = 6, budget = { n: WORK }, maxGet = 1) {
  const least = leastCards(w), H = {};
  if (least === Infinity) return [];
  let cards = 0, key = 0;
  for (const r of RES) { H[r] = Math.floor((w.hand[r] || 0) + 1e-9); cards += H[r]; key = key * 32 + Math.min(31, H[r]); }
  for (const r of RES) key = key * 32 + Math.max(0, Math.min(31, (w.bank && w.bank[r]) || 0));
  // Asked again after every refused offer, and in every playout: the answer for these cards is kept with the position.
  const root = rootOf(w), known = root.trades || (root.trades = new Map()), k0 = known.get(key);
  if (k0 && k0.n === budget.n && k0.b === maxBuilds && k0.m === maxGet && RES.every((r) => k0.rates[r] === (rates && rates[r]))) { budget.n = k0.left; return k0.out; }
  const out = [], n0 = budget.n;
  for (let m = 1; m <= maxGet && !out.length; m++) {
    const gets = getsOf(m);
    for (const k of [1, 2]) {
      for (const g of RES) {
        if (H[g] < k || cards - k + m < least) continue;
        for (const get of gets) {
          if (get[g] || budget.n <= 0) continue;
          const hand = { ...H, [g]: H[g] - k };
          for (const r in get) hand[r] += get[r];
          if (winLine(w, rates, maxBuilds, budget, root, hand)) out.push({ give: { [g]: k }, get });
        }
      }
    }
  }
  known.set(key, { n: n0, b: maxBuilds, m: maxGet, rates: { ...rates }, left: budget.n, out });
  return out;
}
