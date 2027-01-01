// Close to winning with Longest Road, SamBot takes no trade that lets the other player take it; the same for Largest Army.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor } from '../shared/engine.js';
import { legalRoads } from '../shared/rules.js';
import { samAction, samReset } from '../shared/sambot/index.js';
import { mulberry } from './helpers.js';

const real = Math.random;
/** Seat 1 (the bot) holds Longest Road with 5 and is a point short; seat 0 has 5 roads too, wood, and no brick. */
function spot(seed, army = false) {
  const rng = mulberry(seed); Math.random = rng;
  const s = createGame({}, ['crimson', 'cobalt', 'amber', 'ivory'].map((color, i) => ({ name: 'P' + i, color, isBot: i === 1 })), rng), B = s.board, taken = new Set();
  const trail = (p, n) => {
    for (let tries = 0; tries < 300; tries++) {
      let at = Math.floor(rng() * B.vertices.length); const from = at, es = [], vs = [at];
      while (es.length < n) {
        const e = B.vertices[at].edges.filter((x) => !es.includes(x))[Math.floor(rng() * 2)]; if (e == null) break;
        at = B.edges[e].v.find((v) => v !== at); if (vs.includes(at)) break;
        es.push(e); vs.push(at);
      }
      if (es.length < n || vs.some((v) => taken.has(v) || B.vertices[v].edges.some((e) => B.edges[e].v.some((u) => taken.has(u))))) continue;
      for (const v of vs) taken.add(v);
      for (const e of es) s.roads[e] = p;
      s.buildings[from] = { p, kind: 'city' }; s.buildings[vs[2]] = { p, kind: 'city' };
      return true;
    }
    return false;
  };
  if (!trail(1, 5) || !trail(0, 5)) return null;
  for (const c of [0, 1, 2]) s.players[1].dev.push({ type: 'victoryPoint', turn: 1 });
  s.phase = 'main'; s.pending = null; s.stack = []; s.turn = 40; s.current = 0; s.awards.longestRoad = 1;
  for (const p of s.players) for (const r of s.res) p.hand[r] = 0;
  Object.assign(s.players[0].hand, { wood: 1, stone: 1, grain: 1 }); Object.assign(s.players[1].hand, { brick: 2, grain: 2, stone: 1, wool: 0 });
  s.players[2].hand.wool = 1; s.players[3].hand.wool = 1;
  if (army) {
    s.awards.longestRoad = null; for (const e in s.roads) if (s.roads[e] === 0 || Object.values(s.roads).filter((p) => p === 1).length > 4) delete s.roads[e];
    s.awards.largestArmy = 1; s.players[1].soldiers = 3; s.players[0].soldiers = 3;
    Object.assign(s.players[0].hand, { wood: 2, stone: 1, grain: 1 }); Object.assign(s.players[1].hand, { brick: 2, grain: 1, stone: 0, wool: 2 });
    return applyAction(s, 0, { type: 'offerTrade', give: { wood: 2 }, get: { wool: 1 } }).error ? null : s;
  }
  return applyAction(s, 0, { type: 'offerTrade', give: { stone: 1, grain: 1 }, get: { brick: 1 } }).error ? null : s;
}
/** Played out by the rules: after the deal, does one road take it? */
function lost(s) {
  return legalRoads(s, 0).some((at) => {
    const x = structuredClone(s), id = x.trades[0].id;
    for (const [p, a] of [[1, { type: 'respondTrade', accept: true, id }], [0, { type: 'confirmTrade', with: 1, id }], [0, { type: 'build', kind: 'road', at }]]) assert.ok(!applyAction(x, p, a).error);
    return x.awards.longestRoad === 0;
  });
}
const gave = [];
let took = 0, spots = 0, boxed = 0;
for (let seed = 1; seed <= 40; seed++) {
  const s = spot(seed); if (!s || s.awards.longestRoad !== 1) continue;
  if (!lost(s)) { boxed++; continue; }
  const answer = (roadguard, level) => { samReset(); return samAction(viewFor(s, 1), 1, { level: 10, mode: level, roadguard, gameId: `road${seed}` }); };
  spots++;
  for (const mode of [undefined, 'max']) {
    if (answer(0, mode).accept === true) took++;
    const a = answer(undefined, mode);
    if (a.accept === true) gave.push(`${seed}${mode || ''}`);
  }
}
// The same with Largest Army: seat 0 is level in knights and asks for the wool of an action card.
const army = { on: 0, off: 0, behind: 0, n: 0 };
for (let seed = 1; seed <= 24; seed++) {
  const s = spot(seed, true); if (!s) continue;
  const answer = (roadguard, mode) => { samReset(); return samAction(viewFor(s, 1), 1, { level: 10, mode, roadguard, gameId: `army${seed}` }).accept === true; };
  army.n++;
  for (const mode of [undefined, 'max']) { army.on += answer(undefined, mode); army.off += answer(0, mode); }
  s.players[0].soldiers = 1; // two behind: one card takes nothing
  for (const mode of [undefined, 'max']) army.behind += answer(undefined, mode);
}
Math.random = real;
console.log(`  ${spots} positions; without the check ${took} of ${2 * spots} answers were yes (${boxed} left out: no room for the road)`);
console.log('  Largest Army:', JSON.stringify(army));
assert.deepEqual(gave, [], 'gives the road away');
assert.equal(army.on, 0, 'helps nobody to my army'); assert.ok(army.off > 0 && army.behind > 0);
assert.ok(spots >= 8 && took > 0);
console.log('SAMBOT ROAD OK');
