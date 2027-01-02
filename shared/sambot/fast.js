// Glue between SamBot's view-like positions and the fast kernel (kernel.js).
//
// Each function returns null when the kernel does not model the position
// (ships, module pieces, ...): the caller then runs the plain code. With
// bot.fast === 'check' the callers run both and count differences
// (fastStats.mismatch must stay 0: the kernel is bit-for-bit the same).

import { RES, TERRAIN_RES } from '../constants.js';
import { isLandHex } from '../rules.js';
import { CONST } from './weights.js';
import * as K from './kernel.js';

const RI = Object.fromEntries(RES.map((r, i) => [r, i]));
const KIND = { road: K.MOVE.ROAD, settlement: K.MOVE.SETT, city: K.MOVE.CITY };

export const fastStats = { loads: 0, bails: 0, checks: 0, mismatch: 0, plain: 0, cut: 0, kinds: {}, examples: [] };

/**
 * The search's budget is work, not time: positions per decision. A wall-clock
 * limit makes the bot weaker when the machine is busy; a count does not.
 *   kernel: positions of the typed-array search. Decisions in the base game
 *           use up to about 6,000 (99.9% under 5,600), so this limit is a
 *           guard for freak positions, not a setting that shapes play;
 *   plain:  positions of the plain search (index.js search), which plays the
 *           games the kernel does not model (ships, scenario modules, event
 *           dice, harbormaster). About 30 per millisecond on a 2024 laptop
 *           core, half that on a busy one; 1% of decisions there want more
 *           than 3,000 and the largest seen wanted 6,300.
 * Both are about what the old 150 ms wall-clock budget allowed on an idle
 * laptop core (catanai/research/work_diag.mjs measures them).
 */
export const WORK = { kernel: 60000, plain: 4000 };
export function workBudget(opts) {
  // Check mode runs both searches side by side: neither may be cut short.
  if (opts.fast === 'check') return { plain: 0, plainMax: Infinity, kernelStop: Infinity };
  return { plain: 0, plainMax: opts.plainNodes ?? WORK.plain, kernelStop: K.nodes + (opts.kernelNodes ?? WORK.kernel) };
}
/** Arm the kernel's limits for a search of this decision: the nodes left of its budget (and the clock, as a backstop). */
function limits(bot, cap = Infinity) {
  const left = Math.min(cap, bot.work ? bot.work.kernelStop - K.nodes : Infinity);
  K.setLimits(bot.deadline, left === Infinity ? Infinity : Math.max(0, left));
}
export function noteCheck(what, slow, fast) {
  fastStats.checks++;
  fastStats.kinds[what] = (fastStats.kinds[what] || 0) + 1;
  const same = Array.isArray(slow) ? slow.length === fast.length && slow.every((x, i) => Object.is(x, fast[i])) : Object.is(slow, fast);
  if (!same) { fastStats.mismatch++; if (fastStats.examples.length < 12) fastStats.examples.push({ what, slow, fast }); }
  return same;
}

/** Load w into the kernel under this bot's model; false: the kernel does not model it. */
export function loadFor(bot, w, persona) { return prep(bot, w, persona); }
function prep(bot, w, persona) {
  K.setModel(bot.terms);
  K.setDiscardCost(CONST.DISCARD_COST * persona.discard_fear);
  K.setRoadThin(bot.roadThin);
  K.setWinGaps(bot.winGaps);
  K.setNet(bot.net);
  const ok = K.load(w);
  if (ok) fastStats.loads++; else fastStats.bails++;
  return ok;
}

/**
 * Opening spots through the kernel (index.js settleOptions, next.js greedyPicks): w is loaded once and
 * every spot is tried on top of it, where the plain code builds a position per spot and per road and
 * loads each one. For every spot: [my win probability right after my free settlement there (second:
 * holding its starting cards) or after the best free road next to it, that road's edge or -1].
 * roads: false = settlements only. null: a position the kernel does not model (the plain code then).
 */
export function settleFast(bot, w, me, spots, second, roads) {
  if (w.you !== me || w.sea || !prep(bot, w, bot.persona)) return null;
  const B = w.board, out = [];
  for (const at of spots) {
    K.push();
    K.build(me, K.MOVE.SETT, at, true);
    if (second) for (const hid of B.vertices[at].hexes) {
      const h = B.hexes[hid];
      const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
      if (!r) continue;
      if (RI[r] === undefined) { K.pop(); return null; } // gold: not a card the kernel holds
      K.gain(me, RI[r], 1);
    }
    let bv = K.value(false), be = -1;
    if (roads) for (const e of B.vertices[at].edges) {
      if (w.roads[e] !== undefined || (w.ships && w.ships[e])) continue;
      if (!B.edges[e].hexes.some((h) => isLandHex(B.hexes[h]))) continue;
      K.push();
      K.build(me, K.MOVE.ROAD, e, true);
      const v = K.value(false);
      K.pop();
      if (v > bv) { bv = v; be = e; }
    }
    K.pop();
    out.push([bv, be]);
  }
  return out;
}

/** brain.js winProbs through the kernel. */
export function probsOf(bot, w, asIfEnded, persona) {
  if (!prep(bot, w, persona)) return null;
  return K.probs(asIfEnded, new Array(w.players.length));
}

/** index.js search through the kernel: best value reachable this turn with up to `depth` more of my moves. */
export function searchOf(bot, w, depth) {
  if (!prep(bot, w, bot.persona)) return null;
  limits(bot);
  const v = K.search(depth);
  if (K.wasAborted()) fastStats.cut++;
  return v;
}

/**
 * The hook at the top of index.js search: the kernel's answer, or null for the
 * plain code to run. With bot.fast === 'check' the plain search runs here too
 * (plain: index.js search itself; bot.checking keeps it off this hook) and the
 * two results are compared; the plain one is returned.
 */
export function searchFast(bot, w, depth, plain) {
  if (bot.fast === true) return searchOf(bot, w, depth);
  bot.checking = true;
  const slow = plain(bot, w, depth);
  bot.checking = false;
  const v = searchOf(bot, w, depth);
  if (v !== null) noteCheck('search', slow, v);
  return slow;
}

/**
 * My moves scored (index.js myTurn): [[value, move]] best first by the value
 * right after the move, the top K then searched deeper. The kernel scores
 * builds, purchases and bank trades (one load for all); the plain code, passed
 * in as `after(move)` and `deeper(move)`, scores the rest and every move of a
 * position the kernel does not model.
 */
export function scoreMoves(bot, w, mvs, deepen, after, deeper) {
  const fv = bot.fast ? rootValues(bot, w, mvs) : null;
  const first = mvs.map((m, i) => {
    if (!fv || fv[i] == null) return [after(m), m];
    if (bot.fast === 'check') { const slow = after(m); noteCheck('rootValue', slow, fv[i]); return [slow, m]; }
    return [fv[i], m];
  });
  first.sort((a, b) => b[0] - a[0]);
  const deep = first.filter(([, m], i) => i < bot.topK && bot.depth > 1 && deepen(m)).map(([, m]) => m);
  const dv = bot.fast && deep.length ? rootSearch(bot, w, deep, bot.depth - 1) : null;
  return first.map(([v, m]) => {
    const k = deep.indexOf(m);
    if (k < 0) return [v, m];
    let d;
    if (!dv || dv[k] == null) d = deeper(m);
    else if (bot.fast === 'check') { d = deeper(m); noteCheck('rootSearch', d, dv[k]); }
    else d = dv[k];
    return [Math.max(v, d), m];
  });
}

/** A move from index.js moves() as kernel arguments, or null (action cards, ships: the plain code scores those). */
function kernelMove(act) {
  if (act.type === 'build') { const t = KIND[act.kind]; return t === undefined ? null : [t, act.at, 0, 0]; }
  if (act.type === 'buyDev') return [K.MOVE.DEV, 0, 0, 0];
  if (act.type === 'bankTrade') {
    const g = Object.keys(act.give), r = Object.keys(act.get);
    if (g.length !== 1 || r.length !== 1 || act.get[r[0]] !== 1 || RI[g[0]] === undefined || RI[r[0]] === undefined) return null;
    return [K.MOVE.BANK, RI[g[0]], act.give[g[0]], RI[r[0]]];
  }
  return null;
}

/** Value right after each move of `mvs` (index.js myTurn, first pass): numbers, null where the plain code must score. */
export function rootValues(bot, w, mvs) {
  if (!prep(bot, w, bot.persona)) return null;
  return mvs.map((m) => { const k = kernelMove(m.act); return k ? K.moveValue(k[0], k[1], k[2], k[3]) : null; });
}

/**
 * Value of each move of `mvs` searched `depth` more moves deep (index.js
 * myTurn, second pass). One load for all of them, so positions reached under
 * different first moves are searched once.
 *
 * bot.nodes (optional): a node budget for the whole decision. The search then
 * deepens step by step from `depth` up to bot.maxDepth - 1 while nodes remain,
 * keeping the last depth that finished for every move.
 */
export function rootSearch(bot, w, mvs, depth) {
  if (!prep(bot, w, bot.persona)) return null;
  const ks = mvs.map((m) => kernelMove(m.act));
  if (globalThis.__samKernelTap) globalThis.__samKernelTap(K, depth, ks.length); // research: collect positions (catanai/research/wasm)
  limits(bot);
  let out = ks.map((k) => (k ? K.moveSearch(k[0], k[1], k[2], k[3], depth) : null));
  if (K.wasAborted()) fastStats.cut++;
  if (!bot.nodes || K.wasAborted()) return out;
  const start = K.counters().nodes;
  for (let d = depth + 1; d <= (bot.maxDepth || 8) - 1; d++) {
    const left = bot.nodes - (K.counters().nodes - start);
    if (left <= 0) break;
    limits(bot, left);
    const next = ks.map((k) => (k ? K.moveSearch(k[0], k[1], k[2], k[3], d) : null));
    if (K.wasAborted()) break; // unfinished: keep the last full depth
    out = next;
    fastStats.deepest = Math.max(fastStats.deepest || 0, d + 1);
  }
  limits(bot);
  return out;
}

export { K };
