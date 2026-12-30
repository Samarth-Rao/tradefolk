// SamBot with two trade offers open at once (options atonce and waits), at a table with people.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction, tradesOf } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction, samReset, samSecond } from '../shared/sambot/index.js';
import { tradeTick, holdCancel, TRADE_ANSWER_MS, TRADE_GRACE_MS } from '../shared/trade-clock.js';
import { mulberry } from './helpers.js';

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const ON = { learn: 1, offerorder: 1, learncounter: 1, discards: 8, atonce: 2, waits: 2 };
const table = (people) => [0, 1, 2, 3].map((i) => ({ name: 'Player ' + (i + 1), color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: !people.includes(i) }));

const realRandom = Math.random, realNow = Date.now;
let clock = 1e6, runs = 0;
Date.now = () => clock;

/** A game with three people, stopped when seat 0 has put up the first of two offers and nobody has answered. */
function pairAt(seed, { opts = ON, mode, config = {} } = {}) {
  Math.random = mulberry(seed);
  resetBot(); samReset();
  let s = createGame(config, table([1, 2, 3]), mulberry(seed)), id = `pair${++runs}`, guard = 0;
  const view = () => ({ ...viewFor(s, 0), gameId: id });
  const g = {
    get s() { return s; },
    open: () => tradesOf(s),
    bot: () => samAction(view(), 0, { level: 10, mode, ...opts }),
    play(p, a) { const r = applyAction(s, p, a); assert.ok(!r.error, `${p} ${JSON.stringify(a)}: ${r.error}`); return a; },
    /** The bot's next move, played after `ms` more. */
    move(ms = 700) { clock += ms; const a = g.bot(); assert.ok(a, 'a move'); return a.type === 'wait' ? a : g.play(0, a); },
    /** Player q can pay what offer t asks, and says yes. */
    yes(q, t) { for (const r in t.get) s.players[q].hand[r] = Math.max(s.players[q].hand[r] || 0, t.get[r]); g.play(q, { type: 'respondTrade', accept: true, id: t.id }); },
    no(q, t) { g.play(q, { type: 'respondTrade', accept: false, id: t.id }); },
    /** The server starts again: the game comes back from its file, the bot remembers nothing. */
    restart() { s = JSON.parse(JSON.stringify(s)); resetBot(); samReset(); id = `pair${++runs}`; },
    /** The bot's turn to its end: every move legal, no offer left open. */
    finish() {
      const turn = s.turn;
      for (let k = 0; s.phase !== 'over' && s.turn === turn && s.current === 0; k++) {
        assert.ok(k < 200, 'the turn ends');
        if (s.phase !== 'main') { g.play(0, g.bot() ?? botAction(view(), 0, 'hard')); continue; }
        for (const q of [1, 2, 3]) for (const t of tradesOf(s)) if (!t.responses[q]) g.no(q, t);
        clock += 700;
        const a = g.bot();
        if (a.type === 'endTurn') assert.equal(tradesOf(s).length, 0, 'no offer open at the end of the turn');
        if (a.type !== 'wait') g.play(0, a);
      }
    },
  };
  while (s.phase !== 'over' && guard++ < 6000) {
    clock += 700;
    const who = whoMustAct(s), p = who.find((q) => q !== s.current) ?? who[0];
    let a = p === 0 ? g.bot() : undefined;
    if (a === undefined) a = botAction(viewFor(s, p), p, 'hard');
    if (a.type === 'wait') continue;
    if (applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
    if (p === 0 && a.type === 'offerTrade' && samSecond(view(), 0)) return g;
  }
  assert.fail('no pair in this game');
}
/** The same with both offers up. */
function bothUp(seed, how) {
  const g = pairAt(seed, how), a = g.move();
  assert.equal(a.type, 'offerTrade'); assert.equal(g.open().length, 2);
  return g;
}
const SEEDS = [1, 2, 3, 4], MODES = [undefined, 'max'];
const each = (f) => { for (const mode of MODES) for (const seed of SEEDS) f(seed, { mode }); };

let kept = 0;
each((seed, how) => {
  const g = pairAt(seed, how), [a] = g.open(), b = g.move(0);
  assert.equal(b.type, 'offerTrade', 'the second goes up at the next call');
  const h = pairAt(seed, how), [a2] = h.open();
  assert.deepEqual([a2.give, a2.get], [a.give, a.get]);
  h.no(2, a2);
  const c = h.move();
  if (c.type === 'offerTrade') { kept++; assert.deepEqual(c, b, 'already chosen: an answer in between does not change it'); }
  assert.ok(!samSecond({ ...viewFor(h.s, 0), gameId: 'other' }, 0));
  g.finish(); h.finish();
});
assert.ok(kept >= 7, `after a refusal of the first too (${kept} of 8)`);
ok('the second offer goes up at once, already chosen');

each((seed, how) => {
  const g = pairAt(seed, how), [a] = g.open();
  g.yes(1, a);
  for (let k = 0; k < 12 && g.open().length; k++) assert.notEqual(g.move().type, 'offerTrade', 'the first is taken: no second');
  assert.equal(g.open().length, 0, 'settled');
  g.finish();
  const h = pairAt(seed, how), hand = h.s.players[0].hand; // the cards are gone (they cannot be, but no path may throw)
  for (const r in hand) hand[r] = 0;
  assert.notEqual(h.move().type, 'offerTrade');
});
ok('no second offer when the first is accepted, or the cards are gone');

{
  let deals = 0;
  each((seed, how) => {
    const g = bothUp(seed, how), t0 = clock, [a, b] = g.open();
    g.yes(2, b);
    let m;
    do m = g.move(500); while (m.type === 'wait' && clock - t0 < 20000);
    assert.ok(clock - t0 <= 4500, 'somebody said yes: about 3 s for the others');
    if (m.type === 'confirmTrade') { deals++; assert.deepEqual([m.with, m.id], [2, b.id], 'the offer that was accepted'); }
    assert.ok(!g.open().includes(b));
    if (g.open().length) { // the other one: judged from the new hand
      assert.equal(g.open()[0], a);
      m = g.move(0);
      assert.ok(m.type === 'wait' || (m.type === 'cancelTrade' && m.id === a.id));
    }
    g.finish();
  });
  assert.ok(deals >= 6, `the second offer is dealt first (${deals} of 8)`);
  ok('a person accepts the second and leaves the first');
}
{
  let two = 0, gone = 0, useless = 0;
  each((seed, how) => {
    const g = bothUp(seed, how), [a, b] = g.open(), before = { ...g.s.players[0].hand };
    g.yes(1, a); g.yes(3, b); g.no(2, a); g.no(2, b); g.no(3, a); g.no(1, b);
    let deals = 0, m;
    for (let k = 0; k < 10 && g.open().length; k++) { m = g.move(); if (m.type === 'confirmTrade') deals++; else if (m.type === 'cancelTrade') { gone += !!deals; useless += !!deals && !!m.now; if (!deals) assert.ok(!m.now, 'no deal: the caller may hold the withdrawal'); } }
    assert.equal(g.open().length, 0);
    assert.ok(deals >= 1 || JSON.stringify(before) === JSON.stringify(g.s.players[0].hand));
    two += deals === 2;
    g.finish();
    const h = bothUp(seed, how), [c, d] = h.open(); // one person accepts both
    h.yes(1, d); h.yes(1, c);
    for (let k = 0; k < 20 && h.open().length; k++) h.move();
    h.finish();
  });
  assert.ok(gone > 0 && two > 0, 'both ends are seen');
  assert.ok(useless > 0, 'after a deal: no answer to wait for');
  ok(`both accepted: a second deal ${two} times, withdrawn after the first ${gone} times`);
}
each((seed, how) => {
  for (const flip of [0, 1]) {
    const g = bothUp(seed, how), l = g.open(), a = l[flip], b = l[1 - flip], hand = g.s.players[3].hand;
    g.yes(1, a);
    const mine = Object.keys(b.give)[0], theirs = Object.keys(hand).find((r) => hand[r] > 0 && r !== mine);
    if (theirs) g.play(3, { type: 'counterTrade', id: b.id, give: { [theirs]: 1 }, get: { [mine]: 1 } });
    for (let k = 0; k < 30 && g.open().length; k++) {
      const m = g.move();
      if (m.type === 'wait' && k === 8) for (const t of g.open()) for (const q of [1, 2, 3]) if (!t.responses[q]) g.no(q, t);
    }
    assert.equal(g.open().length, 0);
    g.finish();
  }
});
ok('one accepted, the other countered');

each((seed, how) => {
  for (const when of ['between', 'both', 'dealt']) {
    const g = when === 'between' ? pairAt(seed, how) : bothUp(seed, how);
    if (when === 'dealt') { g.yes(2, g.open()[0]); for (let k = 0; k < 10 && g.open().length === 2; k++) g.move(); }
    const offers = g.s.turnFlags.offers;
    g.restart();
    if (when === 'between') assert.notEqual(g.move().type, 'offerTrade', 'the second is forgotten');
    else if (g.open().length) g.yes(1, g.open().at(-1));
    g.finish();
    assert.ok(g.s.turnFlags.offers === undefined || offers <= 4 + (how.mode ? 1 : 0));
  }
});
ok('a restart in the middle');

// ---------------------------------------------------------------- the server's clock (server.js kickBots, tradeStep)
/**
 * Whole games in the server's loop. think(q, id): ms until person q answers an offer. Returns, for the bot's turns
 * with offers: the most offers, the most waits and the longest time (ms) offers were open in one wait.
 */
function serve(seed, { people = [1, 2, 3], think, mode, level = 10, opts = ON, timer = 'normal', restart = 0, turns = 60 }) {
  Math.random = mulberry(seed);
  resetBot(); samReset();
  let s = createGame({ timer }, table(people), mulberry(seed)), id = `serve${++runs}`;
  const out = { offers: 0, waits: 0, longest: 0, open: 0, pairs: 0 }, due = new Map();
  let clk = {}, kick = 0, tick = 0, turn = -1, offers = 0, waits = 0, since = 0;
  while (s.phase !== 'over' && s.turn < turns) {
    clock += 100;
    if (s.turn !== turn) { turn = s.turn; offers = waits = 0; }
    const mine = tradesOf(s).filter((t) => t.from === 0).length;
    out.open = Math.max(out.open, mine);
    if (!mine) since = 0; else out.longest = Math.max(out.longest, clock - (since = since || clock));
    for (const q of people) for (const t of tradesOf(s)) {
      if (t.from === q || t.responses[q]) continue;
      const k = `${q}:${t.id}`;
      if (!due.has(k)) due.set(k, clock + think(q, t.id));
      if (clock < due.get(k)) continue;
      const can = Object.entries(t.get).every(([r, c]) => (s.players[q].hand[r] || 0) >= c);
      assert.ok(!applyAction(s, q, { type: 'respondTrade', id: t.id, accept: can && (q + t.id) % 3 > 0 }).error);
      kick = kick || clock + 700;
    }
    if (clock >= tick) { tick = clock + 1000; for (const [p, a] of tradeTick(clk, s)) applyAction(s, p, a); kick = kick || clock + 700; }
    if (!kick || clock < kick) continue;
    kick = 0;
    const who = whoMustAct(s).filter((q) => q === s.current || !tradesOf(s).length || !people.includes(q)), p = who.find((q) => q !== s.current) ?? who[0];
    if (p === undefined) continue;
    if (restart && p === 0 && Math.random() < restart) { s = JSON.parse(JSON.stringify(s)); resetBot(); samReset(); id = `serve${++runs}`; clk = {}; }
    let a = p === 0 ? samAction(viewFor(s, 0), 0, { level, mode, gameId: id, ...opts }) : undefined;
    if (a === undefined) a = botAction(viewFor(s, p), p, 'hard');
    if (!a || a.type === 'wait') continue;
    if (p === 0 && a.type === 'cancelTrade' && holdCancel(clk, s, p, clock, undefined, a.id ?? null)) continue;
    const had = tradesOf(s).length, r = applyAction(s, p, a);
    if (p === 0) {
      assert.ok(!r.error, `${JSON.stringify(a)}: ${r.error}`);
      if (a.type === 'endTurn') assert.equal(had, 0, 'no offer open at the end of the turn');
      if (a.type === 'offerTrade') { offers++; if (!had) waits++; else out.pairs++; out.offers = Math.max(out.offers, offers); out.waits = Math.max(out.waits, waits); }
    } else if (r.error) applyAction(s, p, fallbackAction(s, p));
    kick = clock + 700;
  }
  return out;
}
const never = () => 1e9, late = (q, id) => 2000 + ((q * 7 + id * 5) % 9) * 1000, backwards = (q, id) => 1500 + (id % 2) * 5000;
const WAIT = TRADE_ANSWER_MS + TRADE_GRACE_MS;
{
  for (const [mode, most, waits] of [[undefined, 3, 2], ['max', 3, 2]]) {
    const r = serve(11, { think: never, mode });
    assert.deepEqual([r.offers, r.waits, r.open], [most, waits, 2], `${mode || 'level 10'}: offers and waits a turn`);
    assert.ok(r.longest <= WAIT + 4000, `one clock for both: ${r.longest} ms`);
    const f = serve(12, { think: never, mode, timer: 'fast' });
    assert.deepEqual([f.offers, f.waits], [3, 2], 'fast timer: two waits');
  }
  ok('nobody answers: the limits, and one clock for two offers');
}
{
  let pairs = 0;
  for (const [k, think] of [late, backwards].entries()) for (const mode of MODES) for (const people of [[2], [1, 2, 3]]) {
    const r = serve(20 + k, { think, mode, people }), top = 3;
    pairs += r.pairs;
    assert.ok(r.offers <= top && r.waits <= 3 && r.open <= 2);
    assert.ok(r.longest <= WAIT + 6000, `${r.longest} ms`);
    serve(30 + k, { think, mode, people, restart: 0.1 });
  }
  assert.ok(pairs > 20);
  ok('people who answer late or in the other order, and restarts');
}
{
  // As people meet them: no options given.
  for (const [level, mode, open] of [[3, undefined, 1], [7, undefined, 2], [9, undefined, 2], [10, undefined, 2], [10, 'max', 2]]) {
    const a = serve(40, { think: late, level, mode, turns: 60, opts: {} });
    assert.equal(a.open, open, `level ${mode || level}: ${open} at a time`); assert.ok(a.offers <= 3, `level ${mode || level}: ${a.offers} offers in a turn`);
  }
  ok('levels 7 and up offer two at once to people, and nobody more than three a turn');
}
Math.random = realRandom; Date.now = realNow;
console.log(`SAMBOT PAIRS OK (${n} checks)`);
