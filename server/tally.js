// The games played at a table, for the board in its lobby: who won, and everyone's points and where they came from.
// It lives and dies with the room. Nothing here is used for ratings.
import { viewFor } from '../shared/engine.js';

export const TALLY_MAX = 50; // the newest games of a table

/** Notes the room's game if it has just ended. Safe to call after every move. */
export function noteGame(room, view = viewFor) {
  const s = room.game;
  if (!s || s.phase !== 'over' || s.winner == null || s.tallied) return false;
  s.tallied = true;
  const v = view(s, null, { raw: true, board: false });
  (room.tally ||= []).push({ turns: s.turn, w: s.winner, p: v.players.map((p, i) => {
    const seat = room.seats[i], bot = !!seat?.isBot && !seat.botFor; // a seat a bot looks after is still its person's
    return { n: p.name, vp: p.vpTotal, ...(bot ? { bot: 1 } : {}), parts: (p.vpParts || []).map((x) => [x.k, x.n, x.vp]) };
  }) });
  if (room.tally.length > TALLY_MAX) room.tally.splice(0, room.tally.length - TALLY_MAX);
  return true;
}

export const KEEP_MS = 180 * 864e5, FRESH_MS = 12 * 36e5, STALE_GAME_MS = 7 * 864e5;
/** What to do with a room nobody has touched for `idle` ms: 'forget' it, clear it for the next evening ('fresh'), or nothing. */
export function idleRoom(room, idle) {
  if (!room.kept) return idle > (room.game || room.tally ? 7 : 1) * 864e5 ? 'forget' : null; // lobbies nobody started go after a day
  if (idle > KEEP_MS) return 'forget';
  const playing = room.game && room.game.phase !== 'over';
  return idle > (playing ? STALE_GAME_MS : FRESH_MS) && (room.game || room.seats.length) ? 'fresh' : null;
}
