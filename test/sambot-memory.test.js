// SamBot's memories: many games at once never make it forget a game still being played.
import assert from 'node:assert/strict';
import { createGame, viewFor } from '../shared/engine.js';
import { trackHands } from '../shared/sambot/tracker.js';
import { recall, makeRoom } from '../shared/sambot/gamekey.js';
import { mulberry } from './helpers.js';

const m = new Map([['a', 1], ['b', 2], ['c', 3]]);
assert.equal(recall(m, 'a'), 1); assert.equal(recall(m, 'x'), undefined);
makeRoom(m, 3); assert.deepEqual([...m.keys()], ['c', 'a'], 'the one unused for longest goes');

// A real game, half played, followed by seat 0 from the start; then 1,000 other games start, and it is asked again.
// What it knows of the others' cards comes from everything it saw: had it forgotten, the answer would differ.
const { samReset } = await import('../shared/sambot/index.js');
const { applyAction, whoMustAct } = await import('../shared/engine.js');
const { botAction } = await import('../shared/bot.js');
const players = Array.from({ length: 4 }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true }));
Math.random = mulberry(7); // the hard bot and the dice draw from it: always the same game, one where a late joiner knows less (in about 1 random game in 40 the hands are small enough to know anyway)
samReset();
const s = createGame({}, players, mulberry(5)), view = (id) => ({ ...viewFor(s, 0), gameId: id });
const hands = (id) => JSON.stringify(trackHands(view(id), 0));
for (let guard = 0; s.phase !== 'over' && s.turn < 45 && guard < 5000; guard++) {
  const p = whoMustAct(s)[0], a = botAction(viewFor(s, p), p, 'hard');
  assert.ok(!applyAction(s, p, a).error);
  hands('kept');
}
const known = hands('kept');
assert.notEqual(hands('joined now'), known, 'watching from the start tells more than joining late');
const o = createGame({}, players, mulberry(6));
for (let i = 0; i < 1000; i++) {
  trackHands({ ...viewFor(o, 0), gameId: 'other' + i }, 0);
  if (i % 50 === 0) assert.equal(hands('kept'), known, `forgotten after ${i} other games`);
}
console.log('SAMBOT MEMORY OK');
