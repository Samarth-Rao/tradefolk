// Module decisions SamBot makes itself, with its win model, instead of handing
// them to the module's own bot: simple prompts where the choice is a card, a
// player or a piece and the outcome is easy to simulate. Anything not handled
// here returns undefined and goes to the module bot (via the caller).
//
//   modPrompt(ctx, view) -> action | undefined
//   ctx = { bot, w, value(x) -> my win chance, expect(outs) -> expected value }

import { RES } from '../constants.js';
import { fork, giveCards, stealOuts, handOf } from './sim.js';
import { mxCap, mxExMove, mxPillage, mxVote } from './modown.js';
import { build } from './sim.js';
import { modMain } from './mods.js';

const one = (r) => ({ [r]: 1 });

/** Best single resource to take from the bank. */
function bestTake(ctx, w, types = RES) {
  let best = null, bv = -Infinity;
  for (const r of types) {
    if (!((w.bank[r] || 0) > 0)) continue;
    const x = fork(w);
    giveCards(x, w.you, one(r), 1);
    x.bank[r]--;
    const v = ctx.value(x);
    if (v > bv) { bv = v; best = r; }
  }
  return best;
}

/** Best card to hand to seat `to` (or to the bank when to is null): [resource, value]. */
function bestGive(ctx, w, to) {
  let best = null, bv = -Infinity;
  for (const r of RES) {
    if (!((w.hand[r] || 0) > 0)) continue;
    const x = fork(w);
    giveCards(x, w.you, one(r), -1);
    if (to != null) giveCards(x, to, one(r), 1);
    const v = ctx.value(x);
    if (v > bv) { bv = v; best = r; }
  }
  return [best, bv];
}

function bestSteal(ctx, w, options) {
  let best = null, bv = -Infinity;
  for (const q of options) {
    if (!((w.players[q].handCount || 0) > 0)) continue;
    const v = ctx.expect(stealOuts(fork(w), w.you, q));
    if (v > bv) { bv = v; best = q; }
  }
  return best;
}

// ---------------------------------------------------------------- event cards
function events(ctx, view) {
  const w = ctx.w, me = w.you;
  if (view.phase !== 'events.choose' || !view.pending || !view.pending.need || !view.pending.need[me]) return undefined;
  const q = view.pending.need[me];
  const pr = view.ui && view.ui.prompt && view.ui.prompt.actions && view.ui.prompt.actions[0];
  const opts = (key) => ((pr && pr.picks) || []).find((k) => k.key === key)?.options || [];
  switch (q.kind) {
    case 'bank': { const r = bestTake(ctx, w); return r ? { type: 'events.resolve', cards: one(r) } : undefined; }
    case 'give': { const [r] = bestGive(ctx, w, q.to); return r ? { type: 'events.resolve', cards: one(r) } : undefined; }
    case 'help': {
      // Give the card that helps me most (hurts me least), to whoever it helps least.
      let best = null, bv = -Infinity;
      for (const to of opts('player')) { const [r, v] = bestGive(ctx, w, to); if (r && v > bv) { bv = v; best = { type: 'events.resolve', cards: one(r), player: to }; } }
      return best || undefined;
    }
    case 'steal': { const v = bestSteal(ctx, w, opts('player')); return v != null ? { type: 'events.resolve', player: v } : undefined; }
    case 'quake': {
      // The damaged road blocks new roads until repaired and settling at its ends: pick the one that costs least.
      let best = null, bv = -Infinity;
      for (const e of opts('edge')) {
        const x = fork(w);
        x.pk = {};
        x.vblocked = { ...(w.vblocked || {}) };
        for (const v of w.board.edges[e].v) x.vblocked[v] = true;
        const v = ctx.value(x);
        if (v > bv) { bv = v; best = e; }
      }
      return best != null ? { type: 'events.resolve', edge: best } : undefined;
    }
  }
  return undefined;
}

// (The caravan vote is left to the module's bot: SamBot voting by its model, with junction
// points simulated, measured 2-3 points worse over 2,800 games.)

// Knights prompts: only what modown.js decides (lab flag mx), the rest goes to the module bot.
const knights = (ctx, view) => mxCap(view, ctx.bot.mx) ?? mxPillage(view, ctx.bot.mx, ctx.w, ctx.value);

const PLAN_MAPS = new Set(['full']); // part exp: where it is measured
// Explorers movement: settler ships go where SamBot's model says (modown.js, lab flag mx).
// Otherwise the module bot sails, paying wool for extra movement where that arrives this turn (part exw), and
// shares the jobs out among my ships (part exp).
const explorers = (ctx, view) => mxExMove({ ...ctx, build, modMain }, view)
  ?? (view.phase === 'explorers.move' && ctx.bot.mx && ctx.bot.mx.has('exw') ? modMain({ ...view, extraMoves: true, exPlan: ctx.bot.mx.has('exp') && PLAN_MAPS.has(view.config.modules.exScenario) }, ctx.w.you) || undefined : undefined);

const caravans = (ctx, view) => mxVote(view, ctx.bot.mx, ctx.w.you);

const HANDLERS = { events, knights, explorers, caravans };

/** SamBot answers this module phase itself (else the module bot does). */
export const handlesPrompt = (view) => !!HANDLERS[String(view.phase || '').split('.')[0]];

export function modPrompt(ctx, view) {
  const id = String(view.phase || '').split('.')[0];
  const h = HANDLERS[id];
  if (!h) return undefined;
  try { return h(ctx, view); } catch { return undefined; }
}

export { handOf };
