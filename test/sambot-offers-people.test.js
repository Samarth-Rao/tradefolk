// With people at the table SamBot asks only when somebody might say yes, judged from their seat: what they are known or likely to
// hold, and what the deal does for them. Among bots every offer may go out.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { samAction, samTakeChance, samReset } from '../shared/sambot/index.js';
import { mulberry } from './helpers.js';

const real = Math.random;
function offers(people, modules, mode) {
  const out = [];
  for (let g = 0; g < 3; g++) {
    Math.random = mulberry(g + 5); samReset();
    const s = createGame({ modules }, ['A', 'B', 'C', 'D'].map((name, i) => ({ name, isBot: !people || i === 0 })), Math.random);
    for (let k = 0; s.phase !== 'over' && s.turn < 60 && k < 2500; k++) {
      const p = whoMustAct(s)[0], v = viewFor(s, p); v.gameId = 'g' + g + people;
      let a = p === 0 ? samAction(v, p, { level: 10, mode }) : null;
      if (a?.type === 'offerTrade') { const q = viewFor(s, p); q.gameId = v.gameId + 'x'; out.push(samTakeChance(q, p, a)); }
      if (!a || a.type === 'wait') a = fallbackAction(s, p);
      if (applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
    }
  }
  return out;
}
try {
  for (const [modules, mode] of [[{}, undefined], [{ knights: true }, 'max']]) {
    const among = offers(false, modules, mode), people = offers(true, modules, mode);
    assert.ok(among.some((p) => p < 0.05), 'bots among themselves also try long shots');
    assert.ok(people.length, 'it still makes offers to people');
    assert.ok(people.every((p) => p >= 0.03), `no hopeless offer to people: ${people.filter((p) => p < 0.03)}`);
    console.log(`  ok ${mode || 'level 10'}: ${among.length} offers among bots, ${people.length} with people`);
  }
} finally { Math.random = real; }
console.log('offers to people OK');
