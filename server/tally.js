// The games played at a table, for the board in its lobby: who won, and everyone's points and where they came from.
// It lives and dies with the room. Nothing here is used for ratings.
import { viewFor } from '../shared/engine.js';
import { unpack } from './game-log.js';

export const TALLY_MAX = 50; // the newest games of a table
export const REPLAY_MAX = 10; // the newest of them can be watched again (about 15 KB each)

/** Notes the room's game if it has just ended. Safe to call after every move. */
export function noteGame(room, view = viewFor) {
  const s = room.game;
  if (!s || s.phase !== 'over' || s.winner == null || s.tallied) return false;
  s.tallied = true;
  const v = view(s, null, { raw: true, board: false });
  (room.tally ||= []).push({ turns: s.turn, w: s.winner, p: v.players.map((p, i) => {
    const seat = room.seats[i], bot = !!seat?.isBot && !seat.botFor; // a seat a bot looks after is still its person's
    return { n: p.name, vp: p.vpTotal, ...(bot ? { bot: 1 } : {}), parts: (p.vpParts || []).map((x) => [x.k, x.n, x.vp]) };
  }), ...(room.played ? { r: room.played } : {}) });
  delete room.played;
  if (room.tally.length > TALLY_MAX) room.tally.splice(0, room.tally.length - TALLY_MAX);
  room.tally.filter((g) => g.r).slice(0, -REPLAY_MAX).forEach((g) => { delete g.r; });
  return true;
}

/** The tally as the lobby gets it: replay says that a game can be watched, the moves themselves stay here. */
export const tallyInfo = (room) => room.tally.map(({ r, ...g }) => (r ? { ...g, replay: 1 } : g));
/** Game k of the table, to be watched: the position at the start, under the players' names, and the moves. Or null. */
export function replayOf(room, k) {
  const g = Number.isInteger(k) && room.tally?.[k]; if (!g || !g.r) return null;
  const start = unpack(g.r.start); start.players.forEach((p, i) => { p.name = g.p[i]?.n ?? p.name; });
  return { start, moves: unpack(g.r.moves) };
}

export const KEEP_MS = 180 * 864e5, FRESH_MS = 12 * 36e5, STALE_GAME_MS = 7 * 864e5;
/** What to do with a room nobody has touched for `idle` ms: 'forget' it, clear it for the next evening ('fresh'), or nothing. */
export function idleRoom(room, idle) {
  if (!room.kept) return idle > (room.game || room.tally ? 7 : 1) * 864e5 ? 'forget' : null; // lobbies nobody started go after a day
  if (idle > KEEP_MS) return 'forget';
  const playing = room.game && room.game.phase !== 'over';
  return idle > (playing ? STALE_GAME_MS : FRESH_MS) && (room.game || room.seats.length) ? 'fresh' : null;
}
