import assert from 'node:assert/strict';
import { createGame, applyAction, whoMustAct, viewFor } from '../../shared/engine.js';
import { simulate, mulberry } from '../helpers.js';

const mk = (n = 3) => createGame({ modules: { caravans: true } }, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'crimson', isBot: true })), mulberry(7));
const give = (s, p, h) => { for (const r in h) { s.players[p].hand[r] += h[r]; s.bank[r] -= h[r]; } };

// board: oasis replaces the desert at the center, robber off the board
{
  const s = mk();
  assert.equal(s.config.vpTarget ?? s.vpTarget, 12);
  const c = s.board.hexes.find((h) => h.q === 0 && h.r === 0);
  assert.equal(c.terrain, 'oasis');
  assert.ok(!s.board.hexes.some((h) => h.terrain === 'desert'));
  assert.equal(s.robber, null);
  assert.equal(s.mod.caravans.arrows.length, 3);
  assert.equal(s.mod.caravans.supply, 22);
  assert.equal(mk(5).board.hexes.filter((h) => h.terrain === 'oasis').length, 2);
}

// a build after setup earns a camel, placed after the turn by a vote
{
  const s = mk();
  s.phase = 'main'; s.current = 0; s.turn = 5; s.pending = null;
  const m = s.mod.caravans;
  m.owed.push(0);
  give(s, 1, { wool: 2, grain: 1 });
  assert.deepEqual(applyAction(s, 0, { type: 'endTurn' }), { ok: true });
  assert.equal(s.phase, 'caravans.vote');
  const opts = s.pending.opts;
  assert.equal(opts.length, 3);                       // only the 3 oasis arrows at first
  assert.deepEqual(whoMustAct(s).sort(), [0, 1]);     // player 2 has no wool/grain and is not asked
  assert.ok(viewFor(s, 1).ui.prompt);
  assert.ok(applyAction(s, 1, { type: 'caravans.bid', e: opts[1], wool: 3, grain: 0 }).error);
  assert.deepEqual(applyAction(s, 1, { type: 'caravans.bid', e: opts[1], wool: 2, grain: 1 }), { ok: true });
  const bank = s.bank.wool;
  assert.deepEqual(applyAction(s, 0, { type: 'caravans.bid', e: opts[0], wool: 0, grain: 0 }), { ok: true });
  assert.equal(m.camels.length, 1);
  assert.equal(m.camels[0].e, opts[1]);               // 3 of 3 votes: majority wins
  assert.equal(s.bank.wool, bank + 2);                // bids are discarded
  assert.equal(s.current, 1);                         // turn passed on
  assert.equal(m.supply, 21);
}

// ties go to the active player; second camel extends from the front of the first; no branching onto occupied paths
{
  const s = mk();
  s.phase = 'main'; s.current = 0; s.turn = 5; s.pending = null;
  const m = s.mod.caravans;
  m.owed.push(0, 0);
  give(s, 1, { wool: 1 }); give(s, 2, { grain: 1 });
  applyAction(s, 0, { type: 'endTurn' });
  const o = s.pending.opts;
  applyAction(s, 0, { type: 'caravans.bid', e: o[0], wool: 0, grain: 0 });
  applyAction(s, 1, { type: 'caravans.bid', e: o[1], wool: 1, grain: 0 });
  applyAction(s, 2, { type: 'caravans.bid', e: o[2], wool: 0, grain: 1 });
  assert.equal(m.camels[0].e, o[0]);                  // 1 vs 1: active player decides
  assert.equal(s.phase, 'caravans.vote');             // second camel owed
  const front = m.camels[0].front;
  for (const e of s.pending.opts) {
    if (m.arrows.some((a) => a.e === e)) continue;
    assert.ok(s.board.edges[e].v.includes(front));
  }
  assert.ok(!s.pending.opts.includes(m.camels[0].e));
}

// longest road: roads on camel paths count double; +1 VP for a building between two camels
{
  const s = mk();
  const m = s.mod.caravans, B = s.board;
  const a = m.arrows[0];
  s.phase = 'main'; s.current = 0; s.turn = 5; s.pending = null;
  const e1 = a.e, v1 = B.edges[e1].v.find((v) => v !== a.from);
  const e2 = B.vertices[v1].edges.find((e) => e !== e1 && B.edges[e].hexes.some((h) => B.hexes[h].terrain !== 'sea'));
  m.camels.push({ e: e1, c: 0, from: a.from, front: v1 }, { e: e2, c: 0, from: v1, front: B.edges[e2].v.find((v) => v !== v1) });
  m.camelAt[e1] = 0; m.camelAt[e2] = 1; m.caravans.push({ last: 1 }); m.junctions[v1] = true;
  s.roads[e1] = 0; s.roads[e2] = 0;
  s.buildings[v1] = { p: 0, kind: 'settlement' };
  applyAction(s, 0, { type: 'endTurn' });
  const pl = s.players[0];
  assert.equal(pl.roadLen, 4);                        // 2 roads, both on camels
  assert.equal(pl.vp, 1 + 1);                         // settlement + between camels
}

// simulations
const r = simulate({ modules: { caravans: true } }, 4, 2, { seed: 3 });
assert.equal(r.winners.filter((w) => w == null).length, 0);
assert.ok(r.states.some((s) => s.mod.caravans.camels.length > 0));
console.log('caravans tests ok');
