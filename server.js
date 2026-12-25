import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PLAYER_COLORS } from './shared/constants.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = process.env.HEXSTEAD_ENGINE_DIR || './shared';
const engineDir = path.resolve(ROOT, ENGINE);
const { createGame, applyAction, viewFor, whoMustAct, fallbackAction, normalizeConfig, totalVp } = await import(path.join(engineDir, 'engine.js'));
const { createRanked } = await import('./ranked/index.js');
const { decisionKey, timeLimit, deadline } = await import(path.join(engineDir, 'timers.js'));
const { tradeTick, holdCancel } = await import(path.join(engineDir, 'trade-clock.js'));
const { botAction, BOT_LEVELS, DEFAULT_BOT } = await import(path.join(engineDir, 'bot.js'));

const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data'); // tests point this at a scratch folder
const ranked = createRanked({ dir: path.join(DATA_DIR, 'ranked'), totalVp });
// Known ratings by seat in a ranked game, handed to SamBot so it treats strong players as bigger threats.
function rankedRatings(room) {
  const info = room.ranked ? ranked.roomInfo(room) : null;
  if (!info) return undefined;
  const out = {};
  info.seats.forEach((st, i) => { if (st && st.mu != null) out[i] = st.mu; });
  return out;
}

const PORT = Number(process.env.PORT) || 3000;
const DATA = path.join(DATA_DIR, 'rooms.json');
// Public base URL for invite links: PUBLIC_URL env (hosting) or the tunnel URL written by scripts/share.js.
const PUBLIC_FILE = path.join(ROOT, 'data', 'public-url.txt');
function publicUrl() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  try { return fs.readFileSync(PUBLIC_FILE, 'utf8').trim() || null; } catch { return null; }
}
const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };
const BOTNAMES = ['Bot Ada', 'Bot Brom', 'Bot Cass', 'Bot Dov', 'Bot Eli', 'Bot Fen', 'Bot Gus'];
const defConfig = () => normalizeConfig({});
const COLORS = PLAYER_COLORS.map((c) => c.hex);

const rooms = new Map();
const streams = new Map(); // roomId -> Set<{res, seat}>
const botState = new Map(); // roomId -> {pending, fails}
const roomJson = new WeakMap(); // room -> its JSON as of the last save (cleared when the room changes)

function newId() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let s = ''; for (let i = 0; i < 4; i++) s += L[crypto.randomInt(L.length)];
    if (!rooms.has(s)) return s;
  }
}
const cleanName = (n, d) => (typeof n === 'string' && n.trim() ? n.trim().slice(0, 20) : d);
function freeColor(room) {
  const used = new Set(room.seats.map(s => s.color));
  return COLORS.find(c => !used.has(c)) || COLORS[0];
}
function addSeat(room, name, isBot, level = DEFAULT_BOT) {
  const seat = { name, color: freeColor(room), isBot: !!isBot, level, token: crypto.randomUUID() };
  room.seats.push(seat);
  return room.seats.length - 1;
}
const clocks = new Map();
function clockStart(room) {
  const key = decisionKey(room.game); let c = clocks.get(room.id);
  if (!c || c.key !== key) { c = { key, start: Date.now() }; clocks.set(room.id, c); }
  return c.start;
}
function clock(room) { // what the screen counts down (nothing when timers are off)
  const g = room.game; if (!g) return null;
  const start = clockStart(room), total = timeLimit(g, g.config?.timer ?? 'normal');
  return total ? { endsAt: start + total, total, now: Date.now() } : null;
}
// The game never waits forever. A person whose time ran out gets the default move (random or "do
// nothing"); with timers off the same happens after AFK_MS. A bot that is stuck gets it 30 s later.
function timeout(r) {
  const g = r.game, lim = deadline(g, g.config?.timer ?? 'normal');
  if (!lim) return;
  const late = Date.now() - (clockStart(r) + lim);
  if (late < 0) return;
  let acted = false;
  for (const p of whoMustAct(g)) {
    if (r.seats[p]?.isBot && late < 30000) continue;
    const fb = fallbackAction(g, p);
    if (fb && !ranked.apply(r, p, fb, applyAction, { auto: !r.seats[p]?.isBot }).error) acted = true;
  }
  if (acted) broadcast(r);
}
// Trade offers: silent players are declined after a few seconds; an offer nobody wants is withdrawn
// after a short grace period (shared/trade-clock.js).
const tradeClocks = new Map();
const tradeClock = (room) => { let c = tradeClocks.get(room.id); if (!c) tradeClocks.set(room.id, c = {}); return c; };
function tradeStep(r) {
  let acted = false;
  for (const [p, a] of tradeTick(tradeClock(r), r.game)) {
    if (!ranked.apply(r, p, a, applyAction, { auto: !r.seats[p]?.isBot }).error) acted = true;
  }
  if (acted) broadcast(r);
}
// Once a second: timers, then bots (a bot that waited for answers to its offer, or failed, tries again here).
setInterval(() => {
  for (const r of rooms.values()) {
    if (!r.game || r.game.phase === 'over') continue;
    try { timeout(r); } catch (e) { console.error('timer', e); }
    try { tradeStep(r); } catch (e) { console.error('trade clock', e); }
    kickBots(r);
  }
}, 1000).unref();

// The room part of a payload, the same for every seat.
function roomInfo(room) {
  const conn = new Set();
  for (const c of streams.get(room.id) || []) conn.add(c.seat);
  return { id: room.id, hostSeat: 0, seats: room.seats.map((s, i) => ({ seat: i, name: s.name, color: s.color, isBot: s.isBot, level: s.level, connected: conn.has(i) })), config: room.config, started: !!room.game, chat: room.chat, ranked: ranked.roomInfo(room) };
}
// A seat's view, not copied (it shares objects with the game, so it is serialized right away). board: false leaves the board out.
function viewOf(room, seat, board = true) {
  if (!room.game) return null;
  try { return viewFor(room.game, seat, { raw: true, board }); } catch (e) { console.error('viewFor', e); return null; }
}
function payload(room, seat) {
  return { room: roomInfo(room), you: seat, view: viewOf(room, seat), timer: clock(room) };
}
function broadcast(room) {
  room.updated = Date.now();
  roomJson.delete(room);
  const set = streams.get(room.id);
  if (set && set.size) {
    // Same JSON as payload(room, seat), with the shared parts serialized once and each view once per seat.
    let head, tail;
    try { head = `event: state\ndata: {"room":${JSON.stringify(roomInfo(room))},"you":`; tail = `,"timer":${JSON.stringify(clock(room))}}\n\n`; } catch (e) { console.error('payload', e); }
    const views = new Map();
    if (head) for (const c of set) pushTo(c, room, head, tail, views);
  }
  scheduleSave(); kickBots(room);
}
// Send a payload over SSE; the (large, mostly static) board is only resent when boardV changes.
function pushTo(c, room, head, tail, views) {
  try {
    const g = room.game;
    const board = !g || c.boardV !== g.boardV;
    const key = c.seat + (board ? '+board' : '');
    let view = views.get(key);
    if (view === undefined) {
      const v = viewOf(room, c.seat, board);
      if (v && !board && v.board) delete v.board; // an engine that ignores the board option
      view = JSON.stringify(v);
      views.set(key, view);
    }
    c.boardV = view === 'null' ? NaN : g.boardV; // NaN: send the board with the next view
    c.res.write(`${head}${JSON.stringify(c.seat)},"view":${view}${tail}`);
  } catch {}
}
const seatOf = (room, token) => token ? room.seats.findIndex(s => s.token === token) : -1;

// ---- bots
function kickBots(room) {
  if (!room.game || !room.seats.some((s) => s.isBot)) return;
  const bs = botState.get(room.id) || { pending: false, fails: 0 }; botState.set(room.id, bs);
  if (bs.pending) return;
  if (bs.fails >= 20) { if (Date.now() < (bs.cooldown || 0)) return; bs.fails = 0; } // brief cooldown, never a permanent stall
  let who = []; try { who = whoMustAct(room.game) || []; } catch (e) { console.error('whoMustAct', e); return; }
  // With a trade offer open, bots that still owe an answer go before the one who made it
  // (SamBot waits on its own offer until the answers are in).
  const tr = room.game.phase === 'main' && room.game.trade;
  const order = tr ? who.filter(i => i !== tr.from).concat(who.includes(tr.from) ? [tr.from] : []) : who;
  const p = order.find(i => room.seats[i]?.isBot);
  if (p === undefined) return;
  bs.pending = true;
  setTimeout(() => {
    bs.pending = false;
    try {
      if (!room.game || !room.seats[p]?.isBot) return;
      if (!(whoMustAct(room.game) || []).includes(p)) return;
      let a = null;
      try { a = botAction(viewFor(room.game, p), p, room.seats[p].level, { ratings: rankedRatings(room), gameId: room.gameId }); } catch (e) { console.error('bot', e); }
      if (a && a.type === 'wait') return; // waiting for answers to its offer: retry on the next tick
      if (a && a.type === 'cancelTrade' && holdCancel(tradeClock(room), room.game, p)) return; // answers can still change
      let r = a ? ranked.apply(room, p, a, applyAction) : null;
      if (!r || r.error) {
        if (r?.error) console.error('bot action failed:', r.error, JSON.stringify(a));
        const fb = fallbackAction(room.game, p);
        if (fb) r = ranked.apply(room, p, fb, applyAction);
      }
      if (!r || r.error) { bs.fails++; if (bs.fails >= 20) bs.cooldown = Date.now() + 30000; }
      else bs.fails = 0;
      broadcast(room);
    } catch (e) { bs.fails++; console.error('bot step', e); }
  }, 700);
}

// ---- persistence
// rooms.json is rewritten 2s after a change. A room keeps its JSON from the last save until it changes
// (broadcast or an action clears it), so idle rooms cost nothing; the file is written off the main thread.
let saveT = null, writing = false, saveAgain = false;
function scheduleSave() { if (!saveT) saveT = setTimeout(() => { saveT = null; save(); }, 2000); }
function snapshot() {
  const parts = [];
  for (const r of rooms.values()) {
    let j = roomJson.get(r);
    if (j === undefined) roomJson.set(r, j = JSON.stringify(r));
    parts.push(j);
  }
  return '[' + parts.join(',') + ']';
}
function save() {
  if (writing) { saveAgain = true; return; }
  let text;
  try { text = snapshot(); } catch (e) { console.error('save', e); return; }
  writing = true;
  fs.promises.mkdir(path.dirname(DATA), { recursive: true })
    .then(() => fs.promises.writeFile(DATA + '.tmp', text))
    .then(() => fs.promises.rename(DATA + '.tmp', DATA))
    .catch((e) => console.error('save', e))
    .finally(() => { writing = false; if (saveAgain) { saveAgain = false; save(); } });
}
function saveNow() { // on shutdown; its own temp file, so a write still in flight cannot mix with it
  try {
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    fs.writeFileSync(DATA + '.exit.tmp', snapshot());
    fs.renameSync(DATA + '.exit.tmp', DATA);
  } catch (e) { console.error('save', e); }
}
try {
  const now = Date.now();
  for (const r of JSON.parse(fs.readFileSync(DATA, 'utf8'))) if (now - (r.updated || 0) < 7 * 864e5) rooms.set(r.id, r);
} catch {}
setInterval(() => {
  const n = Date.now();
  for (const [id, r] of rooms) if (n - r.updated > 7 * 864e5) { rooms.delete(id); clocks.delete(id); tradeClocks.delete(id); botState.delete(id); }
}, 36e5).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { saveNow(); process.exit(0); });

// ---- actions
function serverAction(room, seat, a) {
  const host = seat === 0;
  const t = a.type;
  if (t === 'chat') {
    const text = typeof a.text === 'string' ? a.text.trim().slice(0, 300) : '';
    if (!text) return { error: 'empty' };
    room.chat.push({ seat, name: room.seats[seat].name, text, ts: Date.now() });
    if (room.chat.length > 100) room.chat.splice(0, room.chat.length - 100);
    return { ok: true };
  }
  if (t === 'lobby.reset') { // rematch: back to the lobby with the same seats
    if (!host) return { error: 'host only' };
    if (room.game && room.game.phase !== 'over') return { error: 'finish the current game first' };
    for (const st of room.seats) if (st.botFor) { st.isBot = false; delete st.botFor; } // seats handed to bots go back to their people
    room.game = null; botState.delete(room.id); return { ok: true };
  }
  if (t === 'host.bot') {
    if (!host) return { error: 'host only' };
    const s = room.seats[a.seat]; if (!s) return { error: 'bad seat' };
    if (s.isBot && !s.botFor) return { error: 'that seat is a bot' };
    if (!s.isBot && room.game) ranked.onBotTakeover(room, a.seat);
    s.isBot = !s.isBot; if (s.isBot) { s.botFor = true; s.level = DEFAULT_BOT; } else delete s.botFor; return { ok: true };
  }
  if (t === 'lobby.name') { room.seats[seat].name = cleanName(a.name, room.seats[seat].name); return { ok: true }; }
  if (t === 'lobby.color') {
    if (room.game) return { error: 'started' };
    if (typeof a.color !== 'string') return { error: 'bad color' };
    if (room.seats.some((s, i) => i !== seat && s.color === a.color)) return { error: 'color taken' };
    room.seats[seat].color = a.color; return { ok: true };
  }
  if (!t.startsWith('lobby.')) return null;
  if (!host) return { error: 'host only' };
  if (t === 'lobby.botLevel') { // allowed before and during a game
    const s = room.seats[a.seat]; if (!s?.isBot) return { error: 'not a bot seat' };
    if (!BOT_LEVELS.some(l => l.id === a.level)) return { error: 'bad level' };
    s.level = a.level; return { ok: true };
  }
  if (room.game) return { error: 'already started' };
  if (t === 'lobby.ranked') { room.ranked = !!a.on; return { ok: true }; }
  if (t === 'lobby.config') {
    const c = a.config || {};
    const d = normalizeConfig({ modules: c.modules, variants: c.variants, vpTarget: Number.isFinite(c.vpTarget) ? Math.max(5, Math.min(30, Math.floor(c.vpTarget))) : null, timer: c.timer, map: c.map });
    room.config = d; return { ok: true };
  }
  if (t === 'lobby.addBot') {
    if (room.seats.length >= 8) return { error: 'room full' };
    const level = a.level ?? DEFAULT_BOT;
    if (!BOT_LEVELS.some(l => l.id === level)) return { error: 'bad level' };
    const used = new Set(room.seats.map(s => s.name));
    addSeat(room, BOTNAMES.find(n => !used.has(n)) || 'Bot ' + room.seats.length, true, level); return { ok: true };
  }
  if (t === 'lobby.kick') {
    const i = a.seat; if (!Number.isInteger(i) || i < 1 || i >= room.seats.length) return { error: 'bad seat' };
    room.seats.splice(i, 1);
    const set = streams.get(room.id);
    if (set) for (const c of [...set]) { if (c.seat === i) { try { c.res.end(); } catch {} set.delete(c); } else if (c.seat > i) c.seat--; }
    return { ok: true };
  }
  if (t === 'lobby.start') {
    if (room.seats.length < 2 || room.seats.length > 8) return { error: 'need 2-8 seats' };
    const rerr = ranked.lobbyCheck(room); if (rerr) return { error: rerr };
    try { room.game = createGame(room.config, room.seats.map(s => ({ name: s.name, color: s.color, isBot: s.isBot }))); }
    catch (e) { console.error(e); return { error: 'could not create game: ' + e.message }; }
    room.gameId = room.id + ':' + Date.now().toString(36); // keeps SamBot's per-game memory apart
    ranked.onStart(room);
    botState.delete(room.id); return { ok: true };
  }
  return { error: 'unknown action' };
}

// ---- http
// gzip unless the browser said q=0 for it
const acceptsGzip = (req) => /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(req?.headers['accept-encoding'] || '');
const send = (res, code, obj) => {
  const b = JSON.stringify(obj);
  const head = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (b.length > 4096 && acceptsGzip(res.req)) { // full payloads (with the board) for polling clients
    head['content-encoding'] = 'gzip'; head.vary = 'accept-encoding';
    res.writeHead(code, head); res.end(zlib.gzipSync(b, { level: 4 })); return;
  }
  res.writeHead(code, head); res.end(b);
};
function body(req) {
  return new Promise((ok, no) => {
    let n = 0; const ch = [];
    req.on('data', d => { n += d.length; if (n > 65536) { no(new Error('too large')); req.destroy(); } else ch.push(d); });
    req.on('end', () => { try { ok(ch.length ? JSON.parse(Buffer.concat(ch)) : {}); } catch { no(new Error('bad json')); } });
    req.on('error', no);
  });
}
// Static files are kept in memory with an ETag. The browser still checks every load (no-cache), so edits show on
// reload, but an unchanged file costs a 304 with no body. Text over 1 KB goes out gzipped when the browser accepts it.
const fileCache = new Map(); // absolute path -> { mtimeMs, size, type, body, gz, etag }
const zippable = (type) => /^(text\/|application\/json|image\/svg)/.test(type);
const etagMatch = (req, etag) => (req.headers['if-none-match'] || '').split(',').some((t) => { t = t.trim(); return t === '*' || t.replace(/^W\//, '') === etag.slice(2); });
function serveFile(req, res, base, rel) {
  let p; try { p = path.normalize(path.join(base, decodeURIComponent(rel))); } catch { return false; }
  if (p !== base && !p.startsWith(base + path.sep)) return false;
  let st; try { st = fs.statSync(p); } catch { return false; }
  if (!st.isFile()) return false;
  const type = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  if (st.size > 8 << 20) { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }); fs.createReadStream(p).pipe(res); return true; }
  let f = fileCache.get(p);
  if (!f || f.mtimeMs !== st.mtimeMs || f.size !== st.size) {
    let data; try { data = fs.readFileSync(p); } catch { return false; }
    f = { mtimeMs: st.mtimeMs, size: st.size, type, body: data, gz: null, etag: `W/"${crypto.createHash('sha1').update(data).digest('base64url').slice(0, 20)}"` };
    fileCache.set(p, f);
  }
  const head = { 'content-type': type, 'cache-control': 'no-cache', etag: f.etag };
  const zip = zippable(type) && f.body.length > 1024;
  if (zip) head.vary = 'accept-encoding';
  if (etagMatch(req, f.etag)) { res.writeHead(304, head); res.end(); return true; }
  let out = f.body;
  if (zip && acceptsGzip(req)) { out = f.gz ||= zlib.gzipSync(f.body, { level: 9 }); head['content-encoding'] = 'gzip'; }
  head['content-length'] = out.length;
  res.writeHead(200, head); res.end(out);
  return true;
}
const PUB = path.join(ROOT, 'public'), SHR = path.join(ROOT, 'shared');

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'); const pn = url.pathname;
    if (pn.startsWith('/api/')) {
      const parts = pn.split('/').filter(Boolean); // api rooms [id] [op]
      if (parts[1] === 'ranked') { if (await ranked.http(req, res, url)) return; return send(res, 404, { error: 'not found' }); }
      if (parts[1] === 'info') return send(res, 200, { publicUrl: publicUrl() });
      if (parts[1] !== 'rooms') return send(res, 404, { error: 'not found' });
      if (req.method === 'POST' && parts.length === 2) {
        const b = await body(req);
        const id = newId();
        const room = { id, seats: [], config: defConfig(), game: null, chat: [], updated: Date.now() };
        const seat = addSeat(room, cleanName(b.name, 'Host'), false);
        if (b.profile) ranked.attachProfile(room.seats[seat], b.profile, req);
        rooms.set(id, room); scheduleSave();
        return send(res, 200, { roomId: id, token: room.seats[seat].token, seat });
      }
      const room = rooms.get((parts[2] || '').toUpperCase());
      if (!room) return send(res, 404, { error: 'room not found' });
      const op = parts[3];
      if (op === 'join' && req.method === 'POST') {
        const b = await body(req);
        const s = seatOf(room, b.token);
        if (s >= 0) { if (b.name) room.seats[s].name = cleanName(b.name, room.seats[s].name); broadcast(room); return send(res, 200, { token: room.seats[s].token, seat: s }); }
        if (room.game) return send(res, 403, { error: 'game already started' });
        if (room.seats.length >= 8) return send(res, 403, { error: 'room full' });
        const seat = addSeat(room, cleanName(b.name, 'Player ' + (room.seats.length + 1)), false);
        if (b.profile) { const pr = ranked.attachProfile(room.seats[seat], b.profile, req); if (pr.error && room.ranked) { room.seats.pop(); return send(res, 403, { error: pr.error }); } }
        broadcast(room);
        return send(res, 200, { token: room.seats[seat].token, seat });
      }
      if (op === 'state' && req.method === 'GET') {
        const s = seatOf(room, url.searchParams.get('token'));
        return send(res, 200, payload(room, s >= 0 ? s : null));
      }
      if (op === 'stream' && req.method === 'GET') {
        const s = seatOf(room, url.searchParams.get('token'));
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        const c = { res, seat: s >= 0 ? s : null, boardV: NaN }; // NaN: the first view carries the board
        let set = streams.get(room.id); if (!set) streams.set(room.id, set = new Set());
        set.add(c);
        const hb = setInterval(() => { try { res.write(':hb\n\n'); } catch {} }, 15000);
        req.on('close', () => {
          clearInterval(hb); set.delete(c);
          if (!set.size && streams.get(room.id) === set) streams.delete(room.id);
          broadcast(room);
        });
        broadcast(room);
        return;
      }
      if (op === 'action' && req.method === 'POST') {
        const b = await body(req);
        const seat = seatOf(room, b.token);
        if (seat < 0) return send(res, 403, { error: 'invalid token' });
        const a = b.action;
        if (!a || typeof a.type !== 'string') return send(res, 400, { error: 'bad action' });
        roomJson.delete(room); // even a refused action can change the room (a stale trade answer is reset)
        let r = serverAction(room, seat, a);
        if (r === null) {
          if (!room.game) return send(res, 400, { error: 'game not started' });
          try { r = ranked.apply(room, seat, a, applyAction); } catch (e) { console.error(e); r = { error: 'engine error' }; }
        }
        if (r && r.error) return send(res, 400, r);
        broadcast(room);
        return send(res, 200, r || { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
    if (pn.startsWith('/shared/')) { if (serveFile(req, res, SHR, pn.slice(8))) return; res.writeHead(404); return res.end('not found'); }
    if (pn !== '/' && serveFile(req, res, PUB, pn.slice(1))) return;
    if (!serveFile(req, res, PUB, 'index.html')) { res.writeHead(404); res.end('not found'); }
  } catch (e) {
    if (!res.headersSent) send(res, e.message === 'too large' ? 413 : 400, { error: e.message }); else res.end();
  }
}).listen(PORT, () => console.log(`Tradefolk running on http://localhost:${PORT}`));
