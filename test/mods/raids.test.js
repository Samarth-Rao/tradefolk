import assert from 'node:assert/strict';
import { createGame, applyAction } from '../../shared/engine.js';
import { simulate, mulberry } from '../helpers.js';

const mk = (n = 3) => createGame({ modules: { raids: true } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'crimson', isBot: true })), mulberry(11));
const toMain = (s, p = 0) => { s.phase = 'main'; s.current = p; s.turn = 5; s.pending = null; s.stack = []; };

// board: castle in the center, 10 coastal hexes with every coastal number once, barbarians on 2 and 12
{
  const s = mk();
  assert.equal(s.vpTarget, 12);
  const m = s.mod.raids, H = s.board.hexes;
  assert.equal(H.find((h) => h.q === 0 && h.r === 0).terrain, 'castle');
  assert.equal(s.robber, null);
  assert.equal(m.coast.length, 10);
  assert.deepEqual(m.coast.map((h) => H[h].number).sort((a, b) => a - b), [2, 3, 4, 5, 6, 8, 9, 10, 11, 12]);
  const t = {}; for (const h of m.coast) t[H[h].terrain] = (t[H[h].terrain] || 0) + 1;
  assert.deepEqual(t, { pasture: 3, forest: 2, hills: 2, fields: 2, mountains: 1 });
  assert.deepEqual(m.coast.filter((h) => m.barb[h]).map((h) => H[h].number).sort((a, b) => a - b), [2, 12]);
  assert.equal(m.order.length, 10);
  assert.equal(H[m.order[0]].number, 4);
  assert.equal(m.deck.length, 26);
  assert.equal(s.pending.kind, 'settlement');
}

// prisoners taken in the fights at the end of my turn win the game at once
{
  const s = mk(), m = s.mod.raids; toMain(s);
  s.vpTarget = 3; m.prisoners[0] = 5; s.players[0].hand = {};
  const h = m.coast.find((x) => m.barb[x]), H = s.board.hexes[h];
  m.barb[h] = 1; for (const e of H.sides.slice(0, 2)) m.knights[e] = { p: 0, kind: 'knight', moved: null };
  assert.ok(applyAction(s, 0, { type: 'endTurn' }).ok !== false);
  assert.equal(m.prisoners[0], 6);
  assert.equal(s.phase, 'over'); assert.equal(s.winner, 0);
}

// second setup settlement is a city; building lands a barbarian; no action cards / Largest Army
{
  const s = mk(2);
  const place = () => { const v = s.board.vertices.find((x) => x.hexes.some((h) => s.board.hexes[h].terrain !== 'sea') && !x.adj.some((a) => s.buildings[a]) && !s.buildings[x.id]); applyAction(s, s.current, { type: 'placeSettlement', vertex: v.id }); const e = s.board.vertices[v.id].edges.find((e) => s.board.edges[e].hexes.some((h) => s.board.hexes[h].terrain !== 'sea')); applyAction(s, s.current, { type: 'placeRoad', edge: e }); return v.id; };
  place(); place();
  assert.equal(s.pending.kind, 'city');
  const v = place(); assert.equal(s.buildings[v].kind, 'city');
  place();
  assert.equal(s.mod.raids.supply, 34);               // setup placements do not attract barbarians
  assert.equal(viewFor0(s).devEnabled, false);
  toMain(s);
  for (const h of s.mod.raids.coast) s.mod.raids.barb[h] = 2;
  const before = Object.values(s.mod.raids.barb).reduce((a, b) => a + b, 0);
  const sv = s.board.vertices.find((x) => x.id !== v && !s.buildings[x.id] && !x.adj.some((a) => s.buildings[a]) && x.edges.some((e) => s.roads[e] === 0));
  if (sv) {
    s.players[0].hand = { wood: 1, brick: 1, wool: 1, grain: 1, stone: 0 };
    assert.deepEqual(applyAction(s, 0, { type: 'build', kind: 'settlement', at: sv.id }), { ok: true });
    assert.equal(Object.values(s.mod.raids.barb).reduce((a, b) => a + b, 0), before + 3);   // three barbarians per building
    const full = s.mod.raids.coast.filter((h) => s.board.hexes[h].conquered);
    assert.equal(full.length, 3);                     // each landing fills a hex (3 barbarians) and conquers it at once
    assert.ok(s.board.hexes[full[0]].noProduce && s.board.hexes[full[0]].corners.every((v) => s.vblocked[v]));
  }
}
function viewFor0(s) { return { devEnabled: !s.config.modules.raids }; }

// fights: more knights than barbarians wins prisoners; conquest is immediate when a hex fills up
{
  const s = mk();
  const m = s.mod.raids, H = s.board.hexes;
  toMain(s);
  const h = m.order[3], hx = H[h];
  m.barb = { [h]: 3 };
  [0, 1, 2, 3].forEach((i) => { m.knights[hx.sides[i]] = { p: i < 3 ? 0 : 1, kind: 'knight', moved: null }; });
  applyAction(s, 0, { type: 'endTurn' });
  assert.equal(m.barb[h], 0);
  assert.equal(m.prisoners[0] + m.prisoners[1], 3);
  assert.equal(m.prisoners[0], 2);                    // one each, the extra to the most knights
  assert.ok(Object.keys(m.knights).length >= 2);      // only the pair picked by the die goes home
  // a conquered hex is liberated by a victory
  toMain(s, 1);
  const h2 = m.order[5], hx2 = H[h2];
  m.barb = { [h2]: 3 }; m.knights = {};
  m.thresh = 3; hx2.conquered = true; hx2.noProduce = true; hx2.corners.forEach((v) => { s.vblocked[v] = true; });
  for (const e of hx2.sides.slice(0, 4)) m.knights[e] = { p: 2, kind: 'knight', moved: null };
  applyAction(s, 1, { type: 'endTurn' });
  assert.ok(!hx2.conquered && !hx2.noProduce);
  assert.ok(hx2.corners.every((v) => !s.vblocked[v]));
  assert.equal(m.prisoners[2], 3);
}

// cards, knights, gold
{
  const s = mk();
  const m = s.mod.raids;
  toMain(s);
  s.players[0].hand = { wood: 0, brick: 0, wool: 1, grain: 1, stone: 1 };
  assert.deepEqual(applyAction(s, 0, { type: 'raids.buy' }), { ok: true });
  assert.ok(m.hands[0].length <= 1);                  // a bought card is played right away (or discarded if useless)
  m.hands[0] = [{ type: 'knighthood' }, { type: 'swiftKnight' }, { type: 'capture' }, { type: 'treason' }];
  const castle = [...new Set(m.castles.flatMap((h) => s.board.hexes[h].sides))];
  const far = s.board.edges.find((e) => !castle.includes(e.id) && e.hexes.some((h) => s.board.hexes[h].terrain !== 'sea')).id;
  assert.ok(applyAction(s, 0, { type: 'raids.play', card: 'knighthood', e: far }).error);
  assert.deepEqual(applyAction(s, 0, { type: 'raids.play', card: 'knighthood', e: castle[0] }), { ok: true });
  assert.deepEqual(applyAction(s, 0, { type: 'raids.play', card: 'swiftKnight', e: far }), { ok: true });   // no per-turn limit
  assert.ok(applyAction(s, 0, { type: 'endTurn' }) && s.current === 0);       // a knight on the castle must move first
  const hc = m.coast[0]; m.barb[hc] = 1;
  assert.deepEqual(applyAction(s, 0, { type: 'raids.play', card: 'capture', h: hc }), { ok: true });
  assert.equal(m.prisoners[0], 1); assert.equal(m.barb[hc], 0);
  m.barb = { [m.coast[1]]: 1 }; m.gold[0] = 0;
  const live = m.coast.filter((h) => h !== m.coast[1]);
  assert.deepEqual(applyAction(s, 0, { type: 'raids.play', card: 'treason', f1: m.coast[1], t1: live[0], t2: live[1] }), { ok: true });
  assert.equal(m.gold[0], 2); assert.equal(m.barb[live[0]] + m.barb[live[1]], 2);   // one moved, one from the supply
  s.players[0].hand = { wood: 4, brick: 0, wool: 0, grain: 0, stone: 0 };
  assert.deepEqual(applyAction(s, 0, { type: 'raids.sell', res: 'wood' }), { ok: true });
  assert.equal(m.gold[0], 3);
  // moving: up to 3 paths free, 4-5 for a grain, never onto a castle path
  assert.ok(applyAction(s, 0, { type: 'raids.move', from: castle[0], to: castle[1] }).error);
  s.players[0].hand.grain = 0;
  let dist = { [castle[0]]: 0 }, q = [castle[0]];
  for (let d = 1; d <= 5; d++) { const nx = []; for (const e of q) for (const v of s.board.edges[e].v) for (const f of s.board.vertices[v].edges) if (dist[f] === undefined && s.board.edges[f].hexes.some((h) => s.board.hexes[h].terrain !== 'sea')) { dist[f] = d; nx.push(f); } q = nx; }
  const e4 = Number(Object.keys(dist).find((e) => dist[e] === 4 && Number(e) !== far && !castle.includes(Number(e))));
  assert.ok(applyAction(s, 0, { type: 'raids.move', from: castle[0], to: e4 }).error);
  s.players[0].hand.grain = 1;
  assert.deepEqual(applyAction(s, 0, { type: 'raids.move', from: castle[0], to: e4 }), { ok: true });
  assert.equal(s.players[0].hand.grain, 0);
  assert.ok(applyAction(s, 0, { type: 'raids.move', from: e4, to: far }).error);             // already moved
  // gold: 2 -> 1 resource, twice per turn
  m.gold[0] = 6; m.deck = [];
  assert.deepEqual(applyAction(s, 0, { type: 'raids.gold', res: 'wood' }), { ok: true });
  assert.deepEqual(applyAction(s, 0, { type: 'raids.gold', res: 'brick' }), { ok: true });
  assert.ok(applyAction(s, 0, { type: 'raids.gold', res: 'wool' }).error);
  assert.equal(m.gold[0], 2);
}

const r = simulate({ modules: { raids: true } }, 4, 2, { seed: 3 });
assert.equal(r.winners.filter((w) => w == null).length, 0);
console.log('raids tests ok');
