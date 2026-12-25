// Board generation for all module combinations. Uses only hex.js, constants.js and mapgen.js.
import { DIRS, CORNER_OFF, hexKey, hexDist, neighbors, hexCenter, hexesInRadius } from './hex.js';
import { RES, scaleFor } from './constants.js';
import { generateMap, layoutToGen } from './mapgen.js';

const RT = ['forest', 'hills', 'pasture', 'fields', 'mountains'];
const WEIGHTS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
const ORIGIN = { q: 0, r: 0 };
const is68 = (x) => x === 6 || x === 8;

export function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const rint = (rng, n) => Math.floor(rng() * n);
export const resourceList = (count, rng) => {
  const out = []; let bag = [];
  while (out.length < count) { if (!bag.length) bag = shuffle(RT.slice(), rng); out.push(bag.pop()); }
  return shuffle(out, rng);
};

function adjOf(hexes) {
  const idx = new Map(hexes.map((h, i) => [hexKey(h[0], h[1]), i]));
  return hexes.map((h) => neighbors(h[0], h[1]).map(([a, b]) => idx.get(hexKey(a, b))).filter((x) => x !== undefined));
}
function badIdx(nums, adj, strict) {
  const out = new Set();
  for (let i = 0; i < nums.length; i++) for (const j of adj[i]) if (j > i) {
    const a = nums[i], b = nums[j];
    if ((is68(a) && is68(b)) || (strict && a === b)) { out.add(i); out.add(j); }
  }
  return [...out];
}
// Shuffle + swap-repair. hexes: [[q,r]], pool: numbers (same length). Returns Map key->number.
export function assignShuffled(hexes, pool, rng) {
  const adj = adjOf(hexes);
  let nums = pool.slice();
  for (const strict of [true, false]) {
    for (let t = 0; t < (strict ? 2000 : 6000); t++) {
      nums = shuffle(pool.slice(), rng);
      for (let s = 0; s <= 80; s++) {
        const bad = badIdx(nums, adj, strict);
        if (!bad.length) return new Map(hexes.map((h, i) => [hexKey(h[0], h[1]), nums[i]]));
        const i = bad[rint(rng, bad.length)], j = rint(rng, nums.length);
        [nums[i], nums[j]] = [nums[j], nums[i]];
      }
    }
  }
  return new Map(hexes.map((h, i) => [hexKey(h[0], h[1]), nums[i]]));
}
// Probability-weighted constructive assignment.
export function assignWeighted(hexes, rng) {
  const adj = adjOf(hexes), nums = new Array(hexes.length).fill(0);
  const all = Object.keys(WEIGHTS).map(Number);
  for (const i of shuffle(hexes.map((_, i) => i), rng)) {
    const nb = adj[i].map((j) => nums[j]).filter(Boolean);
    let opts = all.filter((x) => !(is68(x) && nb.some(is68)) && !nb.includes(x));
    if (!opts.length) opts = all.filter((x) => !(is68(x) && nb.some(is68)));
    let tot = opts.reduce((s, x) => s + WEIGHTS[x], 0), roll = rng() * tot;
    nums[i] = opts[opts.length - 1];
    for (const x of opts) { roll -= WEIGHTS[x]; if (roll < 0) { nums[i] = x; break; } }
  }
  return new Map(hexes.map((h, i) => [hexKey(h[0], h[1]), nums[i]]));
}

function growBlob(count, rng) {
  const set = new Map([['0,0', [0, 0]]]);
  while (set.size < count) {
    let best = null, bs = 1e9; const seen = new Set();
    for (const [q, r] of set.values()) for (const [a, b] of neighbors(q, r)) {
      const k = hexKey(a, b);
      if (set.has(k) || seen.has(k)) continue;
      seen.add(k);
      const s = hexDist({ q: a, r: b }, ORIGIN) + rng() * 1.6;
      if (s < bs) { bs = s; best = [a, b]; }
    }
    set.set(hexKey(best[0], best[1]), best);
  }
  return [...set.values()];
}

function baseLand(size) {
  if (size === 'S') return hexesInRadius(2);
  if (size === 'L') return hexesInRadius(3);
  const out = [], counts = [3, 4, 5, 6, 5, 4, 3];
  counts.forEach((c, i) => {
    const r = i - 3, q0 = Math.floor(-(r + c - 1) / 2);
    for (let k = 0; k < c; k++) out.push([q0 + k, r]);
  });
  return out;
}
const BASE_POOL = { S: [4, 4, 4, 3, 3, 1], M: [6, 6, 6, 5, 5, 2], L: [7, 7, 7, 7, 7, 2] };
function basePool(size) {
  if (size === 'S') return [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12];
  const reps = size === 'M' ? 3 : 4;
  const p = [2, 2, 12, 12];
  for (let i = 0; i < reps; i++) p.push(3, 4, 5, 6, 8, 9, 10, 11);
  if (size === 'L') p.splice(p.indexOf(3), 1);
  return p;
}

// Place harbors on coast sides of `land` ([[q,r]]) facing visible sea.
export function placeHarbors(land, tileMap, count, rng) {
  const cands = [];
  for (const [q, r] of land) for (let i = 0; i < 6; i++) {
    const [dq, dr] = DIRS[i];
    const nb = tileMap.get(hexKey(q + dq, r + dr));
    if (!nb || nb.terrain !== 'sea') continue;
    const c = hexCenter(q, r), o = hexCenter(q + dq, r + dr);
    const X = 2 * q + r, Y = 3 * r, a = CORNER_OFF[i], b = CORNER_OFF[(i + 1) % 6];
    cands.push({ q, r, side: i, ang: Math.atan2((c.y + o.y) / 2, (c.x + o.x) / 2),
      v: [(X + a[0]) + ',' + (Y + a[1]), (X + b[0]) + ',' + (Y + b[1])] });
  }
  const used = new Set(), chosen = [];
  const ok = (c) => !chosen.includes(c) && !used.has(c.v[0]) && !used.has(c.v[1]);
  const take = (c) => { chosen.push(c); used.add(c.v[0]); used.add(c.v[1]); };
  const off = rng() * 2 * Math.PI / count;
  for (let k = 0; k < count; k++) {
    const t = -Math.PI + off + 2 * Math.PI * k / count;
    let best = null, bd = 1e9;
    for (const c of cands) {
      if (!ok(c)) continue;
      let d = Math.abs(c.ang - t) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < bd) { bd = d; best = c; }
    }
    if (best) take(best);
  }
  for (const c of shuffle(cands.slice(), rng)) if (chosen.length < count && ok(c)) take(c);
  if (chosen.length < count) return null;
  chosen.sort((a, b) => a.ang - b.ang);
  const anyN = Math.round(0.45 * count), types = Array(anyN).fill('any');
  const start = 2; // extra specific harbors start with wool, as in the 5-6 extension
  for (let i = 0; types.length < count; i++) types.push(RES[(start + i) % 5]);
  shuffle(types, rng);
  return chosen.map((c, i) => ({ q: c.q, r: c.r, side: c.side, type: types[i] }));
}

function build(config, n, rng) {
  const m = (config && config.modules) || {};
  const sc = scaleFor(n);
  const T = new Map();
  const add = (q, r, terrain, extra) => T.set(hexKey(q, r), { q, r, terrain, ...extra });
  const seas = !!m.seafarers;
  const uncharted = seas && m.seaMap === 'fog';
  let main = [], outer = [], hidden = [], harborCount = sc.harbors;
  const desertsN = Math.ceil(n / 4), goldN = Math.ceil(n / 3);

  if (!seas) {
    main = baseLand(sc.size);
    const pool = [];
    ['forest', 'pasture', 'fields', 'hills', 'mountains', 'desert'].forEach((t, i) => {
      for (let k = 0; k < BASE_POOL[sc.size][i]; k++) pool.push(t);
    });
    shuffle(pool, rng);
    const numbered = main.filter((_, i) => pool[i] !== 'desert');
    const nums = assignShuffled(numbered, basePool(sc.size), rng);
    main.forEach(([q, r], i) => add(q, r, pool[i], pool[i] === 'desert' ? {} : { number: nums.get(hexKey(q, r)) }));
    for (const [q, r] of main) for (const [a, b] of neighbors(q, r)) if (!T.has(hexKey(a, b))) add(a, b, 'sea');
  } else {
    harborCount = n + 3;
    main = growBlob(Math.round(uncharted ? 3.5 * n + 2 : 3.5 * n + 3), rng);
    const landKeys = new Set(main.map(([q, r]) => hexKey(q, r)));
    const landKeysMain = new Set(landKeys);
    const maxD = Math.max(...main.map(([q, r]) => hexDist({ q, r }, ORIGIN)));
    const terr = new Map();
    if (!uncharted) {
      let remaining = Math.round(2.5 * n); const sizes = [];
      while (remaining >= 2) {
        let s = Math.min(remaining, 2 + rint(rng, 3));
        if (remaining - s === 1) s = s < 4 ? s + 1 : s - 1;
        sizes.push(s); remaining -= s;
      }
      for (const size of sizes) {
        for (let att = 0; att < 600; att++) {
          const R = maxD + 3 + Math.floor(att / 25);
          const seed = [rint(rng, 2 * R + 1) - R, rint(rng, 2 * R + 1) - R];
          const isl = new Map(), valid = (q, r) => {
            const k = hexKey(q, r);
            if (landKeys.has(k) || isl.has(k) || hexDist({ q, r }, ORIGIN) > R) return false;
            return neighbors(q, r).every(([a, b]) => { const kk = hexKey(a, b); return !landKeys.has(kk) || isl.has(kk); });
          };
          if (!valid(seed[0], seed[1]) || hexDist({ q: seed[0], r: seed[1] }, ORIGIN) < maxD + 2) continue;
          // validity of neighbors must hold against other land only; recheck on growth
          isl.set(hexKey(seed[0], seed[1]), seed);
          let stuck = false;
          while (isl.size < size) {
            const fr = [];
            for (const [q, r] of isl.values()) for (const [a, b] of neighbors(q, r)) {
              if (valid(a, b) && hexDist({ q: a, r: b }, ORIGIN) >= maxD + 2) fr.push([a, b]);
            }
            if (!fr.length) { stuck = true; break; }
            const t = fr[rint(rng, fr.length)]; isl.set(hexKey(t[0], t[1]), t);
          }
          if (stuck) continue;
          for (const [k, h] of isl) { landKeys.add(k); outer.push(h); }
          break;
        }
      }
      const golds = shuffle(outer.slice(), rng).slice(0, goldN);
      for (const [q, r] of golds) terr.set(hexKey(q, r), 'gold');
    }
    const deserts = shuffle(main.slice(), rng).slice(0, desertsN);
    for (const [q, r] of deserts) terr.set(hexKey(q, r), 'desert');
    const rest = [...main, ...outer].filter(([q, r]) => !terr.has(hexKey(q, r)));
    const rl = resourceList(rest.length, rng);
    rest.forEach(([q, r], i) => terr.set(hexKey(q, r), rl[i]));
    const vis = [...main, ...outer].filter(([q, r]) => terr.get(hexKey(q, r)) !== 'desert');
    const nums = assignWeighted(vis, rng);
    for (const [q, r] of [...main, ...outer]) {
      const k = hexKey(q, r), t = terr.get(k);
      add(q, r, t, { ...(t === 'desert' ? {} : { number: nums.get(k) }), ...(landKeysMain.has(k) ? { home: true } : {}) });
    }
    if (!uncharted) {
      const R = Math.max(...[...main, ...outer].map(([q, r]) => hexDist({ q, r }, ORIGIN))) + 1;
      for (const [q, r] of hexesInRadius(R)) if (!T.has(hexKey(q, r))) add(q, r, 'sea');
    } else {
      const dist = (q, r) => Math.min(...main.map(([a, b]) => hexDist({ q, r }, { q: a, r: b })));
      const want = Math.ceil(4.5 * n);
      let R = maxD + 2, fog;
      for (;; R++) {
        fog = hexesInRadius(R).filter(([q, r]) => dist(q, r) >= 2);
        if (fog.length >= want) break;
      }
      for (const [q, r] of hexesInRadius(R)) if (!T.has(hexKey(q, r)) && dist(q, r) === 1) add(q, r, 'sea');
      for (const [q, r] of hexesInRadius(R + 1)) if (!T.has(hexKey(q, r)) && hexDist({ q, r }, ORIGIN) === R + 1) add(q, r, 'sea');
      shuffle(fog, rng);
      const landN = Math.max(goldN, Math.round(0.55 * fog.length));
      hidden = fog.slice(0, landN);
      const ht = new Map();
      hidden.slice(0, goldN).forEach(([q, r]) => ht.set(hexKey(q, r), 'gold'));
      const hrest = hidden.filter(([q, r]) => !ht.has(hexKey(q, r)));
      const hl = resourceList(hrest.length, rng);
      hrest.forEach(([q, r], i) => ht.set(hexKey(q, r), hl[i]));
      const hn = assignWeighted(hidden, rng);
      for (const [q, r] of fog) {
        const k = hexKey(q, r);
        add(q, r, 'fog', { hidden: ht.has(k) ? { terrain: ht.get(k), number: hn.get(k) } : { terrain: 'sea' } });
      }
    }
  }

  const harbors = placeHarbors(main, T, harborCount, rng);
  if (!harbors) return null;
  return { tiles: [...T.values()], harbors, main };
}

export function generateBoard(config, n, rng = Math.random) {
  const m = (config && config.modules) || {};
  if (m.seafarers && m.seaMap !== 'fog') {
    for (let i = 0; i < 20; i++) {
      try { const g = layoutToGen(generateMap({ shape: 'islands', players: n }, rng)); if (g) return g; } catch { /* fall back */ }
    }
  }
  for (let i = 0; i < 100; i++) { const b = build(config, n, rng); if (b) return b; }
  throw new Error('board generation failed');
}
