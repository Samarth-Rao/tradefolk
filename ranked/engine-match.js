// Engine match: how often a ranked player makes the choice SamBot would make.
//
// The chess-site method: SamBot is public, so a player could run it on the side and copy its moves.
// For each real choice a person makes, ask SamBot (level 10, max mode: deterministic) what it would
// do in the same position, from the same seat's view, and count agreements. Strong players agree
// often; nobody honest agrees nearly always over many games. watch.js turns the totals into a flag.
//
// Only choices that say something are scored: two or more legal options, in decisions SamBot makes the
// same way every time (placements, robber, steal, discards, card choices). Main-phase moves are left
// out: SamBot plans a whole turn, so a single move compared out of its plan agrees only about 30% of
// the time even with SamBot itself (catanai/research/enginematch).

import { viewFor } from '../shared/engine.js';
import * as R from '../shared/rules.js';

// Off unless asked for (RANKED_MATCH=1): it stores something more about players, and SamBot's thinking runs between other requests.
let samAction = null;
export async function enableMatch() { ({ samAction } = await import('../shared/sambot/index.js')); }
if (process.env.RANKED_MATCH === '1') await enableMatch();

export const ENGINE = { level: 10, mode: 'max' };
// A position counts only when SamBot clearly prefers one choice: its best option is ahead of the next best
// by at least MIN_GAP in win probability (SamBot reports the gap through opts.onGap). Close choices,
// where an honest player matching or not says nothing, are left out: the "wider berth" for a game with
// dice and hidden cards. Discards are judged by their closest card.
export const MIN_GAP = 0.01;

const same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
const cardsKey = (c) => c && Object.keys(c).filter((k) => c[k]).sort().map((k) => `${k}${c[k]}`).join(',');

/** Category of a decision and its number of legal options, or null when it isn't scored. */
export function category(s, p, a) {
  if (!a || !s) return null;
  switch (a.type) {
    case 'placeSettlement': return [s.phase === 'setup' ? 'setup-settlement' : 'settlement', R.legalSettlements(s, p).length];
    case 'placeRoad': return [s.phase === 'setup' ? 'setup-road' : 'free-road', R.legalRoads(s, p).length];
    case 'moveRobber': return ['robber', R.legalRobberHexes(s, p).length];
    case 'steal': return ['steal', (s.pending?.victims || []).length];
    case 'discard': return ['discard', 2];
    case 'yearOfPlenty': case 'monopoly': return ['card-choice', 5];
    default: return null; // main-phase moves, roll, trade steps, module prompts
  }
}

/** Do two actions make the same choice? Compares only the fields that carry the choice. */
export function sameChoice(a, b) {
  if (!a || !b || a.type !== b.type) return false;
  switch (a.type) {
    case 'placeSettlement': return a.vertex === b.vertex;
    case 'placeRoad': return a.edge === b.edge;
    case 'moveRobber': return a.hex === b.hex;
    case 'steal': return a.victim === b.victim;
    case 'discard': case 'yearOfPlenty': return cardsKey(a.cards) === cardsKey(b.cards);
    case 'monopoly': return same(a.res ?? a.resource ?? a.card, b.res ?? b.resource ?? b.card);
    case 'build': return a.kind === b.kind && same(a.vertex ?? a.edge ?? a.at, b.vertex ?? b.edge ?? b.at);
    case 'playDev': return a.card === b.card;
    case 'bankTrade': return cardsKey(a.give) === cardsKey(b.give) && cardsKey(a.get) === cardsKey(b.get);
    default: return same(a, b);
  }
}

/** Score one decision before it is applied: { cat, match, gap } when the position is clear, { cat, unclear: true }
 *  when SamBot's best choice is less than minGap ahead, or null (not a scored kind of decision, or SamBot can't play it).
 *  gameId keeps this analysis's memory (card counting, offers) apart from any SamBot seat in the game. */
export function scoreDecision(s, p, action, gameId = null, { engine = ENGINE, minGap = MIN_GAP } = {}) {
  if (!samAction) return null;
  const c = category(s, p, action);
  if (!c || c[1] < 2) return null;
  const gaps = [];
  const opts = { ...engine, onGap: (g) => gaps.push(g), ...(gameId == null ? {} : { gameId: `match:${gameId}` }) };
  let mine;
  try { mine = samAction(viewFor(s, p), p, opts); } catch { return null; }
  if (!mine || mine.type === 'wait') return null;
  const gap = !gaps.length ? Infinity : c[0] === 'discard' ? Math.min(...gaps) : gaps[gaps.length - 1];
  if (gap < minGap) return { cat: c[0], unclear: true, gap };
  return { cat: c[0], match: sameChoice(action, mine), gap };
}

/** Running totals per seat: { n, hit, close, byCat: { cat: [n, hit] } } (close: positions left unscored). */
export function newTally() { return { n: 0, hit: 0, close: 0, byCat: {} }; }
export function addScore(t, sc) {
  if (!sc) return t;
  if (sc.unclear) { t.close = (t.close || 0) + 1; return t; }
  t.n++; if (sc.match) t.hit++;
  const b = t.byCat[sc.cat] || (t.byCat[sc.cat] = [0, 0]);
  b[0]++; if (sc.match) b[1]++;
  return t;
}
