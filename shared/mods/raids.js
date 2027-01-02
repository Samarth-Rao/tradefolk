// Barbarian Attack scenario (Traders & Barbarians). A castle sits at the center; barbarians land on the coastal ring
// whenever someone builds a settlement or city. Knights guard the coast; at the end of a turn every coastal hex with
// 3+ barbarians is fought over: more knights than barbarians wins prisoners, otherwise the hex is conquered.
// Own card deck (Knighthood, Swift Knight, Capture, Treason) replaces the Development Cards; no robber, no Largest Army.
import { RES } from '../constants.js';
import { N, t } from '../names.js';
import { assignShuffled, shuffle } from '../boards.js';
import { hexKey, neighbors } from '../hex.js';

const ID = 'raids';
const st = (s) => s.mod[ID];
const threshold = (n) => (n <= 6 ? 3 : 5);   // barbarians on one hex that trigger the fight (official 3 up to 6 players; 7-8 is our extrapolation)
const PAIRS = [[0, 3], [1, 4], [2, 5]];             // opposite sides of the hex; die 1/6, 2/5, 3/4 pick one pair
const KNIGHTS = 6;                                   // knights per player
const COAST_TERRAIN = ['pasture', 'forest', 'hills', 'fields', 'pasture', 'mountains', 'fields', 'forest', 'hills', 'pasture'];
const COAST_NUMS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];
const CARDS = ['knighthood', 'swiftKnight', 'capture', 'treason'];
const TEXT = {
  knighthood: 'Place {a:raidKnight} on a free path next to the {castle}.',
  swiftKnight: 'Place {a:raidKnight} on any free path.',
  capture: 'Take 1 {barbarian} from a coastal hex as {a:prisoner}.',
  treason: 'Take 2 {goldCoin+s}, then move 2 {barbarian+s} to other coastal hexes that are not conquered.',
};
const scale = () => 1;   // the official 5-6 extension adds no cards to this deck
const d6 = () => 1 + Math.floor(Math.random() * 6);

// ---------------------------------------------------------------- geometry
const sideways = (s, ctx, v) => { const hs = s.board.vertices[v].hexes.filter((h) => ctx.R.isLandHex(s.board.hexes[h])); return hs.length > 0 && hs.every((h) => s.board.hexes[h].conquered); };
/** Points of p's buildings that count nothing while every land hex around them is conquered. */
const lost = (s, ctx, p) => Object.keys(s.buildings).reduce((a, v) => a + (s.buildings[v].p === p && sideways(s, ctx, v) ? ctx.kindInfo(s, s.buildings[v].kind).vp : 0), 0);
const castleEdges = (s) => { const set = new Set(); for (const h of st(s).castles) for (const e of s.board.hexes[h].sides) set.add(e); return set; };
const landEdge = (s, ctx, e) => s.board.edges[e].hexes.some((h) => ctx.R.isLandHex(s.board.hexes[h]));
function edgeDist(s, ctx, from, max) {
  const dist = { [from]: 0 }; let q = [from];
  for (let d = 1; d <= max; d++) {
    const nx = [];
    for (const e of q) for (const v of s.board.edges[e].v) for (const f of s.board.vertices[v].edges) {
      if (dist[f] === undefined && landEdge(s, ctx, f)) { dist[f] = d; nx.push(f); }
    }
    q = nx;
  }
  return dist;
}

// ---------------------------------------------------------------- attacks
const knightsOf = (m, p) => Object.values(m.knights).filter((k) => k.p === p).length;
function syncBlocks(s, h) {
  const H = s.board.hexes, hx = H[h];
  hx.corners.forEach((v) => { if (s.board.vertices[v].hexes.some((x) => H[x].conquered)) s.vblocked[v] = true; else if (!s.mod.events?.blocked?.includes(v)) delete s.vblocked[v]; }); // Events blocks next to damaged roads
  hx.sides.forEach((e) => { if (s.board.edges[e].hexes.some((x) => H[x].conquered)) s.eblocked[e] = true; else delete s.eblocked[e]; });
}
function setConquered(s, h, on) {
  const hx = s.board.hexes[h];
  if (!!hx.conquered === on) return;
  hx.conquered = on; hx.noProduce = on; s.boardV++;
  syncBlocks(s, h);
}
function conquer(s, ctx, h) {
  setConquered(s, h, true);
  ctx.log(s, null, ctx.t(`The {barbarian+s} conquer the ${s.board.hexes[h].number} hex`));
}
// a barbarian leaves a hex; a conquered hex below the limit is free again
function dropBarb(s, ctx, h) {
  const m = st(s);
  m.barb[h]--;
  if (s.board.hexes[h].conquered && m.barb[h] < m.thresh) { setConquered(s, h, false); ctx.log(s, null, `The ${s.board.hexes[h].number} hex is free again.`); }
}
function addBarb(s, ctx, h) {
  const m = st(s);
  m.barb[h] = (m.barb[h] || 0) + 1;
  if (m.barb[h] >= m.thresh && !s.board.hexes[h].conquered) conquer(s, ctx, h);
}

function attack(s, ctx, p) {
  // Up to 3 barbarians land per building: each roll names a coastal hex and must differ from the earlier rolls of this attack.
  // A hex that is already full takes none, but the roll still counts.
  const m = st(s), hexes = s.board.hexes, used = [];
  for (let i = 0; i < 3 && m.supply > 0; i++) {
    const all = [...new Set(m.coast.map((h) => hexes[h].number))].filter((x) => !used.includes(x));
    if (!all.length) break;
    let d = 0;
    for (let g = 0; g < 4000 && !all.includes(d); g++) d = d6() + d6();
    if (!all.includes(d)) d = all[Math.floor(Math.random() * all.length)];
    used.push(d);
    const opts = m.coast.filter((h) => hexes[h].number === d);
    const h = opts[Math.floor(Math.random() * opts.length)];
    if ((m.barb[h] || 0) >= m.thresh) continue;
    m.supply--;
    addBarb(s, ctx, h);
    ctx.log(s, p, ctx.t(`{A:barbarian} lands on the ${d} hex (${m.barb[h]}).`));
  }
}

function involved(s, h) {
  const cnt = {};
  for (const e of s.board.hexes[h].sides) { const k = st(s).knights[e]; if (k) cnt[k.p] = (cnt[k.p] || 0) + 1; }
  return cnt;
}
function dice(list) {
  let l = list;
  while (l.length > 1) { const r = l.map(() => d6()); const mx = Math.max(...r); l = l.filter((_, i) => r[i] === mx); }
  return l[0];
}

function victory(s, ctx, h) {
  const m = st(s), hx = s.board.hexes[h], cnt = involved(s, h), b = m.barb[h];
  const ps = Object.keys(cnt).map(Number);
  const got = {}, pay3 = (q) => { m.gold[q] += 3; ctx.log(s, q, `${ctx.nm(s, q)} takes 3 ${N('goldCoin', 3)}.`); };
  if (ps.length === 1) got[ps[0]] = b;
  else if (b < ps.length) {                                       // not enough for everyone: dice decide who gets one
    let left = ps.slice();
    for (let i = 0; i < b; i++) { const w = dice(left); got[w] = 1; left = left.filter((q) => q !== w); }
    left.forEach(pay3);
  } else {
    ps.forEach((q) => { got[q] = 1; });
    const extra = b - ps.length;
    if (extra > 0) {                                              // the rest goes to the most knights; a tie is rolled, the others take gold
      const top = Math.max(...ps.map((q) => cnt[q]));
      const tied = ps.filter((q) => cnt[q] === top), w = dice(tied);
      tied.filter((q) => q !== w).forEach(pay3);
      got[w] += extra;
    }
  }
  for (const q of Object.keys(got).map(Number)) { m.prisoners[q] += got[q]; ctx.log(s, q, `${ctx.nm(s, q)} takes ${got[q]} ${N('prisoner', got[q])}.`); }
  m.barb[h] = 0;
  ctx.log(s, null, ctx.t(`The {barbarian+s} are defeated at the ${hx.number} hex!`));
  if (hx.conquered) setConquered(s, h, false);
  const die = d6();
  for (const i of PAIRS[die <= 3 ? die - 1 : 6 - die]) {          // the hex's knights on the rolled pair of paths go home, 3 gold each
    const e = hx.sides[i], k = m.knights[e];
    if (!k) continue;
    delete m.knights[e]; m.gold[k.p] += 3;
    ctx.log(s, k.p, `${ctx.nm(s, k.p)} loses a ${N('raidKnight')} and receives 3 ${N('goldCoin', 3)}.`);
  }
}

function resolve(s, ctx) {
  const m = st(s);
  for (const h of m.order) {
    const b = m.barb[h] || 0;
    if (b < 1) continue;
    const knights = Object.values(involved(s, h)).reduce((a, c) => a + c, 0);
    if (knights > b) victory(s, ctx, h);
  }
}
const victims = (s, ctx, p) => s.players.map((_, i) => i).filter((i) => i !== p && ctx.handSize(s, i) > 0);
const castleKnights = (s, p, castle = castleEdges(s)) => Object.keys(st(s).knights).map(Number).filter((e) => st(s).knights[e].p === p && castle.has(e));
const canLeave = (s, ctx, e, castle = castleEdges(s)) => { const d = edgeDist(s, ctx, e, 3); return Object.keys(d).some((f) => d[f] >= 1 && !st(s).knights[f] && !castle.has(Number(f))); };

// one resource from the supply
const hasCoast = (s) => st(s).coast.some((h) => st(s).barb[h] > 0);
function drawCard(s, ctx) {
  const m = st(s);
  for (;;) {
    if (!m.deck.length) { if (!m.discard.length) return null; m.deck = ctx.shuffle(m.discard.splice(0)); }
    const c = m.deck.pop();
    if (c === 'capture' && !hasCoast(s)) { m.discard.push(c); continue; }    // nothing to capture: redraw
    return c;
  }
}
const canPlay = (s, ctx, p, c) => {
  const m = st(s);
  if (c === 'knighthood') return knightsOf(m, p) < KNIGHTS && [...castleEdges(s)].some((e) => !m.knights[e] && landEdge(s, ctx, e));
  if (c === 'swiftKnight') return knightsOf(m, p) < KNIGHTS && s.board.edges.some((e) => !m.knights[e.id] && landEdge(s, ctx, e.id));
  if (c === 'capture') return hasCoast(s);
  return true;
};

// ---------------------------------------------------------------- module
export default {
  id: ID,
  info: {
    group: 'expansion',
    text: '{A:castle} in the center, {barbarian+s} land on the coast whenever someone builds {a:settlement} or {city}. Guard the coast with {raidKnight+s} (own card deck: {knighthood}, {swiftKnight}, {capture}, {treason}); win fights to take {prisoner+s} (2 = 1 {vp}) and {goldCoin}. Your second {settlement} is {a:city}. No {robber}.',
    vp: 2,
    help(ctx) {
      const k = scale;
      const th = ctx.n <= 6 ? 3 : 5;
      return [
        { title: 'What changes', g: 'mod:castle',
          intro: '{A:castle} sits in the middle and {barbarian+s} raid the coast.',
          changes: [
            ['piece:robber', '{robber}', 'Moves on a 7', 'None. A 7 only steals'],
            ['card:action', '{devCard+s}', 'Base deck', 'Own deck: {knighthood}, {swiftKnight}, {capture}, {treason}'],
            ['mod:knight', '{largestArmy}', 'Counts', 'Not used'],
            ['piece:city', 'Second {settlement}', '{A:settlement}', '{A:city}'],
            ['tile:desert', '{desert}', '{desert} tile', '{castle} tile'],
            ['ui:trophy', 'Win at', '10 {vp}', ctx.vpTarget + ' {vp}'],
            ['res:wool', 'A 7', 'Move the {robber}, steal', 'Steal 1 card from anyone, no {robber}'],
          ] },
        { title: '{barbarian} landings', g: 'mod:barbarian',
          intro: 'Each time a player builds {a:settlement} or {city} after setup, {barbarian+s} land.',
          items: [
            { g: 'mod:barbarian', name: 'Landing', text: ['Up to 3 {barbarian+s} land per building.', 'Each roll of 2 dice picks a coastal hex by its number. A roll must differ from earlier rolls of this attack.', 'A hex with ' + th + ' {barbarian+s} takes none, but the roll still counts.'] },
            { g: 'mod:barbarian', name: 'Start', text: 'The 2 and 12 hexes start with 1 {barbarian} (5 and 9 with 5-8 players).' },
            { g: 'mod:barbarian', name: 'Supply', text: 'When the supply is empty, no more land.' },
            { g: 'mod:castle', name: '{castle}', text: 'The {castle} hex makes nothing. {knighthood} {raidKnight+s} start on the paths around it.' },
            { g: ['mod:barbarian', 'mod:flag'], name: 'Conquest', tag: th + ' {barbarian+s}', text: ['The hex is conquered at once. It makes no resources.', 'Nobody can build on its paths or corners.', 'A building that touches only conquered hexes is sideways: 0 {vp} and its port stops working.'] },
            { g: 'mod:barbarian', name: 'Liberation', text: 'A win at the hex, or removing {barbarian+s} below ' + th + ', frees it. Production and building return.' },
          ] },
        { title: '{raidKnight+s}', g: 'mod:knight',
          intro: 'Each player has ' + KNIGHTS + ' {raidKnight+s}. They stand on paths next to coastal hexes.',
          items: [
            { g: 'mod:knight', name: 'Place', text: 'Only with {a:knighthood} or {swiftKnight} card. A path holds one {raidKnight}.' },
            { g: 'mod:knight', name: 'Move', text: ['Each {raidKnight} moves once per turn, up to 3 paths.', 'Moving 4 or 5 paths costs 1 {grain}.', 'It must end on an empty path that is not next to the {castle}.'] },
            { g: 'mod:castle', name: 'Leave the {castle}', text: '{A:raidKnight} next to the {castle} must move before you end your turn, if it can.' },
            { g: 'mod:knight', name: 'Fights', text: ['At the end of each turn, hexes are checked clockwise from the 4 hex.', 'A hex with 1 or more {barbarian+s} is won when more {raidKnight+s} touch it than there are {barbarian+s}.', 'Any player\'s {raidKnight+s} count.'] },
            { g: 'mod:barbarian', name: '{prisoner+s}', tag: '2 = 1 {vp}', text: ['One player with {raidKnight+s} there takes all the {barbarian+s} as {prisoner+s}.', 'Several players: each takes 1, the rest go to the one with the most {raidKnight+s}.', 'A tie is rolled with dice. The others take 3 {goldCoin+s}.', 'Too few {barbarian+s} for everyone: dice decide, losers take 3 {goldCoin+s}.'] },
            { g: 'mod:knight', name: 'After a win', text: 'The hex is freed. Roll a die: it picks a pair of opposite paths. {raidKnight+s} there go home and their owners take 3 {goldCoin+s} each.' },
          ] },
        { title: 'Action cards', g: 'card:action',
          intro: 'Buy a card with the usual cost. You must play it at once. Any number per turn. An unplayed card is discarded at end of turn.',
          items: [
            { g: 'mod:knight', name: '{knighthood}', tag: 'x' + 14 * k(ctx.n), cost: ctx.costs && ctx.costs.devCard, text: TEXT.knighthood },
            { g: 'mod:knight', name: '{swiftKnight}', tag: 'x' + 4 * k(ctx.n), text: TEXT.swiftKnight },
            { g: 'mod:barbarian', name: '{capture}', tag: 'x' + 4 * k(ctx.n), text: [TEXT.capture, 'If no {barbarian} is on the coast, the card is redrawn.'] },
            { g: 'res:gold', name: '{treason}', tag: 'x' + 4 * k(ctx.n), text: [TEXT.treason, 'The 2 {barbarian+s} come from different hexes.'] },
          ] },
        { title: '{goldCoin+s}', g: 'res:gold',
          intro: '{goldCoin+s} are not cards. A 7 cannot take them.',
          items: [
            { g: 'res:gold', name: 'Sell cards', text: 'Trade cards of one type for 1 {goldCoin} at your bank rate (4:1, 3:1 or 2:1). Any number of times.' },
            { g: 'res:gold', name: 'Buy', text: 'Trade 2 {goldCoin+s} for 1 resource you pick. Twice per turn.' },
            { g: 'res:gold', name: 'Earn', text: 'Lose the roll for a tied fight, play {treason}, or lose {a:raidKnight} after a win.' },
          ] },
        { title: 'The 7', g: 'die:red:1',
          intro: 'The {robber} is gone.',
          items: [
            { g: 'res:wool', name: 'Discard', text: 'Players with too many cards discard half, as usual.' },
            { g: 'piece:robber', name: 'Steal', text: 'The roller takes 1 random card from a player they choose.' },
          ] },
        { title: 'More players', g: 'ui:robot',
          intro: 'The raid rules scale up. 7-8 players is our own extension.',
          table: { byCount: true, title: 'Raids', rows: [
            { g: 'mod:barbarian', label: '{barbarian+s} to conquer', v: [3, 3, 5].map(String) },
            { g: 'mod:barbarian', label: 'Start hexes', v: ['2 and 12', '5 and 9', '5 and 9'] },
            { g: 'mod:barbarian', label: 'Supply', v: ['36', '48', '60'] },
            { g: 'card:action', label: 'Cards per type', v: ['14/4/4/4', '14/4/4/4', '14/4/4/4'] },
          ] } },
      ];
    },
    points(ctx) { return [{ g: 'mod:barbarian', label: '2 {prisoner+s}', vp: '+1' }, { g: 'mod:flag', label: 'Sideways building', vp: '-its {vp}' }]; },
    excludes: ['caravans', 'seafarers', 'rivers', 'wagons', 'explorers', 'knights'],
  },

  board(gen, { n, rng }) {
    const T = gen.tiles, key = (q, r) => hexKey(q, r);
    const map = new Map(T.map((x) => [key(x.q, x.r), x]));
    const center = map.get('0,0');
    const deserts = T.filter((x) => x.terrain === 'desert');
    if (n <= 4 && center && center.terrain !== 'desert' && deserts[0]) {
      const d = deserts[0];
      [center.terrain, d.terrain] = [d.terrain, center.terrain];
      d.number = center.number; delete center.number;
    }
    for (const x of T) if (x.terrain === 'desert') { x.terrain = 'castle'; delete x.number; x.noRobber = true; }
    const land = T.filter((x) => x.terrain !== 'sea');
    const isCoast = (x) => neighbors(x.q, x.r).some(([a, b]) => { const y = map.get(key(a, b)); return !y || y.terrain === 'sea'; });
    let coast = land.filter((x) => x.terrain !== 'castle' && isCoast(x));
    if (n <= 4) coast = coast.filter((x) => !(x.q === 2 && x.r === -2) && !(x.q === -2 && x.r === 2));   // 10 coastal hexes
    const inner = land.filter((x) => x.terrain !== 'castle' && !coast.includes(x));
    // terrain: coast follows the scenario's mix, the rest of the pool goes inland
    const pool = shuffle(land.filter((x) => x.terrain !== 'castle').map((x) => x.terrain), rng);
    const take = (want) => {
      let i = pool.indexOf(want);
      if (i < 0) i = 0;
      return pool.splice(i, 1)[0];
    };
    shuffle(coast, rng);
    coast.forEach((x, i) => { x.terrain = take(COAST_TERRAIN[i % COAST_TERRAIN.length]); });
    shuffle(inner, rng);
    inner.forEach((x) => { x.terrain = pool.pop(); });
    // numbers: every coastal number once, extra coast hexes (bigger boards) and the inland hexes share the rest
    const nums = land.filter((x) => x.number != null).map((x) => x.number);
    const coastNums = [];
    for (const v of COAST_NUMS) { const i = nums.indexOf(v); if (i >= 0) coastNums.push(nums.splice(i, 1)[0]); }
    shuffle(nums, rng);
    if (coastNums.length > coast.length) throw new Error('This map has too little coast for Barbarian Raids');
    while (coastNums.length < coast.length) coastNums.push(nums.pop());
    const a = assignShuffled(coast.map((x) => [x.q, x.r]), coastNums, rng);
    const b = assignShuffled(inner.map((x) => [x.q, x.r]), nums.slice(0, inner.length), rng);
    for (const x of coast) { x.number = a.get(key(x.q, x.r)); x.coast = true; }
    for (const x of inner) x.number = b.get(key(x.q, x.r));
    return gen;
  },

  init(s, ctx, rng) {
    const n = s.players.length, H = s.board.hexes;
    const cx = H.reduce((a, h) => a + h.x, 0) / H.length, cy = H.reduce((a, h) => a + h.y, 0) / H.length;
    const coast = H.filter((h) => h.coast).sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)).map((h) => h.id);
    const four = coast.findIndex((h) => H[h].number === 4);
    const order = four > 0 ? [...coast.slice(four), ...coast.slice(0, four)] : coast;
    const deck = [];
    const k = scale(n);
    for (const [c, q] of [['knighthood', 14], ['swiftKnight', 4], ['capture', 4], ['treason', 4]]) for (let i = 0; i < q * k; i++) deck.push(c);
    ctx.shuffle(deck, rng);
    const m = {
      coast, order, castles: H.filter((h) => h.terrain === 'castle').map((h) => h.id),
      knights: {}, barb: {}, thresh: threshold(n), supply: n <= 4 ? 36 : n <= 6 ? 48 : 60, deck, discard: [],
      hands: s.players.map(() => []), gold: s.players.map(() => 0), prisoners: s.players.map(() => 0),
    };
    for (const h of coast) if ((n <= 4 ? [2, 12] : [5, 9]).includes(H[h].number) && m.supply > 0) { m.barb[h] = 1; m.supply--; }
    s.robber = null;
    s.mod[ID] = m;
  },

  setupKind: (s, ctx, round) => (round === 2 ? 'city' : 'settlement'),
  devCards: () => false,
  robberLocked: () => true,
  built(s, ctx, p, kind, at, setup) {
    if (!setup && (kind === 'settlement' || kind === 'city')) attack(s, ctx, p);
  },
  beforeEndTurn(s, ctx, p) {
    const castle = castleEdges(s);
    if (castleKnights(s, p, castle).some((e) => canLeave(s, ctx, e, castle))) { ctx.log(s, p, ctx.t('{A:raidKnight} must leave the {castle} first.')); return true; }
    const m = st(s);
    if (m.hands[p].length) { m.discard.push(...m.hands[p].map((c) => c.type)); m.hands[p] = []; ctx.log(s, p, ctx.t('An unplayed card is discarded.')); }
    resolve(s, ctx);
    return false;
  },
  // The idle player's move when End Turn would be refused.
  beforeEndFallback(s, ctx, p) {
    const m = st(s), castle = castleEdges(s);
    for (const from of castleKnights(s, p, castle)) {
      const d = edgeDist(s, ctx, from, 3);
      const to = Object.keys(d).map(Number).find((f) => d[f] >= 1 && !m.knights[f] && !castle.has(f));
      if (to !== undefined) return { type: 'raids.move', from, to };
    }
    return null;
  },
  onSeven(s, ctx, p) {
    const need = {};
    s.players.forEach((pl, i) => { const k = ctx.handSize(s, i); if (k > ctx.handLimit(s, i)) need[i] = Math.floor(k / 2); });
    if (victims(s, ctx, p).length) ctx.pushPhase(s, 'raids.steal', {});
    ctx.discardPhase(s, need);
    return true;
  },
  recompute(s, ctx) { if (s.phase === 'raids.steal' && !victims(s, ctx, s.current).length) ctx.popPhase(s); },
  phases: {
    'raids.steal': { who: (s) => [s.current], fallback: (s, ctx) => { const v = victims(s, ctx, s.current); return { type: 'raids.steal', victim: v[Math.floor(Math.random() * v.length)] }; } },
  },
  turnStart(s, ctx) {
    // Stalemate guard: conquered hexes can leave nobody a legal way to score. After 25 full rounds with no new
    // building, road, prisoner or VP change, the player with the most VP wins.
    const m = st(s);
    const sig = [Object.keys(s.buildings).length, Object.keys(s.roads).length, m.prisoners.join(), s.players.map((pl) => pl.vp).join(), Object.values(s.buildings).filter((b) => b.kind === 'city').length].join('|');
    if (sig !== m.sig) { m.sig = sig; m.idle = 0; return; }
    if (++m.idle < 25 * s.players.length) return;
    const tv = s.players.map((_, i) => ctx.totalVp(s, i));
    const w = tv.indexOf(Math.max(...tv));
    s.winner = w; s.phase = 'over'; s.pending = {}; s.stack = []; s.trade = null; s.trades = [];
    ctx.log(s, w, `Stalemate: ${ctx.nm(s, w)} wins with the most ${N('vp')} (${tv[w]}).`);
  },

  vpDetail: (s, ctx, p) => [['prisoner', st(s).prisoners[p], Math.floor(st(s).prisoners[p] / 2)], ['barbarians', 1, -lost(s, ctx, p)]],
  vp: (s, ctx, p) => Math.floor(st(s).prisoners[p] / 2) - lost(s, ctx, p),
  bankRates(s, ctx, p, rates) {
    const live = {};
    for (const k in s.buildings) if (!sideways(s, ctx, k)) live[k] = s.buildings[k];
    const r = ctx.R.bankRates({ ...s, buildings: live }, p);
    for (const x in r) if (x in rates) rates[x] = r[x];
  },

  actions: {
    'raids.buy': (s, ctx, p) => {
      const m = st(s);
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (m.hands[p].length) return ctx.err('Play your card first');
      if (!m.deck.length && !m.discard.length) return ctx.err(ctx.t('No {devCard+s} left'));
      const cost = ctx.costOf(s, p, 'devCard');
      if (!ctx.R.canAfford(s.players[p].hand, cost)) return ctx.err('Not enough resources');
      ctx.pay(s, p, cost);
      ctx.log(s, p, `${ctx.nm(s, p)} buys ${t('{a:devCard}')}.`);
      const c = drawCard(s, ctx);
      if (!c) return ctx.OK;
      if (!canPlay(s, ctx, p, c)) { m.discard.push(c); ctx.log(s, p, `${N(c)} has no effect and is discarded.`); return ctx.OK; }
      m.hands[p].push({ type: c });                 // must be played right away (the card stays in the panel until then)
      return ctx.OK;
    },
    'raids.play': (s, ctx, p, a) => {
      const m = st(s);
      if (s.current !== p || s.phase !== 'main') return ctx.err('Play cards on your own turn');
      const i = m.hands[p].findIndex((c) => c.type === a.card), last = s.log.at(-1);
      if (i < 0) return ctx.err('You have no card of that kind');
      const H = s.board.hexes;
      if (a.card === 'knighthood' || a.card === 'swiftKnight') {
        if (knightsOf(m, p) >= KNIGHTS) return ctx.err(t('No {raidKnight+s} left'));
        if (!Number.isInteger(a.e) || !s.board.edges[a.e] || m.knights[a.e] || !landEdge(s, ctx, a.e)) return ctx.err('Pick a free path');
        if (a.card === 'knighthood' && !castleEdges(s).has(a.e)) return ctx.err(t('Pick a free path next to the {castle}'));
        m.knights[a.e] = { p, kind: 'knight', moved: null };
      } else if (a.card === 'capture') {
        if (!m.coast.includes(a.h) || !(m.barb[a.h] > 0)) return ctx.err(t('Pick a coastal hex with {a:barbarian}'));
        dropBarb(s, ctx, a.h); m.prisoners[p]++;
      } else {
        const src = [a.f1, a.f2].filter((x) => x != null);
        const avail = m.coast.filter((h) => m.barb[h] > 0);
        const needF = Math.min(2, avail.length);
        const cands = m.coast.filter((h) => !H[h].conquered && !src.includes(h));
        const dst = [a.t1, a.t2].filter((x) => x != null);
        const needT = Math.min(2, cands.length);
        const bad = src.length !== needF || new Set(src).size !== src.length || src.some((h) => !avail.includes(h))
          || dst.length !== needT || new Set(dst).size !== dst.length || dst.some((h) => !cands.includes(h));
        if (bad) return ctx.err(t('Move 2 {barbarian+s} from different hexes to other coastal hexes that are not conquered'));
        m.gold[p] += 2;
        src.forEach((h) => dropBarb(s, ctx, h));
        const place = Math.min(dst.length, src.length + Math.max(0, m.supply));
        m.supply -= place - src.length; // below zero: the one with nowhere to go comes back
        dst.slice(0, place).forEach((h) => addBarb(s, ctx, h));
      }
      m.hands[p].splice(i, 1); m.discard.push(a.card);
      ctx.logPlayed(s, p, last, `${ctx.nm(s, p)} plays ${N(a.card)}.`);
      return ctx.OK;
    },
    'raids.steal': (s, ctx, p, a) => {
      if (s.phase !== 'raids.steal' || s.current !== p) return ctx.err('Not now');
      if (!victims(s, ctx, p).includes(a.victim)) return ctx.err('Pick a player with cards');
      ctx.stealFrom(s, p, a.victim); ctx.popPhase(s);
      return ctx.OK;
    },
    'raids.sell': (s, ctx, p, a) => {
      const m = st(s);
      if (s.current !== p || s.phase !== 'main') return ctx.err('Not now');
      if (!RES.includes(a.res)) return ctx.err('Pick a resource');
      const rate = ctx.fullRates(s, p)[a.res];
      if ((s.players[p].hand[a.res] || 0) < rate) return ctx.err('Not enough cards');
      ctx.pay(s, p, { [a.res]: rate }); m.gold[p]++;
      ctx.log(s, p, `${ctx.nm(s, p)} trades ${rate} ${N(a.res)} for 1 ${N('goldCoin', 1)}.`);
      return ctx.OK;
    },
    'raids.move': (s, ctx, p, a) => {
      const m = st(s);
      if (s.current !== p || s.phase !== 'main') return ctx.err('Not now');
      const k = m.knights[a.from];
      if (!k || k.p !== p) return ctx.err(t('Pick one of your {raidKnight+s}'));
      if (k.moved === s.turn) return ctx.err(t('That {raidKnight} already moved'));
      if (!Number.isInteger(a.to) || m.knights[a.to] || castleEdges(s).has(a.to)) return ctx.err('Cannot end there');
      const d = edgeDist(s, ctx, a.from, 5)[a.to];
      if (d === undefined || d < 1) return ctx.err('Too far');
      if (d > 3) {
        if (!s.players[p].hand.grain) return ctx.err(t('Moving 4-5 paths costs 1 {grain}'));
        ctx.pay(s, p, { grain: 1 });
      }
      delete m.knights[a.from];
      m.knights[a.to] = { ...k, moved: s.turn };
      ctx.log(s, p, `${ctx.nm(s, p)} moves a ${N('raidKnight')}${d > 3 ? ` (1 ${N('grain')})` : ''}.`);
      return ctx.OK;
    },
    'raids.gold': (s, ctx, p, a) => {
      const m = st(s);
      if (s.current !== p || s.phase !== 'main') return ctx.err('Not now');
      if ((s.turnFlags.raidGold || 0) >= 2) return ctx.err('Only twice per turn');
      if (m.gold[p] < 2) return ctx.err(t('You need 2 {goldCoin+s}'));
      if (!RES.includes(a.res) || ctx.give(s, p, a.res, 1) < 1) return ctx.err(t('The {bank} lacks that'));
      m.gold[p] -= 2; s.turnFlags.raidGold = (s.turnFlags.raidGold || 0) + 1;
      ctx.log(s, p, `${ctx.nm(s, p)} trades 2 ${N('goldCoin', 2)} for 1 ${N(a.res)}.`);
      return ctx.OK;
    },
  },

  ui(s, ctx, p) {
    const m = st(s), acts = [], off = [], me = s.players[p].hand;
    if (s.phase === 'raids.steal' && s.current === p) {
      return { actions: [], prompt: { text: t('Take a card from a player'), late: 'random', actions: [{ label: t('Take a card'), action: { type: 'raids.steal' }, picks: [{ key: 'victim', kind: 'player', label: t('From'), options: victims(s, ctx, p) }] }] } };
    }
    const mine = s.current === p && s.phase === 'main';
    if (ctx.canBuildNow(s, p)) {
      const cost = ctx.costOf(s, p, 'devCard');
      acts.push({ label: t('Buy {a:devCard}'), cost, enabled: (m.deck.length + m.discard.length) > 0 && !m.hands[p].length && ctx.R.canAfford(me, cost), action: { type: 'raids.buy' },
        hint: m.hands[p].length ? 'Play your card first' : !(m.deck.length + m.discard.length) ? t('No {devCard+s} left') : ctx.R.canAfford(me, cost) ? `${m.deck.length} left` : undefined });
    }
    if (mine) {
      const H = s.board.hexes;
      const freeEdges = (only) => s.board.edges.map((e) => e.id).filter((e) => !m.knights[e] && landEdge(s, ctx, e) && (!only || only.has(e)));
      for (const c of CARDS) {
        if (!m.hands[p].some((x) => x.type === c)) continue;
        const d = { label: N(c), hint: t(TEXT[c]), enabled: true, action: { type: 'raids.play', card: c }, group: 'cards' };
        if (c === 'knighthood') d.picks = [{ key: 'e', kind: 'edge', label: t('Path next to the {castle}'), options: freeEdges(castleEdges(s)) }];
        else if (c === 'swiftKnight') d.picks = [{ key: 'e', kind: 'edge', label: t('Any free path'), options: freeEdges() }];
        else if (c === 'capture') d.picks = [{ key: 'h', kind: 'hex', label: t('Take {a:barbarian} from'), options: m.coast.filter((h) => m.barb[h] > 0) }];
        else {
          const avail = m.coast.filter((h) => m.barb[h] > 0), live = m.coast.filter((h) => !H[h].conquered);
          d.picks = [];
          for (let i = 1; i <= Math.min(2, avail.length); i++) d.picks.push({ key: 'f' + i, kind: 'hex', label: t('Take {a:barbarian} from'), options: avail, ...(i > 1 ? { not: ['f1'] } : {}) });
          for (let i = 1; i <= Math.min(2, live.length); i++) d.picks.push({ key: 't' + i, kind: 'hex', label: t('Put it on'), options: live, not: i > 1 ? ['f1', 'f2', 't1'] : ['f1', 'f2'], optional: true });
        }
        acts.push(d);
      }
      const castle = castleEdges(s), before = acts.length;
      for (const e of Object.keys(m.knights).map(Number)) {
        const k = m.knights[e];
        if (k.p !== p || k.moved === s.turn) continue;
        const dist = edgeDist(s, ctx, e, 5);
        const opts = Object.keys(dist).map(Number).filter((f) => dist[f] >= 1 && (dist[f] <= 3 || me.grain > 0) && !m.knights[f] && !castle.has(f));
        acts.push({ label: t('Move {raidKnight}'), hint: t('Up to 3 paths; 4-5 paths cost 1 {grain}'), enabled: opts.length > 0, action: { type: 'raids.move', from: e }, group: 'knights',
          picks: [{ key: 'to', kind: 'edge', label: t('Move the {raidKnight} to'), options: opts }] });
      }
      if (acts.length === before) off.push({ label: t('Move {raidKnight}'), action: { type: 'raids.move' }, hint: knightsOf(m, p) ? t('That {raidKnight} already moved') : t('None of your {raidKnight+s} is on the board. {knighthood} and {swiftKnight} place one.') });
      const rates = ctx.fullRates(s, p), sellable = RES.filter((r) => (me[r] || 0) >= rates[r]);
      if (sellable.length) acts.push({ label: t('Trade cards for 1 {goldCoin}'), hint: 'Same type, at your bank rate', enabled: true, action: { type: 'raids.sell' }, group: 'gold',
        picks: [{ key: 'res', kind: 'choice', label: 'Resource', options: sellable.map((r) => ({ value: r, label: `${rates[r]} ${N(r)}` })) }] });
      else off.push({ label: t('Trade cards for 1 {goldCoin}'), action: { type: 'raids.sell' }, hint: `You need ${Math.min(...RES.map((r) => rates[r]))} of one resource` });
      if (m.gold[p] >= 2) {
        acts.push({ label: t('Trade 2 {goldCoin+s} for 1 resource'), enabled: (s.turnFlags.raidGold || 0) < 2, hint: `${2 - (s.turnFlags.raidGold || 0)} left this turn`, action: { type: 'raids.gold' }, group: 'gold',
          picks: [{ key: 'res', kind: 'choice', label: 'Resource', options: RES.filter((r) => s.bank[r] > 0).map((r) => ({ value: r, label: N(r) })) }] });
      } else off.push({ label: t('Trade 2 {goldCoin+s} for 1 resource'), action: { type: 'raids.gold' }, hint: t('You need 2 {goldCoin+s}') });
    }
    return { actions: acts, prompt: null, off };
  },
  view(s, ctx, p) {
    const m = st(s);
    return { thresh: m.thresh, knights: m.knights, barb: m.barb, coast: m.coast, castleEdges: [...castleEdges(s)], gold: m.gold[p] || 0, hand: p != null ? m.hands[p] : [] };
  },
  pieces(s, ctx) {
    const m = st(s), out = [];
    for (const e in m.knights) out.push({ at: { e: Number(e) }, kind: 'knight', p: m.knights[e].p, label: '1', title: N('raidKnight') });
    for (const h in m.barb) for (let i = 0; i < m.barb[h]; i++) out.push({ at: { h: Number(h) }, kind: 'barbarian', title: N('barbarian') });
    for (const h of m.castles) out.push({ at: { h }, kind: 'castle', title: N('castle') });
    for (const v in s.buildings) if (sideways(s, ctx, v)) out.push({ at: { v: Number(v) }, kind: 'flag', dim: true, title: t('Sideways: 0 {vp}') });
    return out;
  },
  playerTags(s, ctx, i) {
    const m = st(s);
    return [
      { icon: '🪙', value: m.gold[i], hint: N('goldCoin', 2) },
      { icon: '⛓', value: m.prisoners[i], hint: N('prisoner', 2) },
      { icon: '🃏', value: m.hands[i].length, hint: N('devCard', 2) },
    ];
  },
  panels(s, ctx, p) {
    const m = st(s);
    const risk = m.order.filter((h) => !s.board.hexes[h].conquered && m.barb[h] > 0).map((h) => ({ label: `${s.board.hexes[h].number} hex`, value: `${m.barb[h]} / ${m.thresh}`, hint: N('barbarian', 2) }));
    return [
      { title: N('raids'), rows: [{ label: N('barbarian', 2), value: m.supply, hint: 'left in the supply' }, { label: 'Deck', value: m.deck.length }, ...risk] },
      ...(p != null && m.hands[p].length ? [{ title: N('devCard', 2), cards: CARDS.map((c) => ({ type: c, name: N(c), text: t(TEXT[c]), count: m.hands[p].filter((x) => x.type === c).length })).filter((c) => c.count) }] : []),
    ];
  },

  bot(v, p, h) {
    if (h.prompt) return null;
    if (v.raidPlan && !h.windowOnly) { const a = raidPlay(v, p, h); if (a) return a; }
    const M = v.mod.raids, A = v.ui.actions, H = v.board.hexes;
    const find = (type, card) => A.filter((d) => d.action.type === type && d.enabled !== false && (!card || d.action.card === card));
    const stake = (hid) => H[hid].corners.reduce((a, c) => { const b = v.buildings[c]; return a + (b && b.p === p ? (b.kind === 'city' ? 2 : 1) : 0); }, 0);
    const knightsAt = (hid, skip) => H[hid].sides.filter((e) => M.knights[e] && e !== skip).length;
    // Knights gather where a fight is coming: a hex at the threshold first, then the fullest hex; hexes that already
    // have enough knights (more than barbarians) matter less, and my own buildings tip the balance.
    const score = (e, skip) => {
      let sc = 0;
      for (const hid of M.coast) {
        if (H[hid].conquered || !H[hid].sides.includes(e)) continue;
        const b = M.barb[hid] || 0, k = knightsAt(hid, skip);
        let w = b >= M.thresh ? 40 : b === M.thresh - 1 ? 14 : b * b;
        if (k > Math.max(b, M.thresh - 1)) w *= 0.15;
        sc += (0.05 + w) * (0.2 + 0.5 * stake(hid) * stake(hid)) * (1 + 0.5 * k);
      }
      return sc;
    };
    const bestOf = (opts, f) => opts.reduce((a, o) => (f(o) > f(a) ? o : a), opts[0]);
    // gold -> the resource we lack most
    const g = find('raids.gold')[0];
    if (g && !h.windowOnly) {
      const tg = h.target(v, p), miss = h.missing(v.hand, tg.cost);
      const r = Object.keys(miss).find((x) => g.picks[0].options.some((o) => o.value === x));
      if (r) return { type: 'raids.gold', res: r };
    }
    if (!h.windowOnly) {
      for (const c of ['knighthood', 'swiftKnight']) {
        const d = find('raids.play', c)[0];
        if (d && d.picks[0].options.length) return { ...d.action, e: bestOf(d.picks[0].options, (e) => score(e, -1) + Math.random() * 0.05) };
      }
      const cp = find('raids.play', 'capture')[0];
      if (cp && cp.picks[0].options.length) return { ...cp.action, h: bestOf(cp.picks[0].options, (hid) => (stake(hid) + 0.2) * (M.barb[hid] || 0)) };
      const tr = find('raids.play', 'treason')[0];
      if (tr) {
        const of = (k) => (tr.picks.find((x) => x.key === k) || {}).options;
        const nf = tr.picks.filter((x) => x.key[0] === 'f').length, nt = tr.picks.filter((x) => x.key[0] === 't').length;
        const from = [...(of('f1') || [])].sort((x, y) => (stake(y) + 0.2) * (M.barb[y] || 0) - (stake(x) + 0.2) * (M.barb[x] || 0)).slice(0, nf);
        const to = [...(of('t1') || [])].filter((x) => !from.includes(x)).sort((x, y) => (stake(x) * 3 + (M.barb[x] || 0) * 0.1) - (stake(y) * 3 + (M.barb[y] || 0) * 0.1)).slice(0, nt);
        const act = { ...tr.action };
        from.forEach((x, i) => { act['f' + (i + 1)] = x; }); to.forEach((x, i) => { act['t' + (i + 1)] = x; });
        return act;
      }
      if (!v.raidPlan) for (const d of find('raids.move')) {
        const from = d.action.from, opts = d.picks[0].options;
        const cur = score(from, from);
        const dist = edgeDist(v, h, from, 5);
        const far = opts.filter((e) => dist[e] <= 3 || v.hand.grain > 0);
        const to2 = bestOf(far, (e) => score(e, from) - (dist[e] > 3 ? 1 : 0));
        if (to2 != null && (M.castleEdges.includes(from) || score(to2, from) - (dist[to2] > 3 ? 1 : 0) > cur + 0.1)) return { ...d.action, to: to2 };
      }
    }
    const buy = find('raids.buy')[0];
    if (buy && h.R.canAfford(v.hand, buy.cost) && M.hand.length === 0) return { type: 'raids.buy' };
    return null;
  },
};

// ------------------------------------------------------------------ the knights together (view.raidPlan)
// Fights are fought at the end of my turn, so my knights go where they win one now: every place they can all reach is rated by the
// points of that evening (prisoners for me and, less, for others, hexes freed) and by how near a later win is.
const PRISONER = 0.5, LATER = [1, 0.4, 0.17, 0.07]; // points; what is left of a win's worth with 0, 1, 2, 3 knights still missing
function raidMap(v, p) {
  const M = v.mod[ID], H = v.board.hexes;
  const stake = {}; for (const h of M.coast) { let me = 0, ot = 0; for (const c of H[h].corners) { const b = v.buildings[c]; if (!b) continue; const k = b.kind === 'city' ? 2 : 1; if (b.p === p) me += k; else ot += k; } const r = 6 - Math.abs(7 - (H[h].number || 7)); stake[h] = (me - 0.25 * ot) * (0.1 + 0.05 * r); }
  return { M, H, stake };
}
function raidWorth({ M, H, stake }, p, knights, barb) {
  let t = 0;
  for (const h of M.coast) {
    const cnt = {}; let K = 0; for (const e of H[h].sides) { const q = knights[e]; if (q !== undefined) { cnt[q] = (cnt[q] || 0) + 1; K++; } }
    const b = barb[h] || 0, mine = cnt[p] || 0, lost = b >= M.thresh;
    const share = (c) => { // prisoners for me and for the others when this hex is won with these knights
      const ps = Object.keys(c).map(Number), my = c[p] || 0; if (!my) return [0, b]; if (ps.length === 1) return [b, 0];
      if (b < ps.length) return [b / ps.length + 0.2 * (1 - b / ps.length), b - b / ps.length];
      const top = Math.max(...Object.values(c)), ties = ps.filter((q) => c[q] === top).length, x = 1 + (my === top ? (b - ps.length) / ties : 0); return [x, b - x];
    };
    const val = (c) => { const [a, o] = share(c); return PRISONER * (a - 0.3 * o) + (lost ? stake[h] : 0.3 * stake[h] * b / M.thresh); };
    if (b && K > b) { t += val(cnt); continue; }
    const need = b + 1 - K;
    if (mine && b) t += LATER[Math.min(3, need)] * Math.max(0.1, val({ ...cnt, [p]: mine + need }));
    else if (mine) t += 0.03 + 0.02 * Math.max(0, stake[h]) + 0.004 * (6 - Math.abs(7 - H[h].number));
  }
  return t;
}
/** The best places for all my knights that may still move: { worth, to: Map from -> edge }. extra: an edge where a new knight of mine stands. */
function raidBest(v, p, h, map, { extra, barb = map.M.barb, grain = v.hand.grain || 0 } = {}) {
  const { M, H } = map, castle = new Set(M.castleEdges), at = {}, free = [];
  for (const e in M.knights) { const k = M.knights[e]; at[e] = k.p; if (k.p === p && k.moved !== v.turn) free.push(Number(e)); }
  if (extra !== undefined) { at[extra] = p; free.push(extra); }
  const sides = new Set(M.coast.flatMap((x) => H[x].sides)), pos = new Map(free.map((e) => [e, e])), reach = new Map();
  for (const e of free) { const d = edgeDist(v, h, e, 5); reach.set(e, [...sides].filter((f) => !castle.has(f) && d[f] !== undefined).map((f) => [f, d[f]])); }
  const far = (e, f) => (f === e ? 0 : reach.get(e).find((x) => x[0] === f)?.[1] ?? 0) > 3, cost = () => { let n = 0; for (const [e, f] of pos) if (far(e, f)) n++; return n > grain ? 1e9 : 0.07 * n; };
  const rate = () => { let c = cost(); for (const f of pos.values()) if (castle.has(f)) c += 0.5; return raidWorth(map, p, at, barb) - c; };
  const put = (e, f) => { delete at[pos.get(e)]; pos.set(e, f); at[f] = p; };
  const climb = () => { let best = rate(); for (let g = 0; g < 4; g++) { let moved = false; for (const e of free) { let b = pos.get(e), bv = best; const from = b; for (const [f] of reach.get(e)) { if (at[f] !== undefined) continue; put(e, f); const x = rate(); if (x > bv + 1e-6) { bv = x; b = f; } } put(e, b); if (b !== from) { moved = true; best = bv; } } if (!moved) break; } return best; };
  let out = { worth: climb(), to: new Map(pos) };
  for (const x of M.coast) { // a start with as many knights as that hex needs, the nearest first
    if (!(barb[x] > 0)) continue;
    for (const e of free) { delete at[pos.get(e)]; } for (const e of free) { pos.set(e, e); at[e] = p; }
    const K = H[x].sides.filter((e) => at[e] !== undefined).length; let need = barb[x] + 1 - K; if (need <= 0) continue;
    const near = free.filter((e) => !H[x].sides.includes(e)).map((e) => [e, Math.min(99, ...reach.get(e).filter(([f]) => H[x].sides.includes(f)).map(([, d]) => d))]).filter((y) => y[1] < 99).sort((a, b) => a[1] - b[1]);
    if (near.length < need) continue;
    for (const [e] of near) { if (need <= 0) break; const o = reach.get(e).filter(([f]) => H[x].sides.includes(f) && at[f] === undefined).sort((a, b) => a[1] - b[1])[0]; if (o) { put(e, o[0]); need--; } }
    const w = climb(); if (w > out.worth + 1e-6) out = { worth: w, to: new Map(pos) };
  }
  return out;
}
function raidPlay(v, p, h) {
  const M = v.mod[ID], acts = (v.ui.actions || []).filter((d) => d.enabled !== false), find = (t, c) => acts.filter((d) => d.action.type === t && (!c || d.action.card === c)), map = raidMap(v, p);
  const top = (l, f) => { let b = null, bv = -Infinity; for (const x of l) { const y = f(x); if (y > bv) { bv = y; b = x; } } return b; };
  for (const c of ['knighthood', 'swiftKnight']) { const d = find('raids.play', c)[0]; if (d && d.picks[0].options.length) return { ...d.action, e: top(d.picks[0].options, (e) => raidBest(v, p, h, map, { extra: e }).worth) }; }
  const cp = find('raids.play', 'capture')[0];
  if (cp && cp.picks[0].options.length) return { ...cp.action, h: top(cp.picks[0].options, (x) => raidBest(v, p, h, map, { barb: { ...M.barb, [x]: M.barb[x] - 1 } }).worth + (M.barb[x] >= M.thresh ? map.stake[x] : 0)) };
  if (M.hand.length) return null;
  const buy = find('raids.buy')[0]; // first the card: its knight may move this turn
  if (buy && h.R.canAfford(v.hand, buy.cost)) return { type: 'raids.buy' };
  const mv = find('raids.move'); if (!mv.length) return null;
  const { to } = raidBest(v, p, h, map);
  for (const d of mv) { const f = to.get(d.action.from); if (f !== undefined && f !== d.action.from && d.picks[0].options.includes(f)) return { ...d.action, to: f }; }
  const castle = new Set(M.castleEdges), d = mv.find((x) => castle.has(x.action.from)); // nothing to win: out of the castle all the same
  if (d) { const o = d.picks[0].options; if (o.length) return { ...d.action, to: o[0] }; }
  return null;
}
