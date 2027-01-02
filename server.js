import { recentLog } from './server/settings.js'; // first: it sets environment variables the others read
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { PLAYER_COLORS } from './shared/constants.js';
import { nameOk, NAME_REFUSED } from './server/name-filter.js';
import { createGameLog, logKeyOk } from './server/game-log.js';
import { clientIp, fromEdge, aroundEdge, share, ipKey, allow, retryAfter, makeCounter, originOk, securityHeaders, cleanText, isHttps } from './server/security.js';
import { createAuth } from './server/auth.js';
import { createChatWatch } from './server/chat-watch.js';
import { createAdmin } from './server/admin.js';
import { createGuard, spareRooms } from './server/guard.js';
import { noteGame, idleRoom, tallyInfo, replayOf } from './server/tally.js';
import { createBots } from './server/bots.js';
import { createHelper } from './server/helper.js';
import { openStore, FILE } from './server/store.js';
import { N, SITE } from './shared/names.js';
import { roomText } from './server/board-text.js';
import { fontCss, firstFonts } from './shared/fonts.js';
import { think, thinkLimit } from './shared/think.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENGINE = process.env.HEXSTEAD_ENGINE_DIR || './shared';
const engineDir = path.resolve(ROOT, ENGINE);
const { createGame, drawFirst, applyAction, viewFor, whoMustAct, fallbackAction, normalizeConfig, totalVp } = await import(path.join(engineDir, 'engine.js'));
const { createRanked } = await import('./ranked/index.js');
const { decisionKey, timeLimit, AFK_MS, missedTurn } = await import(path.join(engineDir, 'timers.js'));
const { tradeTick, holdCancel, holdConfirm } = await import(path.join(engineDir, 'trade-clock.js'));
const botFile = ['bot-classic.js', 'bot.js'].map((f) => path.join(engineDir, f)).find((f) => fs.existsSync(f)); // without SamBot, which has a thread of its own (server/bots.js)
const { botAction, botStart = (...a) => ({ act: botAction(...a), done: true }), BOT_LEVELS, DEFAULT_BOT, isSam = () => false } = await import(botFile);
const helper = createHelper(); // SamBot may think on the owner's computer instead, when a helper there is connected
const bots = createBots({ botStart, think, isSam, helper });

const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data'); // tests point this at a scratch folder
const PORT = Number(process.env.PORT) || 3000;
const store = await openStore({ dir: DATA_DIR, seedDir: path.join(ROOT, 'data'), port: PORT }); // null: files only
const guard = createGuard();                                    // the most this server does for everybody together
const ranked = createRanked({ dir: path.join(DATA_DIR, 'ranked'), totalVp, newProfile: guard.newProfile });
const chatWatch = createChatWatch({ dir: DATA_DIR });
// Known ratings by seat in a ranked game, handed to SamBot so it treats strong players as bigger threats.
function rankedRatings(room) {
  const info = room.ranked ? ranked.roomInfo(room) : null;
  if (!info) return undefined;
  const out = {};
  info.seats.forEach((st, i) => { if (st && st.mu != null) out[i] = st.mu; });
  return out;
}

const DATA = path.join(DATA_DIR, 'rooms.json');
const MAX_KEPT = Number(process.env.MAX_KEPT) || 300;        // rooms with a permanent link, of all rooms
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 1000;      // all rooms on this server
const MAX_LOBBIES_PER_IP = 8;                                  // rooms one address has open and not yet started
const streamsPerIp = makeCounter(12), streamsPerRoom = makeCounter(32);
const lobbiesByIp = new Map();                                 // ip -> Set of room ids it created (memory only)
// Public base URL for invite links: PUBLIC_URL env (hosting) or the tunnel URL written by scripts/share.js.
const PUBLIC_FILE = path.join(ROOT, 'data', 'public-url.txt');
function publicUrl() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
  try { return fs.readFileSync(PUBLIC_FILE, 'utf8').trim() || null; } catch { return null; }
}
const auth = createAuth({ dir: path.join(DATA_DIR, 'auth'), baseUrl: () => publicUrl() || `http://localhost:${PORT}` });
const MIME = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.ico': 'image/x-icon' };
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
const cleanName = (n, d) => { const c = cleanText(n, 20); return c && nameOk(c) ? c : d; };
const badName = (n) => !nameOk(cleanText(n, 20)); // refused with a message where the person can pick another
const acctName = (acct, d) => cleanName(acct?.name, d);
// Names at one table are unique, so a log line always means one player: a repeat gets a number ("Sam 2"), and so does
// a name that is only a joining word of the log. Their spaces are no-break spaces, which look the same but keep a name
// such as "Dances with Wolves" in one piece when SamBot reads "trades ... with ... for ..." (shared/sambot/tracker.js).
const LOG_WORDS = ['with', 'for', 'to', 'from'];
const nameKey = (n) => String(n).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
function uniqueName(room, name, seat = -1) { // seat: whose name it is, -1 for someone new
  const used = new Set(LOG_WORDS);
  room.seats.forEach((s, i) => { if (i !== seat) used.add(nameKey(s.name)); });
  room.game?.players.forEach((p, i) => { if (i !== seat) used.add(nameKey(p.name)); }); // the log keeps the names the game began with
  let out = name;
  for (let k = 2; used.has(nameKey(out)); k++) out = `${name.slice(0, 19 - String(k).length).trim()} ${k}`;
  return out.trim().replace(/\s+/g, '\u00a0');
}
function freeColor(room) {
  const used = new Set(room.seats.map(s => s.color));
  return COLORS.find(c => !used.has(c)) || COLORS[0];
}
function addSeat(room, name, isBot, level = DEFAULT_BOT) {
  const seat = { name: uniqueName(room, name), color: freeColor(room), isBot: !!isBot, level, token: crypto.randomUUID() };
  room.seats.push(seat);
  return room.seats.length - 1;
}
const clocks = new Map();
const SAFETY_MS = Number(process.env.SAFETY_MS) || AFK_MS;
// Someone reads how the expansions work (the slides at the start): while it is their turn to place, their time waits, READ_MS at most in a game.
const reading = new Map(), READ_MS = Number(process.env.READ_MS) || 3 * 60e3;
function isRead(room) {
  const h = reading.get(room.id), g = room.game;
  return !!h && h.game === room.gameId && g?.phase === 'setup' && Date.now() < h.until && whoMustAct(g).some((p) => h.seats.has(p));
}
// After a restart (a new release) a person's time starts when their page is back, BACK_MS after the start at the latest: until then they still see the old table.
const BACK_MS = Number(process.env.BACK_MS) || 90e3, awaited = new Set(), resumed = new Set(); // rooms whose clock waits for somebody; games that were on when this server started
const isAwaited = (room) => Date.now() - BOOT < BACK_MS && !!room.game && resumed.has(room.gameId) && whoMustAct(room.game).some((p) => room.seats[p] && !room.seats[p].isBot && !lastSeen.has(room.seats[p]));
function clockStart(room) {
  if (isAwaited(room)) { clocks.delete(room.id); awaited.add(room.id); return Date.now(); }
  if (isRead(room)) { clocks.delete(room.id); reading.get(room.id).held = true; return Date.now(); }
  const key = decisionKey(room.game); let c = clocks.get(room.id);
  if (!c || c.key !== key) { c = { key, start: Date.now() }; clocks.set(room.id, c); }
  return c.start;
}
function clock(room) { // what the screen counts down (nothing when timers are off)
  const g = room.game; if (!g || isRead(room) || isAwaited(room)) return null;
  const start = clockStart(room), total = timeLimit(g, g.config?.timer ?? 'normal');
  return total ? { endsAt: start + total, total, now: Date.now() } : null;
}
// The game never waits forever. A person whose time ran out gets the default move (random or "do
// nothing"); with timers off the same happens after AFK_MS. A bot that is stuck gets it 30 s later.
function timeout(r) {
  const g = r.game, preset = g.config?.timer ?? 'normal', lim = g.phase === 'over' ? null : timeLimit(g, preset) ?? SAFETY_MS;
  if (!lim) return;
  const h = reading.get(r.id); if (h?.held && !isRead(r)) { h.held = false; clocks.delete(r.id); broadcast(r, true); } // their time starts now
  if (awaited.has(r.id) && !isAwaited(r)) { awaited.delete(r.id); clocks.delete(r.id); broadcast(r, true); } // back: the same
  const late = Date.now() - (clockStart(r) + lim);
  if (late < 0) return;
  let acted = false;
  for (const p of whoMustAct(g)) {
    if (r.seats[p]?.isBot && late < 30000) continue;
    if (r.seats[p] && !r.seats[p].isBot && missedTurn(r.seats[p], g, p, preset) && !rankedOn(r) && othersHere(r, p)) { takeOver(r, p); acted = true; continue; }
    const fb = fallbackAction(g, p);
    if (fb && !ranked.apply(r, p, fb, playIn(r, applyAction, true), { auto: !r.seats[p]?.isBot }).error) acted = true;
  }
  if (acted) broadcast(r, true);
}
const MOVES = path.join(DATA_DIR, 'ranked', 'moves.jsonl');
// GET /api/game-log hands out these records, and only these, to whoever has the key with this fingerprint (SHA-256). tradefolk.io has
// one for training its bots; on any other server the address is closed unless GAME_LOG_KEY_SHA256 is set.
const LOG_KEY = process.env.GAME_LOG_KEY_SHA256 ?? (/^https:\/\/(www\.)?tradefolk\.io\/?$/.test(process.env.PUBLIC_URL || '') ? 'a3c6e1383f60884ae03efe1b2b2a3e2bfb0314b57a74405bfb6c01ddee979f9d' : '');
const gameLog = createGameLog({ file: MOVES }); // in ranked/ with the other records: the database and the backup keep it
// A room's moves go through here: they are recorded, and a game that ends goes on the table's tally.
const playIn = (room, apply, auto) => { const f = gameLog.wrap(room, apply, auto); return (...x) => { const r = f(...x); if (room.game?.phase === 'over') bots.forget(room.gameId); try { noteGame(room); } catch (e) { console.error('tally', e); } return r; }; };
// Trade offers: silent players are declined after a few seconds; an offer nobody wants is withdrawn
// after a short grace period (shared/trade-clock.js).
const tradeClocks = new Map();
const tradeClock = (room) => { let c = tradeClocks.get(room.id); if (!c) tradeClocks.set(room.id, c = {}); return c; };
function tradeStep(r) {
  let acted = false;
  for (const [p, a] of tradeTick(tradeClock(r), r.game)) {
    if (!ranked.apply(r, p, a, playIn(r, applyAction, true), { auto: !r.seats[p]?.isBot }).error) acted = true;
  }
  if (acted) broadcast(r, true);
}
// Once a second: timers, then bots (a bot that waited for answers to its offer, or failed, tries again here).
setInterval(() => {
  for (const r of rooms.values()) {
    if (!r.game || r.game.phase === 'over' || deserted(r)) continue;
    try { timeout(r); } catch (e) { console.error('timer', e); }
    try { tradeStep(r); } catch (e) { console.error('trade clock', e); }
    kickBots(r);
  }
}, 1000).unref();

// ---- Optional room passwords. Only a salted scrypt hash is kept, and it is checked off the main thread.
const scryptAsync = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw, salt, 32, (e, k) => (e ? no(e) : ok(k))));
async function hashPass(pw) {
  const salt = crypto.randomBytes(16);
  return { salt: salt.toString('base64'), hash: (await scryptAsync(pw, salt)).toString('base64') };
}
async function passOk(room, pw) {
  if (!room.pass) return true;
  if (typeof pw !== 'string' || !pw || pw.length > 64) return false;
  const k = await scryptAsync(pw, Buffer.from(room.pass.salt, 'base64'));
  return crypto.timingSafeEqual(k, Buffer.from(room.pass.hash, 'base64'));
}
// What someone without a seat learns about a locked room: that it exists and is locked, nothing else.
const lockedPeek = (room) => ({ locked: true, room: { id: room.id, locked: true, started: !!room.game, players: room.seats.length } });

// ---- The host is seat 0. If they have been gone for HOST_AWAY_MS, the first person still here acts as host, so
// the table can start, play again or remove the empty seat. The host gets the role back when they return.
const HOST_AWAY_MS = Number(process.env.HOST_AWAY_MS) || 60e3;
const BOOT = Date.now(), BEAT_MS = 8000;
const lastSeen = new WeakMap();   // seat -> when its player last asked for anything (memory only)
const hostShown = new Map();      // roomId -> the host seat everyone was last told
function hostOf(room) {
  const online = new Set();
  for (const c of streams.get(room.id) || []) online.add(c.seat);
  const here = (st, i) => !st.isBot && (online.has(i) || Date.now() - (lastSeen.get(st) ?? BOOT) < HOST_AWAY_MS);
  if (room.seats[0] && here(room.seats[0], 0)) return 0;
  // Whoever takes over must be connected right now, not just recently.
  const next = room.seats.findIndex((st, i) => !st.isBot && online.has(i));
  return next < 0 ? 0 : next;
}
// A person who has really left: nothing connected to their seat and no request from it for HOST_AWAY_MS.
function hasLeft(room, i) {
  for (const c of streams.get(room.id) || []) if (c.seat === i) return false;
  return Date.now() - (lastSeen.get(room.seats[i]) ?? BOOT) >= HOST_AWAY_MS;
}
// ---- A bot plays for a person who keeps missing their turn (missedTurn) while someone else is still here, or when
// they or the host ask for it. They get the seat back at once when they say so or make a move (giveBack). The bot is
// clearly weaker than the table on average, so leaving is a loss, but the seat holds out. Ranked games leave it to the
// host: it costs last place.
const PERSON_STRENGTH = 1200, STAND_IN_GAP = 150;        // on the bots' scale (ranked/anchors.json): a person without a rating, and how far below the average the bot is
function standInLevel(room) {
  const known = room.seats.map((_, i) => ranked.strength(room, i) ?? PERSON_STRENGTH);
  const most = known.reduce((t, x) => t + x, 0) / known.length - STAND_IN_GAP;
  const sam = BOT_LEVELS.filter((l) => l.sam);
  const levels = (sam.length ? sam : BOT_LEVELS).map((l) => [l.id, ranked.botStrength(l.id)]).filter(([, x]) => x != null).sort((a, b) => a[1] - b[1]);
  return (levels.filter(([, x]) => x <= most).at(-1) || levels[0] || [DEFAULT_BOT])[0];
}
function takeOver(room, i) {
  const s = room.seats[i]; ranked.onBotTakeover(room, i);
  s.level = standInLevel(room); s.isBot = true; s.botFor = true; delete s.missed;
}
function giveBack(room, i) {
  const s = room.seats[i]; s.isBot = false; delete s.botFor; delete s.missed;
  clocks.delete(room.id); // their time starts now
}
// Someone else is at the table, waiting.
const othersHere = (room, p) => [...(streams.get(room.id) || [])].some((c) => c.seat != null && c.seat !== p && !room.seats[c.seat]?.isBot);
const rankedOn = (room) => !!room.rankedGame && !room.rankedGame.done && !!room.game && room.game.phase !== 'over';
// Once a second, only for rooms someone is watching: tell them when the host changed.
setInterval(() => {
  for (const id of streams.keys()) {
    const r = rooms.get(id);
    if (r && hostShown.has(id) && hostShown.get(id) !== hostOf(r)) broadcast(r, true);
  }
}, 1000).unref();

// The room part of a payload, the same for every seat.
function roomInfo(room) {
  const conn = new Set();
  for (const c of streams.get(room.id) || []) conn.add(c.seat);
  return { id: room.id, release: version(), hostSeat: hostOf(room), seats: room.seats.map((s, i) => ({ seat: i, name: s.name, color: s.color, isBot: s.isBot, level: s.level, connected: conn.has(i), ...(s.botFor ? { botFor: true } : {}), ...(room.game && !s.isBot && !conn.has(i) && hasLeft(room, i) ? { left: true } : {}) })), config: room.config, started: !!room.game, locked: !!room.pass, bankCounts: !!room.bankCounts, chat: room.chat, ranked: ranked.roomInfo(room), kept: !!room.kept, ...(!room.game && room.tally ? { tally: tallyInfo(room) } : {}) };
}
// What goes before and after a seat's view in a stream message. The chat (up to 35 KB) is left out for pages that have it already.
function frame(room) {
  const info = roomInfo(room), start = (r) => `event: state\ndata: {"room":${JSON.stringify(r)},"you":`;
  let full, less;
  return { head: (chat) => (chat ? full ??= start(info) : less ??= start({ ...info, chat: undefined })), tail: `,"timer":${JSON.stringify(clock(room))}}\n\n` };
}
// A seat's view, not copied (it shares objects with the game, so it is serialized right away). board: false leaves the board out.
function viewOf(room, seat, board = true) {
  if (!room.game) return null;
  try { return viewFor(room.game, seat, { raw: true, board }); } catch (e) { console.error('viewFor', e); return null; }
}
function payload(room, seat) {
  return { room: roomInfo(room), you: seat, view: viewOf(room, seat), timer: clock(room) };
}
// auto: the server's own move (a timer or a bot). It doesn't count as use, or a game nobody plays would be kept for ever.
function broadcast(room, auto = false) {
  if (!auto) room.updated = Date.now();
  roomJson.delete(room);
  hostShown.set(room.id, hostOf(room));
  const set = streams.get(room.id);
  if (set && set.size) {
    // Same JSON as payload(room, seat), with the shared parts serialized once and each view once per seat.
    let f;
    try { f = frame(room); } catch (e) { console.error('payload', e); }
    const views = new Map();
    if (f) for (const c of set) pushTo(c, room, f, views);
  }
  scheduleSave(); kickBots(room);
}
// A connection that stops reading is dropped once this much is waiting for it; the browser reconnects by itself.
const MAX_UNSENT = 1 << 20;
// Send a payload over SSE; the (large, mostly static) board is only resent when boardV changes, the chat when it has grown.
function pushTo(c, room, f, views) {
  try {
    if (c.res.writableLength > MAX_UNSENT) { c.res.destroy(); return; }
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
    const last = room.chat[room.chat.length - 1] || null, head = f.head(!c.keepsChat || c.chat !== last);
    c.chat = last;
    c.res.write(`${head}${JSON.stringify(c.seat)},"view":${view}${f.tail}`);
  } catch {}
}
function seatOf(room, token) {
  const i = token ? room.seats.findIndex(s => s.token === token) : -1;
  if (i >= 0) lastSeen.set(room.seats[i], Date.now());
  return i;
}

// Signed in after sitting down: the seat joins the account (one seat a room), so it can be taken back from another device.
function linkAccount(req, room, i) {
  const acct = i >= 0 && !room.seats[i].acct && auth.accountOf(req);
  if (!acct || room.seats.some((s) => s.acct === acct.id)) return;
  room.seats[i].acct = acct.id; roomJson.delete(room); scheduleSave();
}

// Nobody has looked at the table for ten minutes: bots and timers wait until someone is back.
const DESERTED_MS = Number(process.env.DESERTED_MS) || 10 * 60e3;
const here = (room) => !!streams.get(room.id)?.size;
const deserted = (room) => !here(room) && Date.now() - Math.max(room.updated, BOOT, ...room.seats.map((s) => lastSeen.get(s) ?? 0)) > DESERTED_MS;

// ---- bots
function kickBots(room) {
  if (deserted(room)) return;
  if (!room.game || !room.seats.some((s) => s.isBot)) return;
  const bs = botState.get(room.id) || { pending: false, fails: 0 }; botState.set(room.id, bs);
  if (bs.pending) return;
  if (bs.fails >= 20) { if (Date.now() < (bs.cooldown || 0)) return; bs.fails = 0; } // brief cooldown, never a permanent stall
  let who = []; try { who = whoMustAct(room.game) || []; } catch (e) { console.error('whoMustAct', e); return; }
  // With trade offers open, bots that still owe an answer go before the player who made them
  // (SamBot waits on its own offer until the answers are in).
  const from = room.game.phase === 'main' && room.game.trades?.length ? room.game.current : null;
  const order = from != null ? who.filter(i => i !== from).concat(who.includes(from) ? [from] : []) : who;
  const p = order.find(i => room.seats[i]?.isBot);
  if (p === undefined) return;
  bs.pending = true;
  setTimeout(() => {
    try {
      const g = room.game;
      if (!g || !room.seats[p]?.isBot || !(whoMustAct(g) || []).includes(p)) { bs.pending = false; return; }
      // The strongest bot thinks for a second or so on a close move; other rooms go on. If this game has moved on by then, it is asked again.
      const again = () => { bs.pending = false; if (rooms.get(room.id) === room) kickBots(room); };
      askBot(room, p, (a) => {
        const r = botPlays(room, bs, p, a);
        // A bot's second offer comes in the same step: the others answer the first within a moment, so on the next step it would be too late.
        if (a?.type !== 'offerTrade' || !r || r.error) { bs.pending = false; if (r) broadcast(room, true); return; }
        askBot(room, p, (b) => { bs.pending = false; if (b?.type === 'offerTrade') try { ranked.apply(room, p, b, playIn(room, applyAction)); } catch (e) { console.error('second offer', e); } broadcast(room, true); }, () => { bs.pending = false; if (rooms.get(room.id) === room) broadcast(room, true); });
      }, again);
    } catch (e) { bs.pending = false; bs.fails++; console.error('bot step', e); }
  }, 700);
}
const botThought = new WeakMap(); // room -> how long its bots have thought in this turn
// Asks the bot in seat p; gone() when the game has moved on meanwhile.
function askBot(room, p, then, gone) {
  const g = room.game, v0 = g.v, t0 = Date.now(), turn = decisionKey(g); // all bots together: those who answer an offer use the same turn's time
  const spent = botThought.get(room) || {}; if (spent.turn !== turn) { spent.turn = turn; spent.ms = 0; } botThought.set(room, spent);
  const limitMs = thinkLimit(spent.ms, t0 - clockStart(room), timeLimit(g, g.config?.timer ?? 'normal'));
  const done = (f) => (...x) => { if (spent.turn === turn) spent.ms += Date.now() - t0; return f(...x); };
  bots.ask((raw) => viewFor(g, p, { raw }), p, room.seats[p].level, { ratings: rankedRatings(room), gameId: room.gameId, limitMs }, () => room.game === g && g.v === v0 && !!room.seats[p]?.isBot && rooms.get(room.id) === room && !deserted(room), done(then), done(gone), (a) => badMove(g, p, a));
}
// What is wrong with a move the helper sent, tried on a copy. Waiting is only for the answers to an offer of its own.
const badMove = (g, p, a) => (a.type === 'wait' ? !g.trades?.some((t) => t.from === p) : applyAction(structuredClone(g), p, structuredClone(a)).error);
// Makes a bot's move; what came of it, or nothing when it only waits.
function botPlays(room, bs, p, a) {
  try {
    if (a && a.type === 'wait') return; // waiting for answers to its offer: retry on the next tick
    if (a && a.type === 'cancelTrade' && holdCancel(tradeClock(room), room.game, p, Date.now(), (i) => !!room.seats[i]?.isBot, a.id ?? null, !!a.now)) return; // people can still answer
    if (a && a.type === 'confirmTrade' && holdConfirm(tradeClock(room), room.game, p, Date.now(), (i) => !!room.seats[i]?.isBot)) return; // someone is reading it or writing a counteroffer
    let r = a ? ranked.apply(room, p, a, playIn(room, applyAction)) : null;
    if (!r || r.error) {
      if (r?.error) console.error('bot action failed:', r.error, JSON.stringify(a));
      const fb = fallbackAction(room.game, p);
      if (fb) r = ranked.apply(room, p, fb, playIn(room, applyAction));
    }
    if (!r || r.error) { bs.fails++; if (bs.fails >= 20) bs.cooldown = Date.now() + 30000; }
    else bs.fails = 0;
    return r || { error: 'none' };
  } catch (e) { bs.fails++; console.error('bot step', e); }
}

// ---- persistence
// rooms.json is rewritten 2s after a change. A room keeps its JSON from the last save until it changes
// (broadcast or an action clears it), so idle rooms cost nothing; the file is written off the main thread.
let saveT = null, writing = false, saveAgain = false;
function scheduleSave() { if (!saveT) saveT = setTimeout(() => { saveT = null; save(); }, 2000); }
function roomTexts() {
  const out = new Map();
  for (const [id, r] of rooms) {
    let j = roomJson.get(r);
    if (j === undefined) roomJson.set(r, j = roomText(r));
    out.set(id, j);
  }
  return out;
}
const snapshot = () => '[' + [...roomTexts().values()].join(',') + ']';
function save() {
  if (store) { try { store.putRooms(roomTexts()); } catch (e) { console.error('save', e); } return; } // a database keeps them
  if (writing) { saveAgain = true; return; }
  let text;
  try { text = snapshot(); } catch (e) { console.error('save', e); return; }
  writing = true;
  fs.promises.mkdir(path.dirname(DATA), { recursive: true })
    .then(() => fs.promises.writeFile(DATA + '.tmp', text, { mode: 0o600 })) // it holds the seat keys
    .then(() => fs.promises.rename(DATA + '.tmp', DATA))
    .catch((e) => console.error('save', e))
    .finally(() => { writing = false; if (saveAgain) { saveAgain = false; save(); } });
}
function saveNow() { // on shutdown; its own temp file, so a write still in flight cannot mix with it
  try {
    fs.mkdirSync(path.dirname(DATA), { recursive: true });
    fs.writeFileSync(DATA + '.exit.tmp', snapshot(), { mode: 0o600 });
    fs.renameSync(DATA + '.exit.tmp', DATA);
  } catch (e) { console.error('save', e); }
}
try {
  const now = Date.now();
  for (const r of JSON.parse(fs.readFileSync(DATA, 'utf8'))) if (now - (r.updated || 0) < 7 * 864e5) { rooms.set(r.id, r); if (r.game) resumed.add(r.gameId); }
} catch (e) {
  // No file yet is normal. A damaged one is set aside, so the next save can't overwrite what is left of it.
  if (e.code !== 'ENOENT') { console.error('rooms.json could not be read; kept as rooms.json.bad', e.message); try { fs.renameSync(DATA, DATA + '.bad'); } catch {} }
}
setInterval(() => {
  const n = Date.now();
  for (const [id, r] of rooms) {
    const todo = idleRoom(r, n - r.updated);
    if (todo === 'forget') forgetRoom(id); else if (todo === 'fresh' && !here(r)) freshRoom(r);
  }
}, Number(process.env.SWEEP_MS) || 36e5).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { if (store) await store.close(); else { saveNow(); auth.flush(); } process.exit(0); });
store?.onFlush(() => { save(); auth.flush(); });

/** A permanent table after a night: everyone has gone home. Settings, password and tally stay; whoever comes first is the host. */
function freshRoom(room) {
  endGame(room); room.seats = []; room.chat = [];
  clocks.delete(room.id); tradeClocks.delete(room.id); hostShown.delete(room.id); roomJson.delete(room); scheduleSave();
}
const endGame = (room) => { bots.forget(room.gameId); gameLog.finish(room); room.game = null; delete room.rankedGame; delete room.rankedResult; botState.delete(room.id); reading.delete(room.id); };
function forgetRoom(id) { const r = rooms.get(id); if (r) { gameLog.finish(r); bots.forget(r.gameId); } rooms.delete(id); reading.delete(id); clocks.delete(id); tradeClocks.delete(id); botState.delete(id); hostShown.delete(id); scheduleSave(); }

// ---- actions
// Seat numbers come from the client: only a real index, never a property name such as "__proto__".
const seatAt = (room, i) => (Number.isInteger(i) && i >= 0 && i < room.seats.length ? room.seats[i] : null);
function serverAction(room, seat, a) {
  const host = seat === hostOf(room);
  const t = a.type;
  if (t === 'chat') {
    const text = cleanText(a.text, 300);
    if (!text) return { error: 'empty' };
    const muted = chatWatch.refusal(room.seats[seat]); if (muted) return { error: muted };
    room.chat.push({ seat, name: room.seats[seat].name, text, ts: Date.now() });
    if (room.chat.length > 100) room.chat.splice(0, room.chat.length - 100);
    const notice = chatWatch.look(room, room.seats[seat], text);
    return notice ? { ok: true, notice } : { ok: true };
  }
  if (t === 'lobby.reset') { // rematch: back to the lobby with the same seats
    if (!host) return { error: 'host only' };
    if (room.game && room.game.phase !== 'over') { // the host ends a running game (the menu asks first); a ranked one is played out
      if (rankedOn(room)) return { error: 'not in a ranked game' };
      if (a.stop !== true) return { error: 'finish the current game first' };
    }
    for (const st of room.seats) { delete st.missed; if (st.botFor) { st.isBot = false; delete st.botFor; } } // seats handed to bots go back to their people
    endGame(room); return { ok: true };
  }
  if (t === 'seat.reading') {
    if (!room.game || room.game.phase !== 'setup') return { ok: true };
    let h = reading.get(room.id);
    if (h?.game !== room.gameId) reading.set(room.id, h = { game: room.gameId, seats: new Set(), until: Date.now() + READ_MS, held: false });
    if (a.on) h.seats.add(seat); else h.seats.delete(seat);
    return { ok: true };
  }
  if (t === 'seat.back') { if (room.seats[seat].botFor) giveBack(room, seat); return { ok: true }; } // "I'm back"
  if (t === 'seat.away') { // stepping out: a bot plays until they are back
    if (!room.game) return { error: 'game not started' };
    if (rankedOn(room)) return { error: 'not in a ranked game' };
    if (!room.seats[seat].isBot) takeOver(room, seat); return { ok: true };
  }
  if (t === 'host.bot') {
    if (!host) return { error: 'host only' };
    const s = seatAt(room, a.seat); if (!s) return { error: 'bad seat' };
    if (s.isBot && !s.botFor) return { error: 'that seat is a bot' };
    if (!s.isBot && !room.game) return { error: 'game not started' }; // a "bot" seat in the lobby would skip the ranked checks
    // It puts them last in the ratings, so in a ranked game only a player who is gone can be replaced.
    if (!s.isBot && rankedOn(room) && !hasLeft(room, a.seat)) return { error: 'that player is still here' };
    if (s.isBot) giveBack(room, a.seat); else takeOver(room, a.seat);
    return { ok: true };
  }
  if (t === 'host.bankCounts') { // exact bank numbers, for the whole table or for nobody: they give away what others hold
    if (!host) return { error: 'host only' };
    room.bankCounts = !!a.on; return { ok: true };
  }
  if (t === 'lobby.name') { if (badName(a.name)) return { error: NAME_REFUSED }; room.seats[seat].name = uniqueName(room, cleanName(a.name, room.seats[seat].name), seat); return { ok: true }; }
  if (t === 'lobby.color') {
    if (room.game) return { error: 'started' };
    if (!COLORS.includes(a.color)) return { error: 'bad color' };   // colours are drawn into the board's SVG: only the palette
    if (room.seats.some((s, i) => i !== seat && s.color === a.color)) return { error: 'color taken' };
    room.seats[seat].color = a.color; return { ok: true };
  }
  if (!t.startsWith('lobby.')) return null;
  if (!host) return { error: 'host only' };
  if (t === 'lobby.botLevel') { // allowed before and during a game, but a ranked game rates the levels it started with
    if (rankedOn(room)) return { error: 'already started' };
    const s = seatAt(room, a.seat); if (!s?.isBot) return { error: 'not a bot seat' };
    if (!BOT_LEVELS.some(l => l.id === a.level)) return { error: 'bad level' };
    s.level = a.level; return { ok: true };
  }
  if (room.game) return { error: 'already started' };
  if (t === 'lobby.keep') { // a permanent link: the room outlives its games
    if (a.on && !room.kept && [...rooms.values()].filter((r) => r.kept).length >= MAX_KEPT) return { error: 'there are too many permanent tables right now' };
    if (a.on) room.kept = true; else delete room.kept;
    return { ok: true };
  }
  if (t === 'lobby.ranked') { room.ranked = !!a.on; return { ok: true }; }
  if (t === 'lobby.config') {
    const c = a.config || {};
    const d = normalizeConfig({ modules: c.modules, variants: c.variants, vpTarget: Number.isFinite(c.vpTarget) ? Math.max(5, Math.min(30, Math.floor(c.vpTarget))) : null, timer: c.timer, map: c.map });
    room.config = d; return { ok: true };
  }
  if (t === 'lobby.addBot') {
    if (room.seats.length >= 8) return { error: 'room full' };
    const level = a.level ?? room.seats.findLast((s) => s.isBot && s.level)?.level ?? DEFAULT_BOT; // like the bot before it
    if (!BOT_LEVELS.some(l => l.id === level)) return { error: 'bad level' };
    const used = new Set(room.seats.map(s => nameKey(s.name)));
    const free = BOTNAMES.filter(n => !used.has(nameKey(n)));
    addSeat(room, free.length ? free[Math.floor(Math.random() * free.length)] : 'Bot ' + room.seats.length, true, level); return { ok: true };
  }
  if (t === 'lobby.kick') {
    const i = a.seat; if (!seatAt(room, i) || i === seat) return { error: 'bad seat' };
    room.seats.splice(i, 1);
    const set = streams.get(room.id);
    if (set) for (const c of [...set]) { if (c.seat === i) { try { c.res.end(); } catch {} set.delete(c); } else if (c.seat > i) c.seat--; }
    return { ok: true };
  }
  if (t === 'lobby.start') {
    if (room.seats.length < 2 || room.seats.length > 8) return { error: 'need 2-8 seats' };
    const rerr = ranked.lobbyCheck(room); if (rerr) return { error: rerr };
    room.seats.forEach((s, i) => { s.name = uniqueName(room, cleanName(s.name, 'Player ' + (i + 1)), i); }); // rooms saved before names were checked
    try { room.game = createGame(room.config, room.seats.map(s => ({ name: s.name, color: s.color, isBot: s.isBot })), Math.random, { first: drawFirst(room.seats.length) }); }
    catch (e) { console.error(e); return { error: 'could not create game: ' + e.message }; }
    gameLog.start(room);
    room.gameId = room.id + ':' + Date.now().toString(36); // keeps SamBot's per-game memory apart
    ranked.onStart(room);
    botState.delete(room.id); return { ok: true };
  }
  return { error: 'unknown action' };
}

// ---- http
// gzip unless the browser said q=0 for it
const acceptsGzip = (req) => /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(req?.headers['accept-encoding'] || '');
const acceptsBrotli = (req) => /\bbr\b(?!\s*;\s*q=0(?:\.0*)?\s*(?:,|$))/.test(req?.headers['accept-encoding'] || '');
const send = (res, code, obj) => {
  const b = JSON.stringify(obj);
  const head = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (b.length > 4096 && acceptsGzip(res.req)) { // full payloads (with the board) for polling clients
    head['content-encoding'] = 'gzip'; head.vary = 'accept-encoding';
    res.writeHead(code, head); res.end(zlib.gzipSync(b, { level: 4 })); return;
  }
  res.writeHead(code, head); res.end(b);
};
function body(req, max = 65536) {
  return new Promise((ok, no) => {
    let n = 0; const ch = [];
    req.on('data', d => { n += d.length; if (n > max) { no(new Error('too large')); req.destroy(); } else ch.push(d); });
    req.on('end', () => { try { const b = ch.length ? JSON.parse(Buffer.concat(ch)) : {}; ok(b && typeof b === 'object' ? b : {}); } catch { no(new Error('bad json')); } });
    req.on('error', no);
  });
}
const PUB = path.join(ROOT, 'public'), SHR = path.join(ROOT, 'shared');
// Static files are kept in memory with an ETag. The browser still checks every load (no-cache), so edits show on
// reload, but an unchanged file costs a 304 with no body. Text over 1 KB goes out gzipped when the browser accepts it, and as
// Brotli (an eighth smaller) once that is made: it takes up to 50 ms a file, so off the main thread, from the file's first request.
const fileCache = new Map(); // absolute path -> { mtimeMs, size, type, body, gz, br, etag }
function makeBrotli(f) {
  f.br = false; // on its way
  const c = zlib.constants;
  zlib.brotliCompress(f.body, { params: { [c.BROTLI_PARAM_MODE]: c.BROTLI_MODE_TEXT, [c.BROTLI_PARAM_SIZE_HINT]: f.body.length } }, (e, out) => { if (!e) f.br = out; });
}
const zippable = (type) => /^(text\/|application\/json|image\/svg)/.test(type);

// The page shell with its tab title and link-preview tags filled in. Words come from shared/names.js,
// so a rename there changes what chats show for an invite link too.
// The first text of a page, for search engines and readers without JavaScript; the page's own script replaces it.
const RULES_HTML = fs.readFileSync(path.join(ROOT, 'server', 'rules.html'), 'utf8');
const pageLinks = () => `<p>${Object.entries(SITE.pages).map(([seg, [title]]) => `<a href="/${seg}">${escHtml(title)}</a>`).join(' | ')}</p>`;
const jsonLd = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`; // data, not a script: the browser runs nothing
// Shown on the privacy page for questions and data requests: an email address or a web address.
const CONTACT = String(process.env.CONTACT || '').trim().slice(0, 200);
const ADSENSE = /^(?:ca-)?(pub-\d{10,20})$/.exec(String(process.env.ADSENSE_ID || '').trim())?.[1]; // only says who may sell ads here (/ads.txt); shows and loads none
const escHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// Fonts come from shared/fonts.js; a file that isn't here is left out and the next font in line is used.
const hasFont = (f) => fs.existsSync(path.join(PUB, 'fonts', f));
let fontHtml = null;
const fontTags = () => (fontHtml ??= firstFonts(hasFont).map((f) => `<link rel="preload" href="/fonts/${f}" as="font" type="${MIME[path.extname(f)]}" crossorigin>`).join('\n') + `\n<style>${fontCss(hasFont)}</style>`);
let shell = null;
function sendPage(req, res, pn) {
  const file = path.join(PUB, 'index.html');
  const st = fs.statSync(file);
  if (!shell || shell.mtimeMs !== st.mtimeMs) shell = { mtimeMs: st.mtimeMs, html: fs.readFileSync(file, 'utf8') };
  const game = N('game');
  const room = /^\/r\/([A-Za-z0-9]{1,12})\/?$/.exec(pn)?.[1].toUpperCase();
  const seg = pn.split('/')[1] || '';
  const known = Object.hasOwn(SITE.pages, seg) && new RegExp(`^/${seg}/?$`).test(pn) ? SITE.pages[seg] : null;
  const profile = /^\/profile\/[A-Za-z0-9_-]+\/?$/.test(pn), home = pn === '/';
  const page = room ? `Room ${room}` : profile ? 'Player' : known ? known[0] : '';
  const host = String(req.headers.host || '');
  const origin = publicUrl() || (/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `${isHttps(req) ? 'https' : 'http'}://${host}` : '');
  const fill = (str) => str.replace(/\{game\}/g, game).replace(/\{room\}/g, room || '');
  const vals = {
    title: page ? `${page} | ${game}` : home ? fill(SITE.homeTitle) : game,
    ogTitle: room ? fill(SITE.inviteTitle) : home ? fill(SITE.homeTitle) : known ? `${page} | ${game}` : game,
    desc: room ? fill(SITE.invite) : known ? fill(known[1]) : home ? SITE.homeDesc : SITE.tagline,
    game, origin, contact: CONTACT,
    url: origin + (room ? `/r/${room}` : known ? `/${seg}` : profile ? pn : '/'),
    robots: home || known ? 'index, follow' : 'noindex', // tables, players and addresses that don't exist stay out of search results
  };
  const first = seg === 'rules' && known ? RULES_HTML : home || known
    ? `<noscript><h1>${escHtml(home ? SITE.tagline : known[0])}</h1><p>${escHtml(vals.desc)}</p>${(home ? SITE.homeAbout : seg === 'map-generator' ? SITE.mapAbout : []).map(([h, p, a]) => `<h2>${escHtml(h)}</h2><p>${escHtml(fill(p))}${a ? ` <a href="${escHtml(a[1])}">${escHtml(a[0])}</a>` : ''}</p>`).join('')}<p>The game needs JavaScript.</p>${pageLinks()}<p>${escHtml(fill(SITE.disclaimer))}</p></noscript>` : '';
  const data = seg === 'map-generator' && known && origin ? jsonLd({ '@context': 'https://schema.org', '@type': 'WebApplication', name: `${game} map generator`, url: vals.url, description: known[1], image: origin + '/icons/preview.jpg',
    applicationCategory: 'UtilitiesApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript', isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' } }) : home && origin ? jsonLd({ '@context': 'https://schema.org', '@type': ['VideoGame', 'WebApplication'], name: game, url: origin + '/', sameAs: ['https://github.com/Samarth-Rao/tradefolk'], description: SITE.homeDesc, image: origin + '/icons/preview.jpg',
    applicationCategory: 'GameApplication', operatingSystem: 'Any', browserRequirements: 'Requires JavaScript', gamePlatform: 'Web browser', playMode: ['MultiPlayer', 'SinglePlayer'], genre: ['Board game', 'Strategy'],
    numberOfPlayers: { '@type': 'QuantitativeValue', minValue: 2, maxValue: 8 }, isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' } }) : '';
  const v = version();
  const body = (seg === 'map-generator' && known ? mapPage(shell.html) : shell.html).replace(/((?:href|src)=")\/(?=(?:js|css|shared)\/)/g, `$1/v/${v}/`).replace(/\{\{(\w+)\}\}/g, (m, k) => (k === 'first' ? first : k === 'data' ? data : k === 'fonts' ? fontTags() : k in vals ? escHtml(vals[k]) : m));
  const head = { 'content-type': MIME['.html'], 'cache-control': 'no-cache', vary: 'accept-encoding' };
  let out = Buffer.from(body);
  if (acceptsGzip(req)) { out = zlib.gzipSync(out); head['content-encoding'] = 'gzip'; }
  head['content-length'] = out.length;
  res.writeHead(home || room || known || profile ? 200 : 404, head); res.end(out);
}
const DAY = 'public, max-age=86400';
// Which pages search engines may read, and the list of them. Kept for a day, so asking again does not wake a sleeping server.
function sendRobots(res) {
  const own = publicUrl();
  res.writeHead(200, { 'content-type': MIME['.txt'], 'cache-control': DAY });
  res.end(fs.readFileSync(path.join(PUB, 'robots.txt'), 'utf8') + (own ? `\nSitemap: ${own}/sitemap.xml\n` : ''));
}
// A short description of the site for AI tools: the text robots.txt lets them have, besides the home page, the map generator and the rules.
function sendLlms(res) {
  const own = publicUrl(), game = N('game');
  res.writeHead(200, { 'content-type': MIME['.txt'], 'cache-control': DAY });
  res.end(`# ${game}\n\n> ${SITE.homeDesc}\n\n${SITE.homeAbout.map(([h, p]) => `${h}: ${p.replace(/\{game\}/g, game)}`).join('\n\n')}\n\n- [Play](${own}/): open a table, add bots or share its link with friends\n- [Map generator](${own}/map-generator): ${SITE.pages['map-generator'][1]}\\n- [Rules](${own}/rules): ${SITE.pages.rules[1].replace(/\{game\}/g, game)}\n\n${SITE.disclaimer.replace(/\{game\}/g, game)}\n`);
}
function sendSitemap(res) {
  res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'cache-control': DAY });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', ...Object.keys(SITE.pages)].map((p) => `<url><loc>${escHtml(publicUrl())}/${p}</loc></url>`).join('\n')}\n</urlset>\n`);
}
// Lets phones add the game to the home screen with its own name and icon.
function sendManifest(res) {
  const body = JSON.stringify({
    name: N('game'), short_name: N('game'), description: SITE.tagline, start_url: '/', display: 'standalone',
    background_color: '#ece0bd', theme_color: '#ece0bd',
    icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  });
  res.writeHead(200, { 'content-type': 'application/manifest+json', 'cache-control': 'no-cache' }); res.end(body);
}
const etagMatch = (req, etag) => (req.headers['if-none-match'] || '').split(',').some((t) => { t = t.trim(); return t === '*' || t.replace(/^W\//, '') === etag.slice(2); });
// Scripts and styles are linked as /v/<version>/..., where the version comes from the contents of all of them. The
// browser keeps those without asking again, and any change gives new addresses. Another version's address (a tab from
// before an update, or a server on its way out) still gets the current file, but not to keep.
const RELEASE = /^\/v\/([\w-]{12})(\/(?:js|css|shared)\/.+)$/;
const releaseFiles = [[PUB, 'js'], [PUB, 'css'], [ROOT, 'shared']].flatMap(([base, dir]) => fs.readdirSync(path.join(base, dir), { recursive: true }).map((f) => path.join(base, dir, f)).filter((f) => /\.(js|css)$/.test(f)).sort());
let release = null;
function version() {
  if (release && Date.now() - release.at < 1000) return release.v;
  const mark = releaseFiles.map((f) => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}`; } catch { return ''; } }).join();
  if (release?.mark === mark) { release.at = Date.now(); return release.v; }
  const h = crypto.createHash('sha256');
  for (const f of releaseFiles) { h.update(path.relative(ROOT, f) + '\0'); try { h.update(fs.readFileSync(f)); } catch {} }
  release = { at: Date.now(), mark, v: h.digest('base64url').slice(0, 12) };
  return release.v;
}
// The map generator's page loads its own few modules, not the game's.
const MAP_ENTRY = '/js/map-page.js';
let mapShell = null;
function mapPage(html) {
  if (mapShell?.from === html) return mapShell.html;
  const seen = new Set([MAP_ENTRY]);
  for (const url of seen) {
    const js = fs.readFileSync(path.join(url.startsWith('/shared/') ? ROOT : PUB, url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
    for (const [, spec] of js.matchAll(/^\s*(?:import|export)\s+(?:[\w*${}\s,]+?\s+from\s+)?['"]([./][^'"]+)['"]/gm)) seen.add(path.posix.resolve(path.posix.dirname(url), spec));
  }
  const links = [...seen].slice(1).map((u) => `<link rel="modulepreload" href="${u}">`).join('\n');
  mapShell = { from: html, html: html.replace(/^<link rel="(?:modulepreload|game-file)"[^>]*>\n/gm, '').replace('/js/app.js', MAP_ENTRY).replace('</head>', () => links + '\n</head>') };
  return mapShell.html;
}
const inRelease = (js, v) => js.replace(/(\b(?:from|import)\s*\(?\s*['"])\/(?=(?:js|shared)\/)/g, `$1/v/${v}/`);
function serveFile(req, res, base, rel, v = '') {
  let p; try { p = path.normalize(path.join(base, decodeURIComponent(rel))); } catch { return false; }
  if (p !== base && !p.startsWith(base + path.sep)) return false;
  let st; try { st = fs.statSync(p); } catch { return false; }
  if (!st.isFile()) return false;
  const type = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  if (st.size > 8 << 20) { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }); fs.createReadStream(p).pipe(res); return true; }
  const key = v && type === MIME['.js'] ? `${v} ${p}` : p;
  let f = fileCache.get(key);
  if (!f || f.mtimeMs !== st.mtimeMs || f.size !== st.size) {
    let data; try { data = fs.readFileSync(p); } catch { return false; }
    if (key !== p) { data = Buffer.from(inRelease(data.toString('utf8'), v)); for (const k of fileCache.keys()) if (k.endsWith(' ' + p)) fileCache.delete(k); }
    f = { mtimeMs: st.mtimeMs, size: st.size, type, body: data, gz: null, etag: `W/"${crypto.createHash('sha1').update(data).digest('base64url').slice(0, 20)}"` };
    fileCache.set(key, f);
  }
  const head = { 'content-type': type, 'cache-control': v && v === RELEASE.exec(req.url.split('?')[0])?.[1] ? 'public, max-age=31536000, immutable' : /^\/?(fonts|icons)\//.test(path.relative(base, p)) ? 'public, max-age=604800' : 'no-cache', etag: f.etag };
  const zip = zippable(type) && f.body.length > 1024;
  if (zip) head.vary = 'accept-encoding';
  if (etagMatch(req, f.etag)) { res.writeHead(304, head); res.end(); return true; }
  let out = f.body;
  if (zip && acceptsBrotli(req) && f.br === undefined) makeBrotli(f);
  if (zip && f.br && acceptsBrotli(req)) { out = f.br; head['content-encoding'] = 'br'; }
  else if (zip && acceptsGzip(req)) { out = f.gz ||= zlib.gzipSync(f.body, { level: 9 }); head['content-encoding'] = 'gzip'; }
  head['content-length'] = out.length;
  res.writeHead(200, head); res.end(out);
  return true;
}
// Where browsers and search engines look for an icon without reading the page.
const ICONS = { '/favicon.ico': 'icons/icon-32.png', '/apple-touch-icon.png': 'icons/icon-180.png', '/apple-touch-icon-precomposed.png': 'icons/icon-180.png' };
// Only file types the site uses are served (no notes, data or dotfiles that happen to sit in a folder).
const servable = (rel, base) => !/(^|\/)\./.test(rel) && (base === SHR ? /\.js$/ : /\.(js|css|svg|woff2|ttf|otf|txt|png|jpg|ico|json)$/).test(rel);

const tooMany = (res, name, key, msg) => { res.setHeader('retry-after', String(retryAfter(name, key))); return send(res, 429, { error: msg || 'too many requests, slow down' }); };
// A new view for one connection (a reconnecting tab) without re-sending to everyone in the room.
function pushOne(room, c) {
  try { pushTo(c, room, frame(room), new Map()); } catch {}
}
function forgetLobby(ip, id) { const set = lobbiesByIp.get(ip); if (set) { set.delete(id); if (!set.size) lobbiesByIp.delete(ip); } }
// Rooms that started or were deleted no longer count, also for addresses that never come back.
setInterval(() => {
  for (const [ip, set] of lobbiesByIp) for (const id of set) { const r = rooms.get(id); if (!r || r.game) forgetLobby(ip, id); }
}, 36e5).unref();

// The admin app has its own port or address; nothing on the game site leads to it.
const startedAt = Date.now();
function health() {
  let players = 0, games = 0;
  for (const set of streams.values()) players += set.size;
  for (const r of rooms.values()) if (r.game && r.game.phase !== 'over') games++;
  return { ok: !store || store.healthy(), saving: !store ? 'files' : store.healthy() ? 'database' : 'FAILING', started: new Date(startedAt).toISOString(), connections: players, rooms: rooms.size, games, traffic: guard.report(), bots: bots.stats() };
}
// Everything the server keeps, as name -> text. It holds seat keys and sign-ins: for the admin only.
const backup = {
  make() {
    save(); auth.flush();
    const files = { 'rooms.json': snapshot() };
    for (const d of ['', 'auth', 'ranked']) for (const f of fs.existsSync(path.join(DATA_DIR, d)) ? fs.readdirSync(path.join(DATA_DIR, d)) : []) { const n = d ? `${d}/${f}` : f; if (FILE.test(n)) files[n] = fs.readFileSync(path.join(DATA_DIR, n), 'utf8'); }
    return { tradefolk: 1, at: new Date().toISOString(), files };
  },
  async restore(b) {
    if (b?.tradefolk !== 1 || !b.files || typeof b.files !== 'object') throw new Error('bad backup');
    for (const [n, text] of Object.entries(b.files)) { if ((n !== 'rooms.json' && !FILE.test(n)) || typeof text !== 'string') throw new Error('bad backup'); for (const t of n.endsWith('.jsonl') ? text.split('\n').filter(Boolean) : [text]) JSON.parse(t); }
    if (store) await store.restore(b.files);
    else for (const [n, text] of Object.entries(b.files)) { fs.mkdirSync(path.dirname(path.join(DATA_DIR, n)), { recursive: true }); fs.writeFileSync(path.join(DATA_DIR, n), text, { mode: 0o600 }); }
    console.log(`Backup of ${b.at} restored; stopping, so the next start loads it`);
    setTimeout(() => process.exit(store ? 1 : 0), 300); // without the usual last save, which would undo it
  },
};
// For the admin app only: what the host gives this server, and what was asked for first after it woke up (addresses
// without room codes or anything after the ?, nothing about who asked), to see what keeps waking it.
let startMs = 0;
const firstAsked = [];
const noteFirst = (method, pn) => { if (firstAsked.length < 5) firstAsked.push(`${method} ${pn.replace(/\/[A-Za-z]{4}(?=\/|$)/g, '/(room)').slice(0, 60)}`); };
const host = () => { const m = process.constrainedMemory(), mb = (n) => Math.round(n / 2 ** 20); return { memory: mb(m > 0 && m < os.totalmem() ? m : os.totalmem()), used: mb(process.memoryUsage.rss()), processors: os.availableParallelism(), startMs, first: firstAsked }; };
const admin = createAdmin({ host, ranked, chatWatch, body, backup, health, recentLog, site: () => publicUrl() || `http://localhost:${PORT}` });
// The answer when the whole server has had enough: small, and the same for everyone.
function turnAway(req, res, pn) {
  if (!guard.polite()) return req.socket.destroy();
  res.setHeader('retry-after', String(guard.wait())); res.setHeader('cache-control', 'no-store');
  if (pn.startsWith('/api/')) return send(res, 503, { error: 'the server is full right now, try again later' });
  res.writeHead(503, { 'content-type': MIME['.html'] });
  res.end(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escHtml(N('game'))}</title><body style="font:18px/1.5 serif;text-align:center;padding:15vh 20px"><h1>${escHtml(N('game'))} is full right now</h1><p>More people are here than the site can take. Please try again later.</p>`);
}
const server = http.createServer(async (req, res) => {
  if (aroundEdge(req) && req.url.split('?')[0] !== '/api/health') { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }); return res.end('Please use the public address of this site.\n'); }
  if (admin.isAdminHost(req)) return admin.handle(req, res);
  try {
    securityHeaders(req, res);
    const url = new URL(req.url, 'http://x'); const pn = url.pathname;
    guard.watch(res); noteFirst(req.method, pn);
    const table = /^\/api\/rooms\/([A-Za-z]{4})\//.exec(pn);
    if (pn !== '/api/health' && guard.full(!!table && rooms.has(table[1].toUpperCase()))) return turnAway(req, res, pn);
    const ip = ipKey(clientIp(req));
    if (pn.startsWith('/auth/') || pn.startsWith('/api/auth/')) { if (!allow('api', ip)) return tooMany(res, 'api', ip); if (await auth.http(req, res, url)) return; return send(res, 404, { error: 'not found' }); }
    if (pn.startsWith('/api/')) {
      if (!allow('api', ip)) return tooMany(res, 'api', ip);
      if (req.method === 'POST' && !originOk(req)) return send(res, 403, { error: 'bad origin' }); // a page on another site
      const parts = pn.split('/').filter(Boolean); // api rooms [id] [op]
      if (parts[1] === 'ranked' && parts[2] === 'admin') return send(res, 404, { error: 'not found' }); // only in the admin app
      if (parts[1] === 'ranked') { if (await ranked.http(req, res, url)) return; return send(res, 404, { error: 'not found' }); }
      if (parts[1] === 'info') return send(res, 200, { publicUrl: publicUrl(), you: ip, edge: fromEdge(req) }); // you: to check that the host passes on visitors' addresses; edge: that Cloudflare sends the key
      if (parts[1] === 'health') { const h = health(); return send(res, h.ok ? 200 : 503, h); }
      if (parts[1] === 'game-log' && parts.length === 2 && req.method === 'GET' && logKeyOk(req.headers['x-log-key'], LOG_KEY)) {
        res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
        return fs.existsSync(MOVES) ? fs.createReadStream(MOVES).on('error', () => res.destroy()).pipe(res) : res.end();
      }
      if (parts[1] === 'bot-helper' && parts.length === 3 && await helper.http(req, res, parts[2], ip, { send, body, tooMany })) return;
      if (parts[1] !== 'rooms') return send(res, 404, { error: 'not found' }); // also for a wrong key
      if (req.method === 'POST' && parts.length === 2) {
        const b = await body(req);
        if (badName(b.name)) return send(res, 400, { error: NAME_REFUSED }); // before the limit, so trying another name costs nothing
        if (!allow('createRoom', ip)) return tooMany(res, 'createRoom', ip, 'too many new rooms, wait a few minutes');
        const mine = lobbiesByIp.get(ip);
        if (mine) for (const id of [...mine]) { const r = rooms.get(id); if (!r || r.game || r.kept) mine.delete(id); }
        if (mine && mine.size >= share(MAX_LOBBIES_PER_IP, ip)) return send(res, 429, { error: 'you have too many rooms waiting to start' });
        if (rooms.size >= MAX_ROOMS) for (const r of spareRooms(rooms, here).slice(0, 50)) forgetRoom(r.id);
        if (rooms.size >= MAX_ROOMS || !guard.newRoom()) return send(res, 503, { error: 'the server is full right now, try again later' });
        const acct = auth.accountOf(req);
        const id = newId();
        const room = { id, seats: [], config: defConfig(), game: null, chat: [], updated: Date.now() };
        const seat = addSeat(room, cleanName(b.name, acctName(acct, 'Host')), false);
        lastSeen.set(room.seats[seat], Date.now());
        if (acct) room.seats[seat].acct = acct.id;
        const lost = !!b.profile && ranked.attachProfile(room.seats[seat], b.profile, req).error === 'Unknown profile'; // forgotten here: the page makes a new one next time
        rooms.set(id, room); scheduleSave();
        if (!lobbiesByIp.has(ip)) lobbiesByIp.set(ip, new Set());
        lobbiesByIp.get(ip).add(id);
        return send(res, 200, { roomId: id, token: room.seats[seat].token, seat, ...(lost && { newProfile: true }) });
      }
      const rid = String(parts[2] || '').toUpperCase();
      const room = /^[A-Z]{4}$/.test(rid) ? rooms.get(rid) : null;
      if (!room) { if (!allow('roomMiss', ip)) return tooMany(res, 'roomMiss', ip); return send(res, 404, { error: 'room not found' }); }
      const op = parts[3];
      if (op === 'join' && req.method === 'POST') {
        if (!allow('join', ip)) return tooMany(res, 'join', ip);
        const b = await body(req);
        const acct = auth.accountOf(req);
        let s = seatOf(room, b.token);
        if (s < 0 && acct) s = room.seats.findIndex((st) => st.acct === acct.id && (!st.isBot || st.botFor)); // your seat, from another device
        linkAccount(req, room, s);
        if (s >= 0) { if (b.name) room.seats[s].name = uniqueName(room, cleanName(b.name, room.seats[s].name), s); broadcast(room); return send(res, 200, { token: room.seats[s].token, seat: s }); }
        if (room.game) return send(res, 403, { error: 'game already started' });
        if (room.seats.length >= 8) return send(res, 403, { error: 'room full' });
        if (badName(b.name)) return send(res, 400, { error: NAME_REFUSED });
        if (room.pass) {
          if (!allow('roomPass', ip + ':' + room.id)) return tooMany(res, 'roomPass', ip + ':' + room.id, 'too many password tries, wait a minute');
          if (!(await passOk(room, b.password))) return send(res, 403, { error: b.password ? 'Wrong password' : 'This table needs a password', locked: true });
          // The check took a moment: the game may have started, or others may have taken the last seats.
          if (room.game) return send(res, 403, { error: 'game already started' });
          if (room.seats.length >= 8) return send(res, 403, { error: 'room full' });
        }
        const seat = addSeat(room, cleanName(b.name, acctName(acct, 'Player ' + (room.seats.length + 1))), false);
        if (acct) room.seats[seat].acct = acct.id;
        let lost = false;
        if (b.profile) { const pr = ranked.attachProfile(room.seats[seat], b.profile, req); lost = pr.error === 'Unknown profile'; if (pr.error && room.ranked) { room.seats.pop(); return send(res, 403, { error: pr.error, ...(lost && { newProfile: true }) }); } }
        broadcast(room);
        return send(res, 200, { token: room.seats[seat].token, seat, ...(lost && { newProfile: true }) });
      }
      if (op === 'state' && req.method === 'GET') {
        const s = seatOf(room, url.searchParams.get('token'));
        if (s < 0 && room.pass) return send(res, 200, lockedPeek(room));
        return send(res, 200, payload(room, s >= 0 ? s : null));
      }
      if (op === 'replay' && req.method === 'GET') { // a finished game of this table, every card included: for its players
        if (seatOf(room, url.searchParams.get('token')) < 0) return send(res, 403, { error: 'invalid token' });
        const g = replayOf(room, Number(url.searchParams.get('n') ?? NaN));
        return g ? send(res, 200, g) : send(res, 404, { error: 'not found' });
      }
      if (op === 'stream' && req.method === 'GET') {
        if (room.pass && seatOf(room, url.searchParams.get('token')) < 0) return send(res, 403, { error: 'this table needs a password', locked: true });
        if (!streamsPerIp.take(ip)) return send(res, 429, { error: 'too many open connections' });
        if (!streamsPerRoom.take(room.id)) { streamsPerIp.give(ip); return send(res, 429, { error: 'too many watchers in this room' }); }
        const s = seatOf(room, url.searchParams.get('token'));
        if (!guard.enter(s >= 0)) { streamsPerIp.give(ip); streamsPerRoom.give(room.id); return turnAway(req, res, pn); }
        linkAccount(req, room, s);
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        const c = { res, seat: s >= 0 ? s : null, boardV: NaN, keepsChat: url.searchParams.get('chat') === 'new', chat: undefined }; // NaN, undefined: the first message carries the board and the chat
        let set = streams.get(room.id); if (!set) streams.set(room.id, set = new Set());
        const online = (seat) => seat != null && [...set].some((x) => x.seat === seat);
        const changed = !online(c.seat) && c.seat != null; // a seat coming online changes everyone's screen
        set.add(c);
        const hb = setInterval(() => { try { res.write('event: beat\ndata: 1\n\n'); } catch {} }, BEAT_MS); // the page notices when it stays out (app.js)
        req.on('close', () => {
          clearInterval(hb); set.delete(c);
          if (room.seats[c.seat]) lastSeen.set(room.seats[c.seat], Date.now()); // gone from now on
          streamsPerIp.give(ip); streamsPerRoom.give(room.id); guard.leave();
          if (!set.size && streams.get(room.id) === set) streams.delete(room.id);
          if (c.seat != null && !online(c.seat)) broadcast(room); // only when the seat went offline
        });
        if (changed) broadcast(room); else pushOne(room, c);
        return;
      }
      if (op === 'action' && req.method === 'POST') {
        if (!allow('action', ip)) return tooMany(res, 'action', ip);
        const b = await body(req);
        const seat = seatOf(room, b.token);
        if (seat < 0) return send(res, 403, { error: 'invalid token' });
        const a = b.action;
        if (!a || typeof a !== 'object' || typeof a.type !== 'string' || a.type.length > 40) return send(res, 400, { error: 'bad action' });
        if (a.type === 'lobby.password') { // host only; an empty password unlocks the room
          if (seat !== hostOf(room)) return send(res, 403, { error: 'host only' });
          const pw = typeof a.password === 'string' ? a.password : '';
          if (pw.length > 64) return send(res, 400, { error: 'Use 64 characters at most' });
          if (pw) room.pass = await hashPass(pw); else delete room.pass;
          if (pw) for (const c of [...(streams.get(room.id) || [])]) if (c.seat == null) { try { c.res.end(); } catch {} } // onlookers need the password now
          broadcast(room);
          return send(res, 200, { ok: true, locked: !!room.pass });
        }
        if (a.type === 'chat' && !allow('chat', room.id + ':' + seat)) return tooMany(res, 'chat', room.id + ':' + seat, 'slow down a little');
        roomJson.delete(room); // even a refused action can change the room (a stale trade answer is reset)
        delete room.seats[seat].missed;
        let r = serverAction(room, seat, a);
        if (r === null) {
          if (!room.game) return send(res, 400, { error: 'game not started' });
          if (room.seats[seat].botFor) giveBack(room, seat); // a move of their own: they are back
          try { r = ranked.apply(room, seat, a, playIn(room, applyAction)); } catch (e) { console.error(e); r = { error: 'engine error' }; }
        }
        if (r && r.error) return send(res, 400, r);
        if (a.type === 'lobby.start') forgetLobby(ip, room.id);
        broadcast(room);
        return send(res, 200, r || { ok: true });
      }
      return send(res, 404, { error: 'not found' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method' });
    if (pn === '/manifest.json') return sendManifest(res);
    if (/^\/maps\/?$/.test(pn)) { res.writeHead(301, { location: '/map-generator' + url.search }); return res.end(); } // its address before
    if (pn === '/robots.txt') return sendRobots(res);
    if (pn === '/llms.txt') return sendLlms(res);
    if (pn === '/sitemap.xml' && publicUrl()) return sendSitemap(res);
    if (pn === '/ads.txt' && ADSENSE) { res.writeHead(200, { 'content-type': MIME['.txt'], 'cache-control': 'no-cache' }); return res.end(`google.com, ${ADSENSE}, DIRECT, f08c47fec0942fa0\n`); }
    if (Object.hasOwn(ICONS, pn) && serveFile(req, res, PUB, ICONS[pn])) return;
    if (pn === '/' || pn === '/index.html') return sendPage(req, res, '/');
    const rel = RELEASE.exec(pn);
    if (rel) {
      const [base, f] = rel[2].startsWith('/shared/') ? [SHR, rel[2].slice(8)] : [PUB, rel[2].slice(1)];
      if (servable(f, base) && serveFile(req, res, base, f, version())) return;
      res.writeHead(404); return res.end('not found');
    }
    if (pn.startsWith('/shared/')) { if (servable(pn.slice(8), SHR) && serveFile(req, res, SHR, pn.slice(8))) return; res.writeHead(404); return res.end('not found'); }
    if (pn !== '/' && servable(pn.slice(1), PUB) && serveFile(req, res, PUB, pn.slice(1))) return;
    if (/\.[a-z0-9]+$/i.test(pn)) { res.writeHead(404); return res.end('not found'); } // a missing file, not a page
    sendPage(req, res, pn);
  } catch (e) {
    const badUrl = e instanceof URIError || e.code === 'ERR_INVALID_URL'; // e.g. "GET //" or a stray % in the path
    const known = badUrl ? [400, 'bad request'] : e.message === 'too large' ? [413, 'request too large'] : e.message === 'bad json' ? [400, 'bad json'] : [500, 'server error'];
    if (known[0] === 500) console.error('request', e);
    if (!res.headersSent) send(res, known[0], { error: known[1] }); else res.end();
  }
});
// Slow or half-open requests are dropped (event streams are unaffected: their request is complete).
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.maxConnections = Number(process.env.MAX_CONNECTIONS) || 4000;
admin.listen();
const running = () => { startMs = Math.round(performance.now()); const h = host(); console.log(`Tradefolk running on http://localhost:${PORT}`); console.log(`memory ${h.memory} MB, processors ${h.processors}, start took ${h.startMs} ms`); };
server.on('error', (e) => { console.error(`Tradefolk cannot start on port ${PORT}: ${e.code === 'EADDRINUSE' ? 'something else is using it' : e.message}`); process.exit(1); });
if (store) { store.serve(server); running(); } else server.listen(PORT, running); // the store opens the port itself, and a taken one ends the start there
// One bad request must not take every game down with it.
process.on('uncaughtException', (e) => console.error('uncaught', e));
process.on('unhandledRejection', (e) => console.error('unhandled rejection', e));
