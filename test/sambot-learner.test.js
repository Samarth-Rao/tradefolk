// SamBot's learner of who takes an offer (shared/sambot/takes.js) and the options that use it.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction, samReset } from '../shared/sambot/index.js';
import { takesFor, takesReset, takeFacts, takeChance, noteOffer, noteAnswers, learnAsk } from '../shared/sambot/takes.js';
import { TRADE_ANSWER_MS } from '../shared/trade-clock.js';
import { mulberry } from './helpers.js';

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const ON = { learn: 1, offerorder: 1, learncounter: 1, discards: 8 };

// A position with three others: seat 1 is a person, seats 2 and 3 are bots.
const hand = { wood: 1, brick: 0, wool: 1, grain: 1, stone: 2 };
const w = {
  you: 0, turn: 9, vpTarget: 10, est: { 1: hand, 2: hand, 3: hand },
  players: [{ vp: 3, isBot: true }, { vp: 3, isBot: false }, { vp: 4, isBot: true }, { vp: 2, isBot: true }],
};
const give = { brick: 1 }, get = { stone: 1 }, KEY = 'brick for stone';
const facts = (q) => takeFacts(w, q, [true, true, true, true], give, get, 0.01, 0.002, hand);
const chance = (L, q) => takeChance(L, q, facts(q));
let id = 0;
/** One offer of mine and what the seats say to it, seen `after` ms later. */
function ask(L, responses, after = 100) {
  noteOffer(L, w.turn, KEY, [null, facts(1), facts(2), facts(3)], 0);
  noteAnswers(L, w, { id: ++id, from: 0, to: null, responses: {} }, KEY, 50);
  noteAnswers(L, w, { id, from: 0, to: null, responses }, KEY, after);
  learnAsk(L);
}

{
  takesReset();
  const L = takesFor('a'), p0 = chance(L, 2);
  assert.ok(p0 > 0 && p0 < 1, 'a chance');
  for (let i = 0; i < 8; i++) ask(L, { 1: 'accept', 2: 'decline', 3: 'counter' });
  assert.ok(chance(L, 2) < p0 / 2, 'many refusals: the chance falls');
  assert.ok(chance(L, 3) < p0 / 2, 'a counteroffer is not a yes');
  assert.ok(chance(L, 1) > p0 && chance(L, 1) > 0.6, 'many acceptances: it rises');
  assert.equal(chance(takesFor('b'), 2), p0, 'another game starts from the fit');
  ok('learns from answers, for each player apart');
}
{
  const L = takesFor('c'), p0 = chance(L, 1);
  ask(L, { 2: 'accept', 3: 'decline' });
  assert.equal(chance(L, 1), p0, 'a person who has not answered: nothing learned of them');
  assert.ok(chance(L, 2) > p0 && chance(L, 3) < p0, 'the others count');
  ask(L, { 1: 'decline', 2: 'decline', 3: 'decline' }, TRADE_ANSWER_MS + 300);
  assert.equal(chance(L, 1), p0, 'declined by the clock: no answer either');
  const p2 = chance(L, 2);
  ask(L, { 1: 'decline', 2: 'accept' });
  assert.equal(chance(L, 2), p2, 'closed before a bot answered: nothing learned');
  // A person's answer counts as it stood last.
  noteOffer(L, w.turn, KEY, [null, facts(1), facts(2), facts(3)], 0);
  for (const a of ['decline', 'accept']) noteAnswers(L, w, { id: 99, responses: { 1: a, 2: 'decline', 3: 'decline' } }, KEY, 200);
  learnAsk(L);
  assert.ok(chance(L, 1) > p0);
  // An offer this process did not make (a restart), answers without an offer, a view out of order.
  const M = takesFor('d');
  noteAnswers(M, w, { id: 5, responses: { 1: 'accept', 2: 'accept', 3: 'accept' } }, KEY); learnAsk(M);
  noteOffer(M, w.turn, KEY, [null, facts(1), facts(2), facts(3)]); noteAnswers(M, { ...w, turn: 10 }, { id: 6, responses: { 1: 'accept' } }, KEY); noteAnswers(M, w, { id: 6 }, 'another'); learnAsk(M); learnAsk(M);
  assert.equal(chance(M, 1), p0);
  ok('missing answers change nothing');
}

// ---------------------------------------------------------------- whole games
let runs = 0; // a new game id: nothing is remembered of the game before (or, at a restart, of this one)
const table = (people) => [0, 1, 2, 3].map((i) => ({ name: 'Player ' + (i + 1), color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: !people.includes(i) }));
function play(seed, { config = {}, opts = ON, people = [], restart = 0 } = {}) {
  const real = Math.random, now = Date.now, moves = [];
  let clock = 1e6, k = 0, guard = 0, gameId = `test${++runs}`;
  Math.random = mulberry(seed); Date.now = () => clock;
  try {
    resetBot(); samReset();
    const s = createGame(config, table(people), mulberry(seed));
    while (s.phase !== 'over' && s.turn < 120 && guard++ < 20000) {
      clock += 700;
      for (const p of whoMustAct(s)) {
        if (!whoMustAct(s).includes(p)) continue;
        if (people.includes(p) && s.trade && s.trade.from !== p) { // a person who lets most offers run out
          if (s.trade.id % 3 === 0) applyAction(s, p, { type: 'respondTrade', accept: false });
          else if ((s.trade.seen = s.trade.seen || clock) + TRADE_ANSWER_MS <= clock) applyAction(s, p, { type: 'respondTrade', accept: false });
          continue;
        }
        if (restart && ++k % restart === 0) gameId = `test${++runs}`;
        let a = p === 0 ? samAction(viewFor(s, p), p, { level: 10, gameId, ...opts }) : undefined;
        if (a === undefined) a = botAction(viewFor(s, p), p, 'hard');
        if (a && a.type === 'wait') continue;
        const r = a ? applyAction(s, p, a) : { error: 'no action' };
        if (p === 0) { moves.push(JSON.stringify(a)); assert.ok(!r.error, `legal: ${JSON.stringify(a)}: ${r.error}`); }
        if (r.error) { const f = fallbackAction(s, p); if (f) applyAction(s, p, f); }
        if (s.phase === 'over') break;
      }
    }
    assert.ok(s.phase === 'over' || s.turn >= 120);
    return { moves: moves.join('\n'), learned: takesFor(`g:${gameId}:0`).seats.filter(Boolean).length };
  } finally { Math.random = real; Date.now = now; }
}
{
  const a = play(3), b = play(3, { opts: { b28: true } });
  assert.ok(a.learned > 0, 'the game taught it something');
  assert.equal(b.learned, 0, 'off: nothing kept');
  assert.ok(a.moves !== b.moves, 'on: other moves');
  play(4, { people: [1, 2] });
  play(5, { people: [3], restart: 7 });
  ok('legal games, with people who do not answer and restarts');
}
{
  for (const config of [{ modules: { events: true } }, { modules: { seafarers: true, seaMap: 'fog' } }]) {
    const a = play(6, { config }), b = play(6, { config, opts: {} });
    assert.ok(a.moves === b.moves, 'the same moves');
    assert.equal(a.learned, 0);
  }
  ok('modules and Seafaring leave it off');
}
console.log(`SAMBOT LEARNER OK (${n} checks)`);
