// Permanent storage (server/store.js) against a real Postgres: a throwaway one is started when the programs are
// installed (or TEST_DATABASE_URL is given: an EMPTY database). Without either, only the settings are checked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dbConfig, openStore } from '../server/store.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ok = (m) => console.log('  ok', m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tfs-'));
const until = async (what, fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { try { if (await fn()) return; } catch {} } throw new Error('timed out: ' + what + [...procs].map((p) => '\n--- server log:\n' + p.out).join('')); };

{
  const c = (binding) => dbConfig({ C2A_SYSTEM_ENV: JSON.stringify({ binding }) }, () => {});
  assert.equal(dbConfig({}), null);
  assert.deepEqual(dbConfig({ DATABASE_URL: 'postgres://x' }), { connectionString: 'postgres://x' });
  assert.deepEqual(c({ db: { host: 'h', port: '5433', username: 'u', password: 'p', database: 'd' } }), { host: 'h', port: 5433, user: 'u', password: 'p', database: 'd' });
  assert.deepEqual(c({ db: { data: { endpoint: 'h:5444', masterUsername: 'u', masterPassword: 'p' } } }), { host: 'h', port: 5444, user: 'u', password: 'p', database: 'postgres' });
  assert.deepEqual(c({ llm: { key: 'x' }, db: '{"uri":"postgresql://u:p@h/d"}' }), { connectionString: 'postgresql://u:p@h/d' });
  assert.deepEqual(c({ cache: { host: 'r', port: 6379, username: 'u', password: 'p' }, db: { host: 'h', user: 'u', password: 'p' } }).host, 'h', 'a Redis is not taken for Postgres');
  let said = '';
  assert.equal(dbConfig({ C2A_SYSTEM_ENV: '{"binding":{"q":{"secretKey":"hunter2"}}}' }, (m) => { said = m; }), null);
  assert.ok(said.includes('secretkey') && !said.includes('hunter2'), 'field names are logged, values never');
  ok('database settings from the environment');
}

const freePort = () => new Promise((r) => { const s = http.createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const has = (p) => spawnSync(p, ['--version']).status === 0;
let url = process.env.TEST_DATABASE_URL, pgProc = null, pgDir = null;
const procs = new Set();
if (!url && has('initdb') && has('postgres')) {
  pgDir = tmp();
  const init = spawnSync('initdb', ['-D', path.join(pgDir, 'db'), '-U', 'postgres', '-A', 'trust', '--no-sync'], { encoding: 'utf8' });
  assert.equal(init.status, 0, init.stderr);
  const port = await freePort();
  pgProc = spawn('postgres', ['-D', path.join(pgDir, 'db'), '-p', String(port), '-k', '', '-c', 'listen_addresses=127.0.0.1', '-F'], { stdio: 'ignore' });
  url = `postgres://postgres@127.0.0.1:${port}/postgres`;
}
if (!url) console.log('  skipped: no Postgres on this machine');
else try {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString: url }); pool.on('error', () => {});
  await until('postgres', () => pool.query('select 1'));

  const start = (port, data = tmp(), admin = port + 1, rev = '') => {
    const p = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: String(admin), DATA_DIR: data, DATABASE_URL: url, PUBLIC_URL: '', K_REVISION: rev }, stdio: ['ignore', 'pipe', 'pipe'] });
    procs.add(p); p.out = ''; p.data = data; p.admin = admin;
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { p.out += d; });
    p.done = new Promise((r) => p.on('exit', (code) => { procs.delete(p); r(code); }));
    p.up = async () => { await Promise.race([until('server start', () => /running on/.test(p.out), 40000), p.done.then((code) => { throw new Error(`server exited ${code}:\n${p.out}`); })]); };
    p.call = async (u, body) => { const r = await fetch(`http://127.0.0.1:${port}${u}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); return [r.status, await r.json()]; };
    return p;
  };

  const a = start(await freePort()); await a.up();
  const [, room] = await a.call('/api/rooms', { name: 'Keeper' });
  const act = (srv, action) => srv.call(`/api/rooms/${room.roomId}/action`, { token: room.token, action });
  const state = async (srv) => (await srv.call(`/api/rooms/${room.roomId}/state?token=${room.token}`))[1];
  await act(a, { type: 'lobby.addBot' });
  assert.equal((await act(a, { type: 'lobby.start' }))[0], 200);
  assert.ok(fs.existsSync(path.join(a.data, 'ranked', 'anchors.json')), 'bot ratings come with the code');
  const token = JSON.parse(fs.readFileSync(path.join(a.data, 'ranked', 'admin-token.json'))).token;
  await until('room saved', async () => (await pool.query('select body from tf_rooms')).rows[0]?.body.includes('"game":{'));
  a.kill('SIGKILL'); await a.done;
  ok('a running game is in the database seconds later');

  // A crash: no goodbye, a new empty disk.
  const b = start(await freePort()); await b.up();
  const st = await state(b);
  assert.equal(st.room.seats[0].name, 'Keeper'); assert.ok(st.view, 'the game goes on'); assert.equal(st.you?.seat ?? st.you, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(b.data, 'ranked', 'admin-token.json'))).token, token, 'the admin key stays');
  ok('after a crash and an empty disk the game, seat and admin key are back');

  // A deploy: the new server starts while the old one runs. A change just before is not lost, and a request sent
  // to the new one meanwhile is answered, not refused.
  await act(b, { type: 'chat', text: 'last words' });
  const lines = ['g1', 'g2'].map((id) => JSON.stringify({ id, t: Date.now(), format: 'base-2', vpTarget: 10, players: ['bot:easy', 'bot:hard'], names: ['A', 'B'], winner: 1, vps: [4, 10], ranks: [2, 1], how: 'win', turns: 40, trades: [], steals: [], abandons: [], afk: [], medianMs: [0, 0], decisions: [0, 0], devices: [null, null], values: [], surprise: [null, null], durationMs: 6e5 }) + '\n').join('');
  fs.appendFileSync(path.join(b.data, 'ranked', 'games.jsonl'), lines);
  const cPort = await freePort(), c = start(cPort);
  await until('port open', () => fetch(`http://127.0.0.1:${cPort}/api/info`).then(() => true));
  await c.up();
  assert.ok(JSON.stringify((await state(c)).room.chat).includes('last words'), 'saved during the handover');
  assert.equal(fs.readFileSync(path.join(c.data, 'ranked', 'games.jsonl'), 'utf8'), lines);
  assert.equal((await b.call('/api/info'))[0], 503, 'the old server no longer answers');
  await act(c, { type: 'chat', text: 'new owner' });
  await until('saved by the new one', async () => (await pool.query('select body from tf_rooms')).rows[0].body.includes('new owner'));
  b.kill('SIGTERM'); await b.done;
  assert.ok((await pool.query('select body from tf_rooms')).rows[0].body.includes('new owner'), 'stopping the old one changes nothing');
  ok('a deploy hands over without losing a change');

  // The database goes away for a moment.
  if (pgProc) {
    await pool.query(`select pg_terminate_backend(pid) from pg_stat_activity where pid <> pg_backend_pid() and backend_type = 'client backend'`);
    await act(c, { type: 'chat', text: 'after the cut' });
    await until('saved after the cut', async () => (await pool.query('select body from tf_rooms')).rows[0].body.includes('after the cut'));
    ok('a lost connection is picked up again');
  }
  // A backup puts everything back, whatever happened since.
  {
    const key = { 'x-admin-token': token, 'content-type': 'application/json' }, A = `http://127.0.0.1:${c.admin}/api/`;
    const h = await (await fetch(`http://127.0.0.1:${cPort}/api/health`)).json();
    assert.deepEqual([h.ok, h.saving, h.games], [true, 'database', 1]);
    assert.equal((await fetch(A + 'backup')).status, 403, 'not without the key');
    const copy = await (await fetch(A + 'backup', { headers: key })).json();
    assert.ok(copy.files['rooms.json'].includes('new owner') && copy.files['ranked/games.jsonl'] === lines && copy.files['ranked/admin-token.json']);
    await act(c, { type: 'chat', text: 'after the backup' });
    await until('newer data saved', async () => (await pool.query('select body from tf_rooms')).rows[0].body.includes('after the backup'));
    assert.equal((await fetch(A + 'restore', { method: 'POST', headers: key, body: JSON.stringify(copy) })).status, 400, 'has to be said twice');
    const twice = { ...key, 'x-replace-everything': 'yes' };
    assert.equal((await fetch(A + 'restore', { method: 'POST', headers: twice, body: '{"tradefolk":1,"files":{"../x":"1"}}' })).status, 400, 'only our files');
    assert.equal((await fetch(A + 'restore', { method: 'POST', headers: twice, body: JSON.stringify(copy) })).status, 200);
    await c.done;
    const { body } = (await pool.query('select body from tf_rooms')).rows[0];
    assert.ok(body.includes('new owner') && !body.includes('after the backup'));
    ok('health, backup and restore');
  }
  // The host sends visitors to the newest release. An older one that starts again must not take the game from it.
  {
    const on = async (rev) => { const p = await freePort(); return start(p, tmp(), p + 1, `tradefolk-${rev}`); };
    const v30 = await on('00030'); await v30.up();
    const v29 = await on('00029');
    await until('the older one waits', () => /waiting for the running server/.test(v29.out)); await sleep(3000);
    assert.ok(!/running on/.test(v29.out), 'the older release waits'); assert.equal((await v30.call('/api/health'))[0], 200, 'the newest one keeps the game');
    // Both new at once, the older one first: the newest ends up with it.
    const v31 = await on('00031'); await v31.up();
    assert.equal((await v31.call('/api/health'))[0], 200); await sleep(1500);
    assert.ok(!/running on/.test(v29.out)); assert.equal((await v31.call('/api/health'))[0], 200);
    v30.kill('SIGKILL'); await v30.done;
    ok('an older release never takes the game from a newer one');
    // Another copy has the data, but the visitors still come to this one: it starts again and takes it back.
    const twin = await on('00031'); await twin.up(); let code = null; v31.done.then((c) => { code = c; });
    await until('the stray one notices', async () => { if (code == null) await v31.call('/api/info').catch(() => {}); return code === 1; }, 45000);
    const back = await on('00031'); await back.up(); assert.equal((await back.call('/api/health'))[0], 200);
    v29.kill('SIGKILL'); twin.kill('SIGKILL'); await Promise.all([v29.done, twin.done]);
    back.kill('SIGTERM'); await back.done;
    ok('a server that still gets the visitors takes the game back');
  }
  const d = start(await freePort()); await d.up();
  assert.ok(!JSON.stringify((await state(d)).room.chat).includes('after the backup') && (await state(d)).view, 'the restored game goes on');
  await act(d, { type: 'chat', text: 'goodbye' });
  d.kill('SIGTERM'); assert.equal(await d.done, 0);
  assert.ok((await pool.query('select body from tf_rooms')).rows[0].body.includes('goodbye'));
  assert.equal((await pool.query('select released from tf_owner')).rows[0].released, true);
  ok('a normal stop saves everything at once');

  // DATA_DIR left alone: the folder with the shipped bot ratings is also where the data goes.
  const dir = tmp(), file = (n) => path.join(dir, 'ranked', n), docs = async () => Object.fromEntries((await pool.query('select name, body from tf_docs')).rows.map((r) => [r.name, r.body]));
  await pool.query('truncate tf_docs, tf_lines, tf_rooms');
  fs.mkdirSync(path.join(dir, 'ranked')); fs.writeFileSync(file('anchors.json'), '{"easy":7}');
  const open = () => openStore({ dir, seedDir: dir, env: { DATABASE_URL: url + '?sslmode=require' }, log: () => {} });
  const s = await open(); s.onFlush(() => s.putRooms(new Map([['ABCD', '{"id":"ABCD"}']]))); s.serve(http.createServer());
  fs.writeFileSync(file('profiles.json'), '{"p":1}');
  await until('files saved', async () => (await docs())['ranked/profiles.json'] === '{"p":1}');
  assert.equal((await docs())['ranked/anchors.json'], undefined, 'shipped ratings stay with the code');
  assert.equal((await pool.query('select id from tf_rooms')).rows[0]?.id, 'ABCD', 'rooms are saved at the start, not only after a change');
  // A save that arrived although its answer was lost is sent again.
  await pool.query(`insert into tf_lines values ('ranked/games.jsonl', 1, '{"id":"g1"}')`);
  fs.writeFileSync(file('games.jsonl'), '{"id":"g1"}\n{"id":"g2"}\n');
  await until('both lines', async () => (await pool.query('select 1 from tf_lines')).rowCount === 2);
  await s.close();
  const s2 = await open(); s2.serve(http.createServer());
  assert.equal(fs.readFileSync(file('profiles.json'), 'utf8'), '{"p":1}'); assert.equal(fs.readFileSync(file('anchors.json'), 'utf8'), '{"easy":7}');
  // The database stays away: stopping doesn't wait for ever.
  if (pgProc) {
    pgProc.kill('SIGSTOP'); fs.writeFileSync(file('profiles.json'), '{"p":2}');
    const t = Date.now(); await s2.close(); pgProc.kill('SIGCONT');
    assert.ok(Date.now() - t < 9500, 'stopped in time');
  } else await s2.close();
  ok('data next to the shipped files, a repeated save and a silent database');
  await pool.end();
} finally {
  for (const p of procs) p.kill('SIGKILL');
  if (pgProc) { pgProc.kill('SIGINT'); await new Promise((r) => pgProc.on('exit', r)); }
  if (pgDir) fs.rmSync(pgDir, { recursive: true, force: true });
}
console.log('store: all passed');
process.exit(0);
