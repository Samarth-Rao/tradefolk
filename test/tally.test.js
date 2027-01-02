// The tally of a table's games, and rooms with a permanent link.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGame, applyAction, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction } from '../shared/bot-classic.js';
import { PLAYER_COLORS } from '../shared/constants.js';
import { noteGame, idleRoom, tallyInfo, replayOf, TALLY_MAX, REPLAY_MAX } from '../server/tally.js';
import { createGameLog } from '../server/game-log.js';
import { createReplay } from '../shared/replay.js';
import { spareRooms } from '../server/guard.js';

const seats = PLAYER_COLORS.slice(0, 3).map((c, i) => ({ name: ['Ana', 'Ben', 'Bot Dov'][i], color: c.hex, isBot: i === 2, token: 't' + i }));
const play = () => { const s = createGame({ vpTarget: 6 }, seats); for (let i = 0; i < 9000 && s.phase !== 'over'; i++) { const p = whoMustAct(s)[0], a = botAction(s.phase === 'x' ? null : view(s, p), p, 'hard'); if (!a || a.type === 'wait' || applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p)); } return s; };
import { viewFor as view } from '../shared/engine.js';
const room = { id: 'KEPT', seats: seats.map((s) => ({ ...s })), game: play(), config: {}, chat: [], updated: 0 };
assert.equal(room.game.phase, 'over');
assert.ok(noteGame(room)); assert.ok(!noteGame(room), 'once a game'); assert.equal(room.tally.length, 1);
const g = room.tally[0]; assert.equal(g.p.length, 3); assert.ok(g.p[g.w].vp >= 6);
for (const p of g.p) assert.equal(p.parts.reduce((a, x) => a + x[2], 0), p.vp, 'the parts add up');
assert.equal(g.p[2].bot, 1); assert.ok(!('bot' in g.p[0]));
for (let i = 0; i < TALLY_MAX + 5; i++) { delete room.game.tallied; noteGame(room); } assert.equal(room.tally.length, TALLY_MAX);
console.log('  ok a game goes on the tally once, with where the points came from');
{ // a recorded game can be watched again, by the table's players
  const log = createGameLog({ file: path.join(os.tmpdir(), `tally-moves-${process.pid}.jsonl`) }), r = { id: 'WTCH', seats: seats.map((s) => ({ ...s })), config: {}, chat: [] };
  r.game = createGame({ vpTarget: 6 }, seats); log.start(r); const go = log.wrap(r, applyAction), s = r.game;
  for (let i = 0; i < 9000 && s.phase !== 'over'; i++) { const p = whoMustAct(s)[0]; let a = null; try { a = botAction(view(s, p), p, 'hard'); } catch { /* the default move */ } if (!a || a.type === 'wait' || go(s, p, a).error) go(s, p, fallbackAction(s, p)); }
  assert.equal(s.phase, 'over'); noteGame(r); assert.ok(r.tally[0].r); assert.equal(r.played, undefined);
  const x = replayOf(r, 0); assert.deepEqual(x.start.players.map((p) => p.name), ['Ana', 'Ben', 'Bot Dov']); assert.equal(createReplay(x.start, x.moves, applyAction).broken, false);
  for (const k of [1, -1, NaN, '0', 'length']) assert.equal(replayOf(r, k), null);
  assert.ok(!JSON.stringify(tallyInfo(r)).includes(r.tally[0].r.start)); assert.equal(tallyInfo(r)[0].replay, 1);
  for (let i = 0; i < REPLAY_MAX + 3; i++) { delete s.tallied; r.played = { ...r.tally.at(-1).r }; noteGame(r); } assert.equal(r.tally.filter((t) => t.r).length, REPLAY_MAX); assert.ok(r.tally.at(-1).r && !r.tally[0].r);
  room.tally[0] = { ...room.tally[0], r: r.tally.at(-1).r };
}

const H = 36e5, D = 24 * H;
assert.equal(idleRoom({ seats: [1] }, 2 * D), 'forget'); assert.equal(idleRoom({ seats: [1], tally: [1] }, 2 * D), null); assert.equal(idleRoom({ seats: [1], game: {} }, 8 * D), 'forget');
const k = { kept: true, seats: [1] }, on = { ...k, game: { phase: 'main' } };
assert.equal(idleRoom(k, 11 * H), null); assert.equal(idleRoom(k, 13 * H), 'fresh'); assert.equal(idleRoom({ ...k, seats: [] }, 30 * D), null);
assert.equal(idleRoom(on, 2 * D), null, 'an unfinished game waits a week'); assert.equal(idleRoom(on, 8 * D), 'fresh'); assert.equal(idleRoom(k, 181 * D), 'forget');
assert.deepEqual(spareRooms(new Map([['A', { ...k, updated: 0 }], ['B', { seats: [1], updated: 0 }]]), () => false).map((r) => !!r.kept), [false], 'a full server spares them');
console.log('  ok when rooms are cleared and forgotten');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-')), port = 42000 + Math.floor(Math.random() * 7000), B = `http://127.0.0.1:${port}`;
fs.writeFileSync(path.join(dir, 'rooms.json'), JSON.stringify([{ ...room, kept: true, tally: room.tally.slice(0, 2), chat: [{ seat: 0, name: 'Ana', text: 'hi', ts: 1 }], updated: Date.now() - 13 * H, game: null }]));
const raw = fs.readFileSync(path.join(dir, 'rooms.json'), 'utf8');
const proc = spawn(process.execPath, ['server.js'], { cwd: path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: dir, DATABASE_URL: '', NO_OPEN: '1', PUBLIC_URL: '', SWEEP_MS: '300' }, stdio: ['ignore', 'pipe', 'pipe'] });
let errs = ''; proc.stderr.on('data', (d) => { errs += d; });
try {
  await new Promise((ready, fail) => { const t = setTimeout(() => fail(new Error('server did not start ' + errs)), 30000); proc.stdout.on('data', (d) => { if (/running on/.test(d)) { clearTimeout(t); ready(); } }); });
  const get = async (q = '') => (await fetch(`${B}/api/rooms/KEPT/state${q}`)).json(), post = async (p, b) => (await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
  let st; for (let i = 0; i < 40; i++) { st = await get(); if (st.room && !st.room.seats.length) break; await new Promise((r) => setTimeout(r, 100)); }
  assert.equal(st.room?.seats.length, 0, 'everyone has gone home: ' + JSON.stringify(st).slice(0, 200) + raw.slice(0, 80)); assert.equal(st.room.tally.length, 2); assert.equal(st.room.chat.length, 0); assert.ok(st.room.kept);
  assert.equal((await get('?token=t0')).you, null, 'an old seat is gone');
  const j = await post('/api/rooms/KEPT/join', { name: 'Cleo' }); assert.equal(j.seat, 0);
  const act = (action) => post('/api/rooms/KEPT/action', { token: j.token, action });
  const watch = (q) => fetch(`${B}/api/rooms/KEPT/replay?${q}`);
  assert.equal(st.room.tally[0].replay, 1); assert.ok(!('r' in st.room.tally[0]), 'the moves are only sent when asked for');
  assert.equal((await watch('n=0')).status, 403, 'for those with a seat'); assert.equal((await watch(`n=1&token=${j.token}`)).status, 404); assert.equal((await watch(`token=${j.token}`)).status, 404);
  const w = await (await watch(`n=0&token=${j.token}`)).json(); assert.equal(w.start.players[0].name, 'Ana'); assert.ok(w.moves.length > 40);
  assert.ok(!(await act({ type: 'lobby.addBot' })).error, 'the first to come is the host'); assert.ok(!(await act({ type: 'lobby.keep', on: false })).error);
  assert.equal((await get()).room.kept, false); assert.ok(!(await act({ type: 'lobby.keep', on: true })).error);
  const k2 = await post('/api/rooms/KEPT/join', { name: 'Dan' }); assert.ok((await post('/api/rooms/KEPT/action', { token: k2.token, action: { type: 'lobby.keep', on: false } })).error, 'host only');
  assert.ok(!(await act({ type: 'lobby.start' })).error); assert.ok(!('tally' in (await get()).room), 'not sent during a game');
  console.log('  ok a permanent table over night, on a real server');
} finally { proc.kill('SIGKILL'); }
console.log('TALLY OK'); process.exit(0);
