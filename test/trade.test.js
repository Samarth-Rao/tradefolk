// Trades: offers go to the whole table, answers can change, counteroffers, the per-turn offer cap,
// the trade clock (auto-decline, grace period, held bot cancels), and the 7-8 player win targets.
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction, defaultVpTarget, normalizeConfig } from '../shared/engine.js';
import { OFFER_CAP } from '../shared/constants.js';
import { tradeTick, holdCancel, tradeWindow, TRADE_ANSWER_MS, TRADE_GRACE_MS } from '../shared/trade-clock.js';
import { mulberry } from './helpers.js';

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const players = (k) => Array.from({ length: k }, (_, i) => ({ name: 'P' + i, color: 'c' + i }));
const hand = (o) => ({ wood: 0, brick: 0, wool: 0, grain: 0, stone: 0, ...o });

// A game at the start of someone's main phase, with known hands.
function mainPhase() {
  const s = createGame({}, players(4), mulberry(9));
  while (!(s.phase === 'main' && !s.trade)) { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); }
  s.players.forEach((pl) => { pl.hand = hand({ wood: 2, brick: 2, wool: 2, grain: 2, stone: 2 }); });
  return s;
}
const act = (s, p, a) => { const r = applyAction(s, p, a); assert.ok(!r.error, `${a.type}: ${r.error}`); return r; };

{ // everyone, answers change, counter terms, confirm a counter
  const s = mainPhase(), me = s.current, o = (me + 1) % 4, q = (me + 2) % 4;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 }, to: [o] });
  assert.equal(s.trade.to, null, 'offers go to everyone');
  assert.deepEqual(whoMustAct(s).sort(), [0, 1, 2, 3].sort(), 'every other player owes an answer');
  act(s, o, { type: 'respondTrade', accept: false });
  act(s, o, { type: 'respondTrade', accept: true });
  assert.equal(s.trade.responses[o], 'accept', 'a decline can become an accept');
  act(s, q, { type: 'counterTrade', give: { stone: 1 }, get: { wood: 2 } });
  assert.equal(s.trade.responses[q], 'counter');
  assert.deepEqual(s.trade.counters[q], { give: { wood: 2 }, get: { stone: 1 } }, 'counter stored in the offerer\u2019s terms');
  act(s, me, { type: 'confirmTrade', with: q });
  assert.equal(s.trade, null);
  assert.equal(s.players[me].hand.wood, 0); assert.equal(s.players[me].hand.stone, 3);
  assert.equal(s.players[q].hand.wood, 4); assert.equal(s.players[q].hand.stone, 1);
  ok('offers to everyone, changing answers, counteroffers');
}

{ // counter cleared by a later answer; bad counters refused
  const s = mainPhase(), me = s.current, o = (me + 1) % 4;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  assert.ok(applyAction(s, o, { type: 'counterTrade', give: { stone: 5 }, get: { wood: 1 } }).error, 'cannot counter with cards you lack');
  assert.ok(applyAction(s, o, { type: 'counterTrade', give: { stone: 1 }, get: { stone: 1 } }).error, 'no card on both sides');
  assert.ok(applyAction(s, me, { type: 'counterTrade', give: { stone: 1 }, get: { wood: 1 } }).error, 'the offerer cannot counter');
  act(s, o, { type: 'counterTrade', give: { stone: 1 }, get: { wood: 2 } });
  act(s, o, { type: 'respondTrade', accept: true });
  assert.equal(s.trade.counters[o], undefined, 'an answer replaces the counter');
  act(s, me, { type: 'confirmTrade', with: o });
  assert.equal(s.players[o].hand.wood, 3, 'trades the original terms after the counter was replaced');
  ok('counter replaced by an answer, bad counters refused');
}

{ // offer cap
  const s = mainPhase(), me = s.current;
  for (let i = 0; i < OFFER_CAP; i++) { act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }); act(s, me, { type: 'cancelTrade' }); }
  assert.ok(applyAction(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }).error, `offer ${OFFER_CAP + 1} refused`);
  ok(`at most ${OFFER_CAP} offers a turn`);
}

{ // trade clock
  const s = mainPhase(), me = s.current, o = (me + 1) % 4;
  const clock = {}; let t = 1000;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  assert.deepEqual(tradeTick(clock, s, t), []);
  assert.equal(tradeWindow(clock, s, t).kind, 'answer');
  assert.equal(holdCancel(clock, s, me, t), true, 'a bot cancel waits while answers are due');
  act(s, o, { type: 'respondTrade', accept: false });
  const due = tradeTick(clock, s, t + TRADE_ANSWER_MS);
  assert.equal(due.length, 2, 'the two silent players are declined for them');
  for (const [p, a] of due) act(s, p, a);
  assert.deepEqual(tradeTick(clock, s, t + TRADE_ANSWER_MS + 10), [], 'grace period starts');
  assert.equal(tradeWindow(clock, s, t + TRADE_ANSWER_MS + 10).kind, 'grace');
  act(s, o, { type: 'respondTrade', accept: true });
  assert.equal(tradeWindow(clock, s, t + TRADE_ANSWER_MS + 20).kind, 'pick', 'an undecline during the grace period keeps the offer');
  assert.equal(holdCancel(clock, s, me, t + TRADE_ANSWER_MS + 20), false, 'once someone said yes a cancel goes through');
  act(s, o, { type: 'respondTrade', accept: false });
  tradeTick(clock, s, t + 7000);
  const end = tradeTick(clock, s, t + 7000 + TRADE_GRACE_MS);
  assert.deepEqual(end, [[me, { type: 'cancelTrade' }]], 'withdrawn after the grace period');
  act(s, me, end[0][1]);
  assert.deepEqual(tradeTick(clock, s, t + 20000), []);
  ok('trade clock: auto-decline, grace, held cancels');
}

{ // a bot's cancel skips the grace period when only bots could answer
  const s = mainPhase(), me = s.current, clock = {}, t = 1000;
  s.players.forEach((pl) => { pl.isBot = true; });
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  const others = [0, 1, 2, 3].filter((i) => i !== me);
  act(s, others[0], { type: 'respondTrade', accept: false });
  assert.equal(holdCancel(clock, s, me, t), true, 'still waits for bots that have not answered');
  for (const i of others.slice(1)) act(s, i, { type: 'respondTrade', accept: false });
  assert.equal(holdCancel(clock, s, me, t + 10), false, 'all bots said no: the cancel goes through at once');
  const botsBut1 = (i) => i !== others[1]; // seat others[1] is a person
  assert.equal(holdCancel(clock, s, me, t + 20, botsBut1), true, 'a person who said no can still change it');
  assert.equal(holdCancel(clock, s, me, t + 10 + TRADE_GRACE_MS, botsBut1), false, 'until the grace period ends');
  ok('trade clock: no grace hold at an all-bot table');
}

{ // 7-8 player targets
  const base = normalizeConfig({}), kn = normalizeConfig({ modules: { knights: true } }), ex = normalizeConfig({ modules: { explorers: true } });
  assert.deepEqual([4, 6, 7, 8].map((k) => defaultVpTarget(base, k)), [10, 10, 9, 8]);
  assert.deepEqual([6, 7, 8].map((k) => defaultVpTarget(kn, k)), [13, 12, 11]);
  assert.equal(defaultVpTarget(ex, 8), defaultVpTarget(ex, 6), 'Exploration keeps its target');
  assert.equal(createGame({}, players(8), mulberry(1)).vpTarget, 8);
  assert.equal(createGame({ vpTarget: 12 }, players(8), mulberry(1)).vpTarget, 12, 'a chosen target wins');
  ok('7-8 player win targets');
}
console.log(`trade OK (${n} checks)`);
