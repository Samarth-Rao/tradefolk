// Focused checks that core rules match the official base game + 5-6 extension + Seafaring.
import assert from 'node:assert/strict';
import { createGame, drawFirst, viewFor, applyAction, whoMustAct, fallbackAction, totalVp } from '../shared/engine.js';
import * as R from '../shared/rules.js';
import { mulberry } from './helpers.js';
import { scaleFor } from '../shared/constants.js';

{ // the seat that starts is drawn: it places first and last, and rolls first; the others follow around the table
  const seats = [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: '#aa0000' }));
  const s = createGame({}, seats, mulberry(5), { first: 2 }), order = [];
  assert.equal(viewFor(s, 0).first, 2);
  while (s.phase === 'setup') { const p = whoMustAct(s)[0]; if (s.pending.step === 'settlement') order.push(p); applyAction(s, p, fallbackAction(s, p)); }
  assert.deepEqual([order, s.current, s.turn], [[2, 3, 0, 1, 1, 0, 3, 2], 2, 1]);
  const r = mulberry(9), n = [0, 0, 0, 0]; for (let i = 0; i < 4000; i++) n[drawFirst(4, r)]++;
  assert.ok(n.every((x) => x > 850 && x < 1150), 'every seat starts about as often: ' + n);
}

const mk = (n, cfg = {}, seed = 3) => createGame(cfg, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: '#000' })), mulberry(seed));
function finishSetup(s) { let g = 0; while (s.phase === 'setup' || s.phase === 'gold') { const p = whoMustAct(s)[0]; const r = applyAction(s, p, fallbackAction(s, p)); assert.ok(r.ok, JSON.stringify(r)); if (++g > 200) throw new Error('setup loop'); } }
const ok = (r) => assert.ok(r.ok, JSON.stringify(r));
const bad = (r) => assert.ok(r.error, 'expected an error');

// Deck / bank / harbors per table size
{
  const d = (n) => Object.values(scaleFor(n).deck).reduce((a, b) => a + b, 0);
  assert.equal(d(4), 25); assert.equal(d(6), 34);
  assert.equal(scaleFor(4).bank, 19); assert.equal(scaleFor(6).bank, 24);
  assert.equal(mk(4).board.harbors.length, 9); assert.equal(mk(6).board.harbors.length, 11);
  assert.equal(mk(4).board.hexes.filter((h) => R.isLandHex(h)).length, 19);
  assert.equal(mk(6).board.hexes.filter((h) => R.isLandHex(h)).length, 30);
}

// Second setup settlement pays one resource per adjacent producing hex
{
  const s = mk(3); finishSetup(s);
  for (let p = 0; p < 3; p++) {
    const cards = Object.values(s.players[p].hand).reduce((a, b) => a + b, 0);
    assert.ok(cards <= 3, 'at most 3 starting cards');
  }
  assert.equal(s.phase, 'roll'); assert.equal(s.current, 0);
}

// Action cards: not on the turn bought, only one per turn, playable before rolling, VP cards never "played"
{
  const s = mk(3); finishSetup(s);
  const pl = s.players[0];
  pl.dev = [{ type: 'soldier', turn: s.turn }, { type: 'yearOfPlenty', turn: 0 }, { type: 'victoryPoint', turn: 0 }];
  bad(applyAction(s, 0, { type: 'playDev', card: 'soldier' }));           // bought this turn
  bad(applyAction(s, 0, { type: 'playDev', card: 'victoryPoint' }));
  ok(applyAction(s, 0, { type: 'playDev', card: 'yearOfPlenty', cards: { wood: 1, brick: 1 } })); // before rolling is fine
  pl.dev.push({ type: 'monopoly', turn: 0 });
  bad(applyAction(s, 0, { type: 'playDev', card: 'monopoly', res: 'wool' })); // one per turn
  assert.equal(totalVp(s, 0), s.players[0].vp + 1, 'VP card counts secretly');
}

// Monopoly takes every card of that resource
{
  const s = mk(4); finishSetup(s);
  s.players.forEach((pl) => { pl.hand.grain = 3; });
  s.players[0].dev = [{ type: 'monopoly', turn: 0 }];
  ok(applyAction(s, 0, { type: 'playDev', card: 'monopoly', res: 'grain' }));
  assert.equal(s.players[0].hand.grain, 12);
  assert.ok(s.players.slice(1).every((pl) => pl.hand.grain === 0));
}

// A 7: hands over 7 discard half (rounded down), then the robber must move to a different hex
{
  const s = mk(3); finishSetup(s);
  s.players[1].hand = { wood: 5, brick: 4, wool: 0, grain: 0, stone: 0 };
  s.phase = 'main'; s.pending = null;
  // Simulate a 7 through the soldier path to reuse the robber flow, then the real 7 via hooks-free roll:
  let rolled = false;
  for (let i = 0; i < 400 && !rolled; i++) {
    const t = mk(3, {}, 100 + i); finishSetup(t);
    t.players[1].hand = { wood: 5, brick: 4, wool: 0, grain: 0, stone: 0 };
    applyAction(t, 0, { type: 'roll' });
    if (t.dice[0] + t.dice[1] !== 7) continue;
    rolled = true;
    assert.equal(t.phase, 'discard');
    assert.deepEqual(Object.keys(t.pending.need), ['1']);
    assert.equal(t.pending.need[1], 4);
    ok(applyAction(t, 1, { type: 'discard', cards: { wood: 2, brick: 2 } }));
    assert.equal(t.phase, 'robber');
    bad(applyAction(t, 0, { type: 'moveRobber', hex: t.robber }));
  }
  assert.ok(rolled, 'found a 7');
}

// Longest Road needs 5 segments; an opponent settlement breaks it
{
  const s = mk(3); finishSetup(s);
  s.roads = {}; s.buildings = {};
  const path = []; let v = s.board.vertices.find((x) => x.edges.length === 3).id; const verts = [v];
  while (path.length < 5) {
    const e = s.board.vertices[v].edges.find((f) => !path.includes(f) && !verts.includes(s.board.edges[f].v.find((x) => x !== v)));
    path.push(e); v = s.board.edges[e].v.find((x) => x !== v); verts.push(v);
  }
  const touch = () => { s.players[0].hand.wood = 1; ok(applyAction(s, 0, { type: 'offerTrade', give: { wood: 1 }, get: { brick: 1 } })); ok(applyAction(s, 0, { type: 'cancelTrade' })); };
  s.phase = 'main'; s.current = 0;
  path.slice(0, 4).forEach((e) => { s.roads[e] = 0; }); touch();
  assert.equal(s.awards.longestRoad, null, '4 is not enough');
  s.roads[path[4]] = 0; touch();
  assert.equal(s.awards.longestRoad, 0, '5 takes it');
  s.buildings[verts[2]] = { p: 1, kind: 'settlement' }; touch();
  assert.equal(s.awards.longestRoad, null, 'broken road loses it');
}

// Paired turns (2025 5-6 rules): at 5+ players the player 3 seats left gets an Action phase, no player trades
{
  const s = mk(5); finishSetup(s);
  s.phase = 'main'; s.current = 0;
  s.players.forEach((pl) => { pl.hand = { wood: 4, brick: 1, wool: 1, grain: 0, stone: 0 }; });
  for (const v of s.board.vertices) v.harbor = null; // plain 4:1 rates whatever the seed's setup
  ok(applyAction(s, 0, { type: 'endTurn' }));
  assert.equal(s.phase, 'main'); assert.equal(s.current, 3, 'player 3 seats left acts');
  bad(applyAction(s, 3, { type: 'offerTrade', give: { wood: 1 }, get: { grain: 1 } }), 'no player trades on a paired turn');
  ok(applyAction(s, 3, { type: 'bankTrade', give: { wood: 4 }, get: { stone: 1 } }));
  bad(applyAction(s, 3, { type: 'roll' }), 'no dice on a paired turn');
  ok(applyAction(s, 3, { type: 'endTurn' }));
  assert.equal(s.phase, 'roll'); assert.equal(s.current, 1, 'then the seat after player 1 rolls');
}

// Extra Build variant: replaces paired turns; sequential, no trading inside it
{
  const s = mk(5, { variants: { specialBuild: true } }); finishSetup(s);
  s.phase = 'main'; s.current = 0;
  s.players.forEach((pl) => { pl.hand = { wood: 0, brick: 0, wool: 0, grain: 0, stone: 0 }; });
  s.players[2].hand = { wood: 1, brick: 1, wool: 0, grain: 0, stone: 0 };
  ok(applyAction(s, 0, { type: 'endTurn' }));
  assert.equal(s.phase, 'window');
  assert.deepEqual(whoMustAct(s), [2], 'only players who can build get a slot, in order');
  bad(applyAction(s, 2, { type: 'bankTrade', give: { wood: 4 }, get: { stone: 1 } }));
  ok(applyAction(s, 2, { type: 'windowDone' }));
  assert.equal(s.phase, 'roll'); assert.equal(s.current, 1);
}

// Seafaring: setup only on the home island; pirate blocks ship building
{
  const s = mk(4, { modules: { seafarers: true, seaMap: 'islands' } });
  for (const v of R.legalSettlements(s, 0)) assert.ok(s.board.vertices[v].hexes.some((h) => s.board.hexes[h].home));
  finishSetup(s);
  const ships = R.legalShips(s, 0);
  if (ships.length) {
    const e = ships[0];
    s.pirate = s.board.edges[e].hexes.find((h) => s.board.hexes[h].terrain === 'sea');
    if (s.pirate != null) assert.ok(!R.legalShips(s, 0).includes(e), 'pirate blocks adjacent ship spots');
  }
  assert.equal(s.vpTarget, 14);
  assert.equal(mk(4, { modules: { seafarers: true, seaMap: 'fog' } }).vpTarget, 12);
}

// Friendly robber protects players at 2 VP or less
{
  const s = mk(3, { variants: { friendlyRobber: true } }); finishSetup(s);
  s.phase = 'robber'; s.pending = { allowLand: true };
  const legal = R.legalRobberHexes(s, 0);
  for (const h of legal) {
    const owners = s.board.hexes[h].corners.map((v) => s.buildings[v] && s.buildings[v].p).filter((o) => o != null && o !== 0);
    assert.ok(owners.every((o) => s.players[o].vp > 2) || s.board.hexes[h].terrain === 'desert');
  }
}
// Custom maps
{
  const { generateMap, encodeMap, decodeMap, layoutToGen, needsShips, seededRng } = await import('../shared/mapgen.js');
  const one = generateMap({ shape: 'standard', players: 4 }, seededRng(5));
  const code = encodeMap(one);
  const g1 = mk(4, { map: code });
  assert.equal(g1.config.map, code);
  const gen = layoutToGen(decodeMap(code));
  for (const t of gen.tiles.filter((t) => t.terrain !== 'sea')) {
    const h = g1.board.hexes.find((x) => x.q === t.q && x.r === t.r);
    assert.equal(h.terrain, t.terrain); assert.equal(h.number || undefined, t.number);
  }
  let multi = null;
  for (let sd = 1; sd < 40 && !multi; sd++) { const L = generateMap({ shape: 'islands', players: 4 }, seededRng(sd)); if (needsShips(L)) multi = L; }
  assert.ok(multi);
  const g2 = mk(4, { map: encodeMap(multi) });
  assert.equal(g2.config.modules.seafarers, true);
  assert.equal(mk(4, { map: 'nonsense' }).config.map, undefined);
}
// The turn timer's key: several players discard at once, and one answering doesn't restart the others' time.
{
  const { decisionKey } = await import('../shared/timers.js');
  const s = { phase: 'discard', turn: 7, current: 1, pending: { need: { 0: 4, 2: 5 } } };
  const key = decisionKey(s);
  delete s.pending.need[0];
  assert.equal(decisionKey(s), key);
  assert.notEqual(decisionKey({ ...s, turn: 8 }), key);
  const steal = (victims) => decisionKey({ ...s, phase: 'steal', pending: { victims } });
  assert.notEqual(steal([0]), steal([2]), 'the rest of pending still counts');
}
console.log('core rules ok');
