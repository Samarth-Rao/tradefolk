// The record of moves (server/game-log.js): a game goes through the same positions again, and nothing in it says who played.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction } from '../shared/bot-classic.js';
import { createGameLog, logKeyOk, replay, unpack } from '../server/game-log.js';
import { createReplay } from '../shared/replay.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gamelog-')), file = path.join(dir, 'ranked', 'moves.jsonl'), log = createGameLog({ file });
const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const bare = (s) => { const { log: _, v, ...r } = s; return JSON.parse(JSON.stringify({ ...r, players: r.players.map((p) => ({ ...p, name: '' })) }).replaceAll('Zelda Quux', 'P0').replaceAll('Yorick Vane', 'P1')); };
const configs = { base: {}, seafarers: { modules: { seafarers: true } }, knights: { modules: { knights: true } }, events: { modules: { events: true } }, rivers: { modules: { rivers: true } }, raids: { modules: { raids: true } }, wagons: { modules: { wagons: true } }, explorers: { modules: { explorers: true } }, fishing: { modules: { fishing: true } }, caravans: { modules: { caravans: true } } };
let n = 0;
for (const [name, config] of Object.entries(configs)) {
  const seats = [{ name: 'Zelda Quux', isBot: false }, { name: 'Yorick Vane', isBot: false }, { name: 'Bot Brom', isBot: true, level: 'sam10max' }];
  const room = { id: 'QQXX', seats, game: null, chat: [{ text: 'plugh xyzzy' }] };
  room.game = createGame(config, seats.map((x) => ({ name: x.name, color: '#111111', isBot: x.isBot })));
  log.start(room);
  const play = log.wrap(room, applyAction), s = room.game;
  for (let i = 0; i < 1500 && s.phase !== 'over'; i++) {
    const p = whoMustAct(s)[0]; let a; try { a = botAction(viewFor(s, p), p, 'normal', {}); } catch { a = null; }
    if (a) a = { ...a, note: 'my name is Zelda Quux' };
    if (!a || a.type === 'wait' || play(s, p, a).error) play(s, p, fallbackAction(s, p));
  }
  if (s.phase !== 'over') log.finish(room);
  assert.equal(room.moves, undefined);
  const line = lines()[n++]; assert.ok(line, name + ' is recorded');
  let seen = 0; const end = replay(line, applyAction, () => { seen++; });
  assert.ok(seen > 40, name); assert.deepEqual(bare(end), bare(s), name + ' ends in the same position');
  { // step by step, as the replay in the lobby shows it: forward, back and by turns
    const r = createReplay(unpack(line.start), unpack(line.moves), applyAction), at = (i) => JSON.stringify(r.at(i)), mid = Math.floor(r.last / 2);
    assert.ok(!r.broken); assert.deepEqual(bare(r.at(r.last)), bare(s), name); assert.deepEqual(JSON.parse(at(0)), unpack(line.start));
    const a = at(mid), b = at(mid + 1); at(r.last); assert.equal(at(mid), a); at(3); assert.equal(at(mid + 1), b); assert.equal(at(mid), a);
    let i = 0, k = 0; while (i < r.last) { const j = r.turnAt(i, 1); assert.ok(j > i); i = j; k++; } assert.ok(k > 5); while (i > 0) { const j = r.turnAt(i, -1); assert.ok(j < i); i = j; }
    const cut = unpack(line.moves); cut[50] = [cut[50][0], 0, { type: 'nonsense' }, 0]; const c = createReplay(unpack(line.start), cut, applyAction); assert.ok(c.broken); c.at(c.last); c.at(0);
  }
  const all = JSON.stringify({ ...line, start: 0, moves: 0 }) + JSON.stringify(unpack(line.start)) + JSON.stringify(unpack(line.moves));
  assert.equal(all.match(/Zelda|Quux|Yorick|QQXX|plugh|xyzzy/)?.[0], undefined, 'nothing says who played'); // unpacked: packed text can hold any letters by chance
  assert.deepEqual(line.seats, [{ name: 'P0' }, { name: 'P1' }, { name: 'Bot Brom', bot: 'sam10max' }]);
  assert.ok(unpack(line.moves).every((m) => (m[0] === 2) === (m[4] === 'sam10max')), 'who is a bot can be told');
  console.log(`  ok ${name}: ${seen} moves, ${Math.round(JSON.stringify(line).length / 1000)} KB`);
}
fs.rmSync(dir, { recursive: true });
{ // the records have an address of their own, with a key that opens nothing else
  const { spawn } = await import('node:child_process'), { createHash } = await import('node:crypto'), key = 'k'.repeat(40), sha = createHash('sha256').update(key).digest('hex');
  assert.ok(logKeyOk(key, sha)); for (const [k, w] of [['x'.repeat(40), sha], [key, ''], [undefined, sha], ['', createHash('sha256').update('').digest('hex')]]) assert.ok(!logKeyOk(k, w));
  const serve = async (port, env) => {
    const p = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: port, ADMIN_PORT: '0', NO_OPEN: '1', DATA_DIR: dir, DATABASE_URL: '', PUBLIC_URL: '', ...env }, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${port}/api/info`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    return { p, get: (at, k) => fetch(`http://localhost:${port}${at}`, { headers: k ? { 'x-log-key': k, 'x-admin-token': k } : {} }) };
  };
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{"v":1}\n');
  const [a, b] = await Promise.all([serve(4971, { GAME_LOG_KEY_SHA256: sha }), serve(4972, {})]);
  try {
    const r = await a.get('/api/game-log', key); assert.equal(r.status, 200); assert.equal(await r.text(), fs.readFileSync(file, 'utf8'));
    assert.equal((await a.get('/api/game-log', 'x'.repeat(40))).status, 404); assert.equal((await a.get('/api/game-log')).status, 404);
    for (const at of ['/api/backup', '/api/report', '/api/game-log/../backup', '/api/game-log/x']) assert.equal((await a.get(at, key)).status, 404, at);
    assert.equal((await b.get('/api/game-log', key)).status, 404, 'closed unless a key is set');
  } finally { a.p.kill(); b.p.kill(); }
}

console.log(`game log OK (${n} games)`);
process.exit(0);
