import assert from 'node:assert/strict';
import { MAP_OPTIONS, generateMap, validateLayout, encodeMap, decodeMap, islandsOf, mapStats } from '../shared/mapgen.js';
import { hexKey, hexDist, hexCenter, neighbors } from '../shared/hex.js';

const SHAPES = ['classic', 'continent', 'islands', 'archipelago', 'twin', 'ring'];
const is68 = (x) => x === 6 || x === 8;
const land = (L) => L.tiles.filter((t) => t.t !== 'sea');
let count = 0;

function numberRules(L, tag, no68, noSame) {
  const T = new Map(L.tiles.map((t) => [hexKey(t.q, t.r), t]));
  for (const t of L.tiles) if (t.n) for (const [a, b] of neighbors(t.q, t.r)) {
    const u = T.get(hexKey(a, b)); if (!u || !u.n) continue;
    if (no68) assert(!(is68(t.n) && is68(u.n)), `${tag}: 6/8 touch`);
    if (noSame) assert.notEqual(t.n, u.n, `${tag}: same numbers touch`);
  }
}

for (const shape of SHAPES) for (let players = 2; players <= 8; players++) for (let seed = 1; seed <= 3; seed++) {
  const tag = `${shape} p=${players} seed=${seed}`;
  const t0 = process.cpuUsage(); // processor time: a busy computer is not a slow map
  const L = generateMap({ shape, players, seed });
  assert(process.cpuUsage(t0).user < 200e3, `${tag}: too slow`);
  const V = validateLayout(L);
  assert(V, `${tag}: invalid`);
  assert.equal(V.tiles.length, L.tiles.length, tag);
  assert.deepEqual(L.warnings, [], `${tag}: warnings`);
  assert.equal(L.opts.seed, seed, tag);
  const code = encodeMap(L), back = decodeMap(code);
  assert.deepEqual(back, V, `${tag}: codec`);
  assert.deepEqual(generateMap({ shape, players, seed }), L, `${tag}: determinism`);
  assert.notDeepEqual(generateMap({ shape, players, seed: seed + 100 }).tiles, L.tiles, `${tag}: seed varies`);
  numberRules(L, tag, true, true);
  assert.equal(L.harbors.length, ['classic', 'continent'].includes(shape) ? (land(L).length <= 24 ? 9 : land(L).length <= 34 ? 11 : 13) : players + 3, `${tag}: harbor count`);
  const corners = new Set();
  for (const h of L.harbors) for (const k of [h.side, (h.side + 1) % 6]) { const c = (2 * h.q + h.r + [0, 1, 1, 0, -1, -1][k]) + ',' + (3 * h.r + [-2, -1, 1, 2, 1, -1][k]); assert(!corners.has(c), `${tag}: harbors share a corner`); corners.add(c); }
  const isl = islandsOf(L);
  const want = { classic: 1, continent: 1, ring: 1, twin: 2, archipelago: players, islands: 1 + (players <= 4 ? 3 : players <= 6 ? 4 : 5) }[shape];
  if (shape === 'archipelago' && land(L).length / players < 3) assert(isl.length <= players, tag); else assert.equal(isl.length, want, `${tag}: islands`);
  for (let a = 0; a < isl.length; a++) {
    let near = 1e9;
    for (let b = 0; b < isl.length; b++) if (a !== b) {
      let m = 1e9; for (const x of isl[a]) for (const y of isl[b]) m = Math.min(m, hexDist(x, y));
      assert(m >= 2, `${tag}: islands too close`); near = Math.min(near, m);
    }
    if (isl.length > 1) assert.equal(near, 2, `${tag}: channel`);
  }
  if (['islands', 'archipelago', 'twin', 'ring'].includes(shape)) {
    assert(L.tiles.some((t) => t.t === 'sea'), tag);
    assert(land(L).some((t) => t.home), tag);
    if (shape === 'islands') assert(land(L).some((t) => !t.home), tag);
  }
  assert(mapStats(L), tag);
  count++;
}

// official counts
for (const [p, n] of [[4, 19], [6, 30], [8, 37]]) {
  const L = generateMap({ shape: 'classic', players: p, seed: 5 });
  assert.equal(land(L).length, n);
  assert.equal(L.tiles.filter((t) => t.t === 'sea').length, 0);
}
assert.deepEqual(generateMap({ players: 4, seed: 9 }).tiles.reduce((a, t) => (a[t.t] = (a[t.t] || 0) + 1, a), {}), { forest: 4, hills: 3, pasture: 4, fields: 4, mountains: 3, desert: 1 });
// size, custom, kit
assert.equal(land(generateMap({ players: 4, size: 'large', seed: 1 })).length, 30);
assert.equal(land(generateMap({ shape: 'continent', players: 4, size: 'small', seed: 1 })).length, 15);
{
  const L = generateMap({ resources: 'custom', counts: { forest: 3, hills: 3, pasture: 3, fields: 3, mountains: 3, desert: 1, gold: 2 }, shape: 'continent', seed: 2 });
  assert.equal(land(L).length, 18); assert.equal(land(L).filter((t) => t.t === 'gold').length, 2);
}
for (const kit of ['base', 'base56', 'seafarers', 'seafarers56']) for (const shape of SHAPES) for (let p = 2; p <= 8; p += 2) {
  const L = generateMap({ kit, shape, players: p, seed: 3 }), cap = { base: 19, base56: 30, seafarers: 30, seafarers56: 50 }[kit];
  assert(validateLayout(L), kit);
  assert(land(L).length <= cap, `${kit} ${shape} p${p} cap`);
  assert(land(L).filter((t) => t.n).length <= { base: 18, base56: 28, seafarers: 28, seafarers56: 38 }[kit]);
  assert(L.harbors.length <= { base: 9, base56: 11, seafarers: 19, seafarers56: 24 }[kit]);
  if (kit === 'base' && shape === 'classic') assert.equal(L.warnings.length, p <= 4 ? 0 : 1, 'base box cap');
  if (kit === 'base' && shape === 'ring') assert(L.warnings.length > 0, 'sea warning');
}
// desert areas
for (const desert of ['center', 'coast', 'north', 'south', 'east', 'west']) for (const shape of ['classic', 'continent', 'islands']) for (let seed = 1; seed <= 4; seed++) {
  const L = generateMap({ shape, players: 4, desert, seed }), ls = land(L), n = ls.length, ds = ls.filter((t) => t.t === 'desert');
  assert(ds.length >= 1);
  const C = ls.map((t) => hexCenter(t.q, t.r)), cx = C.reduce((a, c) => a + c.x, 0) / n, cy = C.reduce((a, c) => a + c.y, 0) / n;
  const key = { north: 'y', south: 'y', east: 'x', west: 'x' }[desert], dir = { north: 1, south: -1, west: 1, east: -1 }[desert], k = Math.ceil(n / 3);
  const cut = C.map((c) => c[key] * dir).sort((a, b) => a - b)[k - 1];
  const T = new Set(ls.map((t) => hexKey(t.q, t.r)));
  for (const d of ds) {
    const c = hexCenter(d.q, d.r), tag = `${desert} ${shape} ${seed}`;
    if (key) assert(c[key] * dir <= cut + 1e-9, tag);
    if (desert === 'coast') assert(neighbors(d.q, d.r).some(([a, b]) => !T.has(hexKey(a, b))), tag);
    if (desert === 'center') assert(Math.hypot(c.x - cx, c.y - cy) <= Math.min(...C.map((x) => Math.hypot(x.x - cx, x.y - cy))) + 1e-6, tag);
  }
}
// numbers and fairness
{
  const L = generateMap({ players: 4, numbers: 'official', seed: 1 });
  assert.deepEqual(L.warnings, []); assert.equal(land(L).filter((t) => t.n === 5).length, 2);
  assert(generateMap({ players: 6, numbers: 'official', seed: 1 }).warnings.length === 1);
  assert(validateLayout(generateMap({ numbers: 'random', seed: 1 })));
  for (let seed = 1; seed <= 5; seed++) {
    const a = mapStats(generateMap({ shape: 'continent', players: 4, seed })).fairness, b = generateMap({ shape: 'continent', players: 4, seed, fairPips: true });
    numberRules(b, 'fair', true, true);
    assert(mapStats(b).fairness >= a, 'fairPips helps');
    const m = generateMap({ shape: 'continent', players: 4, seed, maxSpot: 11 });
    assert(mapStats(m).bestSpot <= 11 || m.warnings.length, 'maxSpot');
    numberRules(m, 'maxSpot', true, true);
  }
}
// option variants stay valid
for (const harbors of ['official', 'even', 'random', 'none']) for (const shape of SHAPES) {
  const L = generateMap({ harbors, shape, players: 5, seed: 4 });
  assert(validateLayout(L)); assert.equal(L.harbors.length, harbors === 'none' ? 0 : L.harbors.length);
  if (harbors !== 'none') assert.equal(L.harbors.length, ['classic', 'continent'].includes(shape) ? 11 : 8, `${harbors} ${shape}`);
}
for (const channel of [1, 2]) for (const shape of ['islands', 'archipelago', 'twin']) {
  const isl = islandsOf(generateMap({ shape, channel, players: 4, seed: 6 }));
  for (let a = 0; a < isl.length; a++) for (let b = a + 1; b < isl.length; b++) { let m = 1e9; for (const x of isl[a]) for (const y of isl[b]) m = Math.min(m, hexDist(x, y)); assert(m >= channel + 1); }
}
assert(MAP_OPTIONS.length > 10);
console.log(`mapgen OK (${count} shape runs)`);
