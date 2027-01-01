// Taking back placements and bank moves: exactly the position before, and never past a trade, a roll or a card drawn.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction, canUndo } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction, samReset } from '../shared/sambot/index.js';
import { trackedMem } from '../shared/sambot/tracker.js';
import { mulberry } from './helpers.js';

const real = Math.random;
const clean = (s) => { const { v, log, undos, ...rest } = s; return JSON.parse(JSON.stringify(rest)); };
const seen = {};
const sets = [{}, { modules: { seafarers: true } }, { modules: { knights: true } }, { modules: { explorers: true } }, { modules: { rivers: true } },
  ...['wagons', 'raids', 'caravans', 'fishing', 'events'].map((id) => ({ modules: { [id]: true } })), { modules: { seafarers: true, seaMap: 'fog' } }, { modules: { explorers: true, exScenario: 'full' } }];
for (const [k, config] of sets.entries()) for (let seed = 1; seed <= 2; seed++) {
  Math.random = mulberry(seed * 97 + k); resetBot(); samReset();
  const s = createGame(config, ['crimson', 'cobalt', 'amber', 'ivory'].map((color, i) => ({ name: 'P' + i, color, isBot: i === 0 })), mulberry(seed));
  let chain = []; // positions before each move that can still be taken back
  for (let n = 0; n < 1500 && s.phase !== 'over'; n++) {
    const p = whoMustAct(s)[0];
    let a = botAction(viewFor(s, p), p, 'normal');
    if (!a || a.type === 'wait') a = fallbackAction(s, p);
    const before = clean(s), owner = chain.p;
    let r = applyAction(s, p, a);
    if (r.error) { a = fallbackAction(s, p); r = applyAction(s, p, a); if (r.error) continue; }
    if (k === 0) samAction(viewFor(s, 0), 0, { level: 10, gameId: `u${seed}` }); // seat 0 counts along
    if (s.phase === 'over') break;
    if (!canUndo(s, p)) { chain = []; continue; }
    assert.ok(p !== 0, 'bots take nothing back');
    assert.ok(!['roll', 'buyDev', 'confirmTrade', 'offerTrade', 'endTurn', 'moveRobber'].includes(a.type), a.type);
    for (let q = 0; q < 4; q++) if (q !== p) assert.ok(applyAction(s, q, { type: 'undo' }).error, 'only my own move');
    if (owner !== p) chain = [];
    chain.p = p; chain.push(before); if (chain.length > 12) { chain.shift(); }
    seen[a.type] = (seen[a.type] || 0) + 1;
    if (n % 3) continue;
    const v = s.v, board = JSON.stringify(s.board);
    for (let b = chain.length - 1; b >= 0 && canUndo(s, p); b--) {
      assert.ok(!applyAction(s, p, { type: 'undo' }).error);
      assert.deepEqual(clean(s), chain[b], `${a.type} taken back`);
      if (k === 0) {
        samAction(viewFor(s, 0), 0, { level: 10, gameId: `u${seed}` });
      }
    }
    assert.ok(s.v > v); assert.equal(JSON.stringify(s.board), board);
    chain = [];
  }
}
Math.random = real;
console.log('  taken back:', JSON.stringify(seen));
for (const t of ['placeSettlement', 'placeRoad', 'build', 'bankTrade']) assert.ok(seen[t] > 0, t);

// A limit, so nobody holds up the table.
{
  const s = createGame({}, ['crimson', 'cobalt', 'amber'].map((color, i) => ({ name: 'P' + i, color })), mulberry(5)), p = s.current;
  let n = 0;
  for (; n < 50; n++) { assert.ok(!applyAction(s, p, fallbackAction(s, p)).error); if (applyAction(s, p, { type: 'undo' }).error) break; }
  assert.equal(n, 12);
  assert.ok(applyAction(s, 99, { type: 'undo' }).error);
  assert.equal(viewFor(s, p).canUndo, false);
}
// The bots' count of a hand follows: a bank trade taken back leaves the cards as they were.
{
  resetBot(); samReset(); Math.random = mulberry(8);
  const s = createGame({}, ['crimson', 'cobalt', 'amber'].map((color, i) => ({ name: 'P' + i, color, isBot: i === 0 })), mulberry(6)), id = 'count';
  const look = () => { const v = { ...viewFor(s, 0), gameId: id }; samAction(v, 0, { level: 10, gameId: id }); return structuredClone(trackedMem(v, 0)?.hands?.[1]); };
  while (s.phase === 'setup') { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); look(); }
  while (!(s.phase === 'main' && s.current === 1 && Object.values(s.players[1].hand).some((n) => n >= 4))) { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); look(); }
  const was = look(), g = Object.keys(s.players[1].hand).find((r) => s.players[1].hand[r] >= 4), get = Object.keys(s.players[1].hand).find((r) => r !== g && s.bank[r] > 0);
  assert.ok(was, 'counted');
  assert.ok(!applyAction(s, 1, { type: 'bankTrade', give: { [g]: 4 }, get: { [get]: 1 } }).error);
  assert.notDeepEqual(look(), was);
  assert.ok(!applyAction(s, 1, { type: 'undo' }).error);
  const now = look();
  for (const r in was) assert.ok(Math.abs(was[r] - now[r]) < 0.05, `${r}: ${was[r]} ${now[r]}`);
}
console.log('UNDO OK');
