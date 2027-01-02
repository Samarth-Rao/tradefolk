// Reading opponents: how strong each one seems, from what their play has
// actually cost them so far, and from their rating when one is known.
//
// Only costly signals count, so a profile can't be faked cheaply:
//   - opening placement (pips and variety of their first settlements),
//   - cards wasted on bank trades below their best rate,
//   - cards lost to 7s.
// The estimate starts at a prior (rating, or a typical player), moves only as
// evidence builds up, and its effect on play is capped (see brain.js).

import { TERRAIN_RES, pips } from '../constants.js';
import { logSignals } from './tracker.js';
import { gameKey, recall, makeRoom, nums, bySeat } from './gamekey.js';

/** Opening quality per seat from the board right after setup: { q: { pips, kinds, rel } }. */
export function placementScores(view) {
  const per = {};
  for (const k in view.buildings) {
    const b = view.buildings[k];
    const vx = view.board.vertices[k];
    let pip = 0;
    const kinds = new Set();
    for (const hid of vx.hexes) {
      const h = view.board.hexes[hid];
      const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
      if (r) { pip += pips(h.number); kinds.add(r); }
    }
    const x = (per[b.p] = per[b.p] || { pips: 0, n: 0, kinds: new Set() });
    x.pips += pip;
    x.n++;
    for (const r of kinds) x.kinds.add(r);
  }
  const out = {};
  const avg = Object.values(per).map((x) => x.pips / Math.max(1, x.n));
  const mean = avg.reduce((a, b) => a + b, 0) / Math.max(1, avg.length);
  for (const q in per) {
    const a = per[q].pips / Math.max(1, per[q].n);
    out[q] = { pips: a, kinds: per[q].kinds.size, rel: mean > 0 ? a / mean : 1 };
  }
  return out;
}

const placements = new Map();
function keyOf(view) {
  return gameKey(view);
}

/** The openings as they were right after setup, for a bot in another process (index.js samNotes); and read from there. */
export const openingNotes = (view) => placements.get(keyOf(view));
export const readOpenings = (then, n) => bySeat(n, then.players.length, (x) => nums(x, ['pips', 'kinds', 'rel'], 200));
export function keepOpenings(view, x) { const k = keyOf(view); placements.delete(k); makeRoom(placements, 400); placements.set(k, x); }

// Fitted by catanai/web/skillfit.mjs on 900 games of bots with known ratings
// (ranked scale, hard = 1500): the opening alone explains about half the
// spread in strength (R² 0.46 by turn 20, error ±164 against a spread of ±224).
// Card balance in completed trades predicted nothing, so it is left out, which
// also means feeding the bot cheap trades can't make a player look weak.
// Bank waste never happens among bots; its weight is a hand-set guess for people.
export const SKILL = {
  prior: 1250, // an average opening, no other evidence
  place: 520, // per unit of relative opening pips above the table average
  kinds: 105, // per resource type covered by the opening, around 4
  waste: -60, // per card wasted per bank trade (hand-set)
  discard: -6, // per card lost to 7s, per 10 turns
  evidenceTurns: 30, // turns of play until play evidence gets full weight
};

/**
 * { q: { elo, weight } } for each opponent. opts.ratings: { q: rating } from
 * ranked play, used as the prior when present.
 */
export function opponentSkill(view, me, opts = {}) {
  const key = keyOf(view);
  if (view.phase !== 'setup' && !recall(placements, key)) {
    makeRoom(placements, 400);
    placements.set(key, placementScores(view));
  }
  const place = placements.get(key) || {};
  const sg = logSignals(view, me);
  const turns = Math.max(1, view.turn || 1);
  const out = {};
  view.players.forEach((pl, q) => {
    if (q === me) return;
    const prior = opts.ratings && opts.ratings[q] != null ? opts.ratings[q] : SKILL.prior;
    const x = sg[q] || {};
    const p = place[q];
    const known = opts.ratings && opts.ratings[q] != null;
    // The opening is known in full once setup ends; play evidence builds over the game.
    const dPlace = p ? SKILL.place * (p.rel - 1) + SKILL.kinds * (p.kinds - 4) : 0;
    let dPlay = SKILL.discard * ((x.discarded || 0) / turns) * 10;
    if (x.bankTrades) dPlay += SKILL.waste * (x.bankWaste / x.bankTrades);
    const wPlay = Math.min(1, turns / SKILL.evidenceTurns);
    const shrink = known ? 0.5 : 1; // a known rating keeps half its say
    out[q] = { elo: prior + shrink * (dPlace + wPlay * dPlay), weight: wPlay };
  });
  return out;
}

// How much a rating gap moves the win model: logits per 400 rating points,
// capped, so a misread (or a player sandbagging on purpose) can only shift the
// bot's judgement a little.
export const SKILL_K = 0.5;
const OFF_CAP = [-0.75, 0.5];

/** Per-seat logit offsets for the win model (0 for me and for unknowns). */
export function skillOffsets(view, me, opts = {}) {
  const sk = opponentSkill(view, me, opts);
  return view.players.map((_, q) => {
    if (q === me || !sk[q]) return 0;
    const x = SKILL_K * (sk[q].elo - 1500) / 400;
    return Math.max(OFF_CAP[0], Math.min(OFF_CAP[1], x));
  });
}

/**
 * How a seat answers offers: weaker players judge less sharply (their yes/no
 * is noisier), and people hold grudges against whoever robbed them.
 * Returns { scale, grudge } for the acceptance model in index.js.
 */
export function answerStyle(view, me, q, sk) {
  const elo = sk && sk[q] ? sk[q].elo : SKILL.prior;
  const scale = 0.006 * (1 + Math.max(0, Math.min(2, (1500 - elo) / 400)));
  const robbed = ((logSignals(view, me)[q] || {}).robbedBy || {})[me] || 0;
  const grudge = view.players[q].isBot ? 1 : Math.pow(0.85, Math.min(4, robbed));
  return { scale, grudge };
}
