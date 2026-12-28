// Load test: starts a server and plays on it like real browsers, each player with an open event stream.
//   node scripts/load.js [tables=30] [people=3] [bots=1] [level=hard] [seconds=45]      DATABASE_URL is passed on
// Prints how long moves take and how busy the server's processor is. Never point it at a public site.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { botAction } from '../shared/bot.js';

const [tables = 30, people = 3, bots = 1, level = 'hard', secs = 45] = process.argv.slice(2).map((x) => (isNaN(x) ? x : Number(x)));
const port = await new Promise((r) => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tfl-'));
const srv = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: dir }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((r) => srv.stdout.on('data', (d) => { if (/running on/.test(d)) r(); }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), B = `http://127.0.0.1:${port}`;
const agent = new http.Agent({ keepAlive: true, maxSockets: 400 });
const times = [], errs = {}; let bytes = 0, moves = 0, on = true;
const req = (ip, p, body, stream) => new Promise((ok, no) => {
  const t = performance.now(), q = http.request(B + p, { method: body ? 'POST' : 'GET', agent: stream ? false : agent, headers: { 'x-forwarded-for': ip, 'accept-encoding': 'gzip', ...(body ? { 'content-type': 'application/json' } : {}) } }, (r) => {
    if (stream) { r.setEncoding('utf8'); r.on('data', (d) => { bytes += d.length; stream(d); }); r.on('error', () => {}); return ok(); }
    let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => { if (body && on) times.push(performance.now() - t); ok([r.statusCode, s]); });
  });
  q.on('error', no); q.end(body && JSON.stringify(body));
});
const post = async (ip, p, b) => { const [c, s] = await req(ip, p, b); if (c !== 200) { const k = `${c} ${JSON.parse(s).error}`; errs[k] = (errs[k] || 0) + 1; } return JSON.parse(s); };

async function table(t) {
  const ips = Array.from({ length: people }, (_, i) => `198.${18 + (t >> 8)}.${t & 255}.${i + 1}`);
  const me = await post(ips[0], '/api/rooms', { name: 'P0' }), id = me.roomId, seats = [me];
  for (let i = 1; i < people; i++) seats.push(await post(ips[i], `/api/rooms/${id}/join`, { name: 'P' + i }));
  const act = (i, action) => post(ips[i], `/api/rooms/${id}/action`, { token: seats[i].token, action });
  for (let i = 0; i < bots; i++) await act(0, { type: 'lobby.addBot' });
  const st = JSON.parse((await req(ips[0], `/api/rooms/${id}/state?token=${me.token}`))[1]);
  for (const s of st.room.seats) if (s.isBot) await act(0, { type: 'lobby.botLevel', seat: s.seat, level });
  await act(0, { type: 'lobby.start' });
  seats.forEach((s, i) => {
    let buf = '', view = null, board = null, busy = false;
    const play = async () => {
      if (busy || !view || !on) return; busy = true;
      await sleep(400 + Math.random() * 1600); // people think, but these are quick ones
      let a; try { a = botAction(view, s.seat, 'easy'); } catch {}
      if (a && on) { moves++; try { await act(i, a); } catch {} }
      busy = false; if (a) setTimeout(play, 300);
    };
    req(ips[i], `/api/rooms/${id}/stream?chat=new&token=${s.token}`, null, (d) => {
      buf += d; let k;
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const m = buf.slice(0, k); buf = buf.slice(k + 2);
        const j = /^data: (.*)$/m.exec(m); if (!j) continue;
        const v = JSON.parse(j[1]).view; if (!v) continue;
        if (v.board) board = v.board; else v.board = board;
        view = v; play();
      }
    }).catch(() => {});
  });
}
const cpu = () => { const [m, s] = execFileSync('ps', ['-o', 'time=', '-p', String(srv.pid)], { encoding: 'utf8' }).trim().split(':').slice(-2).map(Number); return m * 60 + s; };
const rss = () => Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(srv.pid)], { encoding: 'utf8' })) / 1024);
try {
  for (let t = 0; t < tables; t += 5) await Promise.all(Array.from({ length: Math.min(5, tables - t) }, (_, i) => table(t + i)));
  await sleep(3000); times.length = 0; bytes = 0; moves = 0; const c0 = cpu(), t0 = Date.now();
  await sleep(secs * 1000);
  const dt = (Date.now() - t0) / 1000, used = cpu() - c0, h = JSON.parse((await req('198.51.100.1', '/api/health'))[1]);
  on = false; times.sort((a, b) => a - b); const q = (p) => (times[Math.floor((times.length - 1) * p)] || 0).toFixed(0) + ' ms';
  console.log(`${h.connections} connected at ${h.games} tables, ${bots} ${level} bot(s) each, saving to ${h.saving}`);
  console.log(`moves: ${(moves / dt).toFixed(0)} a second; answered in ${q(.5)} (half), ${q(.95)} (95%), ${q(.99)} (99%), ${q(1)} at most`);
  console.log(`processor: ${(used / dt * 100).toFixed(1)}% of one core here; memory ${rss()} MB; sent ${(bytes / dt / 1024).toFixed(0)} KB a second before compression`);
  console.log('bots:', JSON.stringify(h.bots));
  console.log('refused:', JSON.stringify(errs));
} finally { srv.kill('SIGTERM'); setTimeout(() => { srv.kill('SIGKILL'); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0); }, 1500); }
