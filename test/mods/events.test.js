import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction } from '../../shared/engine.js';
import * as R from '../../shared/rules.js';
import { mulberry } from '../helpers.js';

// A damaged road blocks new roads: Road Building is refused until the road is repaired.
{
  const s = createGame({ modules: { events: true } }, Array.from({ length: 3 }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), mulberry(5));
  for (let g = 0; s.phase === 'setup' && g < 200; g++) { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); }
  s.phase = 'events.choose'; s.current = 0; s.pending = { ev: 'earthquake', need: { 0: { kind: 'quake' } } }; s.stack = [{ phase: 'main', pending: null }];
  const edge = Number(Object.keys(s.roads).find((e) => s.roads[e] === 0));
  assert.ok(applyAction(s, 0, { type: 'events.resolve', edge }).ok, 'damage a road');
  assert.equal(s.phase, 'main');
  assert.ok(s.noRoads[0], 'player 0 cannot build roads');
  assert.equal(R.legalRoads(s, 0).length, 0, 'no legal roads while damaged');
  assert.ok(R.legalRoads(s, 1).length > 0, 'others still can');
  s.players[0].dev.push({ type: 'roadBuilding', turn: -1 });
  assert.ok(applyAction(s, 0, { type: 'playDev', card: 'roadBuilding' }).error, 'Road Building refused');
  Object.assign(s.players[0].hand, { wood: 1, brick: 1 });
  assert.ok(applyAction(s, 0, { type: 'events.repair', edge }).ok, 'repair');
  assert.ok(!s.noRoads[0] && R.legalRoads(s, 0).length > 0, 'roads allowed again');
  assert.ok(applyAction(s, 0, { type: 'playDev', card: 'roadBuilding' }).ok, 'Road Building after repair');
}
// Plentiful Year with one card left in the bank: the first player takes it, the others get nothing, and nobody is waited for.
{
  const s = createGame({ modules: { events: true } }, Array.from({ length: 3 }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), mulberry(5));
  for (let g = 0; s.phase === 'setup' && g < 200; g++) { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); }
  for (const r of s.res) s.bank[r] = r === 'wool' ? 1 : 0;
  s.phase = 'events.choose'; s.pending = { ev: 'plentifulYear', need: { 0: { kind: 'bank' }, 1: { kind: 'bank' }, 2: { kind: 'bank' } } }; s.stack = [{ phase: 'main', pending: null }];
  assert.ok(applyAction(s, 0, { type: 'events.resolve', cards: { wool: 1 } }).ok);
  assert.equal(s.phase, 'main', 'an empty bank holds nobody up');
}
console.log('events OK');
