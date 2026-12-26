// Map generator: a standalone, seedable map maker used by the map tool (/maps), the lobby and the engine.
// Isomorphic; imports only hex.js and constants.js (boards.js imports this file, never the reverse).
//
// A LAYOUT is what the generator makes, the map tool edits, a share code stores and a game loads:
//   { v: 1, players: 4,
//     tiles:   [{ q, r, t, n?, home? }],  // t: a TERRAINS key. n: 2-6 or 8-12, only on producing land.
//                                         // home: setup allowed here (island maps). Sea tiles are optional
//                                         // around a single island: the engine adds a ring of sea itself.
//     harbors: [{ q, r, side, type }] }   // q,r: the LAND hex. side: DIRS index (0-5) pointing at sea.
//                                         // type: 'any' or a resource key (wood brick wool grain stone).
import { DIRS, hexKey, hexCenter, hexesInRadius, neighbors } from './hex.js';
import { RES } from './constants.js';

export const TERRAINS = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'desert', 'gold', 'sea'];
export const PRODUCING = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'gold'];
export const NUMBERS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
export const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
export const HARBOR_TYPES = ['any', 'wood', 'brick', 'wool', 'grain', 'stone'];
export const TERRAIN_RES = { forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'stone', gold: 'gold' };
const MAX_TILES = 260, MAX_C = 31;

// Generator options. The map tool builds its controls from this list; labels use {name} tokens (shared/names.js).
// def null = automatic (chosen from players and shape). show(o) = only relevant when it returns true.
export const MAP_OPTIONS = [
  { id: 'players', label: 'Players', type: 'int', min: 2, max: 8, def: 4 },
  { id: 'shape', label: 'Shape', type: 'choice', def: 'classic', choices: { classic: 'Classic', continent: 'Continent', islands: 'Main island and isles', archipelago: 'Archipelago', twin: 'Two islands', ring: 'Ring' } },
  { id: 'size', label: 'Size', type: 'choice', def: 'normal', choices: { small: 'Small', normal: 'Normal', large: 'Large' } },
  { id: 'islands', label: 'Islands', type: 'int', min: 2, max: 8, def: null, show: (o) => o.shape === 'islands' || o.shape === 'archipelago' },
  { id: 'channel', label: 'Water between islands', type: 'int', min: 1, max: 2, def: 1, show: (o) => !['classic', 'continent'].includes(o.shape) },
  { id: 'kit', label: 'Pieces', type: 'choice', def: 'any', choices: { any: 'No limit', base: 'Base box', base56: 'Base + 5-6', seafarers: 'Base + {seafarers}', seafarers56: 'Base + {seafarers} + both 5-6' } },
  { id: 'resources', label: 'Tile mix', type: 'choice', def: 'official', choices: { official: 'Official', even: 'Even', custom: 'Custom' } },
  { id: 'counts', label: 'Tiles', type: 'counts', keys: ['forest', 'hills', 'pasture', 'fields', 'mountains', 'desert', 'gold'], def: null, show: (o) => o.resources === 'custom' },
  { id: 'gold', label: '{gold}', type: 'int', min: 0, max: 8, def: null, show: (o) => o.resources !== 'custom' },
  { id: 'deserts', label: '{desert} count', type: 'int', min: 0, max: 4, def: null, show: (o) => o.resources !== 'custom' },
  { id: 'desert', label: '{desert} spot', type: 'choice', def: 'random', choices: { random: 'Anywhere', center: 'Center', coast: 'Coast', north: 'North', south: 'South', east: 'East', west: 'West' } },
  { id: 'numbers', label: 'Numbers', type: 'choice', def: 'balanced', choices: { balanced: 'Balanced', official: 'Official spiral', random: 'Random' } },
  { id: 'no68', label: '6 and 8 never touch', type: 'bool', def: true },
  { id: 'noSame', label: 'Same numbers never touch', type: 'bool', def: true },
  { id: 'spread', label: 'Spread out each resource', type: 'bool', def: true },
  { id: 'fairPips', label: 'Even odds for each resource', type: 'bool', def: true },
  { id: 'maxSpot', label: 'Best spot limit (pips)', type: 'int', min: 0, max: 15, def: 12 },
  { id: 'harbors', label: '{harbor+s}', type: 'choice', def: 'official', choices: { official: 'Official spots', even: 'Evenly spaced', random: 'Random', none: 'None' } },
  { id: 'harborCount', label: '{harbor} count', type: 'int', min: 0, max: 16, def: null, show: (o) => o.harbors !== 'none' },
  { id: 'seed', label: 'Seed', type: 'seed', def: null },
];

export function normalizeOptions(o = {}) {
  const out = {};
  for (const d of MAP_OPTIONS) {
    let x = o[d.id];
    if (d.type === 'int') x = Number.isFinite(+x) && x !== null && x !== '' ? Math.max(d.min, Math.min(d.max, Math.round(+x))) : d.def;
    else if (d.type === 'bool') x = typeof x === 'boolean' ? x : d.def;
    else if (d.type === 'choice') x = Object.hasOwn(d.choices, x) ? x : d.def;
    else if (d.type === 'counts') x = x && typeof x === 'object' ? Object.fromEntries(d.keys.map((k) => [k, Math.max(0, Math.min(20, Math.round(+x[k] || 0)))])) : null;
    else if (d.type === 'seed') x = Number.isFinite(+x) && x !== null && x !== '' ? (+x >>> 0) : null;
    out[d.id] = x;
  }
  return out;
}

// Small seeded RNG so a seed always gives the same map.
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---- generator -----------------------------------------------------------------------------------
const RT5 = ['forest', 'hills', 'pasture', 'fields', 'mountains'];
const KEYS = [...RT5, 'desert', 'gold'];
const ISLAND_SHAPES = ['islands', 'archipelago', 'twin', 'ring'];
const CORNER_OFF = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
const sum = (a) => a.reduce((x, y) => x + y, 0);
const is68 = (x) => x === 6 || x === 8;
const rint = (rng, n) => Math.floor(rng() * n);
function shuf(a, rng) { for (let i = a.length - 1; i > 0; i--) { const j = rint(rng, i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const pick = (a, rng) => a[rint(rng, a.length)];
// Fast internal keys and geometry. ik(q, r) is unique for |r| < 2048 and adds up: ik(q + a, r + b) = ik(q, r) + ik(a, b).
const ik = (q, r) => q * 4096 + r;
const dist0 = (q, r) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
const hd = (q, r, a, b) => (Math.abs(q - a) + Math.abs(r - b) + Math.abs(q + r - a - b)) / 2;
const CENTERS = new Map();
const center = (q, r) => { const k = ik(q, r); let c = CENTERS.get(k); if (!c) { c = hexCenter(q, r); CENTERS.set(k, c); } return c; };
const mk = (f, h, p, g, m, d, go = 0, sea = 0) => ({ forest: f, hills: h, pasture: p, fields: g, mountains: m, desert: d, gold: go, sea });
const addTo = (a, b) => { const o = { ...a }; for (const k in b) o[k] = (o[k] || 0) + b[k]; return o; };
// Piece lists per box. Seafarers hex mix is approximate (the rulebook lists 19 sea, 2 hills, 1 forest, 1 pasture; the rest is estimated).
const K_BASE = { land: mk(4, 3, 4, 4, 3, 1), tokens: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12], harbors: { any: 4, wood: 1, brick: 1, wool: 1, grain: 1, stone: 1 } };
const K_56 = { land: mk(2, 2, 2, 2, 2, 1), tokens: NUMBERS, harbors: { any: 1, wool: 1 } };
const K_SEA = { land: mk(1, 2, 1, 2, 2, 0, 3, 19), tokens: NUMBERS, harbors: { any: 5, wood: 1, brick: 1, wool: 1, grain: 1, stone: 1 } };
const K_SEA56 = { land: mk(0, 0, 1, 0, 1, 0, 1, 7), tokens: [], harbors: { any: 1 } };
const kitSum = (...ks) => ({ land: ks.reduce((a, k) => addTo(a, k.land), {}), tokens: ks.flatMap((k) => k.tokens), harbors: ks.reduce((a, k) => addTo(a, k.harbors), {}) });
const KITS = { any: null, base: kitSum(K_BASE), base56: kitSum(K_BASE, K_56), seafarers: kitSum(K_BASE, K_SEA), seafarers56: kitSum(K_BASE, K_56, K_SEA, K_SEA56) };

// Largest-remainder split of `total` by weights; ties go to a random order.
function lr(weights, total, rng) {
  const w = sum(weights), exact = weights.map((x) => x * total / w), out = exact.map(Math.floor);
  const tie = weights.map(() => rng());
  const order = exact.map((_, i) => i).sort((a, b) => (exact[b] - out[b]) - (exact[a] - out[a]) || tie[a] - tie[b]);
  for (let i = 0, left = total - sum(out); i < left; i++) out[order[i % order.length]]++;
  return out;
}

const rowsOutline = (rows) => { const out = []; rows.forEach((c, i) => { const r = i - (rows.length >> 1), q0 = Math.floor(-(r + c - 1) / 2); for (let k = 0; k < c; k++) out.push([q0 + k, r]); }); return out; };
const OUTLINES = { 14: () => rowsOutline([2, 3, 4, 3, 2]), 19: () => hexesInRadius(2), 30: () => rowsOutline([3, 4, 5, 6, 5, 4, 3]), 37: () => hexesInRadius(3), 61: () => hexesInRadius(4) };
const OUT_SIZES = [14, 19, 30, 37, 61];

function blob(count, rng, noise = 1.6) {
  const set = new Map([[ik(0, 0), [0, 0]]]);
  while (set.size < count) {
    let best = null, bs = 1e9; const seen = new Set();
    for (const [q, r] of set.values()) for (const [dq, dr] of DIRS) {
      const a = q + dq, b = r + dr, k = ik(a, b);
      if (set.has(k) || seen.has(k)) continue;
      seen.add(k);
      const s = dist0(a, b) + rng() * noise;
      if (s < bs) { bs = s; best = [a, b]; }
    }
    set.set(ik(best[0], best[1]), best);
  }
  return [...set.values()];
}

// Decide how many tiles of each terrain. Returns { N, counts }.
function planCounts(o, rng, warns) {
  const island = ISLAND_SHAPES.includes(o.shape), kit = KITS[o.kit];
  const baseN = o.players <= 4 ? 19 : o.players <= 6 ? 30 : 37, mul = { small: 0.8, normal: 1, large: 1.25 }[o.size];
  let N, counts = null;
  if (o.resources === 'custom' && o.counts && sum(KEYS.map((k) => o.counts[k] || 0)) >= 7) {
    counts = Object.fromEntries(KEYS.map((k) => [k, o.counts[k] || 0])); N = sum(Object.values(counts));
  } else {
    if (o.resources === 'custom') warns.push('Custom tiles total under 7, so the official mix is used.');
    if (o.shape === 'classic') N = OUT_SIZES[Math.max(0, Math.min(4, OUT_SIZES.indexOf(baseN) + (o.size === 'small' ? -1 : o.size === 'large' ? 1 : 0)))];
    else N = Math.max(7, Math.round(baseN * mul * (island ? 1.2 : 1)));
    const d = Math.min(o.deserts ?? (N <= 24 ? 1 : Math.max(2, Math.round(N / 18.5))), N - 5);
    const g = Math.max(0, Math.min(o.gold ?? (island ? (o.players <= 4 ? 2 : o.players <= 6 ? 3 : 4) : 0), N - d - 5));
    const w = o.resources === 'even' ? [1, 1, 1, 1, 1] : N <= 24 ? [4, 3, 4, 4, 3] : N <= 33 ? [6, 5, 6, 6, 5] : [7, 7, 7, 7, 7];
    const split = lr(w, N - d - g, rng);
    counts = { desert: d, gold: g }; RT5.forEach((k, i) => { counts[k] = split[i]; });
  }
  if (kit) {
    const want = sum(KEYS.map((k) => counts[k]));
    for (const k of KEYS) counts[k] = Math.min(counts[k], kit.land[k]);
    while (sum(KEYS.map((k) => counts[k])) < want) {
      const k = RT5.filter((x) => counts[x] < kit.land[x]).sort((a, b) => (kit.land[b] - counts[b]) - (kit.land[a] - counts[a]))[0];
      if (!k) break;
      counts[k]++;
    }
    while (sum([...RT5, 'gold'].map((k) => counts[k])) > kit.tokens.length) {
      const k = [...RT5, 'gold'].sort((a, b) => counts[b] - counts[a])[0]; counts[k]--;
    }
    N = sum(KEYS.map((k) => counts[k]));
    if (N < want) warns.push(`The pieces cap the map at ${N} land tiles.`);
  }
  return { N, counts };
}

// ---- geometry ----------------------------------------------------------------------------------
// Centroid of tiles shifted by (dq, dr).
const centroidOf = (tiles, dq = 0, dr = 0) => { let x = 0, y = 0; for (const [q, r] of tiles) { const c = center(q + dq, r + dr); x += c.x; y += c.y; } return { x: x / tiles.length, y: y / tiles.length }; };

// Each island after the first goes to the free spot closest to the land so far, exactly `ch` water hexes away from it.
function placeIslands(blobs, ch, rng) {
  const total = sum(blobs.map((b) => b.length)), Rm = Math.ceil(Math.sqrt(total) * 2) + 4 * (ch + 1), shifts = hexesInRadius(Rm);
  // Square grid around the origin: 2 = within ch of placed land (too close), 1 = ch + 1 away (touching).
  let B = 0; for (const bl of blobs) for (const [q, r] of bl) B = Math.max(B, Math.abs(q), Math.abs(r));
  const O = B + Rm + ch + 2, W = 2 * O + 1, grid = new Uint8Array(W * W), at = (q, r) => (q + O) * W + r + O;
  const offs = hexesInRadius(ch + 1).map(([a, b]) => [a * W + b, dist0(a, b) <= ch ? 2 : 1]), placedAll = [];
  const add = (tiles) => {
    for (const [q, r] of tiles) { const base = at(q, r); for (const [d, v] of offs) if (grid[base + d] < v) grid[base + d] = v; }
    placedAll.push(...tiles);
  };
  const out = [blobs[0]]; add(blobs[0]);
  for (let i = 1; i < blobs.length; i++) {
    let best = null, bs = 1e9;
    const g = centroidOf(placedAll), cells = blobs[i].map(([q, r]) => at(q, r));
    for (const [dq, dr] of shifts) {
      const d = dq * W + dr;
      let touch = false, bad = false;
      for (const k of cells) { const v = grid[k + d]; if (v === 2) { bad = true; break; } if (v) touch = true; }
      if (bad || !touch) continue;
      const c = centroidOf(blobs[i], dq, dr), s = Math.hypot(c.x - g.x, c.y - g.y) + rng() * 1.5;
      if (s < bs) { bs = s; best = [dq, dr]; }
    }
    const t = blobs[i].map(([q, r]) => [q + best[0], r + best[1]]);
    out.push(t); add(t);
  }
  return out;
}

// Returns { groups: [{ tiles, home, outer }], sea: [[q,r]] }.
function buildGeometry(o, N, rng, warns) {
  const ch = o.channel ?? 1;
  if (o.shape === 'classic') {
    const tiles = OUTLINES[N] ? OUTLINES[N]() : blob(N, rng, 0.5);
    return { groups: [{ tiles, home: false }], sea: [] };
  }
  if (o.shape === 'continent') return { groups: [{ tiles: blob(N, rng), home: false }], sea: [] };
  let sizes, flags;
  if (o.shape === 'ring') {
    const t = N >= 30 ? 3 : 2, cnt = (h) => sum([...Array(t).keys()].map((i) => (h + i) * 6));
    let h = 1; while (cnt(h) < N) h++;
    const ranked = hexesInRadius(h + t).map(([q, r]) => ({ q, r, s: dist0(q, r) })).filter((x) => x.s >= h)
      .map((x) => ({ ...x, s: x.s + rng() * 0.9 })).sort((a, b) => a.s - b.s).slice(0, N);
    return finish([ranked.map((x) => [x.q, x.r])], [{ home: true }]);
  }
  if (o.shape === 'twin') { sizes = [Math.ceil(N / 2), Math.floor(N / 2)]; flags = sizes.map(() => ({ home: true })); }
  else if (o.shape === 'archipelago') {
    const K = Math.max(2, Math.min(o.islands ?? o.players, Math.floor(N / 3)));
    sizes = Array.from({ length: K }, (_, i) => Math.floor(N / K) + (i < N % K ? 1 : 0)); flags = sizes.map(() => ({ home: true }));
  } else {
    const want = o.islands ?? (o.players <= 4 ? 3 : o.players <= 6 ? 4 : 5);
    const main = Math.round(N * 0.55), rest = N - main, K = Math.max(1, Math.min(want, Math.floor(rest / 2)));
    sizes = [main, ...Array.from({ length: K }, (_, i) => Math.floor(rest / K) + (i < rest % K ? 1 : 0))];
    flags = sizes.map((_, i) => (i === 0 ? { home: true } : { home: false, outer: true }));
  }
  return finish(placeIslands(sizes.map((s) => blob(s, rng, 0.7)), ch, rng), flags);

  function finish(parts, fl) {
    const all = parts.flat();
    // Center: the spot with the smallest farthest distance to any land tile, then the smallest total distance.
    // The farthest distance comes from the bounds on q, r and q + r; the total is only summed when it can matter.
    let bq0 = 1e9, bq1 = -1e9, br0 = 1e9, br1 = -1e9, bu0 = 1e9, bu1 = -1e9;
    for (const [q, r] of all) { bq0 = Math.min(bq0, q); bq1 = Math.max(bq1, q); br0 = Math.min(br0, r); br1 = Math.max(br1, r); bu0 = Math.min(bu0, q + r); bu1 = Math.max(bu1, q + r); }
    let best = null, bR = 1e9, bS = 1e9;
    for (let q = bq0; q <= bq1; q++) for (let r = br0; r <= br1; r++) {
      const R = Math.max(q - bq0, bq1 - q, r - br0, br1 - r, q + r - bu0, bu1 - q - r);
      if (R > bR) continue;
      let S = 0; for (const [a, b] of all) S += hd(q, r, a, b);
      if (R < bR || S < bS) { bR = R; bS = S; best = [q, r]; }
    }
    const groups = parts.map((p, i) => ({ tiles: p.map(([q, r]) => [q - best[0], r - best[1]]), ...fl[i] }));
    const taken = new Set(groups.flatMap((g) => g.tiles.map(([q, r]) => ik(q, r)))), sea = [];
    // Frame: the tightest six-sided outline (bounds on q, r and s = -q-r) around the land plus one ring of water.
    let q0 = 1e9, q1 = -1e9, r0 = 1e9, r1 = -1e9, s0 = 1e9, s1 = -1e9;
    for (const g of groups) for (const [q, r] of g.tiles) { q0 = Math.min(q0, q); q1 = Math.max(q1, q); r0 = Math.min(r0, r); r1 = Math.max(r1, r); s0 = Math.min(s0, -q - r); s1 = Math.max(s1, -q - r); }
    for (let q = q0 - 1; q <= q1 + 1; q++) for (let r = r0 - 1; r <= r1 + 1; r++) {
      const sv = -q - r; if (sv < s0 - 1 || sv > s1 + 1 || taken.has(ik(q, r))) continue;
      sea.push([q, r]);
    }
    let out = sea;
    if (taken.size + sea.length > 250) {
      const near = (q, r, k) => all.length && groups.some((g) => g.tiles.some(([a, b]) => hd(q, r, a, b) <= k));
      out = sea.filter(([q, r]) => near(q, r, 2));
      if (taken.size + out.length > 250) out = sea.filter(([q, r]) => near(q, r, 1));
      warns.push('The {sea} frame was trimmed to fit the board limit.');
    }
    return { groups, sea: out };
  }
}

// ---- terrain -------------------------------------------------------------------------------------
function chooseDeserts(land, adj, mode, d, rng) {
  const n = land.length, C = land.map((t) => center(t.q, t.r)), idx = [...Array(n).keys()];
  const cx = sum(C.map((c) => c.x)) / n, cy = sum(C.map((c) => c.y)) / n;
  let area;
  const third = (key, dir) => { const k = Math.ceil(n / 3), v = idx.map((i) => C[i][key] * dir).sort((a, b) => a - b)[k - 1]; return idx.filter((i) => C[i][key] * dir <= v + 1e-9); };
  if (mode === 'coast') area = idx.filter((i) => adj[i].length < 6);
  else if (mode === 'center') {
    const dist = C.map((c) => Math.hypot(c.x - cx, c.y - cy));
    if (d === 1) { const m = Math.min(...dist); area = idx.filter((i) => dist[i] <= m + 1e-6); }
    else area = idx.slice().sort((a, b) => dist[a] - dist[b]).slice(0, Math.max(d, Math.ceil(n / 3)));
  } else if (mode === 'north') area = third('y', 1);
  else if (mode === 'south') area = third('y', -1);
  else if (mode === 'west') area = third('x', 1);
  else if (mode === 'east') area = third('x', -1);
  else area = idx;
  const chosen = [];
  for (let k = 0; k < d; k++) {
    const cand = area.filter((i) => !chosen.includes(i));
    const pool = cand.length ? cand : idx.filter((i) => !chosen.includes(i));
    if (!chosen.length) { chosen.push(pick(pool, rng)); continue; }
    let best = pool[0], bs = -1;
    for (const i of pool) { let m = Infinity; for (const j of chosen) m = Math.min(m, hd(land[i].q, land[i].r, land[j].q, land[j].r)); const s = m + rng() * 0.5; if (s > bs) { bs = s; best = i; } }
    chosen.push(best);
  }
  return chosen;
}

function spreadTerrain(terr, adj, mov, rng) {
  const bad = (i) => adj[i].filter((j) => terr[j] === terr[i]).length;
  for (let it = 0; it < 3000; it++) {
    if (it % 100 === 0 && !mov.some((i) => bad(i))) return;
    const i = pick(mov, rng), j = pick(mov, rng);
    if (terr[i] === terr[j] || !bad(i)) continue;
    const before = bad(i) + bad(j);
    [terr[i], terr[j]] = [terr[j], terr[i]];
    if (bad(i) + bad(j) > before) [terr[i], terr[j]] = [terr[j], terr[i]];
  }
}

// ---- numbers -------------------------------------------------------------------------------------
function tokenPool(P, kit, rng) {
  if (kit) {
    const t = kit.tokens.slice().sort((a, b) => a - b);
    if (P >= t.length) return t;
    return Array.from({ length: P }, (_, i) => t[Math.floor((i + 0.5) * t.length / P)]);
  }
  if (P === 18) return [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
  if (P === 28 || P === 35) { const p = [2, 2, 12, 12]; for (let i = 0; i < (P === 28 ? 3 : 4); i++) p.push(3, 4, 5, 6, 8, 9, 10, 11); if (P === 35) p.splice(p.indexOf(3), 1); return p; }
  const k = Math.max(1, Math.min(Math.round(P / 18), Math.floor(P / 2))), p = [];
  for (let i = 0; i < k; i++) p.push(2, 12);
  const mid = [3, 4, 5, 6, 8, 9, 10, 11], off = rint(rng, 8);
  for (let i = 0; p.length < P; i++) p.push(mid[(off + i) % 8]);
  return p;
}
const viol = (nm, adj, i, R) => {
  const a = nm[i]; if (!a) return 0; let c = 0;
  for (const j of adj[i]) { const b = nm[j]; if (b && ((R.no68 && is68(a) && is68(b)) || (R.noSame && a === b))) c++; }
  return c;
};
function assignBalanced(nm, numbered, pool, adj, R, rng) {
  if (!R.no68 && !R.noSame) { const p = shuf(pool.slice(), rng); numbered.forEach((i, k) => { nm[i] = p[k]; }); return true; }
  for (let t = 0; t < 1500; t++) {
    const p = shuf(pool.slice(), rng); numbered.forEach((i, k) => { nm[i] = p[k]; });
    for (let s = 0; s <= 80; s++) {
      const bad = numbered.filter((i) => viol(nm, adj, i, R));
      if (!bad.length) return true;
      const i = pick(bad, rng), j = pick(numbered, rng);
      [nm[i], nm[j]] = [nm[j], nm[i]];
    }
  }
  return false;
}
function spiralOrder() {
  const out = [], D = [2, 1, 0, 5, 4, 3];
  for (let R = 2; R >= 1; R--) {
    let q = DIRS[4][0] * R, r = DIRS[4][1] * R;
    for (const d of D) for (let s = 0; s < R; s++) { out.push([q, r]); q += DIRS[d][0]; r += DIRS[d][1]; }
  }
  out.push([0, 0]); return out;
}
const OFFICIAL_ORDER = [5, 2, 6, 3, 8, 10, 9, 12, 11, 4, 8, 10, 9, 4, 5, 6, 3, 11];

// Hill-climb number swaps for even resource pips and a best-spot limit, keeping the active rules.
function optimize(nm, land, terr, adj, o, R, rng, warns) {
  const numbered = nm.map((v, i) => (v ? i : -1)).filter((i) => i >= 0);
  const resOf = terr.map((t) => RT5.indexOf(t));
  const vid = new Map(), tv = land.map((t) => CORNER_OFF.map(([a, b]) => { const k = ik(2 * t.q + t.r + a, 3 * t.r + b); if (!vid.has(k)) vid.set(k, vid.size); return vid.get(k); }));
  const vs = new Array(vid.size).fill(0);
  land.forEach((_, i) => { for (const v of tv[i]) vs[v] += PIPS[nm[i]] || 0; });
  const pr = [0, 0, 0, 0, 0]; numbered.forEach((i) => { if (resOf[i] >= 0) pr[resOf[i]] += PIPS[nm[i]]; });
  const M = o.maxSpot, fair = o.fairPips;
  const F = () => { const a = sum(pr) / 5; return pr.reduce((s, x) => s + Math.abs(x - a), 0); };
  // Pips over the limit, summed over all spots. Kept up to date per swap: only the 6-12 spots of the two hexes change.
  const over = (vl) => { let e = 0; for (const v of vl) e += Math.max(0, vs[v] - M); return e; };
  let excess = M ? over(vs.keys()) : 0;
  const cost = () => (fair ? F() : 0) + (M ? 3 * excess : 0);
  const apply = (i, j, d) => { for (const v of tv[i]) vs[v] += d; for (const v of tv[j]) vs[v] -= d; if (resOf[i] >= 0) pr[resOf[i]] += d; if (resOf[j] >= 0) pr[resOf[j]] -= d; };
  const touched = [];
  let cur = cost();
  for (let it = 0; it < 4000 && cur > 0; it++) {
    const i = pick(numbered, rng), j = pick(numbered, rng);
    if (nm[i] === nm[j]) continue;
    const before = viol(nm, adj, i, R) + viol(nm, adj, j, R);
    const dp = PIPS[nm[j]] - PIPS[nm[i]];
    [nm[i], nm[j]] = [nm[j], nm[i]];
    if (viol(nm, adj, i, R) + viol(nm, adj, j, R) > before) { [nm[i], nm[j]] = [nm[j], nm[i]]; continue; }
    const was = excess;
    if (M) { touched.length = 0; for (const v of tv[i]) touched.push(v); for (const v of tv[j]) if (!tv[i].includes(v)) touched.push(v); excess -= over(touched); }
    apply(i, j, dp);
    if (M) excess += over(touched);
    const c = cost();
    if (c <= cur) cur = c; else { apply(i, j, -dp); excess = was; [nm[i], nm[j]] = [nm[j], nm[i]]; }
  }
  if (M && excess > 0) warns.push(`No fit under the best spot limit of ${M} pips.`);
}

// ---- harbors -------------------------------------------------------------------------------------
function harborTypes(count, kit, rng) {
  const stock = { any: kit ? kit.harbors.any || 0 : 1e9 }; for (const r of RES) stock[r] = kit ? kit.harbors[r] || 0 : 1e9;
  const out = []; let any = Math.min(Math.round(0.45 * count), stock.any); stock.any -= any;
  for (let i = 0; i < any; i++) out.push('any');
  for (let i = rint(rng, 5), guard = 0; out.length < count && guard < 60; i++, guard++) { const r = RES[i % 5]; if (stock[r] > 0) { stock[r]--; out.push(r); } }
  while (out.length < count && stock.any > 0) { stock.any--; out.push('any'); }
  return shuf(out, rng);
}
function placeHarbors(o, land, landSet, count, kit, rng, warns) {
  const homes = land.filter((t) => t.home), allowed = homes.length ? homes : land;
  const cands = [];
  for (const t of allowed) for (let s = 0; s < 6; s++) {
    const nq = t.q + DIRS[s][0], nr = t.r + DIRS[s][1];
    if (landSet.has(ik(nq, nr))) continue;
    const X = 2 * t.q + t.r, Y = 3 * t.r, a = CORNER_OFF[s], b = CORNER_OFF[(s + 1) % 6], c1 = center(t.q, t.r), c2 = center(nq, nr);
    cands.push({ q: t.q, r: t.r, side: s, nq, nr, isl: t.isl, v: [ik(X + a[0], Y + a[1]), ik(X + b[0], Y + b[1])], x: (c1.x + c2.x) / 2, y: (c1.y + c2.y) / 2 });
  }
  const used = new Set(), chosen = [];
  const free = (c) => !chosen.includes(c) && !used.has(c.v[0]) && !used.has(c.v[1]);
  const take = (c) => { chosen.push(c); used.add(c.v[0]); used.add(c.v[1]); };
  const mode = o.harbors === 'official' && o.shape === 'ring' ? 'even' : o.harbors;
  if (mode === 'official') {
    const gids = [...new Set(allowed.map((t) => t.isl))], sizes = gids.map((g) => allowed.filter((t) => t.isl === g).length);
    const share = count >= gids.length ? lr(sizes, count - gids.length, rng).map((x) => x + 1) : lr(sizes, count, rng);
    gids.forEach((g, gi) => {
      const tiles = allowed.filter((t) => t.isl === g), cen = centroidOf(tiles.map((t) => [t.q, t.r])), gc = cands.filter((c) => c.isl === g);
      const byW = new Map(); for (const c of gc) { const k = ik(c.nq, c.nr); if (!byW.has(k)) byW.set(k, []); byW.get(k).push(c); }
      const ring = [...byW.entries()].map(([k, cs]) => { const w = center(cs[0].nq, cs[0].nr); return { k, cs, a: Math.atan2(w.y - cen.y, w.x - cen.x) }; }).sort((a, b) => a.a - b.a);
      if (!ring.length) return;
      let s0 = 0, bd = 1e9; ring.forEach((w, i) => { const d = Math.abs(w.a + 2 * Math.PI / 3); if (d < bd) { bd = d; s0 = i; } });
      const seq = ring.slice(s0).concat(ring.slice(0, s0)), usedW = new Set();
      for (let k = 0; k < share[gi]; k++) {
        const p = Math.round(k * seq.length / share[gi]);
        for (let off = 0; off < seq.length; off++) {
          const w = seq[(p + off) % seq.length]; if (usedW.has(w.k)) continue;
          const c = w.cs.find(free); if (c) { take(c); usedW.add(w.k); break; }
        }
      }
    });
  } else if (mode === 'even') {
    if (cands.length) take(pick(cands, rng));
    while (chosen.length < count) {
      let best = null, bs = -1;
      for (const c of cands) { if (!free(c)) continue; const s = Math.min(...chosen.map((h) => Math.hypot(h.x - c.x, h.y - c.y))) + rng() * 0.2; if (s > bs) { bs = s; best = c; } }
      if (!best) break; take(best);
    }
  }
  for (const c of shuf(cands.slice(), rng)) if (chosen.length < count && free(c)) take(c);
  let n = chosen.length;
  if (n < count) warns.push(`Only room for ${n} {harbor+s}.`);
  const types = harborTypes(n, kit, rng);
  if (types.length < n) { warns.push(`The pieces allow ${types.length} {harbor+s}.`); n = types.length; chosen.length = n; }
  return chosen.map((c, i) => ({ q: c.q, r: c.r, side: c.side, type: types[i] }));
}

// ---- main ----------------------------------------------------------------------------------------
export function generateMap(opts = {}, rng) {
  const o = normalizeOptions(opts);
  if (o.seed == null) o.seed = Math.floor(Math.random() * 4294967296);
  rng = rng || seededRng(o.seed);
  const warns = [], kit = KITS[o.kit];
  const { N, counts } = planCounts(o, rng, warns);
  const island = ISLAND_SHAPES.includes(o.shape);
  const geo = buildGeometry(o, N, rng, warns);
  const land = [];
  geo.groups.forEach((g, gi) => g.tiles.forEach(([q, r]) => land.push({ q, r, isl: gi, home: !!g.home, outer: !!g.outer })));
  const n = land.length, idxOf = new Map(land.map((t, i) => [ik(t.q, t.r), i]));
  const adj = land.map((t) => DIRS.map(([a, b]) => idxOf.get(ik(t.q + a, t.r + b))).filter((x) => x !== undefined));
  const landSet = new Set(idxOf.keys());   // ik keys
  // terrain
  const terr = new Array(n).fill(null);
  for (const i of chooseDeserts(land, adj, o.desert, counts.desert, rng)) terr[i] = 'desert';
  const open = () => terr.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
  if (counts.gold) {
    let c = shuf(open(), rng);
    if (o.shape === 'islands') c = [...c.filter((i) => land[i].outer), ...c.filter((i) => !land[i].outer)];
    for (const i of c.slice(0, counts.gold)) terr[i] = 'gold';
  }
  const bag = []; for (const k of RT5) for (let i = 0; i < counts[k]; i++) bag.push(k);
  shuf(bag, rng); for (const i of open()) terr[i] = bag.pop();
  if (o.spread) spreadTerrain(terr, adj, terr.map((t, i) => (RT5.includes(t) ? i : -1)).filter((i) => i >= 0), rng);
  // numbers
  const numbered = terr.map((t, i) => (t === 'desert' ? -1 : i)).filter((i) => i >= 0), nm = new Array(n).fill(0);
  let mode = o.numbers;
  const pool = tokenPool(numbered.length, kit, rng);
  if (mode === 'official') {
    const ok = o.shape === 'classic' && n === 19 && numbered.length === 18 && !kit;
    if (ok) {
      const seq = OFFICIAL_ORDER.slice(); let k = 0;
      for (const [q, r] of spiralOrder()) { const i = idxOf.get(ik(q, r)); if (terr[i] !== 'desert') nm[i] = seq[k++]; }
    } else { warns.push('The official spiral only fits the 19 tile classic map, so numbers are balanced.'); mode = 'balanced'; }
  }
  const R = mode === 'balanced' ? { no68: o.no68, noSame: o.noSame } : {};
  if (mode === 'balanced') {
    if (!assignBalanced(nm, numbered, pool, adj, R, rng)) {
      warns.push('The number rules could not all be met.');
      assignBalanced(nm, numbered, pool, adj, { no68: R.no68, noSame: false }, rng);
    }
  } else if (mode === 'random') { const p = shuf(pool.slice(), rng); numbered.forEach((i, k) => { nm[i] = p[k]; }); }
  if ((o.fairPips || o.maxSpot > 0) && mode !== 'official') optimize(nm, land, terr, adj, o, R, rng, warns);
  // sea, harbors
  const tiles = land.map((t, i) => ({ q: t.q, r: t.r, t: terr[i], ...(nm[i] ? { n: nm[i] } : {}), ...(island && t.home ? { home: true } : {}) }));
  for (const [q, r] of geo.sea) tiles.push({ q, r, t: 'sea' });
  if (kit && geo.sea.length > kit.land.sea) warns.push(`The {sea} frame needs ${geo.sea.length} {sea} tiles and the pieces have ${kit.land.sea}.`);
  let harbors = [];
  if (o.harbors !== 'none') {
    const def = island ? o.players + 3 : Math.min(N <= 24 ? 9 : N <= 34 ? 11 : 13, Math.max(3, Math.round(N / 2)));
    harbors = placeHarbors(o, land, landSet, Math.min(16, o.harborCount ?? def), kit, rng, warns);
  }
  return { v: 1, players: o.players, opts: o, tiles, harbors, warnings: warns };
}

// ---- validation and conversion ---------------------------------------------------------------
const isLand = (t) => t && t.t !== 'sea';
const keyed = (L) => new Map(L.tiles.map((t) => [hexKey(t.q, t.r), t]));

// Returns a clean copy of the layout, or null if it is unusable. Drops bad harbors instead of failing.
export function validateLayout(L) {
  if (!L || typeof L !== 'object' || !Array.isArray(L.tiles) || L.tiles.length > MAX_TILES) return null;
  const tiles = [], seen = new Set();
  for (const x of L.tiles) {
    if (!x || !Number.isInteger(x.q) || !Number.isInteger(x.r) || Math.abs(x.q) > MAX_C || Math.abs(x.r) > MAX_C) return null;
    if (!TERRAINS.includes(x.t)) return null;
    const k = hexKey(x.q, x.r); if (seen.has(k)) return null; seen.add(k);
    const t = { q: x.q, r: x.r, t: x.t };
    if (PRODUCING.includes(x.t)) { if (!NUMBERS.includes(x.n)) return null; t.n = x.n; }
    if (x.home && x.t !== 'sea') t.home = true;
    tiles.push(t);
  }
  if (tiles.filter(isLand).length < 7) return null;
  const T = new Map(tiles.map((t) => [hexKey(t.q, t.r), t])), used = new Set(), harbors = [];
  for (const h of Array.isArray(L.harbors) ? L.harbors : []) {
    if (!h || !HARBOR_TYPES.includes(h.type) || !Number.isInteger(h.side) || h.side < 0 || h.side > 5) continue;
    const land = T.get(hexKey(h.q, h.r)); if (!isLand(land)) continue;
    const [dq, dr] = DIRS[h.side], nb = T.get(hexKey(h.q + dq, h.r + dr));
    if (nb && nb.t !== 'sea') continue;
    const k = hexKey(h.q, h.r) + '/' + h.side; if (used.has(k)) continue; used.add(k);
    harbors.push({ q: h.q, r: h.r, side: h.side, type: h.type });
  }
  const players = Number.isInteger(L.players) && L.players >= 2 && L.players <= 8 ? L.players : 4;
  return { v: 1, players, tiles, harbors };
}

// Connected groups of land tiles. Returns arrays of tiles, largest first.
export function islandsOf(L) {
  const T = keyed(L), seen = new Set(), out = [];
  for (const t of L.tiles) {
    if (!isLand(t) || seen.has(hexKey(t.q, t.r))) continue;
    const group = [], stack = [t]; seen.add(hexKey(t.q, t.r));
    while (stack.length) {
      const c = stack.pop(); group.push(c);
      for (const [a, b] of neighbors(c.q, c.r)) { const k = hexKey(a, b), nb = T.get(k); if (isLand(nb) && !seen.has(k)) { seen.add(k); stack.push(nb); } }
    }
    out.push(group);
  }
  return out.sort((a, b) => b.length - a.length);
}
export const islandCount = (L) => islandsOf(L).length;
// More than one island means ships are needed to reach the rest.
export const needsShips = (L) => islandCount(L) > 1;

// Layout -> the { tiles, harbors, main } object the engine's board pipeline expects (see boards.js).
export function layoutToGen(L0) {
  const L = validateLayout(L0); if (!L) return null;
  const isl = islandsOf(L);
  const anyHome = L.tiles.some((t) => t.home);
  const homeSet = new Set((anyHome ? L.tiles.filter((t) => t.home) : isl[0]).map((t) => hexKey(t.q, t.r)));
  const T = new Map();
  for (const t of L.tiles) {
    const k = hexKey(t.q, t.r);
    T.set(k, { q: t.q, r: t.r, terrain: t.t, ...(t.n ? { number: t.n } : {}), ...(isl.length > 1 && homeSet.has(k) ? { home: true } : {}), ...(t.t === 'sea' ? { keep: true } : {}) });
  }
  for (const t of L.tiles) if (isLand(t)) for (const [a, b] of neighbors(t.q, t.r)) if (!T.has(hexKey(a, b))) T.set(hexKey(a, b), { q: a, r: b, terrain: 'sea' });
  const main = L.tiles.filter((t) => isLand(t) && homeSet.has(hexKey(t.q, t.r))).map((t) => [t.q, t.r]);
  return { tiles: [...T.values()], harbors: L.harbors.map((h) => ({ ...h })), main };
}

// ---- share codes -------------------------------------------------------------------------------
// "H1" + players + tile count (2 chars) + 4 chars per tile (q, r, terrain|home, number) + 3 per harbor (q, r, side*6+type).
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ch = (i) => A[i], ix = (c) => A.indexOf(c);
export function encodeMap(L0) {
  const L = validateLayout(L0); if (!L) return null;
  let s = 'H1' + ch(L.players) + ch(L.tiles.length >> 6) + ch(L.tiles.length & 63);
  for (const t of L.tiles) s += ch(t.q + MAX_C) + ch(t.r + MAX_C) + ch(TERRAINS.indexOf(t.t) + (t.home ? 8 : 0)) + ch(t.n ? NUMBERS.indexOf(t.n) + 1 : 0);
  for (const h of L.harbors) s += ch(h.q + MAX_C) + ch(h.r + MAX_C) + ch(h.side * 6 + HARBOR_TYPES.indexOf(h.type));
  return s;
}
export function decodeMap(s) {
  if (typeof s !== 'string') return null;
  s = s.trim();
  if (!s.startsWith('H1') || s.length < 5 || s.length > 4 + 4 * MAX_TILES + 3 * 64 || [...s.slice(2)].some((c) => ix(c) < 0)) return null;
  const players = ix(s[2]), n = ix(s[3]) * 64 + ix(s[4]);
  if (5 + 4 * n > s.length || (s.length - 5 - 4 * n) % 3) return null;
  const tiles = [], harbors = [];
  let p = 5;
  for (let i = 0; i < n; i++, p += 4) {
    const ti = ix(s[p + 2]), ni = ix(s[p + 3]);
    const t = { q: ix(s[p]) - MAX_C, r: ix(s[p + 1]) - MAX_C, t: TERRAINS[ti & 7] };
    if (ti & 8) t.home = true;
    if (ni) t.n = NUMBERS[ni - 1];
    tiles.push(t);
  }
  for (; p < s.length; p += 3) { const v = ix(s[p + 2]); harbors.push({ q: ix(s[p]) - MAX_C, r: ix(s[p + 1]) - MAX_C, side: Math.floor(v / 6), type: HARBOR_TYPES[v % 6] }); }
  return validateLayout({ v: 1, players, tiles, harbors });
}

// ---- stats (map tool sidebar, tests) -------------------------------------------------------------
// pips: chance weight per resource. spots: pip total of each land intersection, best first.
// fairness: 0-100, how close each basic resource's pips are to the average (100 = all equal).
export function mapStats(L0) {
  const L = validateLayout(L0); if (!L) return null;
  const byTerrain = {}, pips = {}, tokens = {}, harbors = {}, spot = new Map();
  for (const t of L.tiles) {
    byTerrain[t.t] = (byTerrain[t.t] || 0) + 1;
    if (t.n) { tokens[t.n] = (tokens[t.n] || 0) + 1; const r = TERRAIN_RES[t.t]; pips[r] = (pips[r] || 0) + PIPS[t.n]; }
    if (t.t === 'sea') continue;
    const X = 2 * t.q + t.r, Y = 3 * t.r, w = t.n ? PIPS[t.n] : 0;   // the tile's corners, as in hex.js buildBoard
    for (const [a, b] of CORNER_OFF) { const k = ik(X + a, Y + b); spot.set(k, (spot.get(k) || 0) + w); }
  }
  for (const h of L.harbors) harbors[h.type] = (harbors[h.type] || 0) + 1;
  const spots = [...spot.values()].sort((a, b) => b - a);
  const basic = RES.map((r) => pips[r] || 0);
  const avg = basic.reduce((a, b) => a + b, 0) / 5;
  const dev = avg ? basic.reduce((a, b) => a + Math.abs(b - avg), 0) / 5 / avg : 1;
  return {
    land: L.tiles.filter(isLand).length, islands: islandCount(L), byTerrain, pips, tokens, harbors,
    bestSpot: spots[0] || 0, spots: spots.slice(0, 10), fairness: Math.max(0, Math.round(100 * (1 - dev))),
  };
}
