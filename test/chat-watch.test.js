// Chat offences per person: mutes grow with each repeat, follow the person, and set the order of the admin's list.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createChatWatch } from '../server/chat-watch.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-')), DAY = 864e5;
let t = 1e12; const make = () => createChatWatch({ dir, now: () => t });
let w = make();
const room = { id: 'ABCD', chat: [] };
const say = (seat, text) => { if (w.refusal(seat)) return 'refused'; room.chat.push({ name: seat.name, text }); return w.look(room, seat, text); };
const ann = { token: 'a1', name: 'Ann', profileId: 'pa' }, bob = { token: 'b1', name: 'Bob' }, cat = { token: 'c1', name: 'Cat', profileId: 'pc' };
const hours = (s) => Number(/left: (\d+)/.exec(s)?.[1]);
try {
  const got = [];
  for (let i = 0; i < 5; i++) { got.push(hours(say(ann, 'faggot')) / 24); assert.equal(say(ann, 'hi'), 'refused'); t = w.report()[0].mute.until + 1; }
  assert.deepEqual(got, [1, 3, 7, 30, 30], 'longer each time');
  assert.equal(say(ann, 'hi'), null, 'over when it is over');
  say(bob, 'kys'); say(cat, 'nazi');
  assert.equal(say(cat, 'hi'), null, 'a mention does not mute');
  assert.deepEqual(w.report().map((p) => p.name), ['Ann', 'Bob', 'Cat'], 'repeat offenders first');
  w = make();
  assert.deepEqual(w.report().map((p) => p.name), ['Ann', 'Bob', 'Cat'], 'kept over a restart');
  w.admin('reviewed', { id: w.report()[0].id });
  assert.deepEqual(w.report().map((p) => p.name), ['Bob', 'Cat', 'Ann'], 'reviewed people go last');
  assert.equal(hours(say({ token: 'a2', name: 'Anna', profileId: 'pa', acct: 'x' }, 'faggot')) / 24, 30, 'another room, same person');
  assert.equal(w.report()[0].name, 'Anna', 'back on top after a new offence');
  assert.match(w.refusal({ token: 'a3', name: 'Q', acct: 'x' }), /muted/, 'the account is known now too');
  const b = w.report().find((p) => p.name === 'Bob');
  w.admin('forgive', { id: b.id, offence: b.offences[0].id });
  assert.equal(w.refusal(bob), null, 'a mistake is undone');
  assert.equal(hours(say(bob, 'kys')), 24, 'and does not count');
  t += 91 * DAY;
  assert.deepEqual(w.report(), [], 'forgotten after 90 days');
  assert.equal(hours(say(ann, 'faggot')), 24, 'a clean start');
  w.admin('mute', { id: w.report()[0].id, days: null }); t += 400 * DAY;
  assert.match(make().refusal(ann), /permanently/, 'permanent mutes stay');
  console.log('chat watch OK');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
