// The bots' per-turn move limit (30, then the turn is ended for them) is counted per game: one server
// runs many rooms, and a bot in one room must not use up or reset the count of a bot in another.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, normalizeConfig, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { mulberry } from './helpers.js';

// Play bots until the player to move is in the main phase and would do something other than end the turn.
const players = ['A', 'B', 'C', 'D'].map((name, i) => ({ name, color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: true }));
const s = createGame(normalizeConfig({}), players, mulberry(11));
let spot = null;
for (let steps = 0; !spot && s.phase !== 'over' && steps < 20000; steps++) {
  for (const p of whoMustAct(s)) {
    const v = viewFor(s, p);
    resetBot();
    const a = botAction(v, p, 'normal', { gameId: 'probe' });
    if (v.phase === 'main' && v.current === p && a && a.type !== 'endTurn' && v.turn > 8) { spot = { v, p, natural: a.type }; break; }
    const r = a ? applyAction(s, p, a) : { error: 'none' };
    if (r && r.error) { const fb = fallbackAction(s, p); if (fb) applyAction(s, p, fb); }
  }
}
assert.ok(spot, 'found a main-phase move that is not ending the turn');
const { v, p, natural } = spot;

resetBot();
for (let i = 0; i < 30; i++) botAction(v, p, 'normal', { gameId: 'room-A' });       // room A's bot uses up its 30 moves
assert.equal(botAction(v, p, 'normal', { gameId: 'room-B' }).type, natural, 'room B, same seat and turn, is not cut off');
assert.equal(botAction(v, p, 'normal', { gameId: 'room-A' }).type, 'endTurn', 'room B did not reset room A\'s count');
console.log(`bot move limit OK (per game; seat ${p}, turn ${v.turn}, natural move ${natural})`);
