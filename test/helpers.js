// Shared bot-simulation harness. simulate(config, n, games) plays bot-only games to the end.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';

export function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const COLORS = ['crimson', 'cobalt', 'amber', 'ivory', 'jade', 'plum', 'teal', 'rose'];
const totals = (s) => s.res.map((r) => (s.bank[r] || 0) + s.players.reduce((t, p) => t + (p.hand[r] || 0), 0));

// Returns { winners, turns, acts, errs, samples, states }. levels(seat, game) -> 'easy'|'normal'|'hard' (default normal).
export function simulate(config, n, games = 3, { seed = 1, maxTurns = 900, check, levels } = {}) {
  const out = { winners: [], turns: 0, acts: 0, errs: 0, samples: [], states: [] };
  for (let g = 0; g < games; g++) {
    resetBot();
    const players = Array.from({ length: n }, (_, i) => ({ name: 'B' + i, color: COLORS[i], isBot: true }));
    const s = createGame(config, players, mulberry(seed * 7919 + n * 1000 + g * 17));
    const t0 = totals(s);
    let guard = 0;
    while (s.phase !== 'over' && s.turn <= maxTurns && guard++ < 300000) {
      let progressed = false;
      for (const p of whoMustAct(s)) {
        let a;
        try { a = botAction(viewFor(s, p), p, levels ? levels(p, g) : 'normal'); } catch (e) { assert.fail(`bot threw (n=${n}, phase ${s.phase}): ${e.stack}`); }
        out.acts++;
        let r = a ? applyAction(s, p, a) : { error: 'null action' };
        if (r.error) {
          out.errs++;
          if (out.samples.length < 5) out.samples.push(`${s.phase} ${JSON.stringify(a)} -> ${r.error}`);
          const fb = fallbackAction(s, p);
          r = fb ? applyAction(s, p, fb) : { error: 'no fallback' };
          if (r.error && s.phase === 'main' && s.current === p) r = applyAction(s, p, { type: 'endTurn' });
          if (r.error) { if (out.samples.length < 8) out.samples.push(`fallback failed ${s.phase} ${JSON.stringify(fb)} -> ${r.error}`); continue; }
        }
        progressed = true; break;
      }
      if (!progressed) { out.errs += 1000; out.samples.push('stuck in ' + s.phase + ' ' + JSON.stringify(s.pending)); break; }
      assert.deepEqual(totals(s), t0, `card conservation broken (n=${n}, phase ${s.phase})`);
      if (check) check(s);
    }
    out.turns += s.turn;
    out.winners.push(s.phase === 'over' ? s.winner : null);
    if (s.phase !== 'over') {
      const why = s.turn > maxTurns ? `turn limit ${maxTurns}` : guard >= 300000 ? 'action cap' : 'stuck';
      const vps = s.players.map((p) => p.vp).join('/');
      out.samples.push(`NO WINNER game ${g} (n=${n}): ${why}, phase ${s.phase}, VP ${vps} of ${s.vpTarget}, bank ${JSON.stringify(s.bank)}`);
    }
    out.states.push(s);
  }
  return out;
}
