// Four SamBots at a Knights table keep their cities defended. Once they all stopped recruiting (a rule had taken the
// knights from the module bot and nobody noticed): the barbarians then won nine attacks out of ten.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { samAction, samReset } from '../shared/sambot/index.js';
import { mulberry } from './helpers.js';

const real = Math.random, lab = process.argv[2] ? { mx: process.argv[2].split(',') } : {}; // a part list, to see another bot
let attacks = 0, lost = 0, knights = 0;
try {
  for (let g = 0; g < 6; g++) {
    Math.random = mulberry(g + 31); samReset();
    const s = createGame({ modules: { knights: true } }, ['A', 'B', 'C', 'D'].map((name) => ({ name, isBot: true })), Math.random);
    const mode = g % 2 ? 'max' : undefined;
    for (let k = 0, barb = 0; s.phase !== 'over' && s.turn < 70 && k < 6000; k++) {
      const who = whoMustAct(s), p = who.length > 1 ? who[1] : who[0], v = viewFor(s, p); v.gameId = 'b' + g;
      let a = samAction(v, p, { level: 10, mode, ...lab });
      if (!a || a.type === 'wait') a = fallbackAction(s, p);
      if (a.type === 'knights.recruit') knights++;
      const cities = () => Object.values(s.buildings).filter((b) => b.kind === 'city').length, before = cities(), from = s.log.length;
      if (applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
      if (s.mod.knights.barb < barb) { attacks++; if (s.log.slice(from).some((l) => /(at risk)/.test(JSON.stringify(l))) || cities() < before) lost++; }
      barb = s.mod.knights.barb;
    }
  }
} finally { Math.random = real; }
console.log(`  ${lost} of ${attacks} attacks lost, ${knights} knights recruited`);
if (!process.argv[2]) {
  assert.ok(attacks >= 10, 'enough attacks to judge');
  assert.ok(lost / attacks < 0.7, `the barbarians won ${lost} of ${attacks} attacks`);
  console.log('sambot barbarians OK');
}
