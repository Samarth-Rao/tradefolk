// A played card's line comes before the lines of what the card did.
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction } from '../shared/engine.js';
import { PLAYER_COLORS } from '../shared/constants.js';

const start = (config = {}) => {
  const s = createGame(config, PLAYER_COLORS.slice(0, 3).map((c, i) => ({ name: 'P' + i, color: c.hex })));
  for (let i = 0; s.phase === 'setup' && i < 99; i++) { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); }
  s.turn = 5; s.phase = 'main'; s.pending = null; s.stack = [];
  return s;
};
const lines = (s, act) => { const last = s.log.at(-1), r = applyAction(s, s.current, act); assert.ok(!r.error, r.error); return s.log.slice(s.log.indexOf(last) + 1).map((l) => l.text); };
const cards = { monopoly: { res: 'wood' }, yearOfPlenty: { cards: { wood: 1, grain: 1 } }, soldier: {}, roadBuilding: {} };
for (const full of [false, true]) for (const [card, more] of Object.entries(cards)) { // full: the log is at its cap
  const s = start(); s.players[s.current].dev = [{ type: card, turn: 1 }];
  while (full && s.log.length < 5000) { const n = s.log.length; applyAction(s, s.current, { type: 'nothing' }); s.log.push({ turn: 1, p: 0, text: 'x' + n }); }
  const l = lines(s, { type: 'playDev', card, ...more });
  assert.match(l[0], / plays /, card + ': ' + l.join(' / ')); assert.equal(l.filter((x) => / plays /.test(x)).length, 1);
  if (card === 'monopoly') assert.match(l[1], /collects/); if (card === 'yearOfPlenty') assert.match(l[1], /takes/);
}
console.log('  ok development cards');

const k = start({ modules: { knights: true } }), me = k.current;
k.mod.knights.prog[me] = ['resourceMonopoly']; k.players[(me + 1) % 3].hand.wood = 3;
const l = lines(k, { type: 'knights.play', card: 'resourceMonopoly', id: 'resourceMonopoly', res: 'wood' });
assert.match(l[0], / plays /); assert.match(l[1], /collects/);
console.log('  ok progress cards');
console.log('LOG ORDER OK');
