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
import { samAction } from '../shared/sambot/index.js';

export const ENGINE = { level: 10, mode: 'max' };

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

/** Score one decision before it is applied: { cat, match } or null (not scored, or SamBot can't play it).
 *  gameId keeps this analysis's memory (card counting, offers) apart from any SamBot seat in the game. */
export function scoreDecision(s, p, action, gameId = null, engine = ENGINE) {
  const c = category(s, p, action);
  if (!c || c[1] < 2) return null;
  let mine;
  try { mine = samAction(viewFor(s, p), p, gameId == null ? engine : { ...engine, gameId: `match:${gameId}` }); } catch { return null; }
  if (!mine || mine.type === 'wait') return null;
  return { cat: c[0], match: sameChoice(action, mine) };
}

/** Running totals per seat: { n, hit, byCat: { cat: [n, hit] } }. */
export function newTally() { return { n: 0, hit: 0, byCat: {} }; }
export function addScore(t, sc) {
  if (!sc) return t;
  t.n++; if (sc.match) t.hit++;
  const b = t.byCat[sc.cat] || (t.byCat[sc.cat] = [0, 0]);
  b[0]++; if (sc.match) b[1]++;
  return t;
}
