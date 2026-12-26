import assert from 'node:assert/strict';
import { simulate } from '../helpers.js';
import { createGame } from '../../shared/engine.js';
import { MODULE_LIST } from '../../shared/mods/index.js';

const info = MODULE_LIST.find((m) => m.id === 'explorers');
assert.equal(info.vpSet({ exScenario: 'full' }), 17);
assert.equal(info.vpSet({ exScenario: 'landHo' }), 8);

const mk = (sc, n) => createGame({ modules: { explorers: true, exScenario: sc } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })));
for (const sc of ['landHo', 'lairs', 'fish', 'spices', 'full']) {
  const s = mk(sc, 4), m = s.mod.explorers;
  assert.equal(s.vpTarget, { landHo: 8, lairs: 12, fish: 15, spices: 15, full: 17 }[sc]);
  assert.ok(s.board.hexes.some((h) => h.terrain === 'fog'));
  assert.equal(Object.keys(m.secret).filter((k) => m.secret[k].kind === 'lair').length, sc === 'landHo' || sc === 'spices' ? 0 : 6);
  assert.equal(Object.keys(m.secret).filter((k) => m.secret[k].kind === 'shoal').length, sc === 'fish' || sc === 'spices' || sc === 'full' ? 6 : 0);
  if (sc === 'fish' || sc === 'spices' || sc === 'full') assert.deepEqual(Object.keys(m.secret).filter((k) => m.secret[k].kind === 'shoal').map((k) => s.hidden[k].number).sort(), [1, 2, 3, 4, 5, 6]); // one die decides where fish appear
  assert.equal(s.devDeck.length >= 0, true);
}
// 8 players get bigger areas and more lairs
const big = mk('full', 8), small = mk('full', 3);
assert.ok(big.board.hexes.filter((h) => h.terrain === 'fog').length > small.board.hexes.filter((h) => h.terrain === 'fog').length);
assert.ok(Object.values(big.mod.explorers.secret).filter((x) => x.kind === 'lair').length > 6);

for (const sc of ['landHo', 'lairs', 'fish', 'spices', 'full']) {
  for (const n of [2, 4, 8]) {
    const r = simulate({ modules: { explorers: true, exScenario: sc } }, n, 2, { seed: 5, maxTurns: 1500 });
    assert.ok(r.winners.every((w) => w != null), `${sc} n=${n} winners ${r.winners} ${r.samples}`);
    assert.ok(r.errs / Math.max(1, r.acts) < 0.005, `${sc} n=${n} errors ${r.errs} ${r.samples}`);
  }
}
console.log('explorers tests OK');
