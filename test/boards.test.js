import assert from 'node:assert/strict';
import { generateBoard } from '../shared/boards.js';
import { buildBoard, hexKey, neighbors } from '../shared/hex.js';
import { scaleFor } from '../shared/constants.js';

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const RES_T = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'gold'];
const LAND = [...RES_T, 'desert'];
const is68 = (x) => x === 6 || x === 8;
const configs = [];
for (const kind of ['base', 'islands', 'fog']) configs.push({ kind, modules: kind === 'base' ? {} : { seafarers: true, seaMap: kind } });
for (const cfg of configs) for (let n = 2; n <= 8; n++) for (let seed = 1; seed <= 20; seed++) {
  const tag = `${cfg.kind} n=${n} seed=${seed}`;
  const b = generateBoard(cfg, n, mulberry(seed * 7919 + n));
  const board = buildBoard(b.tiles, b.harbors);
  const sc = scaleFor(n);
  const tm = new Map(b.tiles.map((t) => [hexKey(t.q, t.r), t]));
  const land = b.tiles.filter((t) => LAND.includes(t.terrain));
  const hid = b.tiles.filter((t) => t.hidden && t.hidden.terrain !== 'sea');
  if (cfg.kind === 'base') assert.equal(land.length, { S: 19, M: 30, L: 37 }[sc.size], tag);
  else if (cfg.kind === 'islands') {
    assert.equal(land.length, { S: 23, M: 36, L: 44 }[sc.size], tag + ' land');
  } else {
    assert.equal(land.length, Math.round(3.5 * n + 2), tag);
    assert.ok(b.tiles.filter((t) => t.terrain === 'fog').length >= Math.floor(4.5 * n), tag + ' fog');
  }
  for (const t of land) if (RES_T.includes(t.terrain)) assert.ok(t.number, tag + ' missing number');
  for (const t of hid) assert.ok(t.hidden.number, tag + ' hidden number');
  const num = (t) => (LAND.includes(t.terrain) ? t.number : t.hidden && t.hidden.terrain !== 'sea' ? t.hidden.number : null);
  for (const t of b.tiles) {
    const a = num(t); if (!is68(a)) continue;
    for (const [q, r] of neighbors(t.q, t.r)) { const o = tm.get(hexKey(q, r)); if (o && is68(num(o))) assert.fail(tag + ' 6/8 adjacent'); }
  }
  assert.equal(b.harbors.length, cfg.kind === 'base' ? sc.harbors : n + 3, tag + ' harbors');
  const vs = board.harbors.flatMap((h) => h.vertices);
  assert.equal(new Set(vs).size, vs.length, tag + ' harbor vertex shared');
  const lv = board.vertices.filter((v) => v.hexes.some((h) => LAND.includes(board.hexes[h].terrain)));
  assert.ok(lv.length >= 6 * n, tag + ' vertices');
  if (cfg.kind !== 'base') assert.ok(b.tiles.some((t) => t.home), tag + ' home island');
}
console.log('boards ok');
