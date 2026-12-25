import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor } from '../../shared/engine.js';
import { simulate, mulberry } from '../helpers.js';

const cfg = { modules: { wagons: true } };
const mk = (n, seed = 5) => createGame(cfg, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'x' + i, isBot: true })), mulberry(seed));

for (const n of [3, 4, 5, 6, 8]) {
  const s = mk(n), st = s.mod.wagons;
  const trade = s.board.hexes.filter((h) => ['castle', 'quarry', 'glassworks'].includes(h.terrain));
  assert.equal(trade.length, n <= 4 ? 3 : n <= 6 ? 8 : 13);
  assert.ok(trade.every((h) => !h.number));
  if (n <= 4) assert.ok(!s.board.hexes.some((h) => h.number === 2 || h.number === 12));
  assert.equal(st.barb.length, 3);
  assert.deepEqual(st.gold, Array(n).fill(5));
  assert.equal(s.vpTarget, n === 8 ? 11 : 13); // 8 players: 2 below the normal target
  for (const k of ['castle', 'quarry', 'glassworks']) {
    const sum = trade.filter((h) => h.terrain === k).reduce((a, h) => a + st.stacks[h.id].length, 0);
    assert.equal(sum, n <= 4 ? 12 : n <= 6 ? 18 : 24, 'goods ' + k);
  }
}

// Full games: second setup piece is a city with the wagon on it; deliveries score; no Longest Road.
const r = simulate(cfg, 4, 2, { seed: 3 });
assert.ok(r.winners.every((w) => w != null));
assert.equal(r.errs, 0);
for (const s of r.states) {
  const st = s.mod.wagons;
  s.players.forEach((_, p) => { assert.ok(st.pos[p]); });
  assert.equal(s.awards.longestRoad, null);
  assert.ok(s.players.some((_, p) => Object.values(st.tokens[p]).some((x) => x > 0)), 'someone delivered');
}

// A 7 moves a barbarian and the viewer gets a prompt.
{
  const s = mk(3), st = s.mod.wagons;
  s.phase = 'main'; s.current = 0; s.pending = null;
  s.phase = 'roll';
  // force a 7 by driving the hooks directly
  s.phase = 'wagons.barb'; s.pending = { reason: 'seven' }; s.stack = [{ phase: 'main', pending: null }];
  const v = viewFor(s, 0);
  assert.ok(v.ui.prompt);
  const from = st.barb[0], to = v.ui.prompt.actions[0].picks[1].options[0];
  assert.ok(applyAction(s, 0, { type: 'wagons.moveBarb', from, to }).ok);
  assert.ok(st.barb.includes(to) && !st.barb.includes(from));
  assert.equal(s.phase, 'main');
  assert.ok(s.eblocked[to] && !s.eblocked[from]);
}
// Book values: 4 MP start, deck of 25 at 4 players.
{
  const s = mk(4), st = s.mod.wagons;
  assert.equal(st.deck.length, 25);
  assert.equal(st.deck.filter((c) => c === 'knight').length, 16);
  assert.equal(st.level[0], 1);
}
console.log('wagons tests OK');
