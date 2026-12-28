// Regression tests for bugs found by an audit of the engine and the modules.
import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, fallbackAction } from '../shared/engine.js';
import { encodeMap } from '../shared/mapgen.js';
import { hexesInRadius } from '../shared/hex.js';
import { viewFor } from '../shared/engine.js';
import { MODS } from '../shared/mods/index.js';
import { botAction } from '../shared/bot.js';
import * as R from '../shared/rules.js';
import { mulberry } from './helpers.js';

process.on('exit', (code) => { if (!code) console.log('fixes tests OK'); });
const players = (n) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i }));
const game = (modules = {}, n = 3, extra = {}) => createGame({ modules, ...extra }, players(n), mulberry(3));
// Setup skipped: player 0's Action phase.
const main = (modules, n) => { const s = game(modules, n); Object.assign(s, { phase: 'main', pending: null, stack: [], current: 0, turn: 5 }); return s; };
const give = (s, p, cards) => { for (const r in cards) { s.players[p].hand[r] += cards[r]; s.bank[r] -= cards[r]; } };
const ok = (s, p, a) => { const r = applyAction(s, p, a); assert.ok(r.ok, `${a.type}: ${r.error}`); };
const no = (s, p, a) => assert.ok(applyAction(s, p, a).error, a.type + ' should be refused');

// A custom map of one island can be set up with Seafaring.
const TERR = ['forest', 'hills', 'pasture', 'fields', 'mountains'];
const smallMap = (radius) => encodeMap({ v: 1, players: 4, harbors: [],
  tiles: hexesInRadius(radius).map(([q, r], i) => ({ q, r, t: TERR[i % 5], n: [2, 3, 4, 5, 6, 8, 9, 10, 11, 12][i % 10] })) });
const playSetup = (s) => { for (let k = 0; s.phase === 'setup' && k < 99; k++) { const p = whoMustAct(s)[0]; ok(s, p, fallbackAction(s, p)); } };
{
  const s = game({ seafarers: true }, 3, { map: smallMap(2) });
  playSetup(s);
  assert.equal(s.phase, 'roll');
  assert.equal(Object.keys(s.buildings).length, 6);
}

// Maps too small for the table are refused with a reason, and a setup turn with no room is skipped.
{
  assert.throws(() => game({}, 8, { map: smallMap(1) }), /too small/);
  assert.throws(() => game({ raids: true }, 2, { map: smallMap(1) }), /coast/);
  const s = game({}, 3, { map: smallMap(2) });
  const p = s.current;
  ok(s, p, fallbackAction(s, p));
  for (const v of s.board.vertices) s.vblocked[v.id] = true;
  ok(s, p, fallbackAction(s, p));
  assert.equal(s.phase, 'roll');
}

// An idle player with a knight still in the castle: the default moves end the turn.
{
  const s = main({ raids: true }, 3);
  const e = s.board.hexes[s.mod.raids.castles[0]].sides[0];
  s.mod.raids.knights[e] = { p: 0, kind: 'knight', moved: null };
  for (let i = 0; i < 4 && s.turn === 5 && s.current === 0; i++) ok(s, 0, fallbackAction(s, 0));
  assert.ok(s.turn > 5 || s.current !== 0, 'turn ended');
}

{
  const s = main({ fishing: true }, 3);
  s.mod.fishing.held[0] = [3, 3, 3];
  for (const act of ['constructor', 'toString', ['robber']]) no(s, 0, { type: 'fishing.use', act });
  assert.equal(s.players[0].dev.length, 0);
  assert.equal(s.mod.fishing.held[0].length, 3);
}

const moving = (s) => {
  s.stack = [{ phase: 'main', pending: null }]; s.phase = 'explorers.move'; s.pending = {};
  s.mod.explorers.move = { p: s.current, pts: {}, cur: null, moved: {}, chased: {}, paid: {}, extra: {} };
};
{
  const s = main({ explorers: true, exScenario: 'lairs' }, 3);
  moving(s);
  s.vpTarget = 2; // the capture is worth 2: a step on the track and the mission card
  s.mod.explorers.lairs[s.board.hexes.find((h) => h.terrain === 'fog').id] = { crews: [0, 0, 0], captured: false };
  ok(s, 0, { type: 'explorers.endMove' });
  assert.equal(s.winner, 0);
  assert.equal(s.phase, 'over');
}

{
  const s = main({ explorers: true }, 3), B = s.board, m = s.mod.explorers;
  const fog = (v) => B.vertices[v].hexes.some((h) => B.hexes[h].terrain === 'fog');
  const x = B.edges.find((y) => y.hexes.some((h) => B.hexes[h].terrain === 'sea') && fog(y.v[0]) !== fog(y.v[1]));
  const e = x.id, dry = x.v.find((v) => !fog(v)), far = x.v.find(fog);
  m.ships.push({ id: 1, p: 0, e, bow: dry, cargo: [] });
  moving(s);
  give(s, 0, { wool: 2 });
  ok(s, 0, { type: 'explorers.move', ship: 1, to: e, bow: far });
  no(s, 0, { type: 'explorers.extra', ship: 1 });
  // Another ship has started to move: the first one is finished.
  delete m.move.ended; m.move.moved[1] = true; m.move.cur = 2;
  no(s, 0, { type: 'explorers.extra', ship: 1 });
}

{
  const s = main({ explorers: true }, 5), m = s.mod.explorers;
  m.gold.fill(8);
  m.villages = { 0: { sacks: 1, crews: [0, 3], adv: 'fastGold' } };
  give(s, 0, { wood: 1 }); give(s, 3, { wood: 1 });
  const turns = (p) => {
    ok(s, p, { type: 'explorers.buy', res: 'brick' }); ok(s, p, { type: 'explorers.buy', res: 'brick' });
    no(s, p, { type: 'explorers.buy', res: 'brick' });
    ok(s, p, { type: 'explorers.sell', res: 'wood', one: true });
  };
  turns(0);
  s.current = 3; s.pairedFrom = 0; // the paired player, same turn number
  turns(3);
}

// The barbarians pillage before the dice pay out.
{
  const s = main({ knights: true }, 3), B = s.board;
  const h = B.hexes.find((x) => x.number === 6 && x.id !== s.robber);
  s.buildings[h.corners[0]] = { p: 1, kind: 'settlement' };
  const far = B.vertices.filter((v) => !v.hexes.includes(h.id));
  s.buildings[far[0].id] = { p: 0, kind: 'city' }; s.buildings[far[far.length - 1].id] = { p: 0, kind: 'city' };
  s.mod.knights.barb = 6; s.mod.knights.forced = [3, 3]; s.phase = 'roll';
  const held = () => Object.values(s.players[1].hand).reduce((a, b) => a + b, 0);
  const random = Math.random;
  Math.random = () => 0; // the event die shows a ship
  try { ok(s, 0, { type: 'roll' }); } finally { Math.random = random; }
  assert.equal(s.phase, 'knights.ask');
  assert.equal(held(), 0, 'nothing is produced before the choice');
  ok(s, 0, fallbackAction(s, 0));
  assert.equal(s.phase, 'main');
  assert.ok(held() >= 1);
  assert.equal(s.due, undefined);
}

{
  const s = main({ events: true, raids: true }, 3), m = s.mod.raids, H = s.board.hexes;
  const h = m.coast[0], e = H[h].sides[0], v = s.board.edges[e].v[0];
  H[h].conquered = true; m.barb[h] = 3; s.vblocked[v] = true;
  s.roads[e] = 0;
  s.stack = [{ phase: 'main', pending: null }]; s.phase = 'events.choose'; s.pending = { ev: 'earthquake', need: { 0: { kind: 'quake' } } };
  ok(s, 0, { type: 'events.resolve', edge: e });
  m.hands[0] = [{ type: 'capture' }];
  ok(s, 0, { type: 'raids.play', card: 'capture', h }); // the hex is free again
  assert.ok(!H[h].conquered && s.vblocked[v], 'the damaged road still blocks');
  H[h].conquered = true;
  give(s, 0, { wood: 1, brick: 1 });
  ok(s, 0, { type: 'events.repair', edge: e });
  assert.ok(s.vblocked[v], 'the conquered hex still blocks');
}

{
  const s = main({ knights: true, rivers: true }, 3), e = s.mod.rivers.sites[0];
  s.roads[e] = 0; s.mod.rivers.bridges[e] = 0;
  s.mod.knights.prog[0] = ['diplomat'];
  ok(s, 0, { type: 'knights.play', card: 'diplomat', edge: e });
  assert.equal(s.mod.rivers.bridges[e], undefined);
}

{
  const s = main({ knights: true, seafarers: true }, 3);
  const h = s.board.hexes.find((x) => x.terrain !== 'sea' && x.terrain !== 'fog' && x.id !== s.robber);
  for (const x of s.board.hexes) if (x.number === 6) x.number = 5; // the gold field alone pays
  h.terrain = 'gold'; h.number = 6;
  s.buildings[h.corners[0]] = { p: 0, kind: 'settlement' };
  s.mod.knights.imp[0].science = 3; s.mod.knights.forced = [3, 3]; s.phase = 'roll';
  const random = Math.random;
  Math.random = () => 0.99; // no ship on the event die
  try { ok(s, 0, { type: 'roll' }); } finally { Math.random = random; }
  assert.equal(s.phase, 'gold');
  assert.equal(s.pending.need[0], 1);
}

{
  const s = main({}, 3);
  s.buildings[0] = { p: 0, kind: 'settlement' };
  give(s, 0, { wood: 1, brick: 1 });
  no(s, 0, { type: 'build', kind: ['road'], at: s.board.vertices[0].edges[0] });
  assert.equal(s.players[0].hand.wood, 1);
}

{
  const s = main({}, 3), real = console.error, seen = [];
  s.phase = 'discard'; s.pending = null; // a broken state: the engine throws
  console.error = (...x) => seen.push(x);
  try { no(s, 0, { type: 'discard', cards: {} }); } finally { console.error = real; }
  assert.equal(seen.length, 1);
}

{
  const s = main({ seafarers: true, events: true }, 3), B = s.board;
  s.current = 0;
  const open = (e) => B.edges[e].hexes.some((h) => B.hexes[h].terrain === 'sea');
  // One free settlement spot, far from the ship.
  const dists = (from) => { const d = new Map([[from, 0]]); for (const a of d.keys()) for (const w of B.vertices[a].adj) if (!d.has(w)) d.set(w, d.get(a) + 1); return d; };
  const land = B.vertices.filter((v) => v.hexes.some((h) => B.hexes[h].terrain !== 'sea'));
  let found = null;
  for (const t of land) {
    const d = dists(t.id);
    for (const e of B.edges) {
      const [x, y] = e.v;
      if (!open(e.id) || !(d.get(y) < d.get(x)) || d.get(y) < 4) continue;
      const own = B.vertices[x].edges.find((f) => f !== e.id && open(f));
      if (own !== undefined) { found = { t: t.id, e: e.id, own }; break; }
    }
    if (found) break;
  }
  s.ships[found.own] = { p: 0, turn: 1 };
  for (const v of B.vertices) if (v.id !== found.t) s.vblocked[v.id] = true;
  for (const h of B.hexes) if (h.terrain === 'fog') h.terrain = 'sea';
  let pick = null;
  const real = MODS.events.bot;
  MODS.events.bot = (v, p, h) => { pick = h.bestEdge(v, p, [], [found.e]); return { type: 'endTurn' }; };
  try { botAction(viewFor(s, 0), 0, 'normal'); } finally { MODS.events.bot = real; }
  assert.equal(pick.e, found.e);
  assert.ok(pick.score > 0, 'the ship edge leads towards the spot');
}

const vertexOf = (s) => s.board.vertices.find((v) => v.hexes.every((h) => s.board.hexes[h].terrain !== 'sea')).id;
{
  const s = main({ knights: true }, 3), v = vertexOf(s);
  s.vpieces[v] = { p: 0, kind: 'knight', level: 1, active: false, turnBuilt: 1 };
  s.mod.knights.prog[0] = ['smith']; s.mod.knights.imp[0].politics = 3;
  no(s, 0, { type: 'knights.play', card: 'smith', a: v, b: String(v) });
  assert.equal(s.vpieces[v].level, 1);
}

{
  const s = main({ knights: true }, 3);
  s.buildings[vertexOf(s)] = { p: 1, kind: 'city' };
  s.mod.knights.prog[1] = ['crane']; s.mod.knights.imp[1].science = 1;
  give(s, 1, { paper: 3 });
  s.phase = 'window'; s.pending = { order: [1], idx: 0 };
  assert.ok(!viewFor(s, 1).ui.actions.some((d) => d.action.crane), 'no button for it');
  no(s, 1, { type: 'knights.improve', track: 'science', crane: true });
  ok(s, 1, { type: 'knights.improve', track: 'science' });
}

{
  const s = main({ knights: true, caravans: true }, 3), v = vertexOf(s);
  s.buildings[v] = { p: 0, kind: 'settlement' };
  s.mod.knights.prog[0] = ['medicine'];
  give(s, 0, { grain: 1, stone: 2 });
  ok(s, 0, { type: 'knights.play', card: 'medicine', at: v });
  assert.deepEqual(s.mod.caravans.owed, [0]);
}

{
  const s = main({ fishing: true }, 3), lake = s.board.hexes.find((h) => h.terrain === 'lake');
  s.buildings[lake.corners[0]] = { p: 0, kind: 'settlement' };
  s.buildings[lake.corners[3]] = { p: 1, kind: 'settlement' };
  s.mod.fishing.held[0] = Array(7).fill(1); s.mod.fishing.held[1] = Array(7).fill(1);
  s.mod.fishing.bag = Array(20).fill(2);
  s.phase = 'roll';
  const random = Math.random;
  Math.random = () => 0; // a roll of 2: the lake pays
  try { ok(s, 0, { type: 'roll' }); } finally { Math.random = random; }
  assert.equal(s.log.filter((l) => l.text.includes(' swaps a ')).length, 2);
}

{
  const s = main({ rivers: true, events: true }, 3), e = s.mod.rivers.sites[0];
  s.buildings[s.board.edges[e].v[0]] = { p: 0, kind: 'settlement' };
  s.noRoads[0] = true;
  give(s, 0, { brick: 2, wood: 1 });
  no(s, 0, { type: 'rivers.bridge', edge: e });
  delete s.noRoads[0];
  ok(s, 0, { type: 'rivers.bridge', edge: e });
}

{
  const s = main({ raids: true }, 3), m = s.mod.raids, H = s.board.hexes;
  const [a, b, c] = m.coast;
  for (const h of m.coast) if (![a, b, c].includes(h)) { H[h].conquered = true; m.barb[h] = 3; }
  m.barb[a] = 1; m.barb[b] = 1; m.barb[c] = 0;
  m.hands[0] = [{ type: 'treason' }];
  const total = () => m.supply + m.coast.reduce((t, h) => t + (m.barb[h] || 0), 0);
  const before = total();
  ok(s, 0, { type: 'raids.play', card: 'treason', f1: a, f2: b, t1: c });
  assert.equal(total(), before);
}

// A side branch off a line between two of your buildings may move; the line itself may not.
{
  const s = main({ seafarers: true }, 3), B = s.board;
  const sea = (e) => B.edges[e].hexes.some((h) => B.hexes[h].terrain === 'sea') && !B.edges[e].hexes.includes(s.pirate);
  const far = (e, v) => B.edges[e].v.find((w) => w !== v);
  const mid = B.vertices.find((v) => v.edges.length === 3 && v.edges.every(sea)).id;
  const [a, b, branch] = B.vertices[mid].edges;
  s.buildings[far(a, mid)] = { p: 0, kind: 'settlement' };
  s.buildings[far(b, mid)] = { p: 0, kind: 'settlement' };
  for (const e of [a, b, branch]) s.ships[e] = { p: 0, turn: 1 };
  const movable = () => R.movableShips(s, 0);
  assert.deepEqual(movable(), [branch]);
  s.buildings[mid] = { p: 1, kind: 'settlement' }; // an opponent cuts the line
  assert.deepEqual(movable(), [branch]);
}

{
  const s = main({ explorers: true, exScenario: 'lairs' }, 3), m = s.mod.explorers;
  moving(s);
  const lair = m.lairs[s.board.hexes.find((h) => h.terrain === 'fog').id] = { crews: [0, 0, 0], captured: false };
  ok(s, 0, { type: 'explorers.endMove' });
  assert.deepEqual(lair.crews, [0, 0]);
  assert.equal(m.store[0].crew, 0);
}
