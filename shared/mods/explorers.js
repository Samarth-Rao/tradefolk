// Exploration expansion (Explorers & Pirates): a home island, two unexplored areas, movable ships carrying settlers and
// crews, gold, a pirate ship, pirate lairs, fish shoals + council, spice villages. Reference: docs/rules/explorers.md.
// Module state lives in s.mod.explorers (plain JSON). Ships are module pieces (not s.ships).
import { RES, TERRAIN_RES } from '../constants.js';
import { N, t } from '../names.js';
import * as R from '../rules.js';
import { assignWeighted, resourceList, shuffle } from '../boards.js';
import { hexKey, hexDist, neighbors, hexesInRadius } from '../hex.js';

const ID = 'explorers';
const SCEN = {
  landHo: { vp: 8, lairs: 0, fish: 0, spice: 0, pirate: 0 },
  lairs: { vp: 12, lairs: 1, fish: 0, spice: 0, pirate: 1 },
  fish: { vp: 15, lairs: 1, fish: 1, spice: 0, pirate: 1 },
  spices: { vp: 15, lairs: 0, fish: 1, spice: 1, pirate: 1 },
  full: { vp: 17, lairs: 1, fish: 1, spice: 1, pirate: 1 },
};
const ADVS = ['swift', 'pirateBonus', 'fastGold'];
const ADV_KEY = { swift: 'swiftVoyage', pirateBonus: 'pirateBonus', fastGold: 'fastGold' };
const MISSIONS = [['lairs', 'lairsMission'], ['fish', 'fishMission'], ['spice', 'spiceMission']];
const COST = { ship: { wood: 1, wool: 1 }, crew: { stone: 1, wool: 1 }, harbor: { grain: 2, stone: 2 } };
const SIZE = { settler: 2, fish: 2, crew: 1, spice: 1 };

const scName = (cfg) => (cfg.modules && SCEN[cfg.modules.exScenario] ? cfg.modules.exScenario : 'landHo');
const scOf = (sv) => SCEN[scName(sv.config)];
const st = (sv) => sv.mod[ID];
const hand = (sv, p) => (sv.you === p && sv.hand ? sv.hand : (sv.players[p].hand || {}));
const holdOf = (sh) => sh.cargo.reduce((a, c) => a + SIZE[c], 0);
const TRACK_VP = { lairs: [0, 1, 1, 2, 2, 2, 3, 3], fish: [0, 1, 1, 2, 2, 2, 3, 3], spice: [0, 1, 1, 2, 2, 3, 3] };
const markerVp = (key, k) => { const a = TRACK_VP[key]; return a[Math.min(k, a.length - 1)]; };
const afford = R.canAfford;

function sizes(n) {
  if (n <= 4) return { R: 2, per: 25, lair: 3, shoal: 3, spice: 3, hauls: 6 };
  if (n <= 6) return { R: 3, per: 33, lair: 4, shoal: 4, spice: 3, hauls: 10 };
  return { R: 3, per: 41, lair: 5, shoal: 5, spice: 4, hauls: 14 };
}

// ------------------------------------------------------------------ board
function layout(Rh, per, rng) {
  let ra = 1;
  while (3 * ra * (ra + 1) + 1 < per) ra++;
  const O = { q: 0, r: 0 };
  const ang = (q, r) => Math.abs(Math.atan2(1.5 * r, (Math.sqrt(3) / 2) * (2 * q + r)) + (40 * Math.PI) / 180);
  const area = (c) => hexesInRadius(ra + 1).map(([a, b]) => [c[0] + a, c[1] + b])
    .map((h) => [h, hexDist({ q: h[0], r: h[1] }, { q: c[0], r: c[1] }) + rng() * 0.9]).sort((x, y) => x[1] - y[1]).slice(0, per).map((x) => x[0]);
  for (let D = Rh + ra + 2; D < 60; D++) {
    const ring = hexesInRadius(D).filter(([q, r]) => hexDist({ q, r }, O) === D && r < 0).sort((a, b) => ang(a[0], a[1]) - ang(b[0], b[1]));
    for (const c of ring.slice(0, 4)) {
      const north = area(c), south = area([c[0] + c[1], -c[1]]);
      const okHome = [...north, ...south].every(([q, r]) => hexDist({ q, r }, O) >= Rh + 2);
      const okSep = north.every(([a, b]) => south.every(([x, y]) => hexDist({ q: a, r: b }, { q: x, r: y }) >= 3));
      if (okHome && okSep) return [north, south];
    }
  }
  throw new Error('explorers layout failed');
}

function board(gen, { cfg, n, rng }) {
  const sc = SCEN[scName(cfg)], Z = sizes(n);
  const T = new Map();
  const add = (q, r, terrain, extra) => T.set(hexKey(q, r), { q, r, terrain, ...extra });
  const home = hexesInRadius(Z.R);
  const rl = resourceList(home.length, rng), nums = assignWeighted(home, rng);
  home.forEach(([q, r], i) => add(q, r, rl[i], { number: nums.get(hexKey(q, r)), home: true }));
  const areas = layout(Z.R, Z.per, rng);
  const plan = [], numbered = [];
  const shoalNo = new Map(); let dice = []; // fishRoll uses one die: 1 to 6, every number once before any repeats
  areas.forEach((hexes, ai) => {
    const list = shuffle(hexes.slice(), rng);
    let i = 0;
    const take = (k) => list.slice(i, (i += k));
    const lairs = sc.lairs ? take(Z.lair) : [], shoals = sc.fish ? take(Z.shoal) : [], spices = sc.spice ? take(Z.spice) : [];
    const seas = take(Math.round(list.length * 0.2)), terr = list.slice(i);
    const tr = resourceList(terr.length, rng);
    terr.forEach((h, k) => { plan.push([h, ai, tr[k], null]); numbered.push(h); });
    lairs.forEach((h) => { plan.push([h, ai, 'gold', 'lair']); numbered.push(h); });
    shoals.forEach((h) => { plan.push([h, ai, 'sea', 'shoal']); if (!dice.length) dice = shuffle([1, 2, 3, 4, 5, 6], rng); shoalNo.set(hexKey(...h), dice.pop()); });
    spices.forEach((h) => plan.push([h, ai, 'desert', 'spice']));
    seas.forEach((h) => plan.push([h, ai, 'sea', null]));
  });
  const an = assignWeighted(numbered, rng);
  for (const [[q, r], ai, terrain, kind] of plan) {
    const number = kind === 'shoal' ? shoalNo.get(hexKey(q, r)) : an.get(hexKey(q, r));
    add(q, r, 'fog', { hidden: { terrain, number: number && (terrain !== 'sea' || kind === 'shoal') ? number : null, kind, area: ai } });
  }
  add(Z.R + 1, 0, 'sea', { council: true });
  const maxD = Math.max(...[...T.values()].map((x) => hexDist(x, { q: 0, r: 0 })));
  for (const [q, r] of hexesInRadius(maxD + 2)) if (!T.has(hexKey(q, r))) add(q, r, 'sea');
  return { tiles: [...T.values()], harbors: [], main: home };
}

// ------------------------------------------------------------------ pure helpers (work on state or client view)
const sail = (B, e) => B.edges[e].hexes.some((h) => B.hexes[h].terrain === 'sea');
const shipsOn = (m, e) => m.ships.filter((x) => x.e === e).length;
const pirAdj = (B, pir, e) => pir != null && B.edges[e].hexes.includes(pir);
const ownHarbor = (sv, p, v) => !!(sv.buildings[v] && sv.buildings[v].p === p && sv.buildings[v].kind === 'harbor');
const advCount = (m, p, adv) => Object.values(m.villages).filter((x) => x.adv === adv && x.crews.includes(p)).length;
const basePts = (m, p) => 4 + Math.min(2, advCount(m, p, 'swift'));

function bfs(B, starts, maxd, skip) {
  const dist = new Map(), via = new Map(), q = [];
  for (const s0 of starts) { dist.set(s0, 0); q.push(s0); }
  for (let i = 0; i < q.length; i++) {
    const e = q[i], d = dist.get(e);
    if (d >= maxd) continue;
    for (const u of B.edges[e].v) for (const f of B.vertices[u].edges) {
      if (dist.has(f) || !sail(B, f) || (skip && skip(f))) continue;
      dist.set(f, d + 1); via.set(f, u); q.push(f);
    }
  }
  return { dist, via };
}

// Edges ship `sh` can reach with `pts` points: Map edge -> { d, trib, via }.
function reach(sv, p, sh, pts) {
  const B = sv.board, m = st(sv), pir = sv.pirate, out = new Map();
  const exempt = pir == null || m.pirateOwner === p || !!(m.move && m.move.paid[sh.id]);
  const all = bfs(B, [sh.e], pts);
  const free = exempt ? all : (pirAdj(B, pir, sh.e) ? { dist: new Map([[sh.e, 0]]), via: new Map() } : bfs(B, [sh.e], pts, (f) => pirAdj(B, pir, f)));
  for (const [f, d] of all.dist) {
    if (f !== sh.e && shipsOn(m, f) >= 2) continue;
    const fd = free.dist.get(f);
    out.set(f, { d: fd != null ? fd : d, trib: fd == null, via: fd != null ? free.via.get(f) : all.via.get(f) });
  }
  return out;
}

const ptsOf = (sv, p, sh) => { const m = st(sv); return m.move && m.move.pts[sh.id] != null ? m.move.pts[sh.id] : basePts(m, p); };
const isHomeVertex = (sv, v) => sv.board.vertices[v].hexes.some((h) => sv.board.hexes[h].home);
function siteErr(sv, v) {
  const B = sv.board;
  if (!B.vertices[v].hexes.some((h) => R.isLandHex(B.hexes[h]))) return 'No land there';
  if (!R.distanceOk(sv, v) || (sv.vblocked && sv.vblocked[v])) return 'Too close or blocked';
  return null;
}
const settleErr = (sv, p, v) => siteErr(sv, v) || (R.piecesLeft(sv, p).settlement <= 0 ? 'No settlements left' : null);
const pirateHexes = (sv) => st(sv).pBase.filter((h) => sv.board.hexes[h].terrain === 'sea' && h !== sv.pirate);

// Validate one movement-phase operation (shared by actions, UI and bot). Returns an error string or null.
function chk(sv, p, a) {
  const m = st(sv), B = sv.board, mv = m.move;
  if (sv.phase !== 'explorers.move' || sv.current !== p || !mv) return 'Not your movement phase';
  const sh = m.ships.find((x) => x.id === a.ship);
  if (!sh || sh.p !== p) return t('Not your {ship}');
  const bv = B.vertices[sh.bow];
  switch (a.type) {
    case 'explorers.load':
      if (a.what !== 'settler' && a.what !== 'crew') return 'Bad cargo';
      if (!ownHarbor(sv, p, sh.bow)) return t('The {ship} must point at your {harborSettlement}');
      if (!(m.store[p][a.what] > 0)) return t('None waiting in the {harbor}');
      return holdOf(sh) + SIZE[a.what] > 2 ? 'The hold is full' : null;
    case 'explorers.unload':
      if (a.what !== 'settler' && a.what !== 'crew') return 'Bad cargo';
      if (!ownHarbor(sv, p, sh.bow)) return t('The {ship} must point at your {harborSettlement}');
      return sh.cargo.includes(a.what) ? null : 'Not on board';
    case 'explorers.settle':
      return sh.cargo.includes('settler') ? settleErr(sv, p, sh.bow) : t('No {settler} on board');
    case 'explorers.fish':
      if (holdOf(sh) > 0) return 'The hold is not empty';
      return bv.hexes.some((h) => m.shoals[h] && m.shoals[h].haul) ? null : 'No catch here';
    case 'explorers.deliver':
      if (!m.council || !m.council.docks.includes(sh.bow)) return t('Not at the {council}');
      return sh.cargo.some((c) => c === 'fish' || c === 'spice') ? null : 'Nothing to deliver';
    case 'explorers.lair': {
      const l = m.lairs[a.hex];
      if (!sh.cargo.includes('crew')) return t('No {crew} on board');
      if (!l || l.captured || !bv.hexes.includes(a.hex)) return t('Not at {a:pirateLair}');
      return l.crews.length >= 3 ? 'Already full' : null;
    }
    case 'explorers.pickup': {
      const l = m.lairs[a.hex];
      if (!l || !l.captured || !bv.hexes.includes(a.hex) || !l.crews.includes(p)) return t('No {crew} of yours here');
      return holdOf(sh) + SIZE.crew > 2 ? 'The hold is full' : null;
    }
    case 'explorers.spice': {
      const vl = m.villages[a.hex];
      if (!vl || !bv.hexes.includes(a.hex) || vl.sacks <= 0) return t('Nothing to load here');
      if (vl.crews.includes(p)) return 'You already took a sack here';
      return sh.cargo.includes('crew') ? null : t('Needs {a:crew}');
    }
    case 'explorers.chase':
      if (sv.pirate == null || m.pirateOwner === p || !bv.hexes.includes(sv.pirate)) return t('Not next to the {pirate}');
      return mv.moved[sh.id] || mv.chased[sh.id] ? 'Already moved' : null;
    case 'explorers.extra':
      if (mv.extra[sh.id]) return 'Already used';
      // A move ends on a discovery, or when another ship starts to move.
      if ((mv.ended && mv.ended[sh.id]) || (mv.moved[sh.id] && mv.cur !== sh.id)) return 'Already moved';
      return (hand(sv, p).wool || 0) >= 1 ? null : t('Needs 1 {wool}');
    case 'explorers.move': {
      if (!Number.isInteger(a.to) || !B.edges[a.to]) return 'Bad edge';
      const pts = ptsOf(sv, p, sh), r = reach(sv, p, sh, pts).get(a.to);
      if (!r) return t('The {ship} cannot sail there');
      if (a.bow != null && !B.edges[a.to].v.includes(a.bow)) return 'Bad end';
      if (r.trib && (m.gold[p] || 0) < 1) return t('Pay 1 {goldCoin} tribute to the {pirate}');
      return null;
    }
  }
  return 'Unknown';
}

function syncBlocks(s) {
  const m = st(s), B = s.board;
  s.vblocked = {}; s.eblocked = {};
  if (m.setupRound1) for (const v of B.vertices) {
    if (v.hexes.some((h) => R.isLandHex(B.hexes[h])) && !v.hexes.some((h) => B.hexes[h].terrain === 'sea')) s.vblocked[v.id] = true;
  }
  for (const hid of Object.keys(m.lairs)) {
    if (m.lairs[hid].captured) continue;
    for (const v of B.hexes[hid].corners) s.vblocked[v] = true;
    for (const e of B.hexes[hid].sides) s.eblocked[e] = true;
  }
}

// ------------------------------------------------------------------ state helpers
const gain = (s, ctx, p, k, why) => {
  if (k <= 0) return;
  st(s).gold[p] += k; st(s).rollGold[p] += k;
  ctx.log(s, p, `${ctx.nm(s, p)} takes ${k} ${ctx.N('goldCoin', k)}${why ? ' ' + why : ''}.`);
};

function discover(s, ctx, p, vertex) {
  const B = s.board, m = st(s);
  const ids = B.vertices[vertex].hexes.filter((h) => B.hexes[h].terrain === 'fog');
  if (!ids.length) return false;
  ctx.revealAround(s, p, ids, false);
  for (const hid of ids) {
    const h = B.hexes[hid], sec = m.secret[hid] || {};
    if (sec.kind === 'lair') { m.lairs[hid] = { crews: [], captured: false }; gain(s, ctx, p, 2, ctx.t('for finding {a:pirateLair}')); }
    else if (sec.kind === 'shoal') { m.shoals[hid] = { n: h.number, haul: false }; gain(s, ctx, p, 2, ctx.t('for finding {a:fishingGround}')); }
    else if (sec.kind === 'spice') { h.number = null; m.villages[hid] = { sacks: s.players.length, crews: [], adv: sec.adv }; gain(s, ctx, p, 2, ctx.t('for finding {a:spiceVillage}')); }
    else if (h.terrain === 'sea') gain(s, ctx, p, 2, ctx.t('for finding open {sea}'));
    else if (TERRAIN_RES[h.terrain] && ctx.give(s, p, TERRAIN_RES[h.terrain], 1)) ctx.log(s, p, `${ctx.nm(s, p)} gets 1 ${ctx.N(TERRAIN_RES[h.terrain])} for the discovery.`);
  }
  syncBlocks(s);
  return true;
}

function fishRoll(s, ctx) {
  const m = st(s);
  if (!scOf(s).fish || !Object.keys(m.shoals).length) return;
  const d = ctx.d6();
  const hits = Object.keys(m.shoals).map(Number).filter((h) => m.shoals[h].n === d && !m.shoals[h].haul && s.pirate !== h);
  if (hits.length && m.hauls > 0) {
    const h = hits[Math.floor(Math.random() * hits.length)];
    m.shoals[h].haul = true; m.hauls--;
    ctx.log(s, null, `${ctx.t('{A:fishHaul} appears')} (${d}).`);
  }
}

function resolveLairs(s, ctx) {
  const m = st(s);
  for (const hid of Object.keys(m.lairs).map(Number)) {
    const l = m.lairs[hid];
    if (l.captured || l.crews.length < 3) continue;
    const who = [...new Set(l.crews)];
    l.captured = true;
    ctx.log(s, null, ctx.t(`{pirateLair} captured by ${who.map((p) => ctx.nm(s, p)).join(', ')}!`));
    for (const p of who) { gain(s, ctx, p, 2, ctx.t('for the {pirateLair}')); m.track.lairs[p]++; }
    let hero = who[0];
    if (who.length > 1) {
      let cand = who;
      for (let g = 0; g < 6 && cand.length > 1; g++) {
        const sc = cand.map((p) => [p, ctx.d6() + l.crews.filter((x) => x === p).length]);
        const mx = Math.max(...sc.map((x) => x[1]));
        cand = sc.filter((x) => x[1] === mx).map((x) => x[0]);
        if (cand.length > 1) { const mc = Math.max(...cand.map((p) => l.crews.filter((x) => x === p).length)); cand = cand.filter((p) => l.crews.filter((x) => x === p).length === mc); }
      }
      hero = cand[0];
    }
    m.track.lairs[hero]++;
    ctx.log(s, hero, `${ctx.nm(s, hero)} is the hero.`);
    l.crews.splice(l.crews.indexOf(hero), 1); // back to the supply
  }
  syncBlocks(s);
}

function shipBuildEdges(s, p) {
  const m = st(s), B = s.board, out = new Map();
  for (const k of Object.keys(s.buildings)) {
    if (!ownHarbor(s, p, k)) continue;
    for (const e of B.vertices[k].edges) if (sail(B, e) && shipsOn(m, e) < 2 && !out.has(e)) out.set(e, Number(k));
  }
  return out;
}
const harborVerts = (sv, p) => Object.keys(sv.buildings).map(Number).filter((v) => ownHarbor(sv, p, v));
const countOf = (m, p) => ({
  ships: m.ships.filter((x) => x.p === p).length,
  settlers: m.store[p].settler + m.ships.filter((x) => x.p === p).reduce((a, x) => a + x.cargo.filter((c) => c === 'settler').length, 0),
  crews: m.store[p].crew + m.ships.filter((x) => x.p === p).reduce((a, x) => a + x.cargo.filter((c) => c === 'crew').length, 0)
    + Object.values(m.lairs).reduce((a, l) => a + l.crews.filter((c) => c === p).length, 0) + Object.values(m.villages).filter((v) => v.crews.includes(p)).length,
});
function upgradable(sv, p) {
  const B = sv.board, m = st(sv);
  if (Object.values(sv.buildings).filter((b) => b.p === p && b.kind === 'harbor').length >= 4) return [];
  return Object.keys(sv.buildings).map(Number).filter((v) => sv.buildings[v].p === p && sv.buildings[v].kind === 'settlement'
    && B.vertices[v].hexes.some((h) => B.hexes[h].terrain === 'sea') && B.vertices[v].edges.some((e) => sail(B, e)));
}

/** A ship's number among its owner's. */
const shipNo = (m, sh) => m.ships.filter((x) => x.p === sh.p).indexOf(sh) + 1;
/** How often p used {fastGold} this turn. */
function fastUsed(s, p) { const u = st(s).fastUsed; return u && u.turn === s.turn && u.p === p ? u.n : 0; }
function buyCap(s, p) { const m = st(s); return m.buys.turn === s.turn && m.buys.p === p ? m.buys.n : 0; }

// ------------------------------------------------------------------ rulebook
const G = { ship: 'piece:ship', settler: 'mod:settler', crew: 'mod:crew', lair: 'mod:lair', fish: 'mod:fish', spice: 'mod:spice', coin: 'mod:coin', flag: 'mod:flag', pirate: 'piece:pirate' };

const kinds = { harbor: { vp: 2, prod: 1, name: 'harborSettlement' } };
function help(ctx) {
  const sc = scOf({ config: ctx.cfg || {} });
  const pts = basePts({ villages: {} }, 0), lairCrews = 3, askGold = 2, upg = 4, shipMax = 3, setMax = 2, crewMax = 9, hold = 2, cap = 2, extraPts = 2, extraWool = 1;
  return [
    { title: 'What changes', g: G.ship,
      intro: 'You sail from a home island to explore {fog}. The core rules stay, with these changes.',
      changes: [
        ['piece:city', '{city+s}', 'Upgrade {a:settlement}', 'None. Upgrade to {a:harborSettlement} instead'],
        ['card:action', '{devCard+s}', 'Buy and play them', 'None'],
        ['ui:trophy', '{longestRoad} and {largestArmy}', 'Each gives 2 {vp}', 'Not used'],
        ['piece:settlement', 'Start', '2 {settlement+s} and 2 {road+s}', '{A:harborSettlement}, then {a:settlement}, no {road+s}, and {a:ship} with {a:settler}'],
        ['harbor:any:3', '{bank} trade', '4 for 1, better at {harbor+s}', '3 for 1 for everyone'],
        ['mod:coin', '{goldCoin}', 'None', 'A new currency. Pay 2 for any 1 resource'],
        ['piece:robber', 'On a 7', 'Move the {robber}', 'Place the {pirate} on {a:sea} hex'],
        ['ui:trophy', 'Win at', '10 {vp}', sc.vp + ' {vp} in this scenario'],
      ] },
    { title: 'Ships', g: G.ship, intro: 'You build ships next to your {harborSettlement+s}. You move them after trading and building.',
      items: [
        { g: G.ship, name: '{ship+s}', tag: shipMax + ' each', cost: COST.ship, text: ['Build next to your {harborSettlement}. A route holds at most 2 {ship+s}.', 'Each {ship} sails ' + pts + ' steps per turn along {sea} routes. Turning is free.'] },
        { g: 'res:wool', name: 'Extra steps', tag: '+' + extraPts, cost: { wool: extraWool }, text: `Once per {ship} per turn, pay ${extraWool} {wool} for ${extraPts} more steps.` },
        { g: 'ui:crate', name: 'Cargo', text: [`The hold fits ${hold} small things or 1 large one.`, '{A:settler} or {fishHaul} is large. {A:crew} or {spice} is small.'] },
        { g: 'ui:crate', name: 'Load and unload', text: 'Do it when the {ship} points at your {harborSettlement}. It costs no steps.' },
      ] },
    { title: 'People', under: true, g: G.settler, intro: '{settler+s} and {crew+s} wait at your {harborSettlement+s} until {a:ship} takes them.',
      items: [
        { g: G.settler, name: '{settler+s}', tag: setMax + ' each', cost: ctx.costs && ctx.costs.settlement || { brick: 1, wood: 1, grain: 1, wool: 1 }, text: 'Ship one to new land. It becomes a free {settlement} where the {ship} points.' },
        { g: G.crew, name: '{crew+s}', tag: crewMax + ' each', cost: COST.crew, text: ['{crew+s} capture {pirateLair+s} and settle {spiceVillage+s}.', 'They stay where they are placed.'] },
      ] },
    { title: '{harborSettlement+s}', under: true, g: 'piece:settlement',
      intro: 'Upgrade a coastal {settlement}. You can own up to ' + upg + '.',
      items: [
        { g: 'piece:settlement', name: '{harborSettlement}', tag: kinds.harbor.vp + ' {vp}', cost: COST.harbor, text: ['Makes ' + kinds.harbor.prod + ' resource per roll, like {a:settlement}.', 'Ships load and unload here.'] },
      ] },
    { title: 'Discovery', g: 'tile:fog',
      intro: '{a:ship} whose bow points at a corner of {a:fog} hex turns it over. That ends the {ship}\'s move.',
      items: [
        { g: 'tile:fog', name: '{fog}', text: 'The hex flips face up and gets its number.' },
        { g: 'res:grain', name: 'Land found', tag: '1 resource', text: 'You get 1 resource of that land.' },
        { g: 'tile:sea', name: '{sea}, {fishingGround}, {gold}, {spiceVillage}', tag: '2 {goldCoin}', text: 'Any hex that is not land pays 2 {goldCoin}.' },
      ] },
    { title: '{goldCoin}', under: true, g: G.coin, intro: '{goldCoin} is a second currency. You can trade it with players.',
      items: [
        { g: G.coin, name: 'Earn', text: ['1 {goldCoin} when a roll (not a 7) gives you nothing.', '2 {goldCoin} for each new {sea}, {fishingGround}, {pirateLair} or {spiceVillage} hex.', '2 {goldCoin} from {a:gold} per {settlement} on its number.', '2 {goldCoin} for each {pirateLair} you help capture.', 'Everyone starts with 2 {goldCoin}.'] },
        { g: 'res:wool', name: 'Buy', tag: '2 for 1', text: `Pay ${askGold} {goldCoin} for any resource, up to ${cap} times a turn.` },
        { g: G.coin, name: 'Sell', tag: '3 for 1', text: 'Return 3 of one resource for 1 {goldCoin}.' },
      ] },
    { title: '{pirate}', g: G.pirate, intro: 'Every 7 places the {pirate} on open {sea}. It stands in the way.',
      items: [
        { g: G.pirate, name: 'Placing', text: ['Take 1 card from a player with {a:ship} next to it.', 'If none has cards, take 1 {goldCoin}.', 'A new 7 moves it. It starts away from the home island.'] },
        { g: G.coin, name: 'Tribute', tag: '1 {goldCoin}', text: 'Sail through its hex and pay 1 {goldCoin} per {ship}. Its owner pays nothing.' },
        { g: 'die:red:6', name: 'Chase away', tag: '6', text: '{a:ship} next to it that has not moved rolls a die. On a 6 you remove it and place your own.' },
      ] },
    { title: '{scLairs}', under: true, g: G.lair, intro: 'Mission: {lairsMission}. Win at ' + SCEN.lairs.vp + ' {vp}.',
      items: [
        { g: G.lair, name: '{pirateLair}', text: 'A hidden {gold} that holds pirates. No building next to it until it is captured.' },
        { g: G.crew, name: '{capture}', tag: lairCrews + ' {crew+s}', text: 'Place {crew+s} from {a:ship} pointing at the lair. Players can share it. {crew+s} left over stay and can sail home later.' },
        { g: G.coin, name: 'Reward', tag: askGold + ' {goldCoin}', text: 'Each helper gets 2 {goldCoin} and 1 step on the track. The hex then pays {goldCoin}.' },
        { g: 'die:red:6', name: 'Hero', tag: '+1 step', text: 'Each helper rolls a die plus their {crew+s}. The top roll gets 1 more step and returns 1 {crew} to the supply.' },
      ] },
    { title: '{scFish}', g: G.fish, intro: 'Mission: {fishMission}. Win at ' + SCEN.fish.vp + ' {vp}.',
      items: [
        { g: 'tile:sea', name: '{fishingGround}', text: 'A numbered {sea} hex. Each turn a die roll can put {a:fishHaul} on the matching one.' },
        { g: G.fish, name: '{fishHaul}', text: 'An empty {ship} loads it. The {pirate} on that hex removes it.' },
        { g: G.flag, name: '{council}', text: 'Bring the haul to a dock to gain 1 step on the track.' },
      ] },
    { title: '{scSpices}', g: G.spice, intro: 'Mission: {spiceMission}. Win at ' + SCEN.spices.vp + ' {vp}.',
      items: [
        { g: G.spice, name: '{spiceVillage}', text: 'Holds one {spice} per player. Each player leaves {a:crew} there for good and loads 1 {spice}.' },
        { g: G.flag, name: '{council}', text: 'Bring each {spice} to a dock for 1 step on the track.' },
        { g: 'ui:ship', name: '{swiftVoyage}', tag: '+1 step', text: 'Your ships sail 1 more step. Both villages give 2.' },
        { g: G.pirate, name: '{pirateBonus}', text: 'Chase the {pirate} on a 5 or 6. Both villages: 4, 5 or 6.' },
        { g: G.coin, name: '{fastGold}', tag: '1 for 1', text: 'Sell 1 card for 1 {goldCoin}, once per turn for each {spiceVillage} with this advantage that you hold.' },
      ] },
    { title: '{scFull}', g: 'ui:trophy', intro: 'All missions and rules together. Win at ' + SCEN.full.vp + ' {vp}.',
      items: [
        { g: 'ui:trophy', name: 'Mission track', text: 'Each step on a track can score: 1, 1, 2, 2, 2, 3, 3 {vp} (spices: 1, 1, 2, 2, 3, 3).' },
        { g: 'ui:star', name: 'Mission card', tag: '1 {vp}', text: 'The only player furthest along a mission holds its card.' },
      ] },
    { title: 'More players', g: 'ui:anchor',
      table: { byCount: true, title: 'Board', rows: [
        { g: 'tile:fog', label: 'Hexes per area', v: [4, 6, 8].map((k) => String(sizes(k).per)) },
        { g: 'tile:sea', label: 'Home island radius', v: [4, 6, 8].map((k) => String(sizes(k).R)) },
        { g: G.lair, label: '{pirateLair+s} per area', v: [4, 6, 8].map((k) => String(sizes(k).lair)) },
        { g: G.fish, label: '{fishingGround+s} per area', v: [4, 6, 8].map((k) => String(sizes(k).shoal)) },
        { g: G.fish, label: '{fishHaul+s}', v: [4, 6, 8].map((k) => String(sizes(k).hauls)) },
        { g: G.spice, label: '{spiceVillage+s} per area', v: [4, 6, 8].map((k) => String(sizes(k).spice)) },
      ] } },
  ];
}

function points(ctx) {
  return [
    { g: 'piece:settlement', label: '{settlement}', vp: '+1' },
    { g: 'piece:settlement', label: '{harborSettlement}', vp: '+' + kinds.harbor.vp },
    { g: G.lair, label: '{lairsMission} track', vp: 'by step, up to +3' },
    { g: G.fish, label: '{fishMission} track', vp: 'by step, up to +3' },
    { g: G.spice, label: '{spiceMission} track', vp: 'by step, up to +3' },
    { g: 'ui:star', label: 'Mission card, furthest along', vp: '+1' },
  ];
}

// ------------------------------------------------------------------ module
export default {
  id: ID,
  info: {
    group: 'expansion',
    help,
    points,
    text: '{ship+s} carry {settler+s} and {crew+s} from your home island to explore {fog}. Hunt {pirateLair+s}, haul {fish} to the {council}, trade {spice}, and beware the {pirate}. No {city+s} or {devCard+s}.',
    vpSet: (m) => (SCEN[m.exScenario] || SCEN.landHo).vp,
    options: { exScenario: { label: 'Scenario', choices: { landHo: '{scLandHo}', lairs: '{scLairs}', fish: '{scFish}', spices: '{scSpices}', full: '{scFull}' } } },
    excludes: ['seafarers', 'knights', 'fishing', 'rivers', 'caravans', 'raids', 'wagons', 'events'],
  },
  board,
  kinds,
  devCards: () => false,
  disableAwards: () => true,
  setupKind(s, ctx, round) { const m = st(s); const was = m.setupRound1; m.setupRound1 = round === 1; if (was !== m.setupRound1) syncBlocks(s); return round === 1 ? 'harbor' : 'settlement'; },
  setupSkipRoad: () => true,
  cost: (s, ctx, p, kind) => (kind === 'city' ? { stone: 99 } : null),
  canBuild: (s, ctx, p, kind) => (kind === 'city' ? t('No {city+s} here') : null),
  bankRates(s, ctx, p, rates) { for (const r in rates) rates[r] = Math.min(rates[r], 3); },
  yieldFor: (s, ctx, hex) => (hex.terrain === 'gold' ? {} : null),
  

  init(s, ctx, rng) {
    const n = s.players.length, B = s.board, Z = sizes(n);
    const secret = {};
    for (const [hid, hd] of Object.entries(s.hidden)) if (hd.kind) secret[hid] = { kind: hd.kind, area: hd.area };
    for (const area of [0, 1]) {
      const sp = Object.keys(secret).filter((k) => secret[k].kind === 'spice' && secret[k].area === area);
      const order = shuffle(ADVS.slice(), rng);
      shuffle(sp, rng).forEach((k, i) => { secret[k].adv = order[i % 3]; });
    }
    const byKey = new Map(B.hexes.map((h) => [hexKey(h.q, h.r), h]));
    const pBase = B.hexes.filter((h) => (h.terrain === 'sea' || h.terrain === 'fog')
      && neighbors(h.q, h.r).every(([a, b]) => byKey.has(hexKey(a, b)))
      && !neighbors(h.q, h.r).some(([a, b]) => byKey.get(hexKey(a, b)).home)).map((h) => h.id);
    const council = B.hexes.find((h) => h.council);
    s.mod[ID] = {
      ships: [], nextShip: 1, gold: Array(n).fill(2), rollGold: Array(n).fill(0),
      store: Array.from({ length: n }, () => ({ settler: 0, crew: 0 })),
      track: { lairs: Array(n).fill(0), fish: Array(n).fill(0), spice: Array(n).fill(0) },
      cards: { lairs: null, fish: null, spice: null },
      secret, lairs: {}, shoals: {}, villages: {}, hauls: Z.hauls, pBase, pirateOwner: null,
      council: council ? { hex: council.id, docks: [council.corners[1], council.corners[4]] } : null,
      move: null, buys: { turn: -1, p: -1, n: 0 }, setupRound1: true,
    };
    s.robber = null;
    syncBlocks(s);
  },

  afterSetup(s, ctx) {
    const m = st(s);
    s.players.forEach((_, p) => {
      const hv = harborVerts(s, p)[0];
      if (hv == null) return;
      const e = s.board.vertices[hv].edges.find((x) => sail(s.board, x) && shipsOn(m, x) < 2);
      if (e == null) return;
      m.ships.push({ id: m.nextShip++, p, e, bow: hv, cargo: ['settler'] });
    });
  },

  onSeven(s, ctx, p) {
    const need = {};
    s.players.forEach((pl, i) => { const k = ctx.handSize(s, i); if (k > ctx.handLimit(s, i)) need[i] = Math.floor(k / 2); });
    if (scOf(s).pirate && pirateHexes(s).length) ctx.pushPhase(s, 'explorers.pirate', { reason: 'seven' });
    ctx.discardPhase(s, need);
    return true;
  },

  produceExtra(s, ctx, sum) {
    const m = st(s);
    m.rollGold = Array(s.players.length).fill(0);
    for (const hid of Object.keys(m.lairs).map(Number)) {
      const h = s.board.hexes[hid];
      if (!m.lairs[hid].captured || h.number !== sum) continue;
      for (const v of h.corners) if (s.buildings[v]) gain(s, ctx, s.buildings[v].p, 2, ctx.t('from {a:gold}'));
    }
  },
  afterProduce(s, ctx, sum, got) {
    const m = st(s);
    s.players.forEach((_, i) => { if (!Object.values(got[i] || {}).some((x) => x > 0) && !m.rollGold[i]) gain(s, ctx, i, 1, '(no production)'); });
  },
  beforeProduce(s) { st(s).rollGold = Array(s.players.length).fill(0); },

  canBuildAny(s, ctx, p) {
    const h = s.players[p].hand, m = st(s), c = countOf(m, p);
    if (afford(h, COST.harbor) && upgradable(s, p).length) return true;
    if (!harborVerts(s, p).length) return false;
    if (afford(h, COST.ship) && c.ships < 3 && shipBuildEdges(s, p).size) return true;
    return (afford(h, COST.crew) && c.crews < 9) || (afford(h, ctx.costOf(s, p, 'settlement')) && c.settlers < 2);
  },

  beforeEndTurn(s, ctx, p) {
    const m = st(s);
    if (s.phase !== 'main' || !m.ships.some((x) => x.p === p)) return false;
    m.move = { p, pts: {}, cur: null, moved: {}, chased: {}, paid: {}, extra: {} };
    fishRoll(s, ctx);
    ctx.pushPhase(s, 'explorers.move', {});
    return true;
  },

  recompute(s) {
    const m = st(s);
    for (const [k] of MISSIONS) {
      const arr = m.track[k], mx = Math.max(...arr), h = m.cards[k];
      if (h != null && arr[h] === mx) continue;
      const lead = arr.map((x, i) => [x, i]).filter(([x]) => x === mx && x > 0);
      m.cards[k] = lead.length === 1 ? lead[0][1] : null;
    }
  },
  vp(s, ctx, p) {
    const m = st(s), sc = scOf(s);
    let v = 0;
    for (const [k] of MISSIONS) if (sc[k]) v += markerVp(k, m.track[k][p]) + (m.cards[k] === p ? 1 : 0);
    return v;
  },
  vpDetail(s, ctx, p) { const m = st(s), sc = scOf(s); return MISSIONS.filter(([k]) => sc[k]).map(([k, name]) => [name, 1, markerVp(k, m.track[k][p]) + (m.cards[k] === p ? 1 : 0)]); },

  // ---------------------------------------------------------------- actions
  actions: {
    'explorers.buildShip': (s, ctx, p, a) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      const m = st(s), edges = shipBuildEdges(s, p);
      if (countOf(m, p).ships >= 3) return ctx.err(t('No {ship+s} left'));
      if (!edges.has(a.edge)) return ctx.err(t('Pick a sea route next to your {harborSettlement}'));
      if (!afford(s.players[p].hand, COST.ship)) return ctx.err('Not enough resources');
      ctx.pay(s, p, COST.ship);
      m.ships.push({ id: m.nextShip++, p, e: a.edge, bow: edges.get(a.edge), cargo: [] });
      ctx.log(s, p, `${ctx.nm(s, p)} builds ${ctx.t('{a:ship}')}.`);
      return ctx.OK;
    },
    'explorers.buildSettler': (s, ctx, p) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      const m = st(s), cost = ctx.costOf(s, p, 'settlement');
      if (!harborVerts(s, p).length) return ctx.err(t('Needs {a:harborSettlement}'));
      if (countOf(m, p).settlers >= 2) return ctx.err(t('No {settler+s} left'));
      if (!afford(s.players[p].hand, cost)) return ctx.err('Not enough resources');
      ctx.pay(s, p, cost); m.store[p].settler++;
      ctx.log(s, p, `${ctx.nm(s, p)} gets ${ctx.t('{a:settler}')}.`);
      return ctx.OK;
    },
    'explorers.buildCrew': (s, ctx, p) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      const m = st(s);
      if (!harborVerts(s, p).length) return ctx.err(t('Needs {a:harborSettlement}'));
      if (countOf(m, p).crews >= 9) return ctx.err(t('No {crew+s} left'));
      if (!afford(s.players[p].hand, COST.crew)) return ctx.err('Not enough resources');
      ctx.pay(s, p, COST.crew); m.store[p].crew++;
      ctx.log(s, p, `${ctx.nm(s, p)} gets ${ctx.t('{a:crew}')}.`);
      return ctx.OK;
    },
    'explorers.harbor': (s, ctx, p, a) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!upgradable(s, p).includes(a.vertex)) return ctx.err(t('Pick a coastal {settlement} to upgrade'));
      if (!afford(s.players[p].hand, COST.harbor)) return ctx.err('Not enough resources');
      ctx.pay(s, p, COST.harbor);
      s.buildings[a.vertex].kind = 'harbor';
      ctx.log(s, p, `${ctx.nm(s, p)} builds ${ctx.t('{a:harborSettlement}')}.`);
      return ctx.OK;
    },
    'explorers.buy': (s, ctx, p, a) => {
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Not now');
      const m = st(s);
      if (!RES.includes(a.res) || !(s.bank[a.res] > 0)) return ctx.err(t('The {bank} lacks that'));
      if (m.gold[p] < 2) return ctx.err(t('Needs 2 {goldCoin}'));
      if (buyCap(s, p) >= 2) return ctx.err('At most twice per turn');
      m.gold[p] -= 2; m.buys = { turn: s.turn, p, n: buyCap(s, p) + 1 };
      ctx.give(s, p, a.res, 1);
      ctx.log(s, p, `${ctx.nm(s, p)} pays 2 ${ctx.N('goldCoin', 2)} for 1 ${ctx.N(a.res)}.`);
      return ctx.OK;
    },
    'explorers.sell': (s, ctx, p, a) => {
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Not now');
      const m = st(s), fg = advCount(m, p, 'fastGold');
      if (!RES.includes(a.res)) return ctx.err('Pick a resource');
      const one = !!a.one;
      if (one) {
        if (!fg) return ctx.err(t('Needs {fastGold}'));
        const used = fastUsed(s, p);
        if (used >= fg) return ctx.err('Already used');
        if (s.players[p].hand[a.res] < 1) return ctx.err('Not enough cards');
        m.fastUsed = { turn: s.turn, p, n: used + 1 };
      }
      const k = one ? 1 : 3;
      if (s.players[p].hand[a.res] < k) return ctx.err('Not enough cards');
      ctx.pay(s, p, { [a.res]: k });
      gain(s, ctx, p, 1);
      return ctx.OK;
    },

    'explorers.move': (s, ctx, p, a) => {
      const e = chk(s, p, a);
      if (e) return ctx.err(e);
      const m = st(s), mv = m.move, B = s.board;
      const sh = m.ships.find((x) => x.id === a.ship), pts = ptsOf(s, p, sh);
      const r = reach(s, p, sh, pts).get(a.to);
      let bow = a.bow;
      if (bow == null) bow = r.d > 0 ? B.edges[a.to].v.find((v) => v !== r.via) : sh.bow;
      if (r.d > 0) {
        if (mv.cur != null && mv.cur !== sh.id) mv.pts[mv.cur] = 0;
        mv.cur = sh.id; mv.moved[sh.id] = true;
      }
      if (r.trib) { m.gold[p] -= 1; mv.paid[sh.id] = true; ctx.log(s, p, `${ctx.nm(s, p)} pays 1 ${ctx.N('goldCoin')} to the ${ctx.N('pirate')}.`); }
      mv.pts[sh.id] = pts - r.d;
      sh.e = a.to; sh.bow = bow;
      if (discover(s, ctx, p, bow)) { mv.pts[sh.id] = 0; (mv.ended ||= {})[sh.id] = true; }
      return ctx.OK;
    },
    'explorers.load': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      m.store[p][a.what]--; sh.cargo.push(a.what);
      return ctx.OK;
    },
    'explorers.unload': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      sh.cargo.splice(sh.cargo.indexOf(a.what), 1); m.store[p][a.what]++;
      return ctx.OK;
    },
    'explorers.settle': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      m.ships.splice(m.ships.indexOf(sh), 1);
      if (m.move.cur === sh.id) m.move.cur = null;
      ctx.placeSettlement(s, p, sh.bow, false, 'settlement');
      ctx.log(s, p, `${ctx.nm(s, p)} founds ${ctx.t('{a:settlement}')} with ${ctx.t('{a:settler}')}.`);
      return ctx.OK;
    },
    'explorers.fish': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      const hid = s.board.vertices[sh.bow].hexes.find((h) => m.shoals[h] && m.shoals[h].haul);
      m.shoals[hid].haul = false; sh.cargo.push('fish');
      ctx.log(s, p, `${ctx.nm(s, p)} loads ${ctx.t('{a:fishHaul}')}.`);
      return ctx.OK;
    },
    'explorers.deliver': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      for (const c of sh.cargo.slice()) {
        if (c === 'fish') { m.track.fish[p]++; m.hauls++; } else if (c === 'spice') m.track.spice[p]++; else continue;
        sh.cargo.splice(sh.cargo.indexOf(c), 1);
        ctx.log(s, p, `${ctx.nm(s, p)} delivers ${ctx.N(c === 'fish' ? 'fishHaul' : 'spice')} to the ${ctx.N('council')}.`);
      }
      return ctx.OK;
    },
    'explorers.lair': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      sh.cargo.splice(sh.cargo.indexOf('crew'), 1); m.lairs[a.hex].crews.push(p);
      ctx.log(s, p, `${ctx.nm(s, p)} lands ${ctx.t('{a:crew}')} at a ${ctx.N('pirateLair')}.`);
      return ctx.OK;
    },
    'explorers.pickup': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship), l = m.lairs[a.hex];
      l.crews.splice(l.crews.indexOf(p), 1); sh.cargo.push('crew');
      return ctx.OK;
    },
    'explorers.spice': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship), vl = m.villages[a.hex];
      sh.cargo.splice(sh.cargo.indexOf('crew'), 1); vl.crews.push(p);
      ctx.log(s, p, `${ctx.nm(s, p)} claims a ${ctx.N('spiceVillage')} (${ctx.N(ADV_KEY[vl.adv])}).`);
      vl.sacks--; sh.cargo.push('spice');
      return ctx.OK;
    },
    'explorers.extra': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      ctx.pay(s, p, { wool: 1 });
      m.move.extra[sh.id] = true; m.move.pts[sh.id] = ptsOf(s, p, sh) + 2;
      return ctx.OK;
    },
    'explorers.chase': (s, ctx, p, a) => {
      const e = chk(s, p, a); if (e) return ctx.err(e);
      const m = st(s), sh = m.ships.find((x) => x.id === a.ship);
      m.move.chased[sh.id] = true;
      const need = 6 - Math.min(2, advCount(m, p, 'pirateBonus')), d = ctx.d6();
      ctx.log(s, p, `${ctx.nm(s, p)} rolls ${d} to chase away the ${ctx.N('pirate')}.`);
      if (d >= need) {
        s.pirate = null; m.pirateOwner = null;
        if (pirateHexes(s).length) ctx.pushPhase(s, 'explorers.pirate', { reason: 'chase' });
      }
      return ctx.OK;
    },
    'explorers.pirate': (s, ctx, p, a) => {
      if (s.phase !== 'explorers.pirate' || s.current !== p) return ctx.err('Not now');
      const m = st(s), B = s.board;
      if (!pirateHexes(s).includes(a.hex)) return ctx.err(t('The {pirate} cannot go there'));
      s.pirate = a.hex; m.pirateOwner = p;
      ctx.log(s, p, `${ctx.nm(s, p)} places the ${ctx.N('pirate')}.`);
      if (m.shoals[a.hex] && m.shoals[a.hex].haul) { m.shoals[a.hex].haul = false; m.hauls++; }
      const vic = [...new Set(B.hexes[a.hex].sides.flatMap((e) => m.ships.filter((x) => x.e === e && x.p !== p).map((x) => x.p)))];
      ctx.popPhase(s);
      if (!vic.length) { gain(s, ctx, p, 1, ctx.t('from the {pirate}')); return ctx.OK; }
      const v = vic.includes(a.victim) ? a.victim : vic[0];
      if (!ctx.stealFrom(s, p, v)) gain(s, ctx, p, 1, ctx.t('from the {pirate}'));
      return ctx.OK;
    },
    'explorers.endMove': (s, ctx, p) => {
      if (s.phase !== 'explorers.move' || s.current !== p) return ctx.err('Not now');
      resolveLairs(s, ctx);
      st(s).move = null;
      ctx.popPhase(s);
      ctx.recompute(s);
      if (ctx.totalVp(s, p) < s.vpTarget) ctx.finishTurn(s); // otherwise the win check after this action ends the game
      return ctx.OK;
    },
  },

  phases: {
    'explorers.move': {
      who: (s) => [s.current],
      fallback: () => ({ type: 'explorers.endMove' }),
    },
    'explorers.pirate': {
      who: (s) => [s.current],
      fallback: (s) => { const h = pirateHexes(s); return { type: 'explorers.pirate', hex: h[Math.floor(Math.random() * h.length)] }; },
    },
  },

  // ---------------------------------------------------------------- UI
  ui(s, ctx, p) {
    const m = st(s), out = { actions: [], prompt: null, off: [] }, h = s.players[p].hand, B = s.board;
    const t_ = ctx.t;
    if (s.phase === 'explorers.pirate' && s.current === p) {
      out.prompt = { text: t_('Place the {pirate} on {a:sea} hex'), late: 'random', actions: [{ label: t_('Place the {pirate}'), action: { type: 'explorers.pirate' }, picks: [{ key: 'hex', kind: 'hex', label: t_('{sea}'), options: pirateHexes(s) }] }] };
      return out;
    }
    if (s.phase === 'explorers.move' && s.current === p) {
      const acts = [];
      const mine = m.ships.filter((x) => x.p === p);
      for (const sh of mine) {
        const pts = ptsOf(s, p, sh);
        const no = shipNo(m, sh), nm_ = `${N('ship')} ${no}`, row = { n: no, at: sh.e, cargo: sh.cargo.map((c) => (c === 'fish' ? 'fishHaul' : c)) }; // the page shows a line a ship
        const cargo = sh.cargo.map((c) => N(c === 'fish' ? 'fishHaul' : c)).join(', ') || '-';
        if (pts > 0) {
          // Same test as chk() for a move, without a new reach() per edge: a tribute edge needs 1 gold coin.
          const r = reach(s, p, sh, pts), broke = (m.gold[p] || 0) < 1;
          const opts = m.move ? [...r.keys()].filter((e) => e !== sh.e && !(r.get(e).trib && broke)) : [];
          if (opts.length) acts.push({ label: `${t_('Sail')} ${nm_} (${pts}) [${cargo}]`, short: `Sail (${pts})`, row, action: { type: 'explorers.move', ship: sh.id }, picks: [{ key: 'to', kind: 'edge', label: t_('Where to?'), options: opts }] });
          const other = B.edges[sh.e].v.find((v) => v !== sh.bow);
          acts.push({ label: `${t_('Turn')} ${nm_}`, short: 'Turn around', row, action: { type: 'explorers.move', ship: sh.id, to: sh.e, bow: other } });
        }
        const add = (label, a, extra) => { if (chk(s, p, { ship: sh.id, ...a }) === null) acts.push({ label: `${label} (${nm_})`, short: label, row, action: { ship: sh.id, ...a }, ...extra }); };
        for (const w of ['settler', 'crew']) { add(`${t_('Load')} ${N(w)}`, { type: 'explorers.load', what: w }); add(`${t_('Unload')} ${N(w)}`, { type: 'explorers.unload', what: w }); }
        add(t_('Found {a:settlement}'), { type: 'explorers.settle' });
        add(t_('Load {fishHaul}'), { type: 'explorers.fish' });
        add(t_('Deliver to the {council}'), { type: 'explorers.deliver' });
        for (const hid of B.vertices[sh.bow].hexes) {
          add(t_('Land {a:crew} at the {pirateLair}'), { type: 'explorers.lair', hex: hid });
          add(t_('Load {spice}'), { type: 'explorers.spice', hex: hid });
          add(t_('Take {a:crew} back from the {pirateLair}'), { type: 'explorers.pickup', hex: hid });
        }
        add(t_('Chase away the {pirate}'), { type: 'explorers.chase' });
        add(t_('Extra points'), { type: 'explorers.extra' }, { cost: { wool: 1 } });
      }
      acts.push({ label: t_('End movement'), action: { type: 'explorers.endMove' } });
      out.prompt = { text: t_('Movement phase: sail your {ship+s}'), late: 'end', actions: acts };
      return out;
    }
    if (ctx.canBuildNow(s, p) && s.phase !== 'explorers.move') {
      const c = countOf(m, p);
      const hv = harborVerts(s, p);
      const up = upgradable(s, p);
      if (up.length) out.actions.push({ label: t_('Build {harborSettlement}'), cost: COST.harbor, enabled: afford(h, COST.harbor), action: { type: 'explorers.harbor' }, picks: [{ key: 'vertex', kind: 'vertex', label: t_('Pick {a:settlement}'), options: up }] });
      const edges = [...shipBuildEdges(s, p).keys()];
      // What can't be had now, and why.
      const off = (type, label, hint, cost) => out.off.push({ label: t_(label), cost, action: { type }, hint: t_(hint) }), port = hv.length ? '' : 'Needs {a:harborSettlement}';
      if (!up.length) off('explorers.harbor', 'Build {harborSettlement}', 'Needs a coastal {settlement} to upgrade', COST.harbor);
      if (port || c.ships >= 3 || !edges.length) off('explorers.buildShip', 'Build {ship}', port || (c.ships >= 3 ? 'No {ship+s} left' : 'no legal spot'), COST.ship);
      if (port || c.settlers >= 2) off('explorers.buildSettler', 'Build {settler}', port || 'No {settler+s} left', ctx.costOf(s, p, 'settlement'));
      if (port || c.crews >= 9) off('explorers.buildCrew', 'Build {crew}', port || 'No {crew+s} left', COST.crew);
      if (hv.length && c.ships < 3 && edges.length) out.actions.push({ label: t_('Build {ship}'), cost: COST.ship, enabled: afford(h, COST.ship), action: { type: 'explorers.buildShip' }, picks: [{ key: 'edge', kind: 'edge', label: t_('Next to your {harborSettlement}'), options: edges }] });
      if (hv.length && c.settlers < 2) { const sc = ctx.costOf(s, p, 'settlement'); out.actions.push({ label: t_('Build {settler}'), cost: sc, enabled: afford(h, sc), action: { type: 'explorers.buildSettler' } }); }
      if (hv.length && c.crews < 9) out.actions.push({ label: t_('Build {crew}'), cost: COST.crew, enabled: afford(h, COST.crew), action: { type: 'explorers.buildCrew' } });
      if (s.phase === 'main' && s.current === p) {
        const resPick = (label, ok = () => true) => ({ key: 'res', kind: 'choice', label, options: RES.filter(ok).map((r) => ({ value: r, label: N(r) })) });
        const canBuy = m.gold[p] >= 2 && buyCap(s, p) < 2;
        if (!canBuy) off('explorers.buy', 'Buy a resource for 2 {goldCoin}', m.gold[p] < 2 ? 'Needs 2 {goldCoin}' : 'At most twice per turn');
        if (!RES.some((r) => h[r] >= 3)) off('explorers.sell', 'Sell 3 cards for 1 {goldCoin}', 'You need 3 of one resource');
        if (canBuy && RES.some((r) => s.bank[r] > 0)) out.actions.push({ label: `${t_('Buy a resource for 2 {goldCoin}')}`, action: { type: 'explorers.buy' }, picks: [resPick('Resource', (r) => s.bank[r] > 0)] });
        if (RES.some((r) => h[r] >= 3)) out.actions.push({ label: t_('Sell 3 cards for 1 {goldCoin}'), action: { type: 'explorers.sell' }, picks: [resPick('Resource', (r) => h[r] >= 3)] });
        if (advCount(m, p, 'fastGold') > fastUsed(s, p) && RES.some((r) => h[r] > 0)) out.actions.push({ label: t_('{fastGold}: sell 1 card for 1 {goldCoin}'), action: { type: 'explorers.sell', one: true }, picks: [resPick('Resource', (r) => h[r] > 0)] });
      }
    }
    return out;
  },

  view(s) {
    const m = st(s);
    return {
      ships: m.ships, gold: m.gold, store: m.store, track: m.track, cards: m.cards, lairs: m.lairs, shoals: m.shoals,
      villages: m.villages, hauls: m.hauls, pirateOwner: m.pirateOwner, council: m.council, move: m.move, buys: m.buys,
      pBase: m.pBase, setupRound1: m.setupRound1,
    };
  },

  pieces(s) {
    const m = st(s), out = [];
    for (const sh of m.ships) {
      out.push({ at: { e: sh.e }, kind: 'ship2', p: sh.p, title: `${N('ship')} ${shipNo(m, sh)}` });
      for (const c of sh.cargo) out.push({ at: { e: sh.e }, kind: c === 'fish' ? 'fish' : c, p: sh.p, title: N(c === 'fish' ? 'fishHaul' : c) });
    }
    for (const [h, l] of Object.entries(m.lairs)) {
      out.push({ at: { h: Number(h) }, kind: l.captured ? 'coin' : 'lair', title: N('pirateLair') });
      for (const p of l.crews) out.push({ at: { h: Number(h) }, kind: 'crew', p, title: N('crew') });
    }
    for (const [h, sv] of Object.entries(m.shoals)) if (sv.haul) out.push({ at: { h: Number(h) }, kind: 'fish', title: N('fishHaul') });
    for (const [h, v] of Object.entries(m.villages)) {
      out.push({ at: { h: Number(h) }, kind: 'spice', label: v.sacks, title: `${N('spiceVillage')}: ${N(ADV_KEY[v.adv])}` });
      for (const p of v.crews) out.push({ at: { h: Number(h) }, kind: 'crew', p, title: N('crew') });
    }
    if (m.council) for (const v of m.council.docks) out.push({ at: { v }, kind: 'flag', title: N('council') });
    return out;
  },

  playerTags(s, ctx, i) {
    const m = st(s), c = countOf(m, i);
    return [{ icon: '🪙', value: m.gold[i], hint: N('goldCoin', 2) }, { icon: '⛵', value: c.ships, hint: N('ship', 2) }];
  },

  panels(s, ctx, p) {
    const m = st(s), sc = scOf(s), rows = [];
    if (p != null && m.gold[p] != null) {
      rows.push({ label: N('goldCoin', 2), value: m.gold[p] });
      rows.push({ label: `${N('settler', 2)} / ${N('crew', 2)} in port`, value: `${m.store[p].settler} / ${m.store[p].crew}` });
      for (const adv of ADVS) { const k = advCount(m, p, adv); if (k) rows.push({ label: N(ADV_KEY[adv]), value: k }); }
    }
    if (s.pirate != null) rows.push({ label: N('pirate'), value: m.pirateOwner != null ? s.players[m.pirateOwner].name : '-' });
    const race = MISSIONS.filter(([k]) => sc[k]).map(([k, nameKey]) => ({ label: N(nameKey), steps: m.track[k].slice(), lead: m.cards[k] }));
    return [{ title: N('explorers'), rows, race }];
  },

  // ---------------------------------------------------------------- bot
  bot: (v, p, h) => botPlay(v, p, h),
};

// ------------------------------------------------------------------ bot
const memo = { key: '', n: 0, v: -1 };
function botPlay(v, p, h) {
  const m = st(v);
  if (v.phase === 'explorers.pirate') {
    const pr = v.ui.prompt; if (!pr) return null;
    const opts = pr.actions[0].picks[0].options;
    let best = opts[0], bs = -1, bv;
    for (const hid of opts) {
      const vic = [...new Set(v.board.hexes[hid].sides.flatMap((e) => m.ships.filter((x) => x.e === e && x.p !== p).map((x) => x.p)))];
      const sc = vic.reduce((a, o) => Math.max(a, (v.players[o].vp || 0) + 1), 0);
      if (sc > bs) { bs = sc; best = hid; bv = vic.sort((a, b) => (v.players[b].handCount - v.players[a].handCount))[0]; }
    }
    return { type: 'explorers.pirate', hex: best, victim: bv };
  }
  if (v.phase === 'explorers.move' && v.current === p) return botMove(v, p, h);
  if (h.prompt || v.phase === 'explorers.move') return null;
  return botBuild(v, p, h);
}

function botBuild(v, p, h) {
  const m = st(v), sc = scOf(v), acts = v.ui.actions || [], c = countOf(m, p);
  const find = (type) => acts.find((d) => d.action.type === type && d.enabled !== false);
  const hv = find('explorers.harbor');
  if (hv) return { type: 'explorers.harbor', vertex: h.bestVertex(v, p, hv.picks[0].options) };
  if (v.phase !== 'main') return null;
  const settleTargets = settleCands(v, p).length > 0;
  const lairNeed = sc.lairs && Object.values(m.lairs).some((l) => !l.captured && l.crews.length < 3);
  const spiceNeed = sc.spice && Object.values(m.villages).some((x) => !x.crews.includes(p) && x.sacks > 0);
  const sb = find('explorers.buildShip');
  const minShips = (sc.lairs || sc.fish || sc.spice) ? 2 : 1;
  if (sb && c.ships < minShips) return { type: 'explorers.buildShip', edge: sb.picks[0].options[0] };
  if (find('explorers.buildSettler') && settleTargets && c.settlers < 1) return { type: 'explorers.buildSettler' };
  // Count only crews still free to send (in port or aboard): crews parked at a lair or village can't be reused.
  const freeCrews = m.store[p].crew + m.ships.filter((x) => x.p === p).reduce((a, x) => a + x.cargo.filter((k) => k === 'crew').length, 0);
  if (find('explorers.buildCrew') && (lairNeed || spiceNeed) && freeCrews < 2 && c.crews < 9) return { type: 'explorers.buildCrew' };
  if (sb && c.ships < 3 && (sc.fish || sc.spice) && Object.keys(m.shoals).length + Object.keys(m.villages).length > 0) return { type: 'explorers.buildShip', edge: sb.picks[0].options[0] };
  if (find('explorers.buy') && m.gold[p] >= 3) {
    const tg = h.target(v, p), miss = Object.keys(h.missing(v.hand, tg.cost)).filter((r) => v.bank[r] > 0);
    if (tg.kind && miss.length && miss.length <= 1) return { type: 'explorers.buy', res: miss[0] };
  }
  return null;
}

function settleCands(v, p) {
  const B = v.board, out = [];
  if (R.piecesLeft(v, p).settlement <= 0) return out;
  for (const vert of B.vertices) {
    if (isHomeVertex(v, vert.id) || siteErr(v, vert.id)) continue;
    if (!vert.hexes.some((x) => TERRAIN_RES[B.hexes[x].terrain])) continue;
    if (!vert.edges.some((e) => sail(B, e))) continue;
    out.push(vert.id);
  }
  return out;
}

// The jobs of all my ships together (view.exPlan): each job is worth its points by the turns it takes, a job is done by one
// ship, and the best pair of ship and job is fixed first. Map ship id -> { s: worth a turn, to: [corners to sail to] }.
function shipPlan(v, p, mine, { cands, lairs, harbors, haulHexes, fogVerts }) {
  const m = st(v), B = v.board, sc = scOf(v), speed = basePts(m, p), docks = sc.fish || sc.spice ? (m.council ? m.council.docks : []) : [], pairs = [], dist = new Map();
  const from = (key, verts) => { let d = dist.get(key); if (!d) { const e = []; for (const u of verts) for (const f of B.vertices[u].edges) if (sail(B, f)) e.push(f); dist.set(key, d = bfs(B, e, 99).dist); } return d; };
  const between = (key, verts, to) => { const d = from(key, verts); let b = Infinity; for (const u of to) for (const f of B.vertices[u].edges) if (d.has(f)) b = Math.min(b, d.get(f)); return b; };
  const corners = (h) => B.hexes[h].corners;
  const step = (k, by = 1) => { // what the next step on a mission's track is worth
    const t = m.track[k], n = t[p], top = Math.max(0, ...t.filter((_, i) => i !== p));
    return markerVp(k, n + by) - markerVp(k, n) + 0.5 * (markerVp(k, n + by + 1) - markerVp(k, n + by)) + (m.cards[k] === p ? (n === top ? 0.5 : n - top < 2 ? 0.25 : 0) : n + by > top ? 1 : 0.15) + 0.1 + 0.5 * by;
  };
  const site = (u) => 1.2 + 0.05 * B.vertices[u].hexes.reduce((t, x) => t + (TERRAIN_RES[B.hexes[x].terrain] && B.hexes[x].number ? 6 - Math.abs(7 - B.hexes[x].number) : 0), 0);
  const rivals = m.ships.filter((x) => x.p !== p);
  const villages = sc.spice ? Object.keys(m.villages).map(Number).filter((x) => !m.villages[x].crews.includes(p) && m.villages[x].sacks > 0) : [];
  const openLairs = sc.lairs ? lairs : [], crewJobs = villages.length + openLairs.length, store = m.store[p];
  const lairVal = (x, k) => { const have = m.lairs[x].crews.length + k; return have >= 3 ? step('lairs', 2) * 0.6 + step('lairs', 1) * 0.4 + 0.3 : 0.45 * have / 3 * (step('lairs', 1) + 0.3); };
  const add = (sh, job, key, verts, val, extra = 0) => { const d = from(key, verts).get(sh.e); if (d == null || !(val > 0)) return; pairs.push({ sh, job, to: verts, s: val / (0.5 + Math.ceil(d / speed - 1e-9) + extra) }); };
  for (const sh of mine) {
    const hold = holdOf(sh), crew = sh.cargo.filter((c) => c === 'crew').length;
    if (sh.cargo.includes('settler')) { for (const u of cands) add(sh, 'v' + u, 'v' + u, [u], site(u)); }
    if (sh.cargo.includes('fish')) add(sh, null, 'docks', docks, step('fish') + 0.2);
    if (sh.cargo.includes('spice')) add(sh, null, 'docks', docks, step('spice', sh.cargo.filter((c) => c === 'spice').length) + 0.2);
    if (crew) {
      for (const x of villages) add(sh, 'h' + x, 'h' + x, corners(x), step('spice') + 0.3, between('docks', docks, corners(x)) / speed);
      for (const x of openLairs) add(sh, null, 'h' + x, corners(x), lairVal(x, crew));
      if (!crewJobs && harbors.length) add(sh, null, 'port', harbors, 0.1);
    }
    if (sc.fish && hold === 0) for (const x of haulHexes) {
      const d = from('h' + x, corners(x)), me = d.get(sh.e) ?? 99, first = rivals.some((r) => holdOf(r) === 0 && (d.get(r.e) ?? 99) <= Math.max(speed, me - speed));
      add(sh, 'h' + x, 'h' + x, corners(x), (step('fish') + 0.1) * (first && me > speed ? 0.4 : 1), between('docks', docks, corners(x)) / speed);
    }
    if (harbors.length && hold === 0 && store.settler > 0 && cands.length) { let b = null, bs = 0; for (const u of cands) { const t = between('port', harbors, [u]) / speed, q = site(u) / (1 + t); if (q > bs) { bs = q; b = [u, t]; } } if (b) add(sh, 'settler', 'port', harbors, site(b[0]), b[1]); }
    if (harbors.length && hold <= 1 && !sh.cargo.includes('settler') && store.crew > 0 && crewJobs) { let bv = 0, bt = 1; const k = Math.min(store.crew, 2 - hold); for (const x of villages) { const t = (between('port', harbors, corners(x)) + between('docks', docks, corners(x))) / speed, q = step('spice') + 0.3; if (q / (1 + t) > bv / (1 + bt)) { bv = q; bt = t; } } for (const x of openLairs) { const t = between('port', harbors, corners(x)) / speed, q = lairVal(x, k); if (q / (1 + t) > bv / (1 + bt)) { bv = q; bt = t; } } add(sh, 'crew', 'port', harbors, bv, bt); }
    if (hold === 0 || !sh.cargo.includes('settler') || !cands.length) for (const u of fogVerts) { const hs = B.vertices[u].hexes.filter((q) => B.hexes[q].terrain === 'fog'); add(sh, 'f' + hs[0], 'v' + u, [u], 0.2 * hs.length + (cands.length ? 0 : 0.3)); }
  }
  pairs.sort((a, b) => b.s - a.s); const out = new Map(), taken = new Set();
  for (const q of pairs) if (!out.has(q.sh.id) && !(q.job && taken.has(q.job))) { out.set(q.sh.id, q); if (q.job) taken.add(q.job); }
  return out;
}

function botMove(v, p, h) {
  const m = st(v), B = v.board, sc = scOf(v), mv = m.move;
  const key = p + ':' + v.turn;
  if (memo.key !== key || v.v < memo.v) { memo.key = key; memo.n = 0; }
  memo.v = v.v;
  if (memo.n++ > 80) return { type: 'explorers.endMove' };
  const mine = m.ships.filter((x) => x.p === p).sort((a, b) => (b.id === mv.cur ? 1 : 0) - (a.id === mv.cur ? 1 : 0));
  const cands = settleCands(v, p);
  const lairs = Object.keys(m.lairs).map(Number).filter((x) => !m.lairs[x].captured && m.lairs[x].crews.length < 3).sort((a, b) => m.lairs[b].crews.length - m.lairs[a].crews.length);
  const crewTargets = (sc.lairs ? lairs : []).concat(sc.spice ? Object.keys(m.villages).map(Number).filter((x) => !m.villages[x].crews.includes(p) && m.villages[x].sacks > 0) : []);
  const haulHexes = Object.keys(m.shoals).map(Number).filter((x) => m.shoals[x].haul);
  const harbors = harborVerts(v, p);
  const store = m.store[p];
  const atHarbor = (sh) => ownHarbor(v, p, sh.bow);

  // 1. instant operations
  for (const sh of mine) {
    const base = { ship: sh.id };
    const ok = (a) => chk(v, p, { ...base, ...a }) === null;
    if (ok({ type: 'explorers.deliver' })) return { type: 'explorers.deliver', ...base };
    if (ok({ type: 'explorers.settle' }) && cands.includes(sh.bow)) return { type: 'explorers.settle', ...base };
    for (const hid of B.vertices[sh.bow].hexes) {
      if (ok({ type: 'explorers.pickup', hex: hid })) return { type: 'explorers.pickup', hex: hid, ...base };
      if (ok({ type: 'explorers.lair', hex: hid })) return { type: 'explorers.lair', hex: hid, ...base };
      if (ok({ type: 'explorers.spice', hex: hid }) && sh.cargo.includes('crew')) return { type: 'explorers.spice', hex: hid, ...base };
    }
    if (sc.fish && ok({ type: 'explorers.fish' })) return { type: 'explorers.fish', ...base };
    if (atHarbor(sh)) {
      if (sh.cargo.includes('crew') && !crewTargets.length) return { type: 'explorers.unload', what: 'crew', ...base };
      if (store.settler > 0 && cands.length && holdOf(sh) === 0 && ok({ type: 'explorers.load', what: 'settler' })) return { type: 'explorers.load', what: 'settler', ...base };
      if (store.crew > 0 && crewTargets.length && holdOf(sh) <= 1 && !sh.cargo.includes('settler') && ok({ type: 'explorers.load', what: 'crew' })) return { type: 'explorers.load', what: 'crew', ...base };
    }
  }

  // 2. movement toward a goal
  const verts = (hexes) => hexes.flatMap((x) => B.hexes[x].corners);
  const fogVerts = B.vertices.filter((x) => x.hexes.some((q) => B.hexes[q].terrain === 'fog') && x.edges.some((e) => sail(B, e))).map((x) => x.id);
  const plan = v.exPlan ? shipPlan(v, p, mine, { cands, lairs, harbors, haulHexes, fogVerts }) : null;
  if (plan) mine.sort((x, y) => (y.id === mv.cur ? 1 : 0) - (x.id === mv.cur ? 1 : 0) || (plan.get(y.id)?.s || 0) - (plan.get(x.id)?.s || 0));
  for (const sh of mine) {
    const pts = ptsOf(v, p, sh);
    if (pts <= 0) continue;
    const hold = holdOf(sh), goals = [];
    if (plan && plan.has(sh.id)) goals.push(plan.get(sh.id).to);
    if (sh.cargo.includes('settler') && cands.length) goals.push(cands);
    if (sh.cargo.some((c) => c === 'fish' || c === 'spice') && m.council) goals.push(m.council.docks);
    if (sh.cargo.includes('crew') && crewTargets.length) goals.push(verts(crewTargets));
    if (sh.cargo.includes('crew') && !crewTargets.length && harbors.length) goals.push(harbors);
    if (sc.fish && hold === 0 && haulHexes.length) goals.push(verts(haulHexes));
    if (harbors.length && ((store.settler > 0 && cands.length && hold === 0) || (store.crew > 0 && crewTargets.length && hold <= 1 && !sh.cargo.includes('settler')))) goals.push(harbors);
    goals.push(fogVerts);
    const rch = reach(v, p, sh, pts);
    for (const gv of goals) {
      const ge = new Map();
      for (const u of gv) for (const f of B.vertices[u].edges) if (sail(B, f) && (f === sh.e || shipsOn(m, f) < 2) && !ge.has(f)) ge.set(f, u);
      if (!ge.size) continue;
      const gd = bfs(B, [...ge.keys()], 99).dist;
      const cur = gd.get(sh.e);
      if (cur == null) continue;
      if (v.extraMoves && cur > pts && cur <= pts + 2 && !rch.get(sh.e)?.trib && chk(v, p, { type: 'explorers.extra', ship: sh.id }) === null) return { type: 'explorers.extra', ship: sh.id };
      if (cur === 0) {
        const u = ge.get(sh.e);
        if (u !== sh.bow && B.edges[sh.e].v.includes(u) && chk(v, p, { type: 'explorers.move', ship: sh.id, to: sh.e, bow: u }) === null) return { type: 'explorers.move', ship: sh.id, to: sh.e, bow: u };
        continue;
      }
      let best = null, bd = cur;
      for (const [f, r] of rch) {
        const d = gd.get(f);
        if (d == null || (r.trib && (m.gold[p] || 0) < 1)) continue;
        if (d < bd || (d === bd && best != null && r.d < best.r.d && best.d === d)) { bd = d; best = { f, r, d }; }
      }
      if (!best || best.d >= cur) continue;
      const a = { type: 'explorers.move', ship: sh.id, to: best.f };
      if (best.d === 0) a.bow = ge.get(best.f);
      if (chk(v, p, a) === null) return a;
    }
  }
  return { type: 'explorers.endMove' };
}
