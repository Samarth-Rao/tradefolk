// The form in which Max plays the base game with four players when the server is started with SAMBOT_MAX=3 (bots.js; off without it):
// SamBot with a second judge of positions (judge.js) and the opinion of Good Settler's network (gs/: Apache-2.0, LICENSE and NOTICE there).
// The small expansions of form.json get the network's opinion too. In Knights it is the expansions' judge instead (shared/sambot/exnet.js, weights in exnets.json).
// It runs in the bots' thread (bot-worker.js), here and in the owner's helper. The weights (9 MB, 18 in memory) are read for the first
// such question and let go when none came for a while. Everything else, and every error, is left to the Max of shared/bot-classic.js.
import { readFileSync } from 'node:fs';
import { useJudge } from '../../shared/sambot/kernel.js';
import { useExNet, exHas, exKey } from '../../shared/sambot/exnet.js';
import * as judge from './judge.js';
import { Advice, fits } from './gs/advice.js';

/** All that can be set is in form.json. weights: the network's file (16-bit numbers: gs/pack.mjs makes one); counts: true only for a network taught
 *  to see its offers left and opened; play: any option of samAction, here net (the judge's share of a win chance), prior (win chance a unit of the
 *  network's logit, for moves, opening settlements and roads, answers), foresee and waits (offers). also: the expansions, one at a time, in which it
 *  plays too, with their points to win: the normal board and pieces, so the network's opinion holds (the judge stays out of them).
 *  Against three of the Max without it, 300 fresh boards each: Caravans +14.0 ±6.9, Events +11.7 ±7.3, Rivers +3.3 ±6.9, Fishing +2.3 ±6.9; together +7.8 ±3.5. */
export const SET = JSON.parse(readFileSync(new URL('./form.json', import.meta.url), 'utf8')), FORM = SET.play;
const REST_MS = 3 * 60e3;
useJudge(judge);
/** The expansions: a judge of positions of its own for each set of modules it was taught on (exnets.json, by exKey), and its share of every win chance. Each only as it was
 *  measured: four seats, the usual points to win. Any other expansion or table: today's Max. Wagons, against three of the Max without it, 400 fresh boards: +10.8 ±5.4. */
const EX = { knights: { share: 1, target: 13, xntidy: true }, 'explorers:full': { share: 0.6, target: 17 }, wagons: { share: 1, target: 13, xnwag: true } }; // xnwag: baggage and cards too; xntidy: two plain rules
useExNet(JSON.parse(readFileSync(new URL('./exnets.json', import.meta.url), 'utf8')));
function expansion(view) {
  const key = exKey(view), e = EX[key], v = view.config.variants || {};
  return e && exHas(key) && view.players.length === 4 && view.vpTarget === e.target && !v.harbormaster && !v.specialBuild ? { xnet: e.share, ...(e.xnwag && { xnwag: true }), ...(e.xntidy && { xntidy: true }) } : null;
}
/** of(view, opts): samAction's options for this question, or null where today's Max plays. Not in ranked games (ratings): there Max's rating must stay true. */
export function createMax({ restMs = REST_MS, form = FORM, weights = SET.weights, counts = SET.counts, also = SET.also, how } = {}) {
  const network = new Advice(() => readFileSync(new URL(weights, import.meta.url)), { how, counts }), ons = (x) => Object.keys(x || {}).filter((k) => x[k] === true); let timer = null;
  return {
    network,
    of(view, opts = {}) {
      const c = view.config || {};
      if (opts.ratings) return null;
      const mods = ons(c.modules), goal = mods.length ? (mods.length === 1 && also[mods[0]]) || 0 : 10; // the points to win it is measured with
      if (mods.length && !goal) return expansion(view);
      if (c.variants?.harbormaster || c.variants?.specialBuild || (view.vpTarget || 10) !== goal || !fits(view)) return null;
      clearTimeout(timer); timer = setTimeout(() => network.rest(), restMs); timer.unref?.();
      return { ...form, network };
    },
  };
}
