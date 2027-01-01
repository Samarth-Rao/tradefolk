// Judging a trade by what it does to the next few rounds, for both sides.
//
// tradeGain(): my change in win probability from a trade between seats a and b
// (a gives `give`, b gives `get`). Two views are blended:
//   - static: the learned model on the position right after the trade
//     (or after my best follow-up moves this turn, when it is my turn);
//   - forecast: the same model after simulating the next rounds (forecast.js):
//     dice at their odds, each seat's production, builds, and bank trades at
//     2:1 / 3:1 / 4:1. This sees "they finish a city in a round, I get a
//     settlement a round sooner".
// Both use common random numbers (same dice) before and after the trade.
//
// evaluateTrade(view, seat, trade): the same judgement with reasons, for
// showing players (a trade advisor) or debugging the bot.

import { RES, COMMODITIES } from '../constants.js';
import * as R from '../rules.js';
import { rollout, rolloutKept, rolloutAgainst } from './forecast.js';
import { value } from './brain.js';
import { playerTrade, handOf, handSize } from './sim.js';

/** Make sure seat q (an opponent) is believed to hold `cards`: they just offered or accepted them. */
export function ensureHas(w, q, cards) {
  if (q === w.you) return w;
  const h = { ...(w.est[q] || {}) };
  for (const r in cards) {
    const short = cards[r] - (h[r] || 0);
    if (short <= 0) continue;
    for (let k = 0; k < short; k++) {
      const from = (COMMODITIES.includes(r) ? COMMODITIES : RES).filter((x) => !(cards[x] > 0) && (h[x] || 0) > 0).sort((x, y) => (h[y] || 0) - (h[x] || 0))[0];
      if (from) h[from]--;
      h[r] = (h[r] || 0) + 1;
    }
  }
  return { ...w, est: { ...w.est, [q]: h } };
}

/** Bank cost of getting `get` with `give`-type cards at my rates (null if the bank can't do it from these cards). */
function bankEquivalent(w, give, get) {
  const rates = R.bankRates(w, w.you);
  let need = 0;
  for (const r in get) need += get[r];
  let can = 0, cost = 0;
  for (const r in give) { const k = rates[r] || 4; const n = Math.floor(give[r] / k); can += n; cost += n * k; }
  return can >= need ? { cards: cost, rates } : { cards: null, rates };
}

const BEFORE = new WeakMap(); // position of a decision -> what was computed for it before any trade (tradeGain)

/**
 * My gain in win probability from the trade. `mine`: it is my turn (I can
 * build right after). Options: rounds (0 = static only), samples, mix (weight
 * of the forecast), search (function scoring my best follow-up this turn),
 * details (true: the full forecast on both sides, for the advisor's reasons).
 */
export function tradeGain(bot, w, a, b, give, get, { rounds = 2, samples = 120, mix = 0.5, follow = null, seed = 1, details = false } = {}) {
  const other = a === w.you ? b : a;
  const w0 = ensureHas(w, other, other === a ? give : get);
  const after = playerTrade(w0, a, b, give, get);
  // The position before the trade is the same for every candidate trade of one decision (one w)
  // unless the partner's believed hand had to be corrected, so it is scored once.
  let memo = BEFORE.get(w);
  if (!memo) BEFORE.set(w, memo = new Map());
  const eh = w0.est[other], wh = w.est[other];
  const same = other === w.you || RES.every((r) => ((eh && eh[r]) || 0) === ((wh && wh[r]) || 0));
  const key = `${same ? '=' : `${other}:${RES.map((r) => (eh && eh[r]) || 0).join(',')}`}|${rounds}|${samples}|${seed}|${follow ? 'f' : ''}`;
  let m = memo.get(key);
  if (!m) memo.set(key, m = {});
  const sb = (m.sb ??= follow ? follow(w0) : value(bot, w0, false));
  const staticGain = (follow ? follow(after) : value(bot, after, false)) - sb;
  if (!rounds || mix <= 0) return { gain: staticGain, staticGain, forecastGain: null, w0, after };
  const opt = { rounds, samples, seed, buildNow: true };
  // A decision only needs to know whether the trade gains anything: the forecast after the trade is
  // compared with the one before sample by sample (the same dice) and stops once the gain is
  // negative beyond doubt (forecast.js rolloutAgainst). details: the full forecast (the advisor).
  const early = !!bot.race && !details;
  const fb = (m.fb ??= early ? rolloutKept(bot, w0, opt) : rollout(bot, w0, opt));
  const fa = early ? rolloutAgainst(bot, after, opt, fb.vals, (1 - mix) * staticGain, mix, 0) : rollout(bot, after, opt);
  if (fa.stopped) return { gain: (1 - mix) * staticGain + mix * fa.diff, staticGain, forecastGain: fa.diff, stopped: true, w0, after };
  const forecastGain = fa.value - fb.value;
  return { gain: (1 - mix) * staticGain + mix * forecastGain, staticGain, forecastGain, before: fb, afterF: fa, w0, after };
}

const pct = (x) => `${Math.round(100 * x)}%`;
const cardsText = (c) => Object.keys(c).filter((r) => c[r]).map((r) => `${c[r]} ${r}`).join(', ');

/** Plain-language pros and cons of a trade for w.you. */
export function tradeReasons(w, a, b, give, get, g) {
  const me = w.you, other = a === me ? b : a;
  const pros = [], cons = [];
  const R2 = (g.before && g.before.seats[0].city.length) || 0;
  if (g.before && g.afterF) {
    const last = R2 - 1;
    const mb = g.before.seats[me], ma = g.afterF.seats[me], ob = g.before.seats[other], oa = g.afterF.seats[other];
    const kinds = [['city', 'build a city'], ['settlement', 'build a village'], ['dev', 'buy an action card']];
    for (const [k, act] of kinds) {
      const d1 = ma[k][0] - mb[k][0], dl = ma[k][last] - mb[k][last];
      if (d1 > 0.15) pros.push(`chance you ${act} this round: ${pct(mb[k][0])} → ${pct(ma[k][0])}`);
      else if (dl > 0.15) pros.push(`chance you ${act} within ${R2} rounds: ${pct(mb[k][last])} → ${pct(ma[k][last])}`);
      else if (dl < -0.15) cons.push(`chance you ${act} within ${R2} rounds: ${pct(mb[k][last])} → ${pct(ma[k][last])}`);
      const e1 = oa[k][0] - ob[k][0], el = oa[k][last] - ob[k][last];
      if (e1 > 0.15) cons.push(`chance they ${act} this round: ${pct(ob[k][0])} → ${pct(oa[k][0])}`);
      else if (el > 0.15) cons.push(`chance they ${act} within ${R2} rounds: ${pct(ob[k][last])} → ${pct(oa[k][last])}`);
      else if (el < -0.15) pros.push(`chance they ${act} within ${R2} rounds: ${pct(ob[k][last])} → ${pct(oa[k][last])}`);
    }
    const dvMe = ma.vp - mb.vp, dvThem = oa.vp - ob.vp;
    const sg = (x) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}`;
    if (Math.abs(dvMe - dvThem) > 0.1) (dvMe > dvThem ? pros : cons).push(`points expected over the next ${R2} rounds change by ${sg(dvMe)} for you and ${sg(dvThem)} for them`);
  }
  const myGive = a === me ? give : get, myGet = a === me ? get : give;
  const bank = bankEquivalent(w, myGive, myGet);
  if (bank.cards != null && bank.cards <= handSize(myGive)) cons.push(`the bank would give you ${cardsText(myGet)} for the same cards (your rates), without helping them`);
  const leader = Math.max(...w.players.map((pl, q) => (q === other ? -1 : (q === me ? w.vpTotal : pl.vp))));
  if ((w.players[other].vp || 0) > leader) cons.push(`they lead on visible points (${w.players[other].vp})`);
  if ((w.players[other].devCount || 0) >= 2) cons.push(`they hold ${w.players[other].devCount} action cards (maybe hidden points)`);
  const handAfter = handSize(handOf(g.after, me));
  if (handAfter > 7) cons.push(`you'd hold ${handAfter} cards: a 7 would cost you ${Math.floor(handAfter / 2)}`);
  else if (handSize(handOf(w, me)) > 7 && handAfter <= 7) pros.push('gets you to 7 cards or fewer before a 7');
  return { pros, cons };
}
