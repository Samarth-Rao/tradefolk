import assert from 'node:assert/strict';
import { createGame, applyAction } from '../../shared/engine.js';
import rivers from '../../shared/mods/rivers.js';
import { simulate, mulberry } from '../helpers.js';

const mk = (n, seed = 3) => createGame({ modules: { rivers: true } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), mulberry(seed));

for (let n = 2; n <= 8; n++) {
  const s = mk(n), m = s.mod.rivers;
  assert.ok(m.sites.length >= 4, 'bridge sites n=' + n);
  for (const e of m.sites) assert.ok(s.eblocked[e]);
  assert.ok(s.board.hexes.filter((h) => h.terrain === 'swamp').length >= 2);
  assert.equal(s.board.hexes[s.robber].terrain, 'swamp');
  assert.ok(s.board.hexes.filter((h) => h.terrain === 'swamp').every((h) => !h.number));
  assert.ok(!s.board.hexes.some((h) => h.terrain === 'desert'));
}
// Bridge: needs a connection, costs 2 brick + 1 wood, gives 3 coins, counts as a road, max 3.
{
  const s = mk(3), m = s.mod.rivers, e = m.sites[0], [a] = s.board.edges[e].v;
  s.phase = 'main'; s.pending = null; s.current = 0; s.stack = [];
  Object.assign(s.players[0].hand, { brick: 6, wood: 3 });
  assert.ok(applyAction(s, 0, { type: 'rivers.bridge', edge: e }).error, 'not connected');
  s.buildings[a] = { p: 0, kind: 'settlement' };
  assert.ok(applyAction(s, 0, { type: 'rivers.bridge', edge: e }).ok);
  assert.equal(s.roads[e], 0);
  assert.equal(m.gold[0], 3);
  assert.equal(s.players[0].hand.brick, 4);
  assert.ok(applyAction(s, 0, { type: 'build', kind: 'road', at: m.sites[1] }).error, 'roads cannot cross rivers');
  // gold -> resource, twice per turn
  m.gold[0] = 10;
  for (let i = 0; i < 2; i++) assert.ok(applyAction(s, 0, { type: 'rivers.exchange', res: 'grain' }).ok);
  assert.ok(applyAction(s, 0, { type: 'rivers.exchange', res: 'grain' }).error);
  assert.equal(m.gold[0], 6);
  // bank 4:1 -> gold
  s.players[0].hand.wool = 4;
  assert.ok(applyAction(s, 0, { type: 'rivers.buyGold', res: 'wool' }).ok);
  assert.equal(m.gold[0], 7);
}
// Richest +1, poorest -2 (all tied: nobody).
{
  const s = mk(3), m = s.mod.rivers; s.phase = 'main';
  m.gold = [5, 2, 2];
  assert.deepEqual([0, 1, 2].map((p) => rivers.vp(s, null, p)), [1, -2, -2]);
  m.gold = [5, 5, 2];
  assert.deepEqual([0, 1, 2].map((p) => rivers.vp(s, null, p)), [0, 0, -2]);
  m.gold = [0, 0, 0];
  assert.deepEqual([0, 1, 2].map((p) => rivers.vp(s, null, p)), [0, 0, 0]);
}
const r = simulate({ modules: { rivers: true } }, 4, 3, { seed: 9 });
assert.ok(r.winners.every((w) => w != null) && r.errs === 0);
console.log('rivers tests ok');
