// Tradefolk bot: heuristic player. botAction(view, p) -> action | null.
// Core rules are played with heuristics; plugin decisions use the module's own bot (if any)
// or a generic chooser driven by view.ui descriptors.
import { RES, TERRAIN_RES, pips, handSize } from './constants.js';
import * as R from './rules.js';
import { MODS } from './mods/index.js';
import { strongAction } from './bot-strong.js';
import { SAM_LEVEL_IDS } from './sambot/levels.js';
import { N } from './names.js';

// SamBot is big (170 KB on the wire), so it is plugged in by bot.js. Until then its levels play as the Classic hard bot.
let samStart = null;
export function useSam(start) { samStart = start; }
export const samReady = () => !!samStart;
export const isSam = (level) => /^sam\d+(max)?$/.test(level);

const counts = new Map();
const sum = (o) => Object.values(o || {}).reduce((t, x) => t + (x || 0), 0);
const missing = (hand, cost) => { const m = {}; for (const r in cost) if ((hand[r] || 0) < cost[r]) m[r] = cost[r] - (hand[r] || 0); return m; };
const vpOf = (v, o) => v.players[o].vp || 0;
const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)];
const activeMods = (v) => Object.keys(MODS).filter((id) => v.config.modules[id] && !MODS[id].info.disabled).map((id) => MODS[id]);

function hexRes(h) { return TERRAIN_RES[h.terrain]; }

// Legal-move lists for the decision in progress (botAction starts a fresh memo): the normal bot asks for
// the same lists several times per move.
let memo = null;
function legal(fn, v, p) {
  if (!memo || memo.v !== v || memo.p !== p) return fn(v, p);
  let l = memo.lists.get(fn);
  if (!l) memo.lists.set(fn, (l = fn(v, p)));
  return l;
}

function vertexScore(v, vert, p, extra = {}) {
  const have = extra.have instanceof Set ? extra.have : new Set(extra.have || []);
  let s = 0; const types = new Set();
  for (const hid of vert.hexes) {
    const h = v.board.hexes[hid];
    if (!R.isLandHex(h) || h.terrain === 'desert') continue;
    const r = hexRes(h);
    s += pips(h.number) * (h.terrain === 'gold' ? 0.8 : r ? 1 : 0.3);
    if (r) types.add(r);
  }
  for (const r of types) s += have.has(r) ? 0.4 : 3.5;
  if (vert.harbor != null) {
    const t = v.board.harbors[vert.harbor].type;
    if (t === 'any') s += 1.5;
    else {
      s += 0.8;
      for (const hid of vert.hexes) { const h = v.board.hexes[hid]; if (hexRes(h) === t) s += pips(h.number) * 0.4; }
    }
  }
  return s;
}

function ownRes(v, p) {
  const out = new Set();
  for (const k in v.buildings) if (v.buildings[k].p === p) for (const hid of v.board.vertices[k].hexes) { const r = hexRes(v.board.hexes[hid]); if (r) out.add(r); }
  return out;
}

function validSpot(v, id) {
  const vert = v.board.vertices[id];
  return R.distanceOk(v, id) && !(v.vblocked && v.vblocked[id]) && vert.hexes.some((h) => R.isLandHex(v.board.hexes[h]));
}

// spot(id) -> score of a free settlement spot, or null where none can go. Cached for one decision.
function spotScorer(v, p) {
  const have = ownRes(v, p), cache = new Map();
  return (id) => {
    let s = cache.get(id);
    if (s === undefined) { s = validSpot(v, id) ? vertexScore(v, v.board.vertices[id], p, { have }) : null; cache.set(id, s); }
    return s;
  };
}

function edgeValue(v, e, spot, skipVertex) {
  let best = -99;
  const fogAt = (hs) => hs.some((h) => v.board.hexes[h].terrain === 'fog');
  if (fogAt(v.board.edges[e].hexes)) best = 2.5;
  for (const a of v.board.edges[e].v) {
    if (best < 1.5 && fogAt(v.board.vertices[a].hexes)) best = 1.5;
    if (a === skipVertex) continue;
    const sa = spot(a);
    if (sa !== null) best = Math.max(best, sa);
    for (const w of v.board.vertices[a].adj) { const sw = spot(w); if (sw !== null) best = Math.max(best, sw - 2); }
  }
  return best;
}

function bestEdge(v, p, roads, ships, skipVertex) {
  const spot = spotScorer(v, p);
  let best = null, bs = -Infinity;
  for (const e of roads) { const s = edgeValue(v, e, spot, skipVertex) + 0.3; if (s > bs) { bs = s; best = { type: 'road', e }; } }
  for (const e of ships) { const s = edgeValue(v, e, spot, skipVertex); if (s > bs) { bs = s; best = { type: 'ship', e }; } }
  // Nothing open within two edges (another island across the sea, or the far side of the board):
  // take the edge that brings the network one step closer to the nearest open spot.
  if (bs <= 0 && (roads.length || ships.length)) {
    const dist = spotDistances(v, spot, skipVertex), mine = new Set();
    for (const k in v.buildings) if (v.buildings[k].p === p) mine.add(+k);
    for (const pieces of [v.roads, v.ships]) for (const e in pieces) if ((pieces === v.ships ? pieces[e].p : pieces[e]) === p) for (const x of v.board.edges[e].v) mine.add(x);
    // An edge counts when its new end is closer to a spot than the end it grows from.
    for (const [list, type, bonus] of [[roads, 'road', 0.05], [ships, 'ship', 0]]) for (const e of list) {
      const [x, y] = v.board.edges[e].v, from = mine.has(x) ? x : y, to = from === x ? y : x;
      if (mine.has(to)) continue;
      const d = dist.get(to) ?? Infinity;
      if (d < (dist.get(from) ?? Infinity)) { const s = 0.5 + bonus - d * 0.01; if (s > bs) { bs = s; best = { type, e }; } }
    }
  }
  return best && { ...best, score: bs };
}
// Edges from each vertex to the nearest open settlement spot. Ignores who owns what on the way:
// it only has to point the right way, and each step is still checked for legality when built.
function spotDistances(v, spot, skipVertex) {
  const dist = new Map(), q = [];
  v.board.vertices.forEach((_, id) => { if (id !== skipVertex && spot(id) !== null) { dist.set(id, 0); q.push(id); } });
  for (let i = 0; i < q.length; i++) {
    const a = q[i], d = dist.get(a) + 1;
    for (const w of v.board.vertices[a].adj) if (!dist.has(w)) { dist.set(w, d); q.push(w); }
  }
  return dist;
}

// cheapest-missing build target -> cost object
function target(v, p) {
  const c = v.costs, h = v.hand;
  const opts = [];
  if (legal(R.legalCities, v, p).length) opts.push(['city', c.city]);
  if (legal(R.legalSettlements, v, p).length) opts.push(['settlement', c.settlement]);
  if (v.devEnabled && v.deckCount > 0) opts.push(['devCard', c.devCard]);
  // Roads and ships only count when one leads somewhere. An affordable road to nowhere would otherwise
  // stop the bot trading for what it does need (ore for a city, say).
  const useful = (roads, ships) => { const be = (roads.length || ships.length) && bestEdge(v, p, roads, ships); return !!be && be.score > 0; };
  if (useful(legal(R.legalRoads, v, p), [])) opts.push(['road', c.road]);
  if (c.ship && v.config.modules.seafarers && useful([], legal(R.legalShips, v, p))) opts.push(['ship', c.ship]);
  if (!opts.length) return { kind: null, cost: {} };
  let best = null, bm = Infinity;
  opts.forEach(([k, cost], i) => { const m = sum(missing(h, cost)) + i * 0.4; if (m < bm) { bm = m; best = { kind: k, cost }; } });
  return best;
}

function bestVertex(v, p, list) {
  const have = ownRes(v, p);
  let best = null, bs = -Infinity;
  for (const id of list) { const s = vertexScore(v, v.board.vertices[id], p, { have }); if (s > bs) { bs = s; best = id; } }
  return best;
}

function hexHurt(v, p, hid) {
  const h = v.board.hexes[hid];
  let s = 0, self = false;
  if (R.isLandHex(h)) {
    for (const k of h.corners) { const b = v.buildings[k]; if (!b) continue; if (b.p === p) self = true; else s += (vpOf(v, b.p) + 1) ** 2 * (b.kind === 'settlement' ? 1 : 2) * Math.max(1, pips(h.number)); }
  } else {
    for (const e of h.sides) { const sh = v.ships[e]; if (!sh) continue; if (sh.p === p) self = true; else s += (vpOf(v, sh.p) + 1) ** 2; }
  }
  return { s, self };
}

function pickRobber(v, p) {
  const legal = R.legalRobberHexes(v, p);
  let land = null, ls = 0, sea = null, ss = 0, anyLand = null, any = null;
  for (const id of legal) {
    const h = v.board.hexes[id], { s, self } = hexHurt(v, p, id);
    if (any == null) any = id;
    if (R.isLandHex(h)) {
      if (!self) { if (anyLand == null) anyLand = id; if (s > ls) { ls = s; land = id; } }
    } else if (!self && s > ss) { ss = s; sea = id; }
  }
  return land ?? sea ?? anyLand ?? any;
}

function pickRes(v, p, k, preferCost, bankLimit, types = RES) {
  const out = {}; const bank = { ...(bankLimit || v.bank) };
  const want = preferCost ? Object.keys(missing(v.hand, preferCost)).filter((r) => types.includes(r)) : [];
  const order = [...want, ...types.filter((r) => !want.includes(r))];
  let left = k, guard = 0;
  while (left > 0 && guard++ < 40) {
    let took = false;
    for (const r of order) { if (left > 0 && bank[r] > 0) { out[r] = (out[r] || 0) + 1; bank[r]--; left--; took = true; if (!want.length || !want.includes(r)) break; } }
    if (!took) break;
  }
  return out;
}

function respondTrade(v, p) {
  const t = v.trade;
  if (!t || t.from === p || (t.to && !t.to.includes(p)) || t.responses[p]) return null;
  const tg = target(v, p), need = missing(v.hand, tg.cost);
  const gives = Object.keys(t.give).some((r) => t.give[r] && need[r]);
  let ok = gives && R.canAfford(v.hand, t.get);
  if (ok) for (const r in t.get) if (t.get[r] && v.hand[r] - t.get[r] < (tg.cost[r] || 0)) ok = false;
  return { type: 'respondTrade', accept: !!ok, id: t.id };
}

// ---------------------------------------------------------------- generic plugin decisions
function fillPicks(v, p, desc) {
  const a = { ...desc.action };
  for (const pk of desc.picks || []) {
    if (pk.kind === 'cards') {
      const src = pk.from === 'bank' ? v.bank : v.hand;
      const types = pk.types || v.res || RES;
      if (pk.from === 'bank') a[pk.key] = pickRes(v, p, pk.count, target(v, p).cost, src, types);
      else { // give away what we have most of
        const h = { ...src }, out = {};
        for (let i = 0; i < pk.count; i++) { const r = types.filter((x) => h[x] > 0).sort((x, y) => h[y] - h[x])[0]; if (!r) break; h[r]--; out[r] = (out[r] || 0) + 1; }
        a[pk.key] = out;
      }
    } else {
      const opts = pk.options || [];
      if (!opts.length) return null;
      const o = pickOne(opts);
      a[pk.key] = o && typeof o === 'object' && 'value' in o ? o.value : o;
    }
  }
  return a;
}
function modulePrompt(v, p) {
  const pr = v.ui && v.ui.prompt;
  if (!pr) return null;
  for (const m of activeMods(v)) if (typeof m.bot === 'function') { const a = m.bot(v, p, { prompt: true, R, pickRes, bestVertex, bestEdge, target, missing }); if (a) return a; }
  const opts = (pr.actions || []).filter((d) => d.enabled !== false);
  if (!opts.length) return null;
  return fillPicks(v, p, opts[0]);
}
function moduleMain(v, p, windowOnly) {
  for (const m of activeMods(v)) if (typeof m.bot === 'function') {
    const a = m.bot(v, p, { prompt: false, windowOnly, R, pickRes, bestVertex, bestEdge, target, missing });
    if (a) return a;
  }
  return null;
}

// ---------------------------------------------------------------- core turn
function tryBuilds(v, p, windowOnly) {
  const c = v.costs, h = v.hand;
  const cities = legal(R.legalCities, v, p);
  if (cities.length && R.canAfford(h, c.city)) return { type: 'build', kind: 'city', at: bestVertex(v, p, cities) };
  const st = legal(R.legalSettlements, v, p);
  if (st.length && R.canAfford(h, c.settlement)) return { type: 'build', kind: 'settlement', at: bestVertex(v, p, st) };
  if (windowOnly) {
    if (v.devEnabled && v.deckCount > 0 && R.canAfford(h, c.devCard)) return { type: 'buyDev' };
    return moduleMain(v, p, true);
  }
  return false;
}

function main(v, p) {
  const h = v.hand, c = v.costs;
  const b = tryBuilds(v, p, false);
  if (b) return b;
  const mods = v.config.modules;
  const mm = moduleMain(v, p, false);
  if (mm) return mm;
  const roads = legal(R.legalRoads, v, p), ships = legal(R.legalShips, v, p);
  const flags = v.turnFlags;
  if ((roads.length || ships.length) && legal(R.legalSettlements, v, p).length < 2) {
    const be = bestEdge(v, p, R.canAfford(h, c.road) ? roads : [], R.canAfford(h, c.ship) ? ships : []);
    if (be && be.score > 0 && (R.canAfford(h, c.road) || R.canAfford(h, c.ship))) return { type: 'build', kind: be.type, at: be.e };
  }
  if (v.devEnabled && v.deckCount > 0 && R.canAfford(h, c.devCard)) return { type: 'buyDev' };
  if (mods.seafarers && !flags.shipMoved && legal(R.legalSettlements, v, p).length < 2) {
    const spot = spotScorer(v, p);
    for (const e of R.movableShips(v, p)) {
      const cur = edgeValue(v, e, spot);
      let bt = null, bv = cur + 1;
      for (const t of R.shipTargets(v, p, e)) { const x = edgeValue(v, t, spot); if (x > bv) { bv = x; bt = t; } }
      if (bt != null) return { type: 'moveShip', from: e, to: bt };
    }
  }
  const tg = target(v, p);
  // one bank trade toward the cheapest missing build
  {
    const miss = missing(h, tg.cost), mk = Object.keys(miss);
    if (tg.kind && mk.length) {
      const rates = v.rates || R.bankRates(v, p);
      let give = null, gs = 0;
      for (const r of Object.keys(rates)) {
        const spare = (h[r] || 0) - (tg.cost[r] || 0);
        if (spare >= rates[r] && !miss[r] && (spare / rates[r]) > gs) { gs = spare / rates[r]; give = r; }
      }
      const want = mk.find((r) => v.bank[r] > 0);
      if (give && want) return { type: 'bankTrade', give: { [give]: rates[give] }, get: { [want]: 1 } };
    }
  }
  // Action cards (one per turn, not bought this turn)
  if (v.devEnabled && !flags.devPlayed) {
    const playable = (t) => (v.dev || []).some((x) => x.type === t && x.turn < v.turn);
    if (playable('roadBuilding') && (roads.length || ships.length)) { const be = bestEdge(v, p, roads, ships); if (be && be.score > 0) return { type: 'playDev', card: 'roadBuilding' }; }
    if (playable('yearOfPlenty') && sum(v.bank) >= 2) { const cards = pickRes(v, p, 2, tg.cost); if (sum(cards) === 2) return { type: 'playDev', card: 'yearOfPlenty', cards }; }
    if (playable('monopoly') && handSize(h) < 6) {
      const others = v.players.reduce((t, o, i) => t + (i === p ? 0 : o.handCount), 0);
      if (others >= 6) {
        const m = Object.keys(missing(h, tg.cost)).find((r) => RES.includes(r)) || RES.slice().sort((a, b) => (h[a] || 0) - (h[b] || 0))[0];
        return { type: 'playDev', card: 'monopoly', res: m };
      }
    }
    if (playable('soldier') && v.robber != null && v.board.hexes[v.robber].corners.some((k) => v.buildings[k] && v.buildings[k].p === p)) return { type: 'playDev', card: 'soldier' };
  }
  return { type: 'endTurn' };
}

function decide(v, p) {
  if (v.phase === 'over') return null;
  // A plugin decision waiting on me comes first.
  if (v.ui && v.ui.prompt) { const a = modulePrompt(v, p); if (a) return a; }
  switch (v.phase) {
    case 'setup': {
      if (v.current !== p) return null;
      if (v.pending.step === 'settlement') return { type: 'placeSettlement', vertex: bestVertex(v, p, legal(R.legalSettlements, v, p)) };
      const be = bestEdge(v, p, legal(R.legalRoads, v, p), legal(R.legalShips, v, p), null);
      if (!be) return null;
      return { type: be.type === 'road' ? 'placeRoad' : 'placeShip', edge: be.e };
    }
    case 'roll': {
      if (v.current !== p) return null;
      if (v.devEnabled && v.robber != null && (v.dev || []).some((x) => x.type === 'soldier' && x.turn < v.turn) && !v.turnFlags.devPlayed
        && v.board.hexes[v.robber].corners.some((k) => v.buildings[k] && v.buildings[k].p === p)) return { type: 'playDev', card: 'soldier' };
      return { type: 'roll' };
    }
    case 'discard': {
      let n = v.pending.need[p]; if (!n) return null;
      const hand = { ...v.hand }, cards = {};
      const types = Object.keys(hand);
      while (n-- > 0) { const r = types.reduce((a, b) => (hand[b] > hand[a] ? b : a)); hand[r]--; cards[r] = (cards[r] || 0) + 1; }
      return { type: 'discard', cards };
    }
    case 'gold': {
      const n = v.pending.need[p]; if (!n) return null;
      const k = Math.min(n, RES.reduce((t, r) => t + (v.bank[r] || 0), 0));
      return { type: 'chooseGold', cards: pickRes(v, p, k, target(v, p).cost) };
    }
    case 'steal': {
      if (v.current !== p) return null;
      const vic = v.pending.victims.slice().sort((a, b) => vpOf(v, b) - vpOf(v, a));
      return { type: 'steal', victim: vic[0] };
    }
    case 'robber': {
      if (v.current !== p) return null;
      return { type: 'moveRobber', hex: pickRobber(v, p) };
    }
    case 'roadBuilding': {
      if (v.current !== p) return null;
      const be = bestEdge(v, p, legal(R.legalRoads, v, p), legal(R.legalShips, v, p));
      return be ? { type: 'build', kind: be.type, at: be.e } : { type: 'skip' };
    }
    case 'window': {
      if (v.pending.order[v.pending.idx] !== p) return null;
      return tryBuilds(v, p, true) || { type: 'windowDone' };
    }
    case 'main': {
      if (v.current !== p) return respondTrade(v, p);
      return main(v, p);
    }
  }
  return null;
}

// Bot strengths. sam1..sam10 are SamBot (shared/sambot): a learned model that also trades with people.
// sam10max is the strongest: at 3-4 seats without modules it is level 10 that plays close moves out to see
// what comes of them (sambot/playout.js, about a second for such a move); elsewhere SamBot's max mode, which
// plays only to win and trades harder. Expansion prompts SamBot doesn't
// handle go to the classic 'hard' bot. The classic bots: 'hard' scores
// every candidate move with a position evaluator (shared/bot-strong.js), 'easy' is 'normal' with slack.
// Ranked play reads each id's rating from data/ranked/anchors.json, so keep the ids as they are.
// Without SamBot's levels (sambot/levels.js empty) only the Classic bots show.
const HAS_SAM = SAM_LEVEL_IDS.length > 0;
export const BOT_LEVELS = [
  ...SAM_LEVEL_IDS.map((l) => ({ id: 'sam' + l, label: `${N('botLevel')} ${l}`, sam: l })),
  ...(HAS_SAM ? [{ id: 'sam10max', label: N('botMax'), sam: 10 }] : []),
  { id: 'easy', label: `${N('botClassic')} ${N('botEasy')}` },
  { id: 'normal', label: `${N('botClassic')} ${N('botMedium')}` },
  { id: 'hard', label: `${N('botClassic')} ${N('botHard')}` },
];
// The choice in the lobby and in practice: two strengths. The other levels stay for stand-ins, ranked and older rooms.
export const BOT_PRESETS = HAS_SAM ? [
  { id: 'sam10', label: N('botNormal') },
  { id: 'sam10max', label: N('botMax') },
] : [
  { id: 'normal', label: N('botNormal') },
  { id: 'hard', label: N('botMax') },
];
export const DEFAULT_BOT = BOT_PRESETS[0].id;
export const botLabel = (id) => (BOT_PRESETS.find((l) => l.id === id) || BOT_LEVELS.find((l) => l.id === id) || {}).label || id;

// opts.ratings: { seat: rating } in ranked games, so SamBot can weigh strong players as bigger threats.
// opts.gameId: a stable id per game, so SamBot's per-game memory never mixes two games.
// opts.max: in the server's thread, how Max plays the base game at 3-4 seats instead of with PLAYOUTS, or what it adds in an expansion (server/max).
export function botAction(view, p, level = 'normal', opts = {}) {
  const job = botStart(view, p, level, opts);
  while (!job.done) job.step(8);
  return job.act;
}
export const PLAYOUTS = { n1: 24, n2: 72, turns: 16, mine: true, others: true, full: { samples: 16, turns: 8 } }; // full: my own seat with its forecast for 8 turns: varied +1.9 ±0.8 more. Before that, with 5 offers in 3 waits, against level 10: varied +4.0 ±1.5 (71.8%); the max mode on the same boards: +0.1 ±1.6
const playsOut = (v) => v.players.length >= 3 && v.players.length <= 4 && !Object.values(v.config?.modules || {}).some((x) => x === true);
// Five or more in the base game: level 10's play. The max mode, used there until 12/30, lacks its later parts and lost to it 375 wins to 594 (1,081 games
// of 6), and with those parts added 664 to 738 (5, 6 and 8). Playouts are not measured at these sizes.
const bigBase = (v) => v.players.length > 4 && !Object.values(v.config?.modules || {}).some((x) => x === true);
/** botAction in slices, for a server with other games to run: { act, done, step(n) } (sambot/index.js samStart). think.js runs it. */
export function botStart(view, p, level = 'normal', opts = {}) {
  let job = null;
  const act = decideFor(view, p, level, opts, (j) => { job = j; });
  return job || { act, done: true, step: () => true };
}
function decideFor(view, p, level, opts, later) {
  if (!view || view.phase === 'over') return null;
  // Moves this turn, per game and seat: one server runs many rooms, and their counts must not mix.
  const pre = `${opts.gameId ?? ''}|${p}|`;
  const key = pre + view.turn;
  let st = counts.get(key);
  if (!st) {
    for (const k of counts.keys()) if (k.startsWith(pre)) counts.delete(k);
    if (counts.size > 4000) for (const k of [...counts.keys()].slice(0, 1000)) counts.delete(k); // games that ended
    st = { n: 0 }; counts.set(key, st);
  }
  if (st.n >= 30) {
    st.n++;
    if (view.phase === 'window') return { type: 'windowDone' };
    if (view.phase === 'main' && view.current === p) return { type: 'endTurn' };
  }
  memo = { v: view, p, lists: new Map() };
  const sam = /^sam(\d+)(max)?$/.exec(level);
  if (sam && samStart) {
    const so = { ratings: opts.ratings, gameId: opts.gameId };
    const job = samStart(view, p, !sam[2] ? { ...so, level: Number(sam[1]) } : playsOut(view) ? { ...so, level: 10, ...(opts.max || { playouts: PLAYOUTS }) } : bigBase(view) ? { ...so, level: 10 } : { ...so, mode: 'max', ...(opts.max || {}) }), a = job.act;
    if (!job.done) later(job);
    if (a && a.type === 'wait') return a; // waiting for answers to its own offer: not a move, so not counted
    st.n++;
    if (a !== undefined) return a;
    const b = strongAction(view, p, BASE);
    return b !== undefined ? b : decide(view, p);
  }
  st.n++;
  if (level === 'hard' || sam) { const a = strongAction(view, p, BASE); if (a !== undefined) return a; }
  if (level === 'easy') { const a = easy(view, p); if (a) return a; }
  return decide(view, p);
}
export function resetBot() { counts.clear(); }

// Easy: the normal bot, but it often stops a turn early and picks openings loosely.
function easy(v, p) {
  if (v.phase === 'main' && v.current === p && Math.random() < 0.35) return { type: 'endTurn' };
  if (v.phase === 'setup' && v.pending && v.pending.step === 'settlement' && v.current === p) {
    const spots = legal(R.legalSettlements, v, p);
    if (spots.length) {
      const ranked = spots.map((id) => [id, vertexScore(v, v.board.vertices[id], p)]).sort((a, b) => b[1] - a[1]);
      return { type: 'placeSettlement', vertex: pickOne(ranked.slice(0, Math.max(1, Math.ceil(ranked.length / 2))))[0] };
    }
  }
  return null;
}

// What the strong bot borrows from this one (module prompts, generic pickers, fallbacks).
const BASE = { decide, modulePrompt, moduleMain, fillPicks, vertexScore, bestEdge, pickRes };
