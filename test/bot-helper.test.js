// The bot helper (server/helper.js, scripts/bot-helper.js): SamBot may think on the owner's computer, and a table never
// notices when that is slow, broken or gone. Keys here are made up, and everything stays on this computer.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGame, normalizeConfig, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import * as classic from '../shared/bot-classic.js';
import { botAction as full } from '../shared/bot.js';
import { think } from '../shared/think.js';
import { createBots } from '../server/bots.js';
import { createHelper, nameless, readAct } from '../server/helper.js';
import { attachedSettings } from '../server/settings.js';
import { mulberry } from './helpers.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), KEY = 'made-up-key-for-this-test-only-0123456789';
const ok = (what) => console.log('  ok ' + what), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), quiet = () => {};
const until = async (f, what, ms = 30e3) => { for (const end = Date.now() + ms; !(await f());) { if (Date.now() > end) assert.fail('waited too long: ' + what); await sleep(25); } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-helper-')), keyFile = path.join(dir, 'key'); fs.writeFileSync(keyFile, KEY + '\n', { mode: 0o600 });
const NAMES = ['Zyxander', 'Quibbly Wim', 'Zyx', 'Vrouwtje'], people = (names = NAMES) => names.map((name, i) => ({ name, color: 'c' + i, isBot: i > 0 }));
const table = (config = {}, seed = 5, names) => createGame(config, people(names), mulberry(seed));
const bad = (s, p, a) => (a.type === 'wait' ? !s.trades?.some((t) => t.from === p) : applyAction(structuredClone(s), p, structuredClone(a)).error); // as in server.js
const make = (helper, o = {}) => createBots({ botStart: classic.botStart, think, isSam: classic.isSam, off: false, log: quiet, helper, ...o });
const ask = (bots, s, { level = 'sam10max', limitMs = 150, gameId = 'ROOM:1', alive = () => true, p = whoMustAct(s)[0] } = {}) => new Promise((done) => bots.ask((raw) => viewFor(s, p, { raw }), p, level, { gameId, limitMs }, alive, (a) => done(a), () => done('gone'), (a) => bad(s, p, a)));
/** Plays a whole game; every move must come from SamBot and be legal. each(n) runs before every move. */
async function play(bots, s, o = {}, each = () => {}) {
  let n = 0, wrong = 0, waits = 0;
  for (; s.phase !== 'over' && n < 4000; n++) {
    await each(n);
    const p = whoMustAct(s)[0], a = await ask(bots, s, { ...o, p });
    if (a?.type === 'wait') waits++;
    if (!a || a.type === 'wait' || applyAction(s, p, a).error) { if (a?.type !== 'wait') wrong++; assert.ok(!applyAction(s, p, fallbackAction(s, p)).error); }
  }
  assert.equal(s.phase, 'over', `no end after ${n} moves`); assert.equal(wrong, 0, 'illegal moves');
  return n;
}
const children = new Set();
const run = (args, env = {}) => { const c = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); c.out = ''; for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { c.out += d; }); children.add(c); c.on('exit', (code) => { children.delete(c); c.code = code; }); return c; };
const runHelper = (port, ...more) => run(['scripts/bot-helper.js', '--site', `http://127.0.0.1:${port}`, '--key-file', keyFile, '--threads', '2', ...more]);
process.on('exit', () => { for (const c of children) c.kill('SIGKILL'); });
/** The site's side of the helper without the rest of the site. */
async function site(o = {}) {
  const helper = createHelper({ key: KEY, log: quiet, ...o }), sent = [], got = [];
  const body = (req, max) => new Promise((done, no) => { let t = ''; req.on('data', (d) => { t += d; if (t.length > max) no(new Error('too large')); }); req.on('end', () => { got.push(JSON.parse(t)); done(JSON.parse(t)); }); });
  const send = (res, code, x) => { res.writeHead(code); res.end(JSON.stringify(x)); };
  const server = http.createServer(async (req, res) => {
    const write = res.write.bind(res); res.write = (t) => { sent.push(String(t)); return write(t); };
    if (!await helper.http(req, res, req.url.split('/').pop(), 'ip', { send, body, tooMany: (r) => send(r, 429, {}) })) send(res, 404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { helper, sent, got, port: server.address().port, close: () => { helper.stop(); server.closeAllConnections(); server.close(); } };
}

try {
  { // ---- what is sent
    const mods = [{}, ...['seafarers', 'knights', 'explorers', 'fishing', 'rivers', 'caravans', 'wagons', 'raids', 'events'].map((m) => ({ modules: { [m]: true } }))], real = Math.random;
    let n = 0, same = 0;
    for (const config of mods) {
      Math.random = mulberry(11);
      const s = table(config);
      for (let k = 0; k < 900 && s.phase !== 'over'; k++) {
        const p = whoMustAct(s)[0], v = viewFor(s, p), sent = nameless(v), text = JSON.stringify(sent); n++;
        for (const name of NAMES) assert.ok(!text.includes(name), `${name} in ${text.slice(Math.max(0, text.indexOf(name) - 80), text.indexOf(name) + 40)}`);
        if (k % 3 === 0) { // and the bot, its memory of the game included, makes the same of both
          // Both see the same time: the bot counts how long answers took and when to stop, and a slow machine would tell the two apart.
          const clock = Date.now, at = 1.8e12 + k * 400; Date.now = () => at;
          const seed = Math.random() * 1e9, game = JSON.stringify(config), moves = [[v, 'names'], [sent, 'none']].map(([x, id]) => { const r = Math.random; Math.random = mulberry(seed); try { return full(x, p, 'sam7', { gameId: game + id }); } finally { Math.random = r; } }); Date.now = clock;
          assert.deepEqual(moves[1], moves[0], `${game}, move ${k}`); same++;
        }
        const a = classic.botAction(v, p, 'hard');
        if (!a || applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
      }
    }
    Math.random = real;
    ok(`no names in what is sent (${n} positions, all expansions), and the bot plays the same without them (${same})`);
    const e = (p, text, names = ['Al', 'Al B', 'Bank', 'P1']) => nameless({ players: names.map((name) => ({ name })), ui: {}, log: [{ p, text }] }).log[0].text;
    assert.equal(e(1, 'Al B trades 1 Wood with Al for 2 Brick.'), 'P1 trades 1 Wood with P0 for 2 Brick.');
    assert.equal(e(3, 'P1 steals a card from Al B.'), 'P3 steals a card from P1.');
    assert.equal(e(0, "Al's Road is damaged."), "P0's Road is damaged.");
    assert.equal(e(null, 'Pirate Lair captured by Al, Al B!'), 'Pirate Lair captured by P0, P1!');
    ok('names that are part of each other stay apart');
    assert.equal(attachedSettings({ C2A_SYSTEM_ENV: JSON.stringify({ binding: { a: { BOT_HELPER_KEY: KEY } } }) }).BOT_HELPER_KEY, KEY);
    for (const x of [null, 5, 'x', [], {}, { type: 5 }, { type: '' }, { type: 'a b' }, { type: '<b>' }, { type: 'x'.repeat(50) }]) assert.equal(readAct(x), null);
    assert.deepEqual(readAct({ type: 'placeRoad', edge: '1,2', note: '<script>alert(1)</script>' }), { type: 'placeRoad', edge: '1,2', note: undefined });
    ok('an answer is read as an action or not at all');
  }
  { // ---- a helper that misbehaves (played by the test)
    const fake = () => { const res = { sent: [], on: (e, f) => { res[e] = f; }, writeHead() {}, write: (t) => { if (t.startsWith('data: ')) res.sent.push(JSON.parse(t.slice(6))); }, end: (t) => t && res.write(t), destroy() { res.gone = true; }, writableLength: 0 }; return res; };
    const fresh = (o = {}) => { const helper = createHelper({ key: KEY, log: quiet, ackMs: 300, graceMs: 100, ...o }), res = fake(), bots = make(helper); helper.connect(res); return { helper, res, bots, stop() { bots.stop(); helper.stop(); } }; };
    const s = table();
    const wrong = { 'no action': (id) => ({ id, act: null }), 'a text': (id) => ({ id, act: 'endTurn' }), 'no type': (id) => ({ id, act: { edge: 3 } }), 'an illegal move': (id) => ({ id, act: { type: 'placeCity', vertex: 1 } }), 'an impossible place': (id) => ({ id, act: { type: 'placeSettlement', vertex: { toString: null } } }), 'waiting for nothing': (id) => ({ id, act: { type: 'wait' } }), 'an odd type': (id) => ({ id, act: { type: '__proto__' } }) };
    for (const [what, answer] of Object.entries(wrong)) {
      const t = fresh(), a = ask(t.bots, s); t.helper.answer(answer(t.res.sent[0].id));
      assert.equal((await a).type, 'placeSettlement', what); assert.equal(t.bots.stats().asked, 1, 'the server thought itself');
      assert.equal((await ask(t.bots, s)).type, 'placeSettlement'); assert.equal(t.res.sent.length, 1, 'the helper rests');
      assert.deepEqual(t.bots.stats().helper, { connected: true, answered: 0 }); t.stop();
    }
    ok('rubbish and illegal moves: the server\'s SamBot plays, the helper rests');
    {
      const t = fresh(), at = Date.now(), a = await ask(t.bots, s); // never says anything
      assert.equal(a.type, 'placeSettlement'); assert.ok(t.res.gone && !t.helper.stats().connected); assert.ok(Date.now() - at >= 290); t.stop();
      const u = fresh(), b = ask(u.bots, s), id = u.res.sent[0].id; u.helper.answer({ id, ack: true }); // is on it, and never ends
      assert.equal((await b).type, 'placeSettlement'); assert.deepEqual(u.res.sent[1], { cancel: id }); assert.equal(u.helper.stats().connected, true);
      u.helper.answer({ id, act: { type: 'placeSettlement', vertex: 0 } }); u.helper.answer({}); u.helper.answer({ id: 'no such' }); u.helper.answer(null);
      assert.equal(u.helper.stats().answered, 0); u.stop();
      ok('no sign of life, or too slow: the server plays; the late answer is ignored');
    }
    {
      const t = fresh(), a = ask(t.bots, s), at = Date.now(); t.res.close();
      assert.equal(t.bots.stats().asked, 1, 'asked at once'); assert.equal((await a).type, 'placeSettlement'); assert.equal(t.helper.stats().connected, false); t.stop();
      let on = true; const u = fresh({ lookMs: 30, ackMs: 5000 }), b = ask(u.bots, s, { alive: () => on }); on = false;
      assert.equal(await b, 'gone'); assert.deepEqual(u.res.sent[1], { cancel: u.res.sent[0].id }); u.stop();
      const v = fresh({ restMs: 200 }), c = ask(v.bots, s); v.helper.answer({ id: v.res.sent[0].id }); await c; await sleep(250);
      const d = ask(v.bots, s); assert.equal(v.res.sent.length, 2, 'asked again after the rest'); assert.equal(v.res.sent[1].board, undefined, 'the board goes only once');
      v.helper.answer({ id: v.res.sent[1].id, act: { type: 'placeSettlement', vertex: (await full(viewFor(s, whoMustAct(s)[0]), whoMustAct(s)[0], 'hard')).vertex } });
      assert.equal((await d).type, 'placeSettlement'); assert.equal(v.helper.stats().answered, 1);
      const next = fake(); v.helper.connect(next); assert.ok(v.res.sent.at(-1).bye, 'the newest helper counts'); v.stop();
      const w = fresh({ idleMs: 50, beatMs: 30 }); await sleep(150); assert.ok(w.res.sent[0].bye); assert.equal(w.helper.stats().connected, false); w.stop();
      ok(`hung up: the server plays at once (${Date.now() - at} ms for all of these); a game that moved on, the rest, a second helper, no questions`);
    }
    for (const [what, mem, kept] of [['rubbish', { hands: { hands: { 1: 'x' } }, answers: 'y' }, true], ['a text', 'x', false], ['far too much', { x: 'y'.repeat(13000) }, false]]) { // notes of the game that are wrong: the move counts, and the server's bot plays on without them
      const t = fresh(), a = ask(t.bots, s), place = { type: 'placeSettlement', vertex: classic.botAction(viewFor(s, whoMustAct(s)[0]), whoMustAct(s)[0], 'hard').vertex };
      t.helper.answer({ id: t.res.sent[0].id, act: place, mem }); assert.deepEqual(await a, place, what); t.res.close();
      const b = await ask(t.bots, s), plain = make(null); assert.deepEqual(b, await ask(plain, s), what); assert.deepEqual([t.bots.stats().failed, t.bots.stats().asked], [0, 1]); plain.stop();
      const next = fake(); t.helper.connect(next); ask(t.bots, s); assert.equal(!!next.sent[0].notes, kept, what); t.stop();
    }
    ok('wrong notes of the game: the move counts, the notes do not');
    for (const print of ['', 'x', 'a'.repeat(63), 'A'.repeat(64) + 'g']) assert.equal(createHelper({ key: '', print, log: quiet }).stats(), undefined);
    const was = process.env.PUBLIC_URL; for (const [url, on] of [['https://www.tradefolk.io', true], ['https://tradefolk.io/', true], ['https://example.com', false], ['https://www.tradefolk.io.example.com', false], ['', false]]) { process.env.PUBLIC_URL = url; assert.equal(!!createHelper({ key: '', log: quiet }).stats(), on, url); }
    if (was === undefined) delete process.env.PUBLIC_URL; else process.env.PUBLIC_URL = was; ok('a fingerprint instead of the key, and only on its own site');
    assert.equal(createHelper({ key: '', log: quiet }).stats(), undefined); assert.equal(createHelper({ key: 'short', log: quiet }).stats(), undefined);
  }
  { // ---- key set, nobody connected: as if there were no helper
    const t = await site(), bots = make(t.helper), plain = make(null);
    const s = table({}, 21); let inAsk = 0, calls = 0; const real = t.helper.ready; t.helper.ready = () => { const at = performance.now(), r = real(); inAsk += performance.now() - at; calls++; return r; };
    // Every move is asked of both, in turns, so that the two threads do the same work; the one with the key set is played.
    const times = { keyed: [], today: [] }; let turn = 0;
    const both = { async ask(view, p, level, opts, alive, then, gone, check) {
      const acts = {};
      for (const [name, b] of turn++ % 2 ? [['keyed', bots], ['today', plain]] : [['today', plain], ['keyed', bots]]) { const at = performance.now(); acts[name] = await new Promise((done) => b.ask(view, p, level, opts, alive, done, done, check)); times[name].push(performance.now() - at); }
      then(acts.keyed);
    } };
    const n = await play(both, s);
    const mid = (l) => l.slice().sort((a, b) => a - b)[l.length >> 1], mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
    assert.equal(bots.stats().failed, 0); assert.equal(bots.stats().asked, calls, 'every move from the server\'s SamBot'); assert.equal(bots.stats().helper.answered, 0);
    assert.ok(inAsk / calls < 0.1, `${inAsk / calls} ms a move`);
    ok(`a whole Max game with the key set and no helper: ${n} moves, turn ${s.turn}; asking for the helper takes ${(1000 * inAsk / calls).toFixed(1)} µs a move; middle and mean move ${mid(times.keyed).toFixed(1)} and ${mean(times.keyed).toFixed(1)} ms, without a key ${mid(times.today).toFixed(1)} and ${mean(times.today).toFixed(1)} ms`);
    bots.stop(); plain.stop(); t.close();
  }
  { // ---- the real helper program
    const t = await site(), bots = make(t.helper), plain = make(null);
    const h = runHelper(t.port); await until(() => t.helper.stats().connected, 'the helper connects');
    const spots = [], s = table({}, 31); Math.random = mulberry(3);
    for (let k = 0; spots.length < 24 && k < 900 && s.phase !== 'over'; k++) { if (k % 9 === 0) spots.push(structuredClone(s)); const p = whoMustAct(s)[0], a = classic.botAction(viewFor(s, p), p, 'hard'); if (applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p)); }
    let same = 0, cut = 0;
    for (const [i, x] of spots.entries()) for (const level of ['sam10', 'sam10max']) {
      const o = { level, limitMs: 5000, gameId: `same${i}${level}` }, at = Date.now(), a = await ask(plain, x, o), slow = Date.now() - at > 2500, b = await ask(bots, x, o);
      if (slow) { cut++; continue; } // out of time on a busy computer: not the same amount of thought
      assert.deepEqual(b, a, `position ${i}, ${level}`); same++;
    }
    assert.ok(same > 30, `${same}`); assert.equal(bots.stats().asked, 0, 'the server thought about nothing');
    ok(`the helper plays what the server's thread plays (${same} positions${cut ? `, ${cut} left out: too slow to compare` : ''})`);

    const g = table({}, 41), before = t.helper.stats().answered, n = await play(bots, g, { gameId: 'WXYZ:abc' });
    assert.ok(t.helper.stats().answered - before >= n - 2, `${t.helper.stats().answered - before} of ${n}`);
    // The random ids are left out (by chance one may spell a short name); what they are made of is checked below.
    const all = t.sent.join(''), told = all.replace(/"(id|game)":"[\w-]{12,16}"/g, '"$1":""'); assert.ok(!all.includes(KEY));
    for (const secret of [...NAMES, KEY, 'WXYZ', 'token', 'chat']) assert.ok(!told.includes(secret), secret + ' was sent');
    const q = all.split('\n\n').filter((x) => x.startsWith('data: ')).map((x) => JSON.parse(x.slice(6))).filter((x) => x.view);
    assert.deepEqual([...new Set(q.flatMap(Object.keys))].sort(), ['board', 'game', 'id', 'level', 'opts', 'p', 'view']);
    for (const x of q) { assert.match(x.id, /^[\w-]{12}$/); assert.match(x.game, /^[\w-]{16}$/); } assert.equal(new Set(q.map((x) => x.id)).size, q.length, 'a new id each time');
    for (const x of q) assert.ok(!('hand' in x.view.players[(x.p + 1) % 4]), 'others\' cards stay hidden');
    ok(`a whole Max game through the helper (${n} moves, turn ${g.turn}, ${Math.round(all.length / q.length / 1024)} KB a question), with nothing private in it`);

    // Killed in the middle of a thought, in a game it has played so far: the server goes on with that game, then a new helper does.
    const m = table({}, 51); let k2 = null, at = 0, gone = null, took = 0;
    const n2 = await play(bots, m, { gameId: 'SWAP:1' }, async (k) => {
      if (k === 60) { h.kill('SIGSTOP'); gone = ask(bots, m, { gameId: 'SWAP:2', limitMs: 3000 }); await sleep(100); at = Date.now(); h.kill('SIGKILL'); assert.ok((await gone)?.type); took = Date.now() - at; assert.equal(t.helper.stats().connected, false); }
      if (k === 110) { k2 = runHelper(t.port); await until(() => t.helper.stats().connected, 'the next helper connects'); at = t.helper.stats().answered; }
      if (k === 140) assert.ok(t.helper.stats().answered - at > 25, 'the new helper plays');
    });
    assert.ok(bots.stats().asked >= 50);
    ok(`killed in mid-thought: the server answers in ${took} ms; helper, server and a new helper share a game (${n2} moves, all legal)`);
    k2.kill('SIGKILL'); await until(() => !t.helper.stats().connected, 'it goes');

    // A game that goes to and fro: the same moves as from one bot that plays all of it.
    const f = table({}, 71), from = t.sent.length, whole = make(null); let k4 = null, same2 = 0, all2 = 0, handed = 0;
    const turns = { ask(view, p, level, opts, alive, then, gone, check) { bots.ask(view, p, level, opts, alive, (a) => whole.ask(view, p, level, opts, alive, (b) => { all2++; if (JSON.stringify(a) === JSON.stringify(b)) same2++; else if (process.env.SHOW) console.log(all2, f.turn, a, b); then(b); }, gone), gone, check); } };
    let from4 = 0, here4 = false; // between turns: what is kept for one turn only (the offers made in it) does not go over
    const n3 = await play(turns, f, { gameId: 'FRO:1', level: 'sam10', limitMs: 5000 }, async (k) => {
      if (f.phase !== 'roll' || k - from4 < 80) return;
      from4 = k; here4 = !here4;
      if (here4) { k4 = runHelper(t.port); await until(() => t.helper.stats().connected, 'a helper comes'); handed++; } else { k4.kill('SIGKILL'); await until(() => !t.helper.stats().connected, 'and goes'); }
    });
    k4.kill('SIGKILL'); await until(() => !t.helper.stats().connected, 'the last one goes'); whole.stop();
    const given = t.sent.slice(from).filter((x) => x.includes('"notes":')); for (const name of [...NAMES, 'FRO']) assert.ok(!given.join('').includes(name), name);
    assert.ok(given.length >= 4 && given.length <= 4 * handed, `${given.length} notes`); assert.ok(same2 / all2 > 0.97, `${same2} of ${all2}`);
    ok(`to and fro in one game (${n3} moves, ${handed} times to a helper and back): ${same2} of ${all2} moves as from one bot that played it all; notes given ${given.length} times`);
    const said = h.out + k2.out + k4.out;
    assert.ok(!/wood|brick|wool|grain|stone|Settlement|hand/i.test(said), said); assert.ok(!said.includes(KEY));
    ok('the helper prints no cards and no key');

    // A bot of the owner's own: only for Max, and not in ranked games.
    const file = path.join(dir, 'own.mjs'); fs.writeFileSync(file, `import { botStart as b } from ${JSON.stringify(path.join(ROOT, 'shared/bot.js'))}; export const botStart = (v, p, l, o) => { const job = b(v, p, 'hard', o); return { act: { ...job.act, mine: o.x }, done: true }; };`);
    const k3 = runHelper(t.port, '--bot', file, '--opts', '{"x":7}', '--minutes', '0.05'); await until(() => t.helper.stats().connected, 'connected');
    const s0 = table({}, 61), p0 = whoMustAct(s0)[0], rated = () => new Promise((done) => bots.ask((raw) => viewFor(s0, p0, { raw }), p0, 'sam10max', { gameId: 'r', limitMs: 2000, ratings: { 0: 1500 } }, () => true, done, done));
    assert.deepEqual([(await ask(bots, s0)).mine, (await ask(bots, s0, { level: 'sam9' })).mine, (await rated()).mine], [7, undefined, undefined]);
    ok('a bot of your own plays the Max seats, not the others and not ranked games');
    await until(() => k3.code !== undefined, 'the helper leaves when nobody asks'); assert.equal(k3.code, 0, k3.out); assert.ok(/so that the site can sleep/.test(k3.out)); ok('without questions the helper leaves');
    bots.stop(); plain.stop(); t.close();
  }
  { // ---- the real server
    const port = 41000 + Math.floor(Math.random() * 5000), B = `http://127.0.0.1:${port}`, data = path.join(dir, 'data'); fs.mkdirSync(data);
    const g = createGame(normalizeConfig({ timer: 'off' }), NAMES.map((name, i) => ({ name, color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: true })));
    fs.writeFileSync(path.join(data, 'rooms.json'), JSON.stringify([{ id: 'ABCD', gameId: 'ABCD:1', seats: NAMES.map((name, i) => ({ name, color: g.players[i].color, isBot: true, level: 'sam10max', token: 'tok' + i })), config: g.config, game: g, chat: [], updated: Date.now() }]));
    const start = async (env) => { const c = run(['server.js'], { PORT: String(port), ADMIN_PORT: '0', DATA_DIR: data, NO_OPEN: '1', PUBLIC_URL: '', BOT_HELPER_KEY: '', ...env }); await until(() => { assert.equal(c.code, undefined, c.out); return /running on/.test(c.out); }, 'the server starts'); return c; };
    const get = (key, what = 'questions', o = {}) => fetch(`${B}/api/bot-helper/${what}`, { headers: key ? { 'x-helper-key': key } : {}, ...o }), health = async () => (await (await fetch(B + '/api/health')).json()).bots;
    const moves = async () => (await (await fetch(`${B}/api/rooms/ABCD/state`)).json()).view.v;
    const off = await start({});
    for (let i = 0; i < 8; i++) assert.equal((await get(i % 2 ? KEY : null)).status, 404);
    assert.equal((await get(KEY, 'answer', { method: 'POST', body: '{}' })).status, 404); assert.equal((await health()).helper, undefined);
    off.kill(); await until(() => off.code !== undefined || !children.has(off), 'the server stops'); ok('no key set: the addresses do not exist');

    const on = await start({ BOT_HELPER_KEY_SHA256: crypto.createHash('sha256').update(KEY).digest('hex') }); // as on the live site: the server never has the key
    const codes = []; for (let i = 0; i < 7; i++) codes.push((await get(i ? KEY + 'x' : null)).status);
    assert.deepEqual(codes, [404, 404, 404, 404, 404, 429, 429]);
    assert.equal((await fetch(`${B}/api/bot-helper/questions?key=${KEY}`)).status, 429, 'never in the address');
    assert.equal((await get(KEY, 'answer', { method: 'POST', body: JSON.stringify({ id: 'x'.repeat(20000) }) }).catch(() => ({ status: 413 }))).status, 413, 'a large answer is cut off');
    ok('a wrong key: not found, then slowed down');
    const watch = new AbortController(), seen = []; fetch(`${B}/api/rooms/ABCD/stream`, { signal: watch.signal }).then(async (r) => { for await (const d of r.body) seen.push(Buffer.from(d).toString()); }).catch(quiet);
    let v = await moves(); await until(async () => (await moves()) > v + 2, 'the server plays alone'); assert.deepEqual((await health()).helper, { connected: false, answered: 0 });
    const h = runHelper(port); await until(async () => (await health()).helper.answered > 3, 'the helper plays'); assert.equal((await health()).helper.connected, true);
    h.kill('SIGKILL'); await until(async () => !(await health()).helper.connected, 'the server sees it go');
    v = await moves(); await until(async () => (await moves()) > v + 2, 'the server plays on');
    assert.ok(!/helper|"(notes|mem)"/i.test(seen.join('')), 'no browser hears of it'); assert.ok(!/"(notes|mem)"|answers|robbedBy/.test(on.out + fs.readFileSync(path.join(data, 'rooms.json'), 'utf8')), 'nor the log or the disk'); assert.ok(!on.out.includes(KEY)); assert.ok(!/bot action failed/.test(on.out), on.out);
    ok('on the real server: alone, with the helper, and alone again'); watch.abort(); on.kill();
  }
  console.log('BOT HELPER OK');
} finally { for (const c of children) c.kill('SIGKILL'); }
process.exit(0);
