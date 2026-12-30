// A bot doesn't take the first yes: it waits for the people still answering, then deals with whom it suits best.
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction, viewFor } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samReset } from '../shared/sambot/index.js';
import { mulberry } from './helpers.js';
import { holdConfirm, tradeTick, TRADE_ANSWER_MS } from '../shared/trade-clock.js';
import { PLAYER_COLORS } from '../shared/constants.js';

const base = createGame({}, PLAYER_COLORS.slice(0, 4).map((c, i) => ({ name: 'P' + i, color: c.hex, isBot: i === 0 })));
while (base.phase === 'setup') { const p = whoMustAct(base)[0]; applyAction(base, p, fallbackAction(base, p)); }
/** The bot (seat 0) is one ore short of a city; the seats in `yes` say yes in that order, and `leader` has 8 points. */
function table(leader, yes) {
  const s = structuredClone(base);
  s.turn = 40; s.current = 0; s.phase = 'main'; s.pending = null; s.stack = [];
  s.players.forEach((p) => { p.hand = { wood: 1, brick: 0, wool: 1, grain: 0, stone: 1 }; });
  s.players[0].hand = { wood: 2, brick: 0, wool: 0, grain: 2, stone: 2 };
  s.players[leader].dev = []; for (const v in s.buildings) if (s.buildings[v].p === leader) s.buildings[v].kind = 'city';
  s.awards.longestRoad = leader; s.awards.largestArmy = leader; s.players[leader].roadLen = 9; s.players[leader].soldiers = 5; s.players[leader].vp = 8;
  assert.ok(!applyAction(s, 0, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }).error);
  s.awards.longestRoad = leader; s.awards.largestArmy = leader; s.players[leader].vp = 8;
  const answer = (p, accept) => { const r = applyAction(s, p, { type: 'respondTrade', accept, id: s.trades[0].id }); assert.ok(!r.error, r.error); s.awards.longestRoad = leader; s.awards.largestArmy = leader; s.players[leader].vp = 8; };
  for (const p of yes) answer(p, true);
  return { s, answer };
}
const now = Date.now;
const settle = (s, level) => { // time passes until the bot stops waiting
  let a; const t0 = now();
  try { for (let k = 0; k < 12; k++) { Date.now = () => t0 + k * 4000; a = botAction(viewFor(s, 0), 0, level); if (a && a.type !== 'wait') break; } } finally { Date.now = now; }
  return a;
};
for (const level of ['sam3', 'sam7', 'sam10', 'sam10max']) {
  for (const [leader, other] of [[1, 2], [2, 1]]) for (const yes of [[leader, other], [other, leader]]) {
    resetBot(); const { s, answer } = table(leader, yes); answer(3, false);
    const a = settle(s, level);
    assert.ok(a.type === 'confirmTrade' && a.with === other, `${level}: leader ${leader}, yes in the order ${yes}: ${JSON.stringify(a)}`);
  }
  console.log(`  ok ${level}: deals with the player behind, not the leader or the first to say yes`);
}
{ // a yes is there, one person is still thinking: the deal is held until they answer or their time is up
  const { s, answer } = table(1, [1]), clock = {}, t0 = now();
  tradeTick(clock, s, t0);
  assert.ok(holdConfirm(clock, s, 0, t0 + 1000)); assert.ok(!holdConfirm(clock, s, 0, t0 + TRADE_ANSWER_MS + 1500));
  answer(2, true); answer(3, false); assert.ok(!holdConfirm(clock, s, 0, t0 + 2000), 'all have answered');
  console.log('  ok a yes is not taken while someone is still thinking');
}
for (const level of ['sam3', 'sam7', 'sam10', 'sam10max']) { // one point from winning, and the only one to say yes: no deal
  resetBot(); const { s, answer } = table(1, [1]); answer(2, false); answer(3, false);
  const vp = s.players[1].vp; s.vpTarget = vp + 1; assert.equal(settle(s, level).type, 'cancelTrade', level);
}
for (const level of ['sam7', 'sam10', 'sam10max']) { // and when they ask
  resetBot(); const { s } = table(1, []); s.trades = []; s.current = 1;
  assert.ok(!applyAction(s, 1, { type: 'offerTrade', give: { stone: 1 }, get: { wood: 1 } }).error);
  s.vpTarget = s.players[1].vp + 1;
  const a = botAction(viewFor(s, 0), 0, level); assert.ok(a.type === 'respondTrade' && !a.accept, level + JSON.stringify(a));
}
console.log('  ok no deal with a person one point from winning');
{ // at a table of six the strongest bot is never weaker than level 10: the same moves
  const s = createGame({}, PLAYER_COLORS.slice(0, 6).map((c, i) => ({ name: 'P' + i, color: c.hex, isBot: i < 2 })));
  let same = 0; const random = Math.random;
  for (let i = 0; i < 400 && s.phase !== 'over'; i++) {
    const p = whoMustAct(s)[0], v = viewFor(s, p); let a;
    if (p === 0) { const [x, y] = ['sam10max', 'sam10'].map((l) => { resetBot(); samReset(); Math.random = mulberry(i + 1); try { return botAction(v, 0, l); } finally { Math.random = random; } }); a = x; assert.deepEqual(x, y); same++; }
    if (!a || a.type === 'wait' || a.type === 'offerTrade' || applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
  }
  assert.ok(same > 10); console.log(`  ok Expert at six seats (${same} moves)`);
}
console.log('SAMBOT CHOICE OK');
