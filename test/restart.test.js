// A new release restarts the server in the middle of a game: a person's time to move starts when their page is back.
import assert from 'node:assert/strict'; import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const ROOT = new URL('..', import.meta.url).pathname, data = fs.mkdtempSync(path.join(os.tmpdir(), 'restart-')), port = 46000 + Math.floor(Math.random() * 4000), B = `http://127.0.0.1:${port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let proc;
const start = async () => { proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: data, NO_OPEN: '1', PUBLIC_URL: '', BACK_MS: '9000' }, stdio: 'ignore' }); for (let i = 0; i < 100; i++) { try { await fetch(B + '/api/health'); return; } catch { await sleep(100); } } throw new Error('the server does not start'); };
const stop = async () => { const gone = new Promise((r) => proc.once('exit', r)); proc.kill('SIGTERM'); await gone; };
const post = async (u, b) => (await fetch(B + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
const state = async (r, mine) => (await fetch(`${B}/api/rooms/${r.roomId}/state${mine ? '?token=' + r.token : ''}`)).json();
const left = (s) => s.timer && (s.timer.endsAt - s.timer.now) / 1000;
try {
  await start();
  const a = await post('/api/rooms', { name: 'Ann' }), act = (x) => post(`/api/rooms/${a.roomId}/action`, { token: a.token, action: x });
  await act({ type: 'lobby.addBot', level: 'easy' }); await act({ type: 'lobby.addBot', level: 'easy' }); await act({ type: 'lobby.start' });
  let s; for (let i = 0; i < 100; i++) { s = await state(a, true); if (s.view.phase === 'setup' && s.view.current === 0) break; await sleep(100); }
  assert.equal(s.view.current, 0); assert.ok(left(s) > 50); const v = s.view.v;
  await stop(); await start(); await sleep(4000); // my page is not back yet
  s = await state(a, true); assert.equal(s.view.v, v, 'nothing is lost'); assert.equal(s.view.current, 0);
  await sleep(1200); s = await state(a, true); assert.ok(left(s) > 57 && left(s) <= 60, `all of my time is left: ${left(s)}`);
  await stop(); await start(); await sleep(12000); // I never come back: it starts without me
  s = await state(a, true); assert.ok(left(s) < 58.5, `not for ever: ${left(s)}`);
  console.log('restart OK');
} finally { proc?.kill('SIGKILL'); fs.rmSync(data, { recursive: true, force: true }); }
