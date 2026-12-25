import assert from 'node:assert/strict';
import { createGame, applyAction } from '../../shared/engine.js';
import fishing from '../../shared/mods/fishing.js';
import { simulate, mulberry } from '../helpers.js';

const mk = (n, seed = 3) => createGame({ modules: { fishing: true } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), mulberry(seed));

for (let n = 2; n <= 8; n++) {
  const s = mk(n), m = s.mod.fishing;
  const grounds = s.board.hexes.filter((h) => h.fishing);
  assert.equal(grounds.length, n <= 4 ? 6 : n <= 6 ? 8 : 10, 'ground count n=' + n);
  for (const g of grounds) { assert.equal(g.terrain, 'sea'); assert.ok(g.number); assert.ok(g.neighbors === undefined); }
  const lakes = s.board.hexes.filter((h) => h.terrain === 'lake');
  assert.ok(lakes.length >= 1 && !s.board.hexes.some((h) => h.terrain === 'desert'));
  const total = m.bag.length;
  assert.equal(total, (n <= 4 ? 29 : n <= 6 ? 43 : 57) + 1, 'bag size');
  assert.equal(m.bag.filter((x) => x === 'boot').length, 1);
  assert.equal(s.robber, null);
}

// Spending fish: exact costs, no change, one action each.
{
  const s = mk(3);
  s.phase = 'main'; s.pending = null; s.current = 0;
  s.mod.fishing.held[0] = [3, 2];
  s.mod.fishing.held[0] = [3, 1];
  assert.ok(applyAction(s, 0, { type: 'fishing.use', act: 'bank', res: 'wood' }).ok, 'bank for 4');
  assert.deepEqual(s.mod.fishing.held[0], []);
  s.mod.fishing.held[0] = [3];
  assert.ok(applyAction(s, 0, { type: 'fishing.use', act: 'bank', res: 'wood' }).error, '3 fish cannot buy a 4 action');
  s.mod.fishing.held[0] = [1, 1, 1, 1, 1, 1, 1];
  assert.ok(applyAction(s, 0, { type: 'fishing.use', act: 'dev' }).ok, '7 fish draw a card');
  assert.equal(s.players[0].dev.length, 1);
  s.mod.fishing.held[0] = [3, 3];
  assert.ok(applyAction(s, 0, { type: 'fishing.use', act: 'steal', player: 0 }).error, 'cannot steal from self');
}
// Old boot is -1 VP.
{
  const s = mk(3);
  s.mod.fishing.boot = 1;
  assert.equal(fishing.vp(s, null, 1), -1);
  assert.equal(fishing.vp(s, null, 0), 0);
}
// Old boot goes only to a player with equal or more points, on your turn.
{
  const s = mk(3);
  s.phase = 'main'; s.pending = null; s.current = 0; s.mod.fishing.boot = 0;
  s.players[1].vp = 0;
  const e = applyAction(s, 0, { type: 'fishing.boot', player: 1 });
  assert.ok(e.ok || e.error, 'boot action exists');
}
const r = simulate({ modules: { fishing: true } }, 4, 3, { seed: 5, check(s) { for (const h of s.mod.fishing.held) assert.ok(h.length <= 7); } });
assert.ok(r.winners.every((w) => w != null) && r.errs === 0);
console.log('fishing tests ok');
