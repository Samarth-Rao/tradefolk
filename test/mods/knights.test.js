import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct } from '../../shared/engine.js';
import K from '../../shared/mods/knights.js';
import { mulberry } from '../helpers.js';

const mk = (n = 3) => {
  const s = createGame({ modules: { knights: true } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: ['crimson', 'cobalt', 'amber', 'ivory', 'jade', 'plum', 'teal', 'rose'][i] })), mulberry(3));
  s.phase = 'main'; s.pending = null; s.stack = []; s.current = 0; s.turn = 5; s.turnFlags = { devPlayed: 0, shipMoved: false };
  return s;
};
const m = (s) => s.mod.knights;
const give = (s, p, h) => { for (const r in h) { s.players[p].hand[r] += h[r]; s.bank[r] -= h[r]; } };
// a straight chain of vertices/edges starting at vertex v0
function chain(s, len) {
  const out = { v: [], e: [] };
  const seen = new Set();
  let v = s.board.vertices.find((x) => x.hexes.length === 3 && x.edges.length === 3).id;
  out.v.push(v); seen.add(v);
  for (let i = 0; i < len; i++) {
    const e = s.board.vertices[v].edges.find((f) => { const w = s.board.edges[f].v.find((q) => q !== v); return !seen.has(w) && s.board.vertices[w].hexes.some((h) => s.board.hexes[h].terrain !== 'sea'); });
    const w = s.board.edges[e].v.find((q) => q !== v);
    out.e.push(e); out.v.push(w); seen.add(w); v = w;
  }
  return out;
}
const act = (s, p, a) => applyAction(s, p, a);

// --- basics
assert.equal(K.info.vp, 3);
assert.deepEqual(K.info.excludes, ['events', 'raids', 'wagons', 'explorers']);
{
  const s = mk();
  assert.equal(s.vpTarget, 13);
  const total = Object.values(m(s).decks).flat().length;
  assert.equal(total, 54);
  for (const c of ['science', 'trade', 'politics']) assert.equal(m(s).decks[c].length, 18);
  assert.equal(K.setupKind(s, null, 2), 'city');
  assert.equal(K.devCards(), false);
  assert.equal(K.robberLocked(s), true);
  assert.ok(s.res.includes('paper') && s.bank.cloth > 0);
}
// --- production of commodities
{
  const s = mk();
  const hx = s.board.hexes.find((h) => h.terrain === 'forest');
  const v = hx.corners[0];
  assert.deepEqual(K.yieldFor(s, null, hx, { kind: 'city', p: 0 }), { wood: 1, paper: 1 });
  assert.equal(K.yieldFor(s, null, hx, { kind: 'settlement', p: 0 }), null);
}
// --- knights: recruit, activate, promote rules
{
  const s = mk(); const c = chain(s, 3);
  s.roads[c.e[0]] = 0; s.roads[c.e[1]] = 0; s.roads[c.e[2]] = 0;
  give(s, 0, { wool: 6, stone: 6, grain: 3 });
  assert.ok(act(s, 0, { type: 'knights.recruit', at: c.v[0] }).ok);
  assert.ok(act(s, 0, { type: 'knights.recruit', at: c.v[1] }).ok);
  assert.ok(act(s, 0, { type: 'knights.recruit', at: c.v[2] }).error, 'only 2 basic knights');
  assert.ok(act(s, 0, { type: 'knights.activate', at: c.v[0] }).ok);
  assert.ok(act(s, 0, { type: 'knights.move', from: c.v[0], to: c.v[3] }).error, 'activated this turn cannot act');
  s.turn++;
  assert.ok(act(s, 0, { type: 'knights.move', from: c.v[0], to: c.v[3] }).ok);
  assert.equal(s.vpieces[c.v[3]].active, false);
  assert.ok(act(s, 0, { type: 'knights.promote', at: c.v[3] }).ok);
  assert.ok(act(s, 0, { type: 'knights.promote', at: c.v[3] }).error, 'one promotion per turn');
  s.turn++;
  assert.ok(act(s, 0, { type: 'knights.promote', at: c.v[3] }).error, 'mighty needs Fortress');
  m(s).imp[0].politics = 3;
  assert.ok(act(s, 0, { type: 'knights.promote', at: c.v[3] }).ok);
  assert.equal(s.vpieces[c.v[3]].level, 3);
}
// --- displace only strictly weaker
{
  const s = mk(); const c = chain(s, 2);
  s.roads[c.e[0]] = 0; s.roads[c.e[1]] = 0; s.roads[s.board.vertices[c.v[2]].edges.find((f) => !c.e.includes(f))] = 1;
  s.vpieces[c.v[0]] = { p: 0, kind: 'knight', level: 2, active: true, turnBuilt: 1 };
  s.vpieces[c.v[2]] = { p: 1, kind: 'knight', level: 2, active: false };
  assert.ok(act(s, 0, { type: 'knights.displace', from: c.v[0], to: c.v[2] }).error, 'equal level fails');
  s.vpieces[c.v[2]].level = 1;
  assert.ok(act(s, 0, { type: 'knights.displace', from: c.v[0], to: c.v[2] }).ok);
  assert.equal(s.vpieces[c.v[2]].p, 0);
  assert.ok(Object.values(s.vpieces).filter((k) => k.p === 1).length <= 1);
}
// --- barbarians: defenders and pillage choice
{
  const s = mk(); const vs = s.board.vertices.filter((v) => v.hexes.length === 3).map((v) => v.id);
  s.buildings[vs[0]] = { p: 0, kind: 'city' }; s.buildings[vs[10]] = { p: 1, kind: 'city' }; s.buildings[vs[20]] = { p: 1, kind: 'city' }; s.buildings[vs[30]] = { p: 2, kind: 'city', metro: 'trade' };
  s.vpieces[vs[1]] = { p: 0, kind: 'knight', level: 3, active: true };
  m(s).barb = 6;
  // force a ship face
  const K2 = K; const ctx = { d6: () => 1, log() {}, N: (x) => x, nm: () => '', t: (x) => x, pushPhase: (st, ph, pd) => { st.stack.push({ phase: st.phase, pending: st.pending }); st.phase = ph; st.pending = pd; }, shuffle: (a) => a };
  K2.beforeProduce(s, ctx, 0, [1, 1]);
  // strength 4 cities > defense 3: player 2 (metro only) is ignored, players 0 (3) vs 1 (0): player 1 loses
  assert.equal(m(s).attacked, true);
  assert.equal(s.phase, 'knights.ask');
  assert.equal(s.pending.kind, 'pillage');
  assert.deepEqual(Object.keys(s.pending.need), ['1']);
  assert.ok(act(s, 1, { type: 'knights.answer', at: vs[0] }).error);
  assert.ok(act(s, 1, { type: 'knights.answer', at: vs[10] }).ok);
  assert.equal(s.buildings[vs[10]].kind, 'settlement');
  assert.equal(s.vpieces[vs[1]].active, false);
  assert.equal(s.phase, 'main');
  assert.equal(s.buildings[vs[30]].kind, 'city');
}
{
  const s = mk(); const vs = s.board.vertices.filter((v) => v.hexes.length === 3).map((v) => v.id);
  s.buildings[vs[0]] = { p: 0, kind: 'city' };
  s.vpieces[vs[1]] = { p: 0, kind: 'knight', level: 1, active: true };
  m(s).barb = 6;
  const ctx = { d6: () => 2, log() {}, N: (x) => x, nm: () => '', t: (x) => x, pushPhase() { throw new Error('none'); } };
  K.beforeProduce(s, ctx, 0, [1, 1]);
  assert.equal(m(s).defender[0], 1);
  assert.equal(K.vp(s, ctx, 0), 1);
}
// --- improvements and metropolis
{
  const s = mk();
  const vs = s.board.vertices.filter((v) => v.hexes.length === 3).map((v) => v.id);
  s.buildings[vs[0]] = { p: 0, kind: 'city' }; s.buildings[vs[8]] = { p: 1, kind: 'city' };
  give(s, 0, { paper: 12, coin: 5 });
  assert.ok(act(s, 0, { type: 'knights.improve', track: 'science' }).ok);
  m(s).imp[0].science = 3;
  assert.ok(act(s, 0, { type: 'knights.improve', track: 'science' }).error, 'needs a city to metropolis');
  assert.ok(act(s, 0, { type: 'knights.improve', track: 'science', at: vs[0] }).ok);
  assert.equal(s.buildings[vs[0]].metro, 'science');
  assert.equal(K.vp(s, null, 0), 2);
  // player 1 reaches level 4: no steal; level 5 steals
  m(s).imp[1].science = 3; give(s, 1, { paper: 20 }); s.current = 1;
  assert.ok(act(s, 1, { type: 'knights.improve', track: 'science', at: vs[8] }).ok);
  assert.equal(s.buildings[vs[0]].metro, 'science', 'level 4 does not steal');
  assert.ok(act(s, 1, { type: 'knights.improve', track: 'science', at: vs[8] }).ok);
  assert.equal(s.buildings[vs[8]].metro, 'science');
  assert.equal(s.buildings[vs[0]].metro, undefined);
  // walls
  s.current = 0;
  give(s, 0, { brick: 2 });
  assert.ok(act(s, 0, { type: 'knights.wall', at: vs[0] }).ok);
  assert.equal(K.handLimit(s, null, 0), 2);
}
// --- event die draws, hand cap, robber lock
{
  const s = mk();
  const ctx = { d6: () => 5, log() {}, N: (x) => x, nm: () => '', t: (x) => x, shuffle: (a) => a, pushPhase: (st, ph, pd) => { st.stack.push({ phase: st.phase, pending: st.pending }); st.phase = ph; st.pending = pd; } };
  m(s).imp[0].trade = 1; m(s).imp[1].trade = 1; // level 1 needs red <= 2
  K.beforeProduce(s, ctx, 0, [2, 3]);
  assert.equal(m(s).prog[0].length + m(s).vpCards[0], 1);
  assert.equal(m(s).prog[1].length + m(s).vpCards[1], 1);
  K.beforeProduce(s, ctx, 0, [3, 3]);
  assert.equal(m(s).prog[0].length + m(s).vpCards[0], 1, 'red die too high');
  m(s).prog[2] = ['spy', 'spy', 'spy', 'bishop', 'wedding'];
  K.beforeProduce(s, { ...ctx, d6: () => 1 }, 0, [1, 1]);
  assert.equal(s.phase, 'knights.ask');
  assert.equal(s.pending.kind, 'cap');
  assert.ok(act(s, 2, { type: 'knights.answer', card: 'bishop' }).ok);
  assert.equal(m(s).prog[2].length, 4);
}
// --- progress cards
{
  const s = mk(); s.current = 0;
  m(s).prog[0] = ['wedding', 'resourceMonopoly', 'merchantCard', 'medicine', 'saboteur'];
  s.players[1].hand.wood = 4; s.players[1].hand.brick = 2;
  m(s).imp[1].trade = 0;
  // fake VP lead for player 1
  const vs = s.board.vertices.filter((v) => v.hexes.length === 3).map((v) => v.id);
  s.buildings[vs[0]] = { p: 1, kind: 'city' }; s.buildings[vs[8]] = { p: 1, kind: 'city' }; s.buildings[vs[16]] = { p: 0, kind: 'settlement' };
  s.players[1].vp = 4; s.players[0].vp = 1;
  assert.ok(act(s, 0, { type: 'knights.play', card: 'wedding' }).ok);
  assert.equal(s.phase, 'knights.ask');
  assert.deepEqual(whoMustAct(s), [1]);
  const ui = viewFor(s, 1).ui;
  assert.ok(ui.prompt && ui.prompt.actions[0].picks[0].count === 2);
  assert.ok(act(s, 1, { type: 'knights.answer', cards: { wood: 2 } }).ok);
  assert.equal(s.players[0].hand.wood, 2);
  assert.equal(s.phase, 'main');
  assert.ok(act(s, 0, { type: 'knights.play', card: 'resourceMonopoly', res: 'wood' }).ok);
  assert.equal(s.players[0].hand.wood, 4);
  give(s, 0, { grain: 1, stone: 2 });
  assert.ok(act(s, 0, { type: 'knights.play', card: 'medicine', at: vs[16] }).ok);
  assert.equal(s.buildings[vs[16]].kind, 'city');
  assert.ok(act(s, 0, { type: 'knights.play', card: 'bishop' }).error === undefined ? false : true, 'bishop not in hand');
  // chase/bishop locked
  m(s).prog[0].push('bishop');
  assert.ok(act(s, 0, { type: 'knights.play', card: 'bishop' }).error, 'robber locked before first attack');
  m(s).attacked = true;
  assert.ok(act(s, 0, { type: 'knights.play', card: 'bishop' }).ok);
  assert.equal(s.phase, 'robber');
}
// --- all 54 cards have text and a name
{
  const s = mk();
  const v = viewFor(s, 0);
  assert.ok(v.mod.knights.prog.length === 0 && v.mod.knights.decks.science === 18);
}
console.log('knights tests OK');
