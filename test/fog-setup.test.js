// Fog map: a setup road or ship that uncovers a Gold Field must not freeze the game. The setup step
// finishes, the player picks the gold, and setup carries on (or the first roll starts).
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction } from '../shared/engine.js';
import * as R from '../shared/rules.js';
import { mulberry } from './helpers.js';

const cfg = { modules: { seafarers: true, seaMap: 'fog' } };
let found = 0, lastStep = 0;
for (let seed = 1; seed <= 12; seed++) {
  const s = createGame(cfg, [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), mulberry(seed));
  let guard = 0;
  while (s.phase === 'setup' || s.phase === 'gold') {
    assert.ok(++guard < 500, 'setup never ends');
    const who = whoMustAct(s); // threw "Cannot convert undefined or null to object" before the fix
    assert.ok(who && who.length, `nobody to act in ${s.phase}`);
    const p = who[0];
    if (s.phase === 'setup' && s.pending.step === 'road') {
      const touchesFog = (e) => s.board.edges[e].v.some((v) => s.board.vertices[v].hexes.some((h) => s.hidden[h]));
      const road = R.legalRoads(s, p).find(touchesFog), e = road ?? R.legalShips(s, p).find(touchesFog);
      if (e != null) {
        const fogHex = s.board.edges[e].v.flatMap((v) => s.board.vertices[v].hexes).find((h) => s.hidden[h]);
        s.hidden[fogHex] = { terrain: 'gold', number: 6 };
        const before = s.setupIdx, last = before === s.setupOrder.length - 1;
        assert.equal(applyAction(s, p, { type: road != null ? 'placeRoad' : 'placeShip', edge: e }).ok, true);
        assert.equal(s.phase, 'gold');
        assert.ok(s.pending.need[p] >= 1, 'gold pick owed to the road builder');
        assert.equal(s.setupIdx, before + 1, 'setup moved on to the next step');
        const under = s.stack[s.stack.length - 1];
        assert.equal(under.phase, last ? 'roll' : 'setup');
        if (!last) assert.equal(under.pending.step, 'settlement');
        const k = s.pending.need[p];
        const pickRes = Object.keys(s.bank).find((r) => s.bank[r] >= k);
        assert.equal(applyAction(s, p, { type: 'chooseGold', cards: { [pickRes]: k } }).ok, true);
        if (!Object.keys(s.pending?.need || {}).length) assert.equal(s.phase, last ? 'roll' : 'setup');
        found++; if (last) lastStep++;
        continue;
      }
    }
    if (s.phase === 'setup' && s.pending.step === 'settlement') {
      // Prefer a coastal spot where a road can reach a fog hex.
      const reachesFog = (v) => s.board.vertices[v].edges.some((e) => s.board.edges[e].v.some((w) => s.board.vertices[w].hexes.some((h) => s.hidden[h])));
      const v = R.legalSettlements(s, p).find(reachesFog);
      if (v != null) { assert.equal(applyAction(s, p, { type: 'placeSettlement', vertex: v }).ok, true); continue; }
    }
    const r = applyAction(s, p, fallbackAction(s, p));
    assert.ok(r && r.ok, `fallback failed: ${r && r.error}`);
  }
  assert.ok(['roll', 'main'].includes(s.phase), `ended setup in ${s.phase}`);
}
assert.ok(found > 0, 'no setup road reached fog in these seeds');
console.log(`fog setup OK (${found} gold reveals during setup, ${lastStep} on the last setup road)`);
