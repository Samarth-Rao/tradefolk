// Knights: trading commodities with the other players (modown.js parts kca and kct).
// The win model gives paper, cloth and coin no value, so SamBot traded base resources only. Here a hand's
// commodities get one: how far they carry each improvement. The score is in the win model's own units
// (logits), fitted on Knights games between current bots beside that model's estimate.
//   kca  answers offers with commodities in them, and settles counteroffers with them (offers none itself)
//   kct  kca, and makes such offers and counteroffers itself
//   kcx  kca, and offers only for a commodity that completes the next improvement at once (none sold)
//   kcwN the score's weight, N percent of the fitted one
// What the opponents hold is counted from the public log and the bank's piles (tracker.js comHands).

import { RES, COMMODITIES } from '../constants.js';

const TRACK = { paper: 'science', cloth: 'trade', coin: 'politics' };
// What reaching level 1 to 5 adds: fitted on 201 games between current bots (errors about 0.2 for the first three,
// 0.3 to 0.5 for the last two), and rounded. Its 2 points (METRO) are not fitted: a guess from what points are worth.
const LEVEL = [0.35, 0.45, 0.6, 0.1, 0.2], METRO = 0.9, GAMMA = 1, SPARE = 0.03;
const NO_CITY = 0.3; // no city yet: an improvement must wait for one
const MAX_LEVEL = 5;

/** One of the parts is on. */
export const comOn = (on) => !!on && (on.has('kca') || on.has('kct') || on.has('kcx'));

/** What trading commodities needs to know, or null: on w as w.ct, so every copy of the position has it. */
export function comPrepare(view, on, hands) {
  const m = view.mod && view.mod.knights;
  if (!comOn(on) || !m || !m.imp) return null;
  let weight = 1;
  for (const k of on) if (/^kcw\d+$/.test(k)) weight = Number(k.slice(3)) / 100;
  const cities = view.players.map(() => 0), plain = view.players.map(() => 0), owner = {};
  for (const v in view.buildings) {
    const b = view.buildings[v];
    if (b.kind !== 'city') continue;
    cities[b.p]++;
    if (b.metro) owner[b.metro] = b.p; else plain[b.p]++;
  }
  return { imp: m.imp, cities, plain, owner, weight, offers: on.has('kct') || on.has('kcx'), narrow: on.has('kcx'), hands, rates: view.rates || {} };
}

export const isCom = (r) => COMMODITIES.includes(r);
export const hasCom = (t) => !!t && [t.give, t.get].some((c) => COMMODITIES.some((r) => c && c[r] > 0));

/** The same position with the opponents' commodities in their counted hands. Commodity trades are judged on it. */
const withMemo = new WeakMap();
export function withCom(w) {
  if (!w.ct) return w;
  let x = withMemo.get(w);
  if (!x) {
    const est = {};
    for (const q in w.est) est[q] = { ...w.est[q], ...(w.ct.hands[q] || {}) };
    withMemo.set(w, x = { ...w, est });
  }
  return x;
}

/** What level `to` of a track brings seat q: a metropolis, claimed or taken, needs a plain city. */
function metroAt(ct, q, track, to) {
  const o = ct.owner[track];
  if (to < 4 || o === q || !(ct.plain[q] > 0)) return false;
  return o === undefined || (to === 5 && ct.imp[o][track] < 5);
}

/** The worth of seat q's commodities, in logits. */
export function comScore(ct, q, hand) {
  let s = 0;
  for (const c of COMMODITIES) {
    let have = Math.max(0, (hand && hand[c]) || 0), lvl = (ct.imp[q] || {})[TRACK[c]] || 0, got = false;
    const o = ct.owner[TRACK[c]];
    while (have > 0 && lvl < MAX_LEVEL && !(lvl === 3 && o === undefined && !(ct.plain[q] > 0))) {
      const need = lvl + 1, part = Math.min(1, have / need);
      const m = !got && metroAt(ct, q, TRACK[c], need);
      s += (LEVEL[lvl] + (m ? METRO : 0)) * part ** GAMMA;
      if (m) got = true;
      have -= need; lvl++;
    }
    if (have > 0) s += SPARE * have;
  }
  return s * ct.weight * (ct.cities[q] > 0 ? 1 : NO_CITY);
}

const handIn = (w, q) => (q === w.you ? w.hand : w.est[q]) || {};
/** The win chances after a trade between w.you and partner, with what the commodities that changed hands are worth. */
export function comTilt(w, after, partner, probs) {
  const d = [w.you, partner].map((q) => {
    const a = handIn(after, q), b = handIn(w, q);
    return COMMODITIES.some((c) => (a[c] || 0) !== (b[c] || 0)) ? comScore(w.ct, q, a) - comScore(w.ct, q, b) : 0;
  });
  if (!d[0] && !d[1]) return probs;
  const e = probs.map((p, q) => p * (q === w.you ? Math.exp(d[0]) : q === partner ? Math.exp(d[1]) : 1)), z = e.reduce((x, y) => x + y, 0);
  return z > 0 ? e.map((x) => x / z) : probs;
}

/** Would these cards let seat q, on turn, win at once by an improvement (a metropolis: 2 points)? */
export function comWins(w, q, before, after) {
  const ct = w.ct;
  if (!ct || q !== w.current || (w.vpTarget || 10) - (w.players[q].vp || 0) > 2) return false;
  const can = (h) => COMMODITIES.some((c) => { const l = ct.imp[q][TRACK[c]] || 0; return l < MAX_LEVEL && (h[c] || 0) >= l + 1 && metroAt(ct, q, TRACK[c], l + 1); });
  return can(after) && !can(before);
}

const completes = (ct, q, c, have, n) => { const need = (ct.imp[q][TRACK[c]] || 0) + 1; return need <= MAX_LEVEL && ct.cities[q] > 0 && have < need && have + n >= need; };
/** Offers with a commodity on either side: one for one, two for one, one for two. */
export function comOffers(w) {
  const out = [], all = [...RES, ...COMMODITIES], ct = w.ct, me = w.you, s0 = comScore(ct, me, w.hand);
  for (const g of all) {
    const have = w.hand[g] || 0;
    for (const r of all) {
      if (r === g || !(isCom(g) || isCom(r))) continue;
      for (const [gn, rn] of [[1, 1], [2, 1], [1, 2]]) {
        if (have < gn) continue;
        // For a commodity I want it to carry an improvement further than what I give does.
        if (isCom(r) && !(comScore(ct, me, { ...w.hand, [g]: have - gn, [r]: (w.hand[r] || 0) + rn }) > s0)) continue;
        if (ct.narrow && !(isCom(r) && completes(ct, me, r, w.hand[r] || 0, rn))) continue;
        out.push({ give: { [g]: gn }, get: { [r]: rn } });
      }
    }
  }
  return out;
}
