// The live server's rules for seats, ranked games and cleanup, against a server of its own on a scratch data folder.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGame, normalizeConfig, whoMustAct, fallbackAction } from '../shared/engine.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const READ_MS = 4000;
const port = 33000 + Math.floor(Math.random() * 7000);
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'srv-'));
const B = `http://127.0.0.1:${port}`;
// Rooms the server finds saved when it starts.
const saved = (id, seats, more) => ({ id, seats: seats.map((name, i) => ({ name, color: ['crimson', 'cobalt'][i], isBot: false, level: 'normal', token: `${id}-${i}` })), config: normalizeConfig({}), chat: [], updated: Date.now(), ...more });
const finished = createGame(normalizeConfig({}), [{ name: 'H', color: 'crimson' }, { name: 'G', color: 'cobalt' }]);
finished.phase = 'over'; finished.winner = 0;
fs.writeFileSync(path.join(data, 'rooms.json'), JSON.stringify([
  saved('DONE', ['H', 'G'], { game: finished, ranked: true, rankedGame: { id: 'g1', format: 'base/2', done: true }, rankedResult: [{ pid: 'x', place: 1 }, null] }),
]));
const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: data, NO_OPEN: '1', PUBLIC_URL: '', HOST_AWAY_MS: '1500', READ_MS: String(READ_MS), SAFETY_MS: '4000', ADSENSE_ID: 'ca-pub-1234567890123456' }, stdio: ['ignore', 'pipe', 'pipe'] });
// Two people already signed in (the server keeps only a hash of the session cookie).
const session = (sid) => crypto.createHash('sha256').update(sid).digest('base64url');
const account = (id) => ({ id, provider: 'discord', sub: id, name: id, created: Date.now(), seen: Date.now() });
fs.mkdirSync(path.join(data, 'auth'));
fs.writeFileSync(path.join(data, 'auth', 'accounts.json'), JSON.stringify({ eve: account('eve'), fay: account('fay') }));
fs.writeFileSync(path.join(data, 'auth', 'sessions.json'), JSON.stringify(Object.fromEntries(['eve', 'fay'].map((id) => [session('sid-' + id), { acct: id, created: Date.now(), seen: Date.now() }]))));
const signedIn = (id) => ({ cookie: `tf_sid=sid-${id}` });
const post = async (p, body, ip = '192.0.2.1', headers = {}) => {
  const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, ...headers }, body: JSON.stringify(body) });
  return [r.status, await r.json()];
};
const act = (room, action, token = room.token) => post(`/api/rooms/${room.roomId}/action`, { token, action });
const state = async (room, token = room.token) => (await fetch(`${B}/api/rooms/${room.roomId}/state?token=${token}`)).json();
try {
  await new Promise((ready, fail) => {
    const t = setTimeout(() => fail(new Error('server did not start')), 15000);
    proc.stdout.on('data', (d) => { if (/running on/.test(d)) { clearTimeout(t); ready(); } });
    proc.on('exit', (code) => fail(new Error('server exited ' + code)));
  });

  const ads = await fetch(B + '/ads.txt');
  assert.deepEqual([ads.status, ads.headers.get('content-type').slice(0, 10), await ads.text()], [200, 'text/plain', 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0\n']);
  ok('ads.txt names the publisher');

  // ---------------------------------------------------------------- bot seats and ranked games
  {
    const profile = async (name, ip) => (await post('/api/ranked/profile', { name }, ip))[1].secret;
    const [, room] = await post('/api/rooms', { name: 'Ana', profile: await profile('Ana', '192.0.2.10') }, '192.0.2.10');
    const [, bo] = await post(`/api/rooms/${room.roomId}/join`, { name: 'Bo', profile: await profile('Bo', '192.0.2.11') }, '192.0.2.11');
    await act(room, { type: 'lobby.ranked', on: true });
    await act(room, { type: 'lobby.addBot', level: 'normal' });
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[1].error, 'game not started', 'no bot takes a seat in the lobby');
    assert.equal((await state(room)).room.seats[1].isBot, false);
    assert.equal((await act(room, { type: 'lobby.botLevel', seat: 2, level: 'hard' }))[0], 200, 'bot levels can be set in the lobby');
    const stream = new AbortController();
    const held = await fetch(`${B}/api/rooms/${room.roomId}/stream?token=${bo.token}`, { signal: stream.signal });
    assert.equal((await act(room, { type: 'lobby.start' }))[0], 200);
    assert.equal((await act(room, { type: 'lobby.botLevel', seat: 2, level: 'easy' }))[1].error, 'already started', 'a ranked game keeps its bot levels');
    await sleep(1700);
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[1].error, 'that player is still here', 'a connected player keeps their seat');
    assert.equal((await state(room, bo.token)).room.bankCounts, false, 'exact bank counts are off at first');
    assert.equal((await act(room, { type: 'host.bankCounts', on: true }, bo.token))[1].error, 'host only');
    assert.equal((await act(room, { type: 'host.bankCounts', on: true }))[0], 200);
    assert.equal((await state(room, bo.token)).room.bankCounts, true, 'the host turns them on for everyone');
    stream.abort();
    assert.ok(held.ok);
    await sleep(200);
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[1].error, 'that player is still here', 'a short drop is not leaving');
    await sleep(1700);
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[0], 200, 'a player who left can be replaced');
    assert.equal((await state(room)).room.seats[1].isBot, true);
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[0], 200, 'and given the seat back');
    ok('ranked: bot takeover only for players who left, bot levels fixed, none in the lobby');
  }

  // ---------------------------------------------------------------- taking a seat back by account
  {
    const [, room] = await post('/api/rooms', { name: 'Host' }, '192.0.2.20');
    const join = (body, who) => post(`/api/rooms/${room.roomId}/join`, body, '192.0.2.21', who ? signedIn(who) : {});
    const [, eve] = await join({ name: 'Eve' }, 'eve');
    const [, fay] = await join({ name: 'Fay' }); // sits down as a guest, signs in afterwards
    const stream = new AbortController();
    const held = await fetch(`${B}/api/rooms/${room.roomId}/stream?token=${fay.token}`, { signal: stream.signal, headers: signedIn('fay') });
    assert.ok(held.ok);
    stream.abort();
    assert.equal((await act(room, { type: 'lobby.start' }))[0], 200);
    assert.equal((await join({}, 'fay'))[1].token, fay.token, 'a seat linked after sitting down');
    await sleep(1700);
    assert.equal((await act(room, { type: 'host.bot', seat: 1 }))[0], 200);
    assert.equal((await join({}, 'eve'))[1].token, eve.token, 'a seat a bot is playing is still theirs');
    assert.equal((await state(room)).room.seats[1].isBot, true, 'and stays with the bot until the host gives it back');
    ok('seats are taken back by account');
  }

  // ---------------------------------------------------------------- a bot plays for whoever is gone or idle
  {
    const [, room] = await post('/api/rooms', { name: 'Stay' }, '192.0.2.22');
    const [, gone] = await post(`/api/rooms/${room.roomId}/join`, { name: 'Gone' }, '192.0.2.23');
    const [, idle] = await post(`/api/rooms/${room.roomId}/join`, { name: 'Idle' }, '192.0.2.24');
    await act(room, { type: 'lobby.config', config: { timer: 'off' } });
    const ends = [room, idle].map(() => new AbortController());
    const held = await Promise.all([room, idle].map((x, i) => fetch(`${B}/api/rooms/${room.roomId}/stream?token=${x.token}`, { signal: ends[i].signal })));
    await act(room, { type: 'lobby.start' });
    const see = async (token = room.token) => { const { view, room: r } = await state(room, token); return { view, seats: r.seats }; };
    const move = async (i, token) => { const { view } = await see(token); view.players[i].hand = view.hand; const a = fallbackAction(view, i); return a && act(room, a, token); };
    // The host plays on; the others never move.
    for (const end = Date.now() + 25000; Date.now() < end; await sleep(50)) { const x = await see(); if (x.seats[1].botFor && x.seats[2].botFor) break; if (whoMustAct(x.view).includes(0)) await move(0, room.token); }
    let { seats } = await see();
    assert.deepEqual(seats.map((x) => !!x.botFor), [false, true, true], 'those who missed their turn, not the one who plays');
    assert.equal(seats[1].level, 'sam3', 'weaker than three people are on average');
    assert.equal((await act(room, { type: 'seat.back' }, idle.token))[0], 200);
    ({ seats } = await see());
    assert.deepEqual([seats[2].isBot, seats[2].botFor], [false, undefined], 'back at once, without the host');
    assert.equal((await act(room, { type: 'seat.away' }, idle.token))[0], 200);
    assert.equal((await see()).seats[2].botFor, true, 'stepping out');
    assert.ok(held.every((x) => x.ok)); // (kept: a stream nobody holds is closed)
    ends.forEach((x) => x.abort());
    ok('a weaker bot plays for whoever is away, until they are back');
  }

  // ---------------------------------------------------------------- the chat goes out when it has grown
  {
    const [, room] = await post('/api/rooms', { name: 'Talker' }, '192.0.2.25');
    const listen = async (query) => {
      const end = new AbortController(), got = [];
      const r = await fetch(`${B}/api/rooms/${room.roomId}/stream?${query}token=${room.token}`, { signal: end.signal });
      (async () => { let text = ''; try { for await (const x of r.body.pipeThrough(new TextDecoderStream())) { text += x; let i; while ((i = text.indexOf('\n\n')) >= 0) { const m = /^data: (.*)$/m.exec(text.slice(0, i)); text = text.slice(i + 2); if (m) got.push(JSON.parse(m[1]).room.chat?.length ?? null); } } } catch {} })();
      return { got, end: () => end.abort() };
    };
    await act(room, { type: 'chat', text: 'one' });
    const now = await listen('chat=new&'), before = await listen('');
    await sleep(150);
    await act(room, { type: 'lobby.addBot', level: 'easy' });
    await act(room, { type: 'chat', text: 'two' });
    await act(room, { type: 'lobby.addBot', level: 'easy' });
    await sleep(200);
    now.end(); before.end();
    assert.deepEqual(now.got, [1, null, 2, null], 'first message and new chat only');
    assert.ok(before.got.length >= 4 && before.got.every((n) => n > 0), 'a page from before still gets all of it');
    ok('chat is sent when it has grown');
  }

  // ---------------------------------------------------------------- a taken port
  {
    const second = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: new URL(B).port, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'port-')), ADMIN_PORT: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = ''; second.stderr.on('data', (d) => { said += d; });
    const code = await Promise.race([new Promise((r) => second.on('exit', r)), sleep(10000).then(() => 'still running')]);
    second.kill();
    assert.equal(code, 1, 'a server without its port stops');
    assert.match(said, /something else is using it/);
    ok('a taken port ends the server with a reason');
  }

  // ---------------------------------------------------------------- abandoned games
  {
    const [, room] = await post('/api/rooms', { name: 'Leaver' }, '192.0.2.30');
    await act(room, { type: 'lobby.addBot', level: 'easy' });
    await act(room, { type: 'lobby.start' });
    assert.equal((await act(room, { type: 'host.bot', seat: 0 }))[0], 200); // only bots play from here
    const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'rooms.json'), 'utf8')).find((r) => r.id === room.roomId);
    await sleep(2500);
    const before = saved();
    await sleep(4000);
    const later = saved();
    assert.ok(later.game.v > before.game.v, 'the game goes on');
    assert.equal(later.updated, before.updated, "but the server's own moves don't keep the room");
    ok('a game nobody plays can be cleaned up');
  }

  // ---------------------------------------------------------------- rematch
  {
    const room = { roomId: 'DONE', token: 'DONE-0' };
    assert.deepEqual((await state(room)).room.ranked.result, [{ pid: 'x', place: 1 }, null]);
    assert.equal((await act(room, { type: 'lobby.reset' }))[0], 200);
    const after = await state(room);
    assert.deepEqual([after.room.started, after.room.ranked.result], [false, null], 'the last result does not follow into the next game');
    ok('a rematch starts clean');
    // The host ends a running game: back in the room with the same seats, the bots still bots.
    const r = await post('/api/rooms', { name: 'Host' }).then((x) => x[1]); await act(r, { type: 'lobby.addBot' }); await act(r, { type: 'lobby.addBot' });
    const go = await act(r, { type: 'lobby.start' }); assert.equal(go[0], 200, JSON.stringify(go)); assert.equal((await state(r)).room.started, true);
    assert.notEqual((await act(r, { type: 'lobby.reset' }))[0], 200, 'not by accident');
    assert.equal((await act(r, { type: 'lobby.reset', stop: true }))[0], 200);
    const back = await state(r); assert.deepEqual([back.room.started, back.room.seats.map((x) => !!x.isBot)], [false, [false, true, true]]);
    assert.equal((await act(r, { type: 'lobby.start' }))[0], 200, 'and a new one starts');
    assert.match(back.room.release, /^[\w-]{12}$/, 'pages can tell that they are old');
    ok('the host can end a running game and keep the room');
    // Reading how the expansions work: the time to place waits, and not for ever.
    const q = await post('/api/rooms', { name: 'Reader' }).then((x) => x[1]); await act(q, { type: 'lobby.addBot' });
    assert.equal((await act(q, { type: 'lobby.start' }))[0], 200);
    for (let i = 0; i < 40 && !(await state(q)).view.toAct?.includes?.(0) && (await state(q)).view.current !== 0; i++) await sleep(250);
    assert.ok((await state(q)).timer, 'the time to place runs');
    await act(q, { type: 'seat.reading', on: true }); assert.equal((await state(q)).timer, null, 'and waits while I read');
    await act(q, { type: 'seat.reading', on: false }); const c = (await state(q)).timer; assert.ok(c && c.endsAt - c.now > c.total - 2000, 'then starts anew');
    await act(q, { type: 'seat.reading', on: true }); await sleep(READ_MS + 1500); assert.ok((await state(q)).timer, 'not for ever');
    ok('the time to place waits for a reader');
  }
} finally { proc.kill(); }

console.log(`server OK (${n} checks)`);
