// The limits for everybody together: traffic a day, requests a second, live connections, new rooms, and which rooms make way.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createGuard, bucket, spareRooms } from '../server/guard.js';

let t = Date.parse('2026-01-05T10:00:00Z'); const now = () => t;
const make = (env = {}) => createGuard({ env, now, log() {} });
{ // a bucket
  const b = bucket(3, 1000, now); assert.deepEqual([b(), b(), b(), b()], [true, true, true, false]); t += 1000; assert.deepEqual([b(), b()], [true, false]);
}
{ // too many requests: visitors stop first, tables go on, and all is well again a moment later
  const g = make(); let n = 0; while (!g.full(false)) n++;
  for (let i = 0; i < 9000; i++) g.full(false);
  assert.equal(n, 3000); assert.equal(g.full(true), false, 'a table goes on');
  while (!g.full(true)) n++; assert.ok(n < 6100, 'but not without end');
  t += 5000; assert.equal(g.full(false), false); assert.ok(g.report().refused >= 2); g.close();
}
{ // the data of a day
  const g = make({ MAX_GB_PER_DAY: '0.001' }), s = { bytesWritten: 0 };
  const reply = (n) => { const res = Object.assign(new EventEmitter(), { socket: s }); g.watch(res); s.bytesWritten += n; res.emit('close'); };
  reply(6e5); reply(3e5); assert.equal(g.report().mb, 1); assert.equal(g.full(false), false, 'the same connection is not counted twice');
  reply(3e5); assert.deepEqual([g.full(false), g.full(true)], [true, false]); assert.ok(g.wait() > 3600);
  reply(1e6); assert.equal(g.full(true), true, 'twice the limit ends everything');
  t += 864e5; assert.equal(g.full(false), false, 'a new day'); g.close();
}
{ // live connections: onlookers are turned away before players
  const g = make({ MAX_PLAYERS: '2' }); assert.deepEqual([g.enter(false), g.enter(true), g.enter(false), g.enter(true), g.enter(true)], [true, true, false, true, false]);
  g.leave(); g.leave(); assert.equal(g.enter(false), true); g.close();
}
{ // rooms that make way
  const room = (id, mins, people, phase) => ({ id, updated: t - mins * 60e3, seats: Array.from({ length: 3 }, (_, i) => ({ isBot: i >= people })), game: phase ? { phase } : null });
  const rooms = new Map([room('lobby', 20, 1), room('fresh', 2, 1), room('alone', 90, 1, 'main'), room('friends', 9000, 2, 'main'), room('done', 120, 3, 'over'), room('seen', 500, 1, 'main')].map((r) => [r.id, r]));
  assert.deepEqual(spareRooms(rooms, (r) => r.id === 'seen', t).map((r) => r.id), ['done', 'alone', 'lobby'], 'never a game between friends, or one somebody is watching');
}
console.log('guard OK');
