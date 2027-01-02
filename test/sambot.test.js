// SamBot (shared/sambot): legal play in full games, card counting, trade judgement, levels.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction, samSupports, SAM_LEVELS, SAM_SUGGESTED, evaluateTrade } from '../shared/sambot/index.js';
import { skillOffsets } from '../shared/sambot/opponents.js';
import { trackHands, parseCards } from '../shared/sambot/tracker.js';
import { features, BASE_NAMES } from '../shared/sambot/features.js';
import { estimateHands } from '../shared/sambot/brain.js';
import { MODEL } from '../shared/sambot/weights.js';
import { RES } from '../shared/constants.js';
import { N } from '../shared/names.js';
import { mulberry } from './helpers.js';

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const players = (k) => Array.from({ length: k }, (_, i) => ({ name: 'Player ' + (i + 1), color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: true }));

// ---------------------------------------------------------------- weights and features
{
  assert.ok(Object.keys(MODEL.weights).length >= 30, 'model weights exported');
  for (const name of Object.keys(MODEL.weights)) assert.ok(BASE_NAMES.includes(name), `weight ${name} has a feature`);
  assert.equal(SAM_LEVELS.length, 10);
  assert.ok(SAM_LEVELS.every((l, i) => i === 0 || l.temperature <= SAM_LEVELS[i - 1].temperature), 'levels get sharper');
  assert.ok(SAM_SUGGESTED.easy < SAM_SUGGESTED.medium && SAM_SUGGESTED.medium < SAM_SUGGESTED.hard);
  const s = createGame({}, players(4), mulberry(3));
  const f = features({ ...viewFor(s, 0), you: 0 }, 0);
  assert.equal(f.length, 4);
  for (const name of BASE_NAMES) assert.ok(Number.isFinite(f[0][name]), `feature ${name} is a number`);
  ok('weights and features');
}

// ---------------------------------------------------------------- full games: every move legal
function play(specs, seed, check) {
  resetBot();
  const s = createGame({}, players(specs.length), mulberry(seed));
  let errors = 0, guard = 0, offers = 0;
  while (s.phase !== 'over' && s.turn < 600 && guard++ < 100000) {
    for (const p of whoMustAct(s)) {
      if (!whoMustAct(s).includes(p)) continue; // settled by a move a moment ago (a deal closes an offer others had yet to answer)
      const v = viewFor(s, p);
      let a = specs[p] === 'sam' ? samAction(v, p, { level: 10 }) : specs[p] === 'max' ? samAction(v, p, { mode: 'max', skill: true }) : botAction(v, p, specs[p]);
      if (a === undefined) a = botAction(v, p, 'hard');
      if (a && a.type === 'wait') continue;
      if (a && a.type === 'offerTrade') offers++;
      const r = a ? applyAction(s, p, a) : { error: 'no action' };
      if (r.error) { errors++; const fb = fallbackAction(s, p); if (fb) applyAction(s, p, fb); }
      if (check) check(s, p);
      if (s.phase === 'over') break;
    }
  }
  return { s, errors, offers };
}
{
  let offers = 0;
  for (const seed of [11, 12]) {
    const r = play(['sam', 'hard', 'sam', 'normal'], seed);
    assert.equal(r.s.phase, 'over', 'game finishes');
    assert.equal(r.errors, 0, 'SamBot never sends an illegal move');
    offers += r.offers;
  }
  assert.ok(offers > 0, 'SamBot makes trade offers');
  const r3 = play(['sam', 'hard', 'sam'], 13);
  assert.equal(r3.s.phase, 'over', '3-player game finishes');
  assert.equal(r3.errors, 0);
  ok('full games, legal moves, offers made');
}

// ---------------------------------------------------------------- card counting
{
  assert.deepEqual(parseCards(`1 ${N('wood')}, 2 ${N('stone')}`), { wood: 1, stone: 2 });
  assert.equal(parseCards('Longest Road'), null);
  // Watching from seat 0 every step: card totals always match, and the count
  // beats guessing from production by a wide margin (steals and discards are hidden).
  let checked = 0, exact = 0, errCount = 0, errGuess = 0;
  play(['hard', 'hard', 'hard', 'hard'], 21, (s) => {
    if (s.phase === 'setup') return;
    const v = viewFor(s, 0);
    const tr = trackHands(v, 0);
    const guess = estimateHands({ ...v, you: 0 }, 0);
    for (let q = 1; q < 4; q++) {
      assert.equal(RES.reduce((t, r) => t + tr[q][r], 0), RES.reduce((t, r) => t + s.players[q].hand[r], 0), 'counts match card totals');
      checked++;
      if (RES.every((r) => tr[q][r] === s.players[q].hand[r])) exact++;
      for (const r of RES) { errCount += Math.abs(tr[q][r] - s.players[q].hand[r]); errGuess += Math.abs(guess[q][r] - s.players[q].hand[r]); }
    }
  });
  assert.ok(errCount < 0.6 * errGuess, `card counter beats guessing (${(errCount / checked).toFixed(2)} vs ${(errGuess / checked).toFixed(2)} cards off)`);
  // Games in which the fit stops early: the totals hold there too.
  for (const seed of [10018, 10150, 40090]) {
    const random = Math.random; Math.random = mulberry(seed * 7 + 1);
    try {
      play(['hard', 'hard', 'hard', 'hard'], seed, (s) => {
        if (s.phase === 'setup') return;
        const tr = trackHands(viewFor(s, 0), 0);
        for (let q = 1; q < 4; q++) assert.equal(RES.reduce((t, r) => t + tr[q][r], 0), RES.reduce((t, r) => t + s.players[q].hand[r], 0), `counts match card totals, game ${seed}`);
      });
    } finally { Math.random = random; }
  }
  ok(`card counting (${((100 * exact) / checked).toFixed(0)}% of hands exact)`);
}

// ---------------------------------------------------------------- trade judgement
{
  resetBot();
  const s = createGame({}, players(4), mulberry(5));
  while (s.turn < 30 && s.phase !== 'over') for (const p of whoMustAct(s)) { const a = botAction(viewFor(s, p), p, 'hard'); const r = applyAction(s, p, a); if (r.error) applyAction(s, p, fallbackAction(s, p)); }
  s.phase = 'main'; s.current = 1; s.trade = null;
  // Seat 0 has a settlement to upgrade and is one stone short of a city.
  const mine = Object.keys(s.buildings).find((k) => s.buildings[k].p === 0);
  s.buildings[mine] = { ...s.buildings[mine], kind: 'settlement' };
  s.players[0].piecesLeft = undefined;
  s.players[0].hand = { wood: 0, brick: 0, wool: 1, grain: 2, stone: 2 };
  s.players[1].hand = { wood: 1, brick: 1, wool: 0, grain: 0, stone: 2 };
  const offer = (vp, id) => {
    s.players[1].vp = vp;
    s.trade = { id, from: 1, give: { stone: 1 }, get: { wool: 1 }, to: null, responses: {} };
    return samAction(viewFor(s, 0), 0, { level: 10 });
  };
  const fair = offer(3, 99);
  assert.equal(fair.type, 'respondTrade');
  assert.equal(fair.accept, true, 'takes the stone that completes a city');
  assert.equal(offer(9, 100).accept, false, 'never feeds a player one step from winning');
  s.players[0].hand = { wood: 0, brick: 0, wool: 1, grain: 2, stone: 2 };
  ok('trade judgement');
}

// ---------------------------------------------------------------- scope
{
  // Every variant is supported: SamBot plays the core moves and hands module
  // prompts and phases back to the caller (the module's own bot answers them).
  const s = createGame({ modules: { seafarers: true } }, players(4), mulberry(1));
  assert.equal(samSupports(viewFor(s, 0)), true, 'expansions are supported');
  const a = samAction(viewFor(s, 0), 0);
  assert.equal(a && a.type, 'placeSettlement', 'SamBot places its opening in Seafaring');
  const k = createGame({ modules: { events: true } }, players(4), mulberry(2));
  k.phase = 'events.choose'; k.pending = { ev: 'plentifulYear', need: { 0: { kind: 'bank' } } };
  const ev = samAction(viewFor(k, 0), 0);
  assert.equal(ev && ev.type, 'events.resolve', 'SamBot answers event cards itself');
  assert.equal(Object.values(ev.cards).reduce((a, b) => a + b, 0), 1);
  const c = createGame({ modules: { caravans: true } }, players(4), mulberry(2));
  c.phase = 'caravans.vote'; c.pending = { opts: [0, 1], bids: {}, owner: 0 };
  assert.equal(samAction(viewFor(c, 0), 0), undefined, 'the caravan vote goes to the module bot');
  const kn = createGame({ modules: { knights: true } }, players(4), mulberry(2));
  kn.phase = 'knights.ask'; kn.pending = { need: { 0: { kind: 'x' } } };
  assert.equal(samAction(viewFor(kn, 0), 0), undefined, 'other module prompts go to the module bot');
  ok('variants supported, module decisions delegated');
}

// ---------------------------------------------------------------- max mode and the trade advisor
{
  let offers = 0;
  const r = play(['max', 'hard', 'sam', 'normal'], 21, (s) => {
    const off = skillOffsets(viewFor(s, 0), 0);
    assert.ok(off.every((x) => x >= -0.75 && x <= 0.5), 'skill reads stay within their cap');
  });
  assert.equal(r.s.phase, 'over', 'max-mode game finishes');
  assert.equal(r.errors, 0, 'max mode never sends an illegal move');
  offers += r.offers;
  assert.ok(offers > 0, 'max mode makes offers');

  // Advisor: shape, a trade I can't pay for, and a free gift is good for me.
  resetBot();
  const s = createGame({}, players(4), mulberry(22));
  while (s.turn < 24) for (const p of whoMustAct(s)) { const a = botAction(viewFor(s, p), p, 'hard'); const x = applyAction(s, p, a); if (x.error) applyAction(s, p, fallbackAction(s, p)); }
  const v = viewFor(s, 0);
  const lacking = RES.find((r) => !(v.hand[r] > 0));
  const has = RES.find((r) => v.hand[r] > 0);
  const other = RES.find((r) => r !== has);
  if (lacking) assert.equal(evaluateTrade(v, 0, { from: 0, to: 1, give: { [lacking]: 1 }, get: { [other]: 1 } }).accept, false, "can't give what I don't have");
  const donor = [1, 2, 3].find((q) => s.players[q].hand[other] > 0) ?? 1;
  s.players[donor].hand[other] = Math.max(1, s.players[donor].hand[other]);
  const gift = evaluateTrade(viewFor(s, 0), 0, { from: donor, to: 0, give: { [other]: 1 }, get: {} });
  assert.ok(Array.isArray(gift.pros) && Array.isArray(gift.cons), 'advisor gives reasons');
  // With 7+ cards an 8th card adds discard risk, so a gift can rightly score slightly negative
  // (the hard bots here use Math.random, so the hand size varies between runs).
  const handSize = Object.values(viewFor(s, 0).hand).reduce((x, y) => x + y, 0);
  if (handSize < 7) assert.ok(gift.gain > 0, 'a free card is good for me');
  ok('max mode and trade advisor');
}

console.log(`SAMBOT OK (${n} checks)`);
