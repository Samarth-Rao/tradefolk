// Playouts: a close choice between my best moves is played out with the game's own rules (engine.js), a few
// turns from each move, and what happens there is mixed with the score the search and the forecast gave.
//
// Only what the seat may know goes in. The others hold what the tracker counted (no playouts when a count is
// off), the action cards nobody has seen are shuffled again for every playout, and the dice and steals come
// from the playout's own random numbers, the same for every move compared. The bot's memories are swapped for
// the simulated game's while a playout runs (index.js withMemories); Math.random is not used up.
//
// The C++ in catanai/native/sam.cpp (playout, playoutPick) plays the same moves: keep the seeds and the order
// of every sum. Off by default (next.js nextOptions, playouts):
//   n1, n2   playouts of every move, then of the best two        turns   how far each goes
//   mine     1: my seat is a light SamBot (no forecast), 0: the hard bot        others  the same for the others
//   full     my seat plays with its forecast too, as in a real turn: { samples, turns } (index.js playOut)
//   prior    the score so far counts as this many playouts (8)   always  at every choice, not only close ones
//   lead     a lead over the second move that needs no playout (0.01)
//   race     in place of n1 and n2: rounds of 8 playouts (16 first) of every move left; a move this many standard errors behind the best
//            drops out, until one is left or each has had cap playouts (192)

import { RES, COSTS, DISCARD_OVER, scaleFor } from '../constants.js';
import { applyAction, whoMustAct, focusTrade } from '../engine.js';
import * as R from '../rules.js';
import { strongAction } from '../bot-strong.js';

export const playoutStats = { log: null }; // lab: set log to [] to get { ms, n } of every decision played out

const CLOSE = 0.01; // a lead over the second move that needs no playout, when search and forecast agree
const DECK = ['soldier', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'victoryPoint']; // the order the C++ sorts them in
const LUCK = { roll: 3, moveRobber: 5, steal: 6 }; // the actions that draw random numbers, by their C++ number
const BASE = { moduleMain: () => null }; // the hard bot asks the module bots at the end of its turn: none here

const mulberry = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const total = (h) => RES.reduce((t, r) => t + (h[r] || 0), 0);
const fiveOf = (h) => ({ wood: h.wood || 0, brick: h.brick || 0, wool: h.wool || 0, grain: h.grain || 0, stone: h.stone || 0 }); // in this order: a steal draws by it

/** The action cards nobody has shown me: the full deck less mine and those played. Null when more are missing than can be explained. */
function unseen(view, me, mem) {
  const deck = scaleFor(view.players.length).deck, left = DECK.map((k) => deck[k] || 0);
  const played = (mem && mem.played) || {};
  for (const c of view.dev || []) left[DECK.indexOf(c.type)]--;
  for (const pl of view.players) left[0] -= pl.soldiers || 0;
  for (let i = 1; i < 4; i++) left[i] -= played[DECK[i]] || 0;
  let extra = left.reduce((a, b) => a + b, 0) - (view.deckCount || 0);
  view.players.forEach((pl, q) => { if (q !== me) extra -= pl.devCount || 0; });
  // Cards played before I counted (after a restart): taken from the kinds with most left, as nobody knows better.
  for (; extra > 0; extra--) { let k = 1; for (let i = 2; i < 4; i++) if (left[i] > left[k]) k = i; left[k]--; }
  if (extra < 0 || left.some((n) => n < 0)) return null;
  return left.flatMap((n, i) => Array(n).fill(i));
}

/** The game as I know it, for the engine; null when the hands I counted do not add up. */
function knownState(view, me, est) {
  const players = [];
  for (let q = 0; q < view.players.length; q++) {
    const pl = view.players[q], hand = fiveOf(q === me ? view.hand : est[q] || {});
    if (q !== me && total(hand) !== (pl.handCount || 0)) return null;
    players.push({ name: 'P' + q, color: pl.color, isBot: true, hand, dev: q === me ? view.dev : Array(pl.devCount || 0).fill(null), soldiers: pl.soldiers || 0, vp: pl.vp || 0, roadLen: pl.roadLen || 0, islandVp: 0, bonusIslands: [], homeIslands: [] });
  }
  return {
    v: 0, boardV: view.boardV, config: view.config, vpTarget: view.vpTarget, board: view.board, hidden: {}, islands: {}, res: view.res, players,
    buildings: view.buildings, roads: view.roads, ships: {}, vpieces: {}, eblocked: {}, vblocked: {}, noRoads: {}, robber: view.robber, pirate: null,
    phase: view.phase, pending: null, stack: [], current: view.current, turn: view.turn, dice: view.dice, setupOrder: [], setupIdx: 0, bank: view.bank, bankMax: view.bankMax,
    devDeck: [], deckMax: view.deckMax, trades: [], trade: null, tradeSeq: 0, awards: view.awards, turnFlags: view.turnFlags, pairedFrom: null, log: [], winner: null, mod: {},
  };
}
/** A copy to play on. The board and the pieces are shared: step() replaces the pieces when they change, as the fast search expects. */
function copyState(s) {
  return { ...s, memo: { b: null, r: null, len: null, pts: null }, players: s.players.map((pl) => ({ ...pl, hand: { ...pl.hand }, dev: pl.dev.slice() })), bank: { ...s.bank }, awards: { ...s.awards }, turnFlags: { ...s.turnFlags }, stack: [], trades: [], log: [] };
}

/** What seat p sees, as engine.js viewFor in the base game, but sharing the state's objects (its reader changes none of them). */
function viewOf(s, p, lines) {
  const own = s.trades.length > 0;
  let l = s.same;
  if (!l || l.b !== s.buildings || l.r !== s.roads) l = s.same = sameOf(s);
  const me = s.players[p];
  let vp = me.vp, trades = s.trades;
  for (const c of me.dev) if (c.type === 'victoryPoint') vp++;
  if (own) trades = trades.map((x) => (x.from === p ? payable(x, me.hand) : x));
  const focus = own ? focusTrade(s, p) : null;
  return {
    v: s.v, boardV: s.boardV, config: s.config, vpTarget: s.vpTarget, board: s.board, you: p, res: s.res, buildings: s.buildings, roads: s.roads, ships: s.ships, vpieces: s.vpieces, eblocked: s.eblocked, vblocked: s.vblocked, noRoads: s.noRoads,
    robber: s.robber, pirate: null, phase: s.phase, pending: s.pending, current: s.current, turn: s.turn, dice: s.dice, bank: s.bank, bankMax: s.bankMax, deckCount: s.devDeck.length, deckMax: s.deckMax, devEnabled: true,
    trade: focus && trades.find((x) => x.id === focus.id), trades, awards: s.awards, turnFlags: s.turnFlags, winner: s.winner, specialBuild: !!s.config.variants.specialBuild, pairedOn: false, paired: null,
    players: s.players.map((pl, i) => ({ name: pl.name, color: pl.color, isBot: true, handCount: total(pl.hand), devCount: pl.dev.length, soldiers: pl.soldiers, vp: pl.vp, piecesLeft: l.left[i], roadLen: pl.roadLen, islandVp: 0 })),
    mod: {}, ui: NO_UI, hand: me.hand, dev: me.dev, vpTotal: vp, costs: COSTS, handLimit: DISCARD_OVER, rates: l.rates[p], same: l, lines, gameId: 'playout',
  };
}
/** What follows from the pieces on the board alone, worked out once while they stay (index.js prepare, legal). */
function sameOf(s) {
  const pks = new Map();
  return {
    b: s.buildings, r: s.roads, left: s.players.map((_, i) => R.piecesLeft(s, i)), rates: s.players.map((_, i) => R.bankRates(s, i)), legalCities: [], legalSettlements: [], legalRoads: [],
    pk(p, robber) { const k = robber * 8 + p; let t = pks.get(k); if (!t) pks.set(k, t = {}); return t; }, // the pieces token (sim.js)
  };
}
const NO_UI = { actions: [], prompt: null };
/** My offer as I see it: a counter I cannot pay reads as a no (engine.js tradesFor). */
function payable(x, hand) {
  const no = Object.keys(x.responses).filter((q) => x.responses[q] === 'counter' && x.counters[q] && !R.canAfford(hand, x.counters[q].give));
  if (!no.length) return x;
  const y = { ...x, responses: { ...x.responses }, counters: { ...x.counters } };
  for (const q of no) { y.responses[q] = 'decline'; delete y.counters[q]; }
  return y;
}

/** One playout of `act`: 1 or 0 when the game ends in it, else my win chance where it stops; -1 when a move was refused. */
function playout(J, cfg, s, act, seed) {
  const { me, act: sam } = J, end = s.turn + cfg.turns, fullTo = cfg.full ? s.turn + (cfg.full.turns || Infinity) : -1, lines = [];
  const cnt = {}, calls = s.players.map(() => ({ turn: -1, n: 0 }));
  let turn = -1, guard = 0;
  const step = (p, a) => {
    if (turn !== s.turn) { turn = s.turn; cnt.roll = cnt.moveRobber = cnt.steal = 0; }
    if (a.type === 'build') {
      if (a.kind === 'road') s.roads = { ...s.roads };
      else { s.buildings = { ...s.buildings }; if (a.kind === 'city' && s.buildings[a.at]) s.buildings[a.at] = { ...s.buildings[a.at] }; }
    }
    const t = LUCK[a.type];
    let r;
    if (t) {
      const real = Math.random;
      Math.random = mulberry(Math.imul(seed, 0x2545F491) ^ Math.imul(s.turn + 1, 0x27D4EB2F) ^ Math.imul(++cnt[a.type], 0x165667B1) ^ Math.imul(t + 1, 0x9E3779B1));
      try { r = applyAction(s, p, a); } finally { Math.random = real; }
    } else r = applyAction(s, p, a);
    for (const e of s.log) lines.push(e);
    s.log.length = 0;
    return !!r.error;
  };
  const see = (p) => viewOf(s, p, lines);
  if (step(me, act)) return -1;
  while (s.phase !== 'over' && s.turn < end && guard++ < 2000) {
    const who = whoMustAct(s);
    if (s.trades.length && who.length > 1) who.push(who.shift()); // answers before the one who asks
    for (const p of who) {
      if (!whoMustAct(s).includes(p)) continue;
      const v = see(p);
      let a = (p === me ? cfg.mine : cfg.others) ? sam(v, p, p === me && s.turn < fullTo) : undefined;
      if (a === undefined) {
        const c = calls[p];
        if (c.turn !== s.turn) { c.turn = s.turn; c.n = 0; }
        a = ++c.n > 30 && s.phase === 'main' && s.current === p ? { type: 'endTurn' } : strongAction(v, p, BASE);
      }
      if (a && a.type === 'wait') continue;
      if (!a || step(p, a)) return -1;
      if (s.phase === 'over') break;
    }
  }
  if (s.phase === 'over') return s.winner === me ? 1 : 0;
  return J.worth(see(me), Object.fromEntries(s.players.map((pl, q) => [q, pl.hand])));
}

/**
 * The choice between cands ([{ m, prior }]) as a job: { move, act, done, step(n) }. J (index.js playOut): the
 * view, what the seat knows and how its bots play. close: the search and the forecast agree on the best move.
 */
export function playoutJob(J) {
  const cfg = { n1: 8, n2: 24, turns: 16, mine: true, others: true, ...J.cfg }, { view, me } = J, n0 = cfg.prior > 0 ? cfg.prior : 8;
  const c = J.cands.map(({ m, prior }, k) => ({ k, m, prior, sum: 0, n: 0, tried: 0, v: [] })).sort((a, b) => b.prior - a.prior || a.k - b.k);
  const job = { move: c[0].m, act: c[0].m.act, done: true, playouts: 0, ms: 0, step: () => true };
  if (!cfg.always && J.close && c[0].prior - c[1].prior >= (cfg.lead || CLOSE)) return job;
  const base = J.mem && knownState(view, me, J.est), pool = base && unseen(view, me, J.mem);
  if (!pool) return job;
  const run = (x, k) => {
    const seed = Math.imul(Math.imul(view.turn, 7919) + Math.imul(me, 104729) + k | 0, 0x9E3779B1) ^ 0x51ED270B;
    const s = copyState(base), u = pool.slice(), r = mulberry(seed);
    for (let i = u.length; i > 1; i--) { const j = Math.floor(r() * i), t = u[i - 1]; u[i - 1] = u[j]; u[j] = t; }
    let at = 0;
    s.players.forEach((pl, q) => { if (q !== me) pl.dev = pl.dev.map(() => ({ type: DECK[u[at++]], turn: -1 })); });
    s.devDeck = u.slice(at).map((i) => DECK[i]);
    const v = J.run(J.begin(s.players.map((pl) => pl.hand), !!cfg.others), () => playout(J, cfg, s, x.m.act, seed));
    if (cfg.race > 0) x.v.push(v);
    if (v >= 0) { x.sum += v; x.n++; }
    x.tried++;
    job.playouts++;
  };
  const score = (x) => { const a = x.n / (x.n + n0); return x.n ? (1 - a) * x.prior + a * x.sum / x.n : x.prior; };
  if (cfg.race > 0) return race(job, c, cfg, run, score);
  let left = c, k = 0, i = 0, upTo = cfg.n1;
  // The highest and lowest score x can still end this round with (score is (n0 * prior + sum) / (n + n0)). A move that
  // can no longer be among those kept is not played out further: the choice stays what it would have been.
  const most = (x, r = upTo - x.tried) => Math.max(score(x), (n0 * x.prior + x.sum + r) / (x.n + n0 + r));
  const least = (x, r = upTo - x.tried) => Math.min(score(x), (n0 * x.prior + x.sum) / (x.n + n0 + r));
  const settled = (x) => {
    if (left !== c) return least(left[0]) > most(left[1]) + 1e-9 || least(left[1]) > most(left[0]) + 1e-9;
    let above = 0;
    for (const y of left) if (y !== x && least(y) > most(x) + 1e-9) above++;
    return above >= (cfg.n2 > 0 ? 2 : 1);
  };
  const best = () => { let b = left[0]; for (const x of left) if (score(x) > score(b)) b = x; job.move = b.m; job.act = b.m.act; };
  job.done = false;
  job.step = (n = 1) => {
    const t = performance.now();
    while (n > 0 && !job.done) {
      if (k < upTo) { if (!settled(left[i])) { run(left[i], k); n--; } if (++i === left.length) { i = 0; k++; } }
      if (k < upTo) continue;
      if (left === c && cfg.n2 > 0) { left = c.map((x) => [score(x), x]).sort((a, b) => b[0] - a[0]).slice(0, 2).map((x) => x[1]); upTo = cfg.n1 + cfg.n2; } else job.done = true;
    }
    if (i === 0 || job.done) best(); // between rounds every move has had the same dice
    job.ms += performance.now() - t;
    if (job.done && playoutStats.log) playoutStats.log.push({ ms: job.ms, n: job.playouts });
    return job.done;
  };
  return job;
}

/** The race (cfg.race): the same playouts for every move left, and the moves clearly behind the best drop out after each round. */
function race(job, c, cfg, run, score) {
  const reach = 1.5 * Math.max(0.04, cfg.lead || 0), cap = cfg.cap > 0 ? cfg.cap : 192;
  while (c.length > 2 && c[0].prior - c[c.length - 1].prior >= reach) c.pop(); // too far behind to catch up
  let k = 0, i = 0, upTo = 16;
  // Is x clearly behind the best? By the differences playout for playout: both had the same dice.
  const out = (x) => {
    const b = c[0];
    let m = 0, q = 0, t = 0;
    for (let j = 0; j < x.v.length; j++) if (x.v[j] >= 0 && b.v[j] >= 0) { const d = b.v[j] - x.v[j]; m += d; q += d * d; t++; }
    return t > 1 && score(b) - score(x) >= cfg.race * Math.sqrt(((q - m * m / t) / (t - 1) + 1e-4) / t);
  };
  const round = () => {
    let b = 0;
    for (let j = 1; j < c.length; j++) if (score(c[j]) > score(c[b])) b = j;
    [c[0], c[b]] = [c[b], c[0]];
    c = c.filter((x, j) => !j || !out(x));
    job.move = c[0].m; job.act = c[0].m.act;
    upTo = k + 8;
    job.done = c.length < 2 || k >= cap;
  };
  job.done = false;
  job.step = (n = 1) => {
    const t = performance.now();
    for (; n > 0 && !job.done; n--) {
      run(c[i], k);
      if (++i === c.length) { i = 0; if (++k === upTo) round(); }
    }
    job.ms += performance.now() - t;
    if (job.done && playoutStats.log) playoutStats.log.push({ ms: job.ms, n: job.playouts });
    return job.done;
  };
  return job;
}
