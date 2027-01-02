// A record of every game's moves, for training and testing the bots. No names of people, no chat, no room code, no
// accounts, only the day it was played: people are P0, P1 ... by seat; bots keep their name and level.
//
// Exact: a line holds the position at the start and, for each move, the random numbers the engine drew for it (dice,
// steals), so replay() goes through the same game again, position by position.
//   { v, day, seats: [{ name, bot? }], start, moves, over, winner, vps }     start and moves: gzip + base64 of JSON
//   a move: [seat, seconds since the move before, action, random numbers or 0, who?]     who: a bot's level, or 'clock'
// While a game runs its moves are kept with the room (room.moves).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MAX_BYTES = 60e6, MIN_MOVES = 20; // a started game nobody really played is not worth a line
const pack = (x) => zlib.gzipSync(JSON.stringify(x)).toString('base64');
export const unpack = (t) => JSON.parse(zlib.gunzipSync(Buffer.from(t, 'base64')).toString());
// An action as the engine needs it: nothing a client might add in free text.
const WORD = /^[\w:.,|/-]{0,40}$/;
export const clean = (v, d = 0) => (typeof v === 'string' ? (WORD.test(v) ? v : undefined) : v === null || typeof v !== 'object' ? v : d > 4 ? undefined
  : Array.isArray(v) ? v.slice(0, 40).map((x) => clean(x, d + 1)) : Object.fromEntries(Object.entries(v).slice(0, 40).filter(([k]) => WORD.test(k)).map(([k, x]) => [k, clean(x, d + 1)])));

/** Whether key opens the records: compared with its SHA-256, in hex. Without a fingerprint nothing does. */
export function logKeyOk(key, want) {
  if (!/^[0-9a-f]{64}$/.test(want || '') || typeof key !== 'string' || key.length < 32) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(key).digest(), Buffer.from(want, 'hex'));
}

export function createGameLog({ file, now = Date.now, log = console.error }) {
  let full = false;
  function start(room) {
    const s = structuredClone(room.game), seats = room.seats.map((x, i) => (x.isBot ? { name: x.name, bot: x.level } : { name: 'P' + i }));
    s.log = []; s.players.forEach((p, i) => { p.name = seats[i].name; });
    room.moves = { day: new Date(now()).toISOString().slice(0, 10), seats, start: pack(s), at: now(), list: [] };
  }
  /** The engine's applyAction, writing down what went through. auto: made by the clock for a person. */
  const wrap = (room, applyFn, auto = false) => (s, p, a) => {
    if (!room.moves) return applyFn(s, p, a); // a game from before there was a record
    const real = Math.random, drawn = [];
    const act = clean(a); // before the move: the engine may keep parts of the action
    Math.random = () => { const x = real(); drawn.push(x); return x; };
    let r; try { r = applyFn(s, p, a); } finally { Math.random = real; }
    if (r && r.error) return r;
    try {
      const m = room.moves, seat = room.seats[p], who = seat?.isBot ? seat.level || 'bot' : auto ? 'clock' : null, t = now();
      m.list.push([p, Math.round((t - m.at) / 100) / 10, act, drawn.length ? drawn : 0, ...(who ? [who] : [])]); m.at = t;
      if (s.phase === 'over') finish(room);
    } catch (e) { log('game log', e); }
    return r;
  };
  /** Writes the line: the game is over, or is being given up (rematch, room closed). */
  function finish(room) {
    const m = room.moves, s = room.game; delete room.moves;
    if (!m || !s || m.list.length < MIN_MOVES || full) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) { full = true; return log(`game log: ${file} is full, no more games are recorded`); }
      const over = s.phase === 'over';
      fs.appendFileSync(file, JSON.stringify({ v: 1, day: m.day, seats: m.seats, start: m.start, moves: pack(m.list), over, winner: over ? s.winner : null, vps: s.players.map((p) => p.vp) }) + '\n');
    } catch (e) { log('game log', e); }
  }
  return { start, wrap, finish };
}

/** Plays a line again. each(state, move) is called before every move. Returns the last position. */
export function replay(line, applyAction, each = () => {}) {
  const s = unpack(line.start), real = Math.random;
  for (const m of unpack(line.moves)) {
    each(s, m);
    const left = m[3] ? m[3].slice() : [];
    Math.random = () => { if (!left.length) throw new Error('more random numbers than were drawn'); return left.shift(); };
    let r; try { r = applyAction(s, m[0], structuredClone(m[2])); } finally { Math.random = real; }
    if (r?.error || left.length) throw new Error(`does not replay: ${r?.error || 'fewer random numbers'} at ${JSON.stringify(m)}`);
  }
  return s;
}
