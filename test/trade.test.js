// Trades: offers go to the whole table, answers can change, counteroffers, the per-turn offer cap,
// the trade clock (auto-decline, grace period, held bot cancels), and the 7-8 player win targets.
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction, defaultVpTarget, normalizeConfig, viewFor } from '../shared/engine.js';
import { OFFER_CAP, OPEN_OFFER_CAP } from '../shared/constants.js';
import { tradeTick, holdCancel, tradeWindow, holdConfirm, TRADE_ANSWER_MS, TRADE_GRACE_MS, TRADE_COUNTER_MS } from '../shared/trade-clock.js';
import { missedTurn } from '../shared/timers.js';
import { t } from '../shared/names.js';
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

{ // writing a counteroffer gives time to finish it, and bots wait for it
  const s = mainPhase(), me = s.current, o = (me + 1) % 4, q = (me + 2) % 4, r = (me + 3) % 4, clock = {}, t = 1000, bots = (i) => i !== o;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  tradeTick(clock, s, t);
  act(s, q, { type: 'respondTrade', accept: true }); act(s, r, { type: 'respondTrade', accept: false });
  assert.equal(holdConfirm(clock, s, me, t + TRADE_ANSWER_MS - 1, bots), true, 'people get their full time, though a bot said yes');
  assert.equal(holdConfirm(clock, s, me, t + TRADE_ANSWER_MS, bots), false, 'and no more than that');
  assert.equal(holdConfirm(clock, s, me, t, () => true), false, 'nothing to wait for among bots');
  assert.equal(holdCancel(clock, s, me, t, bots), true, 'nor is the offer taken back');
  assert.equal(holdCancel(clock, s, me, t, bots, null, true), true, 'not even when the bot sees no use in it');
  { const c = structuredClone(s); c.players[me].hand.wood++; assert.equal(holdCancel(structuredClone(clock), c, me, t, bots, null, true), false, 'unless another deal changed its cards'); }
  assert.ok(applyAction(s, me, { type: 'holdTrade' }).error, 'not for the one who offers');
  act(s, o, { type: 'holdTrade', id: s.trade.id });
  const h = t + TRADE_ANSWER_MS - 100, end = h + TRADE_COUNTER_MS;
  assert.deepEqual(tradeTick(clock, s, h), []);
  assert.deepEqual(tradeTick(clock, s, t + TRADE_ANSWER_MS + 5), [], 'not declined at the usual time');
  assert.equal(tradeWindow(clock, s, h).left, TRADE_COUNTER_MS);
  assert.equal(holdConfirm(clock, s, me, end - 1, bots), true, 'a bot does not close the deal meanwhile');
  act(s, o, { type: 'holdTrade', off: true }); act(s, o, { type: 'holdTrade' });
  assert.deepEqual(tradeTick(clock, s, end - 1), []);
  assert.equal(tradeTick(clock, s, end).length, 1, 'starting again gives no more time');
  act(s, o, { type: 'counterTrade', give: { stone: 1 }, get: { wood: 2 } });
  assert.equal(holdConfirm(clock, s, me, h, bots), false); assert.ok(!s.trade.holds[o]);
  act(s, o, { type: 'respondTrade', accept: false }); act(s, o, { type: 'holdTrade' });
  assert.equal(s.trade.responses[o], undefined, 'countering after a no takes the no back');
  act(s, o, { type: 'holdTrade', off: true });
  assert.equal(tradeTick(clock, s, end).length, 1, 'given up: declined as usual');
  ok('time to write a counteroffer');
}

{ // no cards in hand: no at once; one card can still counter
  const s = mainPhase(), me = s.current, o = (me + 1) % 4, q = (me + 2) % 4, clock = {};
  for (const r in s.players[o].hand) s.players[o].hand[r] = 0;
  for (const r in s.players[q].hand) s.players[q].hand[r] = r === 'wool' ? 1 : 0;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 2 } });
  const now = tradeTick(clock, s, 1000);
  assert.deepEqual(now.map(([p, a]) => [p, a.accept]), [[o, false]]);
  for (const v of [viewFor(s, me), viewFor(s, q)]) assert.equal(tradeWindow({}, v, 1000).kind, 'answer', 'a view, without the others\u2019 cards, works too');
  ok('an empty hand declines at once');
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
  assert.deepEqual(end, [[me, { type: 'cancelTrade', id: s.trades[0].id }]], 'withdrawn after the grace period');
  act(s, me, end[0][1]);
  assert.deepEqual(tradeTick(clock, s, t + 20000), []);
  ok('trade clock: auto-decline, grace, held cancels');
}

{ // several offers open at once
  const s = mainPhase(), me = s.current, [o, q, r] = [1, 2, 3].map((k) => (me + k) % 4);
  s.players[me].hand = hand({ wood: 1, brick: 2 });
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { grain: 1 } });
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  const [A, B] = s.trades;
  assert.equal(s.trades.length, 2, 'both offers are open');
  assert.ok(applyAction(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }).error, 'the same offer twice is refused');
  act(s, me, { type: 'offerTrade', give: { brick: 1 }, get: { wool: 1 } });
  assert.ok(applyAction(s, me, { type: 'offerTrade', give: { brick: 2 }, get: { wool: 1 } }).error, `at most ${OPEN_OFFER_CAP} open`);
  assert.deepEqual(whoMustAct(s).sort(), [0, 1, 2, 3], 'everyone else owes answers');
  assert.equal(viewFor(s, o).trade.id, A.id, 'a player is shown the oldest offer they owe an answer');
  assert.equal(viewFor(s, o).trades.length, 3);
  act(s, o, { type: 'respondTrade', accept: true, id: B.id });
  assert.equal(B.responses[o], 'accept'); assert.equal(A.responses[o], undefined, 'an answer goes to the offer it names');
  act(s, o, { type: 'respondTrade', accept: false });
  assert.equal(A.responses[o], 'decline', 'without an id the answer goes to the oldest owed offer');
  assert.deepEqual(fallbackAction(s, q), { type: 'respondTrade', accept: false, id: A.id });
  act(s, q, { type: 'respondTrade', accept: true, id: A.id });
  act(s, me, { type: 'confirmTrade', with: o, id: B.id });
  assert.equal(s.players[me].hand.stone, 1, 'the named offer was traded');
  assert.ok(!s.trades.some((x) => x.id === A.id), 'an offer the player can no longer pay is dropped');
  assert.equal(s.trades.length, 1, 'the other offer stays open');
  const C = s.trades[0];
  s.players[r].hand.wool = 1; act(s, r, { type: 'respondTrade', accept: true, id: C.id });
  s.players[r].hand.wool = 0; act(s, o, { type: 'respondTrade', accept: false, id: C.id }); // any move rechecks the offers
  assert.equal(C.responses[r], 'decline', 'a yes from someone who can no longer pay turns into no');
  ok('several offers open at once');
}

{ // each open offer has its own clock
  const s = mainPhase(), me = s.current, clock = {}, t = 1000;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { grain: 1 } });
  tradeTick(clock, s, t);
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  const [A, B] = s.trades, t2 = t + TRADE_ANSWER_MS;
  assert.deepEqual(tradeTick(clock, s, t + 4000), [], 'the newer offer starts its own clock');
  const due = tradeTick(clock, s, t2);
  assert.ok(due.length === 3 && due.every(([, a]) => a.id === A.id), 'only the older offer times out first');
  for (const [p, a] of due) act(s, p, a);
  assert.equal(tradeWindow(clock, s, t2, B.id).kind, 'answer');
  assert.equal(tradeWindow(clock, s, t2, A.id).kind, 'grace');
  assert.equal(holdCancel(clock, s, me, t2, undefined, B.id), true, 'answers to the newer offer are still due');
  ok('each open offer has its own clock');
}

{ // a game saved before offers could overlap keeps working
  const s = mainPhase(), me = s.current;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { grain: 1 } });
  const old = JSON.parse(JSON.stringify(s)); delete old.trades;
  assert.equal(whoMustAct(old).length, 4, 'an offer in the old single field still counts');
  act(old, (me + 1) % 4, { type: 'respondTrade', accept: true });
  assert.equal(old.trades[0].responses[(me + 1) % 4], 'accept');
  ok('old saves with one offer still load');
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

{ // a counter must not reveal what the offerer holds
  const s = mainPhase(), me = s.current, o = (me + 1) % 4;
  act(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  for (const k of [2, 3]) { // the offerer holds 2 bricks
    act(s, o, { type: 'counterTrade', give: { grain: 1 }, get: { brick: k } });
    assert.equal(viewFor(s, o).trade.responses[o], 'counter', `asking for ${k} looks the same to the one asking`);
    assert.equal(viewFor(s, (me + 2) % 4).trade.responses[o], 'counter', 'and to everyone else');
    assert.equal(viewFor(s, me).trade.responses[o], k === 2 ? 'counter' : 'decline', 'the offerer sees what they can pay');
  }
  assert.equal(viewFor(s, me).trade.counters[o], undefined);
  assert.ok(applyAction(s, me, { type: 'confirmTrade', with: o }).error, 'and cannot confirm the other');
  assert.equal(viewFor(s, o).trade.responses[o], 'counter', 'a failed confirm tells nobody either');
  ok('counters do not reveal the offerer\u2019s hand');
}

{ // names that look like templates or built-in properties are only text
  for (const x of ['constructor', '__proto__', 'toString']) assert.equal(typeof t(`{${x}} moves the {robber}`), 'string');
  const s = mainPhase();
  for (const kind of ['constructor', '__proto__', 'toString']) assert.equal(applyAction(s, s.current, { type: 'build', kind, at: 1 }).error, 'Unknown building');
  ok('property names are never looked up as game terms');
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
{ // when a bot takes an idle player's seat
  const seat = {}, s = { phase: 'roll', current: 1, turn: 5 };
  assert.equal(missedTurn(seat, s, 0, 'normal'), false, 'not their turn'); assert.equal(missedTurn(seat, s, 1, 'normal'), false);
  s.phase = 'main'; assert.equal(missedTurn(seat, s, 1, 'normal'), false, 'the roll and the rest of one turn count once');
  s.turn = 9; assert.equal(missedTurn(seat, s, 1, 'normal'), true, 'the second turn in a row');
  delete seat.missed; assert.equal(missedTurn(seat, s, 1, 'normal'), false, 'they did something in between');
  assert.equal(missedTurn({}, s, 1, 'off'), true, 'timers off: one long wait is enough');
  ok('two missed turns bring in a bot');
}
console.log(`trade OK (${n} checks)`);
