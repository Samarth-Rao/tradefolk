// Dice odds for the rolls ahead. Normally two dice (sum n has (6-|n-7|)/36).
// With the Event Cards variant a 36-card deck replaces the dice: it has the
// same odds overall, but cards drawn since the last reshuffle are gone, so a
// player who counts the draws (they are all in the log) knows the odds of the
// next few rolls. The deck is reshuffled when "New Year" comes up, 5 cards
// from the bottom, i.e. after 31 draws.
//
// Merchant Wagons at 3-4 players rerolls 2 and 12.
//
// diceOdds(view, me) -> [13] probabilities of each sum over the next HORIZON
// rolls (null = plain dice). Memory per game and seat, fed by every call.

import { N } from '../constants.js';
import { gameKey, recall, makeRoom, num } from './gamekey.js';

const DECK = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1]; // cards per sum: same as two dice
const DRAWS_PER_DECK = 31;
const HORIZON = 12; // about three rounds at a 4-player table
const ROLL = /^.+ rolls (\d+)\.$/;
const NEW_YEAR = N('newYear');

const games = new Map();
const entryKey = (e) => `${e.turn}|${e.p}|${e.text}`;
function keyOf(view, me) {
  return `${gameKey(view)}|${me}`;
}

function newEntries(prev, cur) {
  for (let k = Math.min(prev.length, cur.length); k > 0; k--) {
    let ok = true;
    for (let i = 0; i < k; i++) if (prev[prev.length - k + i] !== cur[i]) { ok = false; break; }
    if (ok) return k;
  }
  return -1;
}

function read(mem, e, names) {
  if (e.p == null && typeof e.text === 'string' && e.text.startsWith(NEW_YEAR + ':')) { mem.drawn = DECK.map(() => 0); mem.n = 0; mem.known = true; return; }
  const m = ROLL.exec(e.text || '');
  // Only the roller's own line counts, so a player's chosen name can't pass for a roll.
  if (m && e.p != null && e.text === `${names[e.p]} rolls ${m[1]}.`) { const s = Number(m[1]); if (s >= 2 && s <= 12) { mem.drawn[s]++; mem.n++; } }
}

const plain = () => DECK.map((c) => c / 36);

// Merchant Wagons at 3-4 players: 2 and 12 are rolled again.
const NO_2_12 = DECK.map((c, s) => (s === 2 || s === 12 ? 0 : c / 34));

export function diceOdds(view, me) {
  const mods = view.config && view.config.modules;
  if (mods && mods.wagons && view.players.length <= 4) return NO_2_12;
  if (!mods || !mods.events) return null;
  const key = keyOf(view, me);
  const names = view.players.map((pl) => pl.name);
  const cur = (view.log || []).map(entryKey);
  let mem = recall(games, key);
  if (!mem) {
    makeRoom(games, 400);
    // A fresh game (or setup) starts with a full deck; joining later, only a reshuffle in sight tells us where the deck is.
    const start = view.phase === 'setup' || (view.turn || 0) <= 1;
    mem = { drawn: DECK.map(() => 0), n: 0, known: start, prev: [] };
    games.set(key, mem);
    if (!start) {
      const ny = view.log.map((e) => e.p == null && String(e.text).startsWith(NEW_YEAR + ':')).lastIndexOf(true);
      if (ny >= 0) for (let i = ny; i < view.log.length; i++) read(mem, view.log[i], names);
      mem.prev = cur;
      return odds(mem);
    }
  }
  const from = newEntries(mem.prev, cur);
  if (from < 0 && mem.prev.length) mem.known = false; // lines were missed: count again from the next reshuffle
  for (let i = Math.max(0, from); i < cur.length; i++) read(mem, view.log[i], names);
  mem.prev = cur;
  return odds(mem);
}

/** The draws seen from the Event Cards' deck, for a bot in another process (index.js samNotes); and read from there. */
export function deckNotes(view, me) { const m = games.get(keyOf(view, me)); return m && { drawn: m.drawn, n: m.n, known: m.known }; }
export function readDeck(then, n) { return { drawn: DECK.map((_, i) => num(n.drawn?.[i], 36)), n: num(n.n, 200), known: n.known === true, prev: then.log.map(entryKey) }; }
export function keepDeck(view, me, mem) { const k = keyOf(view, me); games.delete(k); makeRoom(games, 400); games.set(k, mem); }

function odds(mem) {
  if (!mem.known || mem.n >= DRAWS_PER_DECK) return plain();
  const left = 36 - mem.n;
  const now = Math.min(HORIZON, DRAWS_PER_DECK - mem.n); // draws before the reshuffle
  const out = DECK.map((c, s) => {
    const rem = Math.max(0, c - mem.drawn[s]);
    return (now * (rem / left) + (HORIZON - now) * (c / 36)) / HORIZON;
  });
  const z = out.reduce((a, b) => a + b, 0);
  return z > 0 ? out.map((x) => x / z) : plain();
}
