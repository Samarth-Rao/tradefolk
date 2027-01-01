// Merchant Wagons (Traders & Barbarians main scenario).
// Special land hexes (castle, quarry, glassworks) hold stacks of commodity tokens. Each player's wagon rolls along the
// paths, picks up a token at one trade hex and delivers it to the matching one for 1 VP + gold. Barbarians sit on
// paths; a 7 moves one and robs the road owner. See docs/MODULES.md and docs/rules/traders.md section 5.
import { neighbors, hexDist } from '../hex.js';
import { shuffle, assignShuffled } from '../boards.js';
import { RES } from '../constants.js';
import { isLandHex as isLand } from '../rules.js';

const ID = 'wagons';
const TRADE = ['castle', 'quarry', 'glassworks'];
// What each trade hex hands out, and where each commodity must be delivered.
const GIVES = { castle: ['tools', 'sand'], quarry: ['marble', 'sand'], glassworks: ['glass', 'tools'] };
const DEST = { glass: 'castle', marble: 'castle', tools: 'quarry', sand: 'glassworks' };
// Baggage train cards 1..5: movement points, gold per delivery, die faces that drive a barbarian off.
const MPS = [4, 5, 6, 7, 7];
const GOLD = [1, 2, 3, 4, 5];
const DRIVE = [[], [6], [5, 6], [4, 5, 6], [3, 4, 5, 6]];
// Cost to upgrade FROM card k+1 to card k+2.
const UPGRADE = [
  { wood: 1, wool: 1, stone: 1 },
  { wood: 1, wool: 1, stone: 1 },
  { wood: 2, wool: 1, stone: 1 },
  { wood: 2, wool: 1, stone: 1 },
];
const MAX_LEVEL = 5;
const BUY = { wool: 1, grain: 1, stone: 1 };
const EXTRA_MP = 2; // 1 grain, once per turn
const GOLD_COST = 2, GOLD_PER_TURN = 2; // gold -> any resource
const W = 64; // path cost = mp * W + gold

const S = (s) => s.mod[ID];
const isTrade = (h) => !!h && TRADE.includes(h.terrain);
const scaleOf = (n) => {
  if (n <= 4) return { trade: { castle: 1, quarry: 1, glassworks: 1 }, per: 12, barb: 3, supply: 40, deck: { knight: 16, roadBuilding: 3, swiftJourney: 3, victoryPoint: 3 } };
  if (n <= 6) return { trade: { castle: 2, quarry: 3, glassworks: 3 }, per: 18, barb: 3, supply: 60, deck: { knight: 22, roadBuilding: 5, swiftJourney: 5, victoryPoint: 5 } };
  return { trade: { castle: 3, quarry: 5, glassworks: 5 }, per: 24, barb: 3, supply: 80, deck: { knight: 28, roadBuilding: 7, swiftJourney: 7, victoryPoint: 7 } };
};
const mp = (c) => Math.floor(c / W);
const gd = (c) => c % W;
const tokenCount = (st, p) => Object.values(st.tokens[p]).reduce((a, b) => a + b, 0);
const ownMpBase = (st, p) => MPS[st.level[p] - 1];
// Moves taken this turn / allowed (Swift Journey adds one).
const movesDone = (s, p) => (S(s).moved[p].turn === s.turn ? S(s).moved[p].n : 0);
const canMove = (s, p) => movesDone(s, p) < 1 + (S(s).bonus[p] === s.turn ? 1 : 0);
const grainUsed = (s, p) => S(s).grain[p] === s.turn * 4 + movesDone(s, p);
const tradeHexes = (s) => s.board.hexes.filter(isTrade);

function syncBlocked(s) {
  const st = S(s);
  for (const e of Object.keys(s.eblocked)) delete s.eblocked[e];
  for (const e of Object.keys(st.sea)) s.eblocked[e] = true;
  for (const e of st.barb) s.eblocked[e] = true;
}
const travelOk = (s, e) => !S(s).sea[e] && s.board.edges[e].hexes.some((h) => isLand(s.board.hexes[h]));
const barbTargets = (s) => s.board.edges.map((e) => e.id).filter((e) => travelOk(s, e) && !S(s).barb.includes(e));

// Cheapest paths for p's wagon (lexicographic: movement points, then gold toll).
function route(s, p) {
  const st = S(s), B = s.board, V = B.vertices.length;
  const pos = st.pos[p];
  const cost = new Array(V).fill(Infinity), prev = new Array(V).fill(null), done = new Array(V).fill(false);
  const starts = pos.h != null ? B.hexes[pos.h].corners : [pos.v];
  for (const v of starts) cost[v] = pos.h != null ? 2 * W : 0; // leaving a plaza uses an interior path
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < V; i++) if (!done[i] && cost[i] < best) { best = cost[i]; u = i; }
    if (u < 0) break;
    done[u] = true;
    for (const e of B.vertices[u].edges) {
      if (!travelOk(s, e)) continue;
      const [a, c] = B.edges[e].v, w = a === u ? c : a;
      const road = s.roads[e];
      const nc = cost[u] + (road === undefined ? 2 : 1) * W + (road !== undefined && road !== p ? 1 : 0) + (st.barb.includes(e) ? 2 * W : 0);
      if (nc >= 24 * W) continue;
      if (nc < cost[w]) { cost[w] = nc; prev[w] = { u, e }; }
    }
  }
  return { cost, prev, starts };
}
function pathEdges(r, v) {
  const out = [];
  while (r.prev[v]) { out.push(r.prev[v].e); v = r.prev[v].u; }
  return out;
}
// Where p's wagon can go with `budget` movement points (r: route(s, p), when already computed).
function reach(s, p, budget, r = route(s, p)) {
  const st = S(s), pos = st.pos[p];
  const ok = (c) => c < Infinity && mp(c) <= budget && gd(c) <= st.gold[p];
  const vertices = [], hexes = [];
  r.cost.forEach((c, v) => { if (ok(c) && !r.starts.includes(v) && !(pos.v === v)) vertices.push(v); });
  for (const h of tradeHexes(s)) {
    if (pos.h === h.id) continue;
    let bc = Infinity, bv = null;
    for (const v of h.corners) if (r.cost[v] + 2 * W < bc) { bc = r.cost[v] + 2 * W; bv = v; } // interior path in
    if (ok(bc)) hexes.push({ id: h.id, via: bv });
  }
  return { r, vertices, hexes };
}

function giveGold(s, p, k) {
  const st = S(s), g = Math.min(k, st.supply);
  st.supply -= g; st.gold[p] += g;
  return g;
}
function takeToken(s, ctx, p, h) {
  const st = S(s), stack = st.stacks[h.id];
  if (!stack.length) return;
  st.cargo[p] = stack.pop();
  ctx.log(s, p, `${ctx.nm(s, p)} loads ${ctx.N(st.cargo[p])} at the ${ctx.N(h.terrain)} (deliver it to the ${ctx.N(DEST[st.cargo[p]])}).`);
}
function arrive(s, ctx, p, h) {
  const st = S(s), c = st.cargo[p];
  if (c == null) { takeToken(s, ctx, p, h); return; }
  if (DEST[c] !== h.terrain) return;
  st.tokens[p][c]++;
  st.cargo[p] = null;
  const g = giveGold(s, p, GOLD[st.level[p] - 1]);
  ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} delivers ${ctx.N(c)} to the ${ctx.N(h.terrain)}: +1 {vp}, +${g} ${ctx.N('goldCoin')}.`));
  takeToken(s, ctx, p, h);
}

function moveBarbarian(s, ctx, p, from, to) {
  const st = S(s);
  st.barb[st.barb.indexOf(from)] = to;
  syncBlocked(s);
  ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} moves {a:barbarian}.`));
  const o = s.roads[to];
  if (o !== undefined && o !== p && ctx.handSize(s, o) > 0) ctx.stealFrom(s, p, o);
}

function freshDeck(sc, rng) {
  const d = [];
  for (const [k, c] of Object.entries(sc.deck)) for (let i = 0; i < c; i++) d.push(k);
  return shuffle(d, rng);
}
const CARD_TEXT = {
  knight: 'Move {a:barbarian} to an empty path. If it lands on {a:road}, take a random card from its owner.',
  roadBuilding: 'Build 2 {road+s} for free.',
  swiftJourney: 'After you move your {wagon} this turn, move it again.',
  victoryPoint: '+1 {vp}. Stays hidden until it wins you the game.',
};
const CARD_NAME = { knight: 'soldier', roadBuilding: 'roadBuilding', swiftJourney: 'swiftJourney', victoryPoint: 'victoryPoint' };

function canUpgrade(s, p) { const st = S(s); return st.level[p] < MAX_LEVEL; }

export default {
  id: ID,
  info: {
    group: 'scenario',
    text: 'Roll your {wagon} along the paths between the {castle}, {quarry+s} and {glassworks}, haul {tools}, {sand}, {marble} and {glass} for {vp} and {goldCoin}, upgrade your {baggage}, and watch for {barbarian+s}. No {longestRoad}, no {robber}, own action cards.',
    vp: 3,
    help: (ctx) => {
      const { t } = ctx;
      const sc = [scaleOf(4), scaleOf(6), scaleOf(8)];
      const n = scaleOf(ctx.n);
      const lv = (i) => `${MPS[i]} movement points, ${GOLD[i]} {goldCoin} per delivery` + (DRIVE[i].length ? `, drive off on ${DRIVE[i].join(', ')}` : ', cannot drive off');
      return [
        { title: 'What changes', g: 'gi:wagon', intro: t('{wagons} replaces the {robber} and the usual {devCard+s} with {wagon} trading.'), changes: [
          ['piece:robber', t('Rolling 7'), t('Move the {robber}'), t('Move {a:barbarian}. On {a:road}, take a random card from its owner')],
          ['ui:longestRoad', t('{longestRoad}'), t('Worth 2 {vp}'), 'Not used'],
          ['card:action', t('{devCard+s}'), t('Base deck'), t(`Own deck: {soldier}, {roadBuilding}, {swiftJourney}, {victoryPoint}`)],
          ['piece:city', 'Second setup piece', t('{settlement}'), t('{city}, with your {wagon} on it')],
          ['gi:coins', 'Start', 'No {goldCoin}', t('5 {goldCoin}')],
          ['die:red:1', 'Rolling 2 or 12', 'Produces', 'Rolled again (up to 4 players). With 5 or more they produce as normal'],
          ['tile:castle', 'Some land hexes', 'Produce', t('Become {castle}, {quarry} or {glassworks}. No number, no production')],
        ] },
        { title: t('{castle}, {quarry}, {glassworks}'), g: 'tile:castle', intro: t('These hexes hold stacks of goods. You cannot build on the plaza in the middle or on the paths along the {sea}.'), items: [
          { g: 'tile:castle', name: '{castle}', text: [t('Gives {tools} and {sand}.'), t('Takes {glass} and {marble}.')] },
          { g: 'tile:quarry', name: '{quarry}', text: [t('Gives {marble} and {sand}.'), t('Takes {tools}.')] },
          { g: 'tile:glassworks', name: '{glassworks}', text: [t('Gives {glass} and {tools}.'), t('Takes {sand}.')] },
        ] },
        { title: 'Goods', under: true, g: 'gi:tools', intro: t('Reach a trade hex with an empty {wagon} to load a good from its stack. Carry it to the hex that takes it.'), items: [
          { g: 'gi:tools', name: '{tools}', text: t('From {castle} or {glassworks}. Deliver to {quarry}.') },
          { g: 'ui:crate', name: '{sand}', text: t('From {castle} or {quarry}. Deliver to {glassworks}.') },
          { g: 'gi:marble', name: '{marble}', text: t('From {quarry}. Deliver to {castle}.') },
          { g: 'gi:glass', name: '{glass}', text: t('From {glassworks}. Deliver to {castle}.') },
          { g: 'ui:crate', name: 'Delivery', tag: t('1 {vp}'), text: [t(`You carry one good at a time. A delivery gives 1 {vp} and ${GOLD[0]} to ${GOLD[MAX_LEVEL - 1]} {goldCoin}, set by your {baggage} card.`), 'Then you load the next good from that hex.'] },
        ] },
        { title: '{wagon}', g: 'gi:wagon', intro: t('Once a turn, move your {wagon} along the paths. You cannot stop partway. It starts on your {city}.'), items: [
          { g: 'road', name: t('Your {road}'), tag: '1 MP', text: 'No toll.' },
          { g: 'road', name: t("Another player's {road}"), tag: t('1 MP + 1 {goldCoin}'), text: t('Pay 1 {goldCoin} to the owner for each such path.') },
          { g: 'ui:road', name: 'Path with no {road}', tag: '2 MP', text: 'Costs more than {a:road}.' },
          { g: 'mod:barbarian', name: t('Path with {a:barbarian}'), tag: '+2 MP', text: 'Added to the cost of that path.' },
          { g: 'tile:castle', name: 'Plaza of a trade hex', tag: '2 MP', text: 'Entering or leaving the plaza uses an interior path. You can stop there to load or deliver.' },
          { g: 'res:grain', name: 'Extra moves', tag: `+${EXTRA_MP} MP`, text: 'Pay 1 {grain} once per turn, before you move.' },
          { g: 'card:action', name: '{swiftJourney}', text: t('Move your {wagon} a second time this turn.') },
        ] },
        { title: '{baggage}', under: true, g: 'gi:tools', intro: t(`Your {baggage} starts at card 1. Upgrade one card at a time. Card ${MAX_LEVEL} gives +1 {vp}.`), items: [0, 1, 2, 3, 4].map((i) => ({
          g: 'mod:wagon', name: `Card ${i + 1}`, tag: i === MAX_LEVEL - 1 ? t('+1 {vp}') : undefined, cost: i === 0 ? undefined : UPGRADE[i - 1], text: t(lv(i)),
        })) },
        { title: '{barbarian+s}', g: 'gi:barbarian', intro: t('{barbarian+s} sit on paths and add to the cost of crossing them.'), items: [
          { g: 'ev:ship', name: 'Rolling 7', text: [t('The roller moves {a:barbarian} to an empty path. Everyone over the hand limit discards half first.'), t('If it lands on {a:road}, the roller takes a random card from its owner.')] },
          { g: 'ui:barbarian', name: 'Drive off', text: t('Stop next to {a:barbarian} with {baggage} card 2 or higher. Roll a die. A high enough roll moves it to an empty path. Once per {barbarian} each turn.') },
          ...[1, 2, 3, 4].map((i) => ({ g: 'mod:wagon', name: `Card ${i + 1}`, text: `Drives off on ${DRIVE[i].join(', ')}.` })),
        ] },
        { title: t('{goldCoin} and cards'), g: 'gi:coins', intro: t('You start with 5 {goldCoin}. It comes from deliveries and tolls.'), items: [
          { g: 'gi:coins', name: t('Spend {goldCoin}'), tag: t(`${GOLD_COST} {goldCoin}`), text: t(`Pay ${GOLD_COST} {goldCoin} for any 1 resource card. Up to ${GOLD_PER_TURN} times a turn.`) },
          { g: 'card:action', name: t('Buy {devCard}'), cost: BUY, text: t('Draw from the {wagon} deck. A new card waits until next turn. One card per turn.') },
          { g: 'ui:soldier', name: '{soldier}', tag: 'x' + n.deck.knight, text: t('Move {a:barbarian} to an empty path. On {a:road}, take a random card from its owner.') },
          { g: 'road', name: '{roadBuilding}', tag: 'x' + n.deck.roadBuilding, text: t('Build 2 {road+s} for free.') },
          { g: 'gi:wagon', name: '{swiftJourney}', tag: 'x' + n.deck.swiftJourney, text: t('Move your {wagon} a second time this turn.') },
          { g: 'ui:vpCard', name: '{victoryPoint}', tag: 'x' + n.deck.victoryPoint, text: t('1 {vp}. Stays hidden until it wins you the game.') },
        ] },
        { title: 'More players', g: 'gi:castle', table: { byCount: true, title: 'By table size', rows: [
          { g: 'tile:castle', label: '{castle}', v: sc.map((x) => String(x.trade.castle)) },
          { g: 'tile:quarry', label: '{quarry}', v: sc.map((x) => String(x.trade.quarry)) },
          { g: 'tile:glassworks', label: '{glassworks}', v: sc.map((x) => String(x.trade.glassworks)) },
          { g: 'gi:crate', label: 'Goods per kind', v: sc.map((x) => String(x.per)) },
          { g: 'mod:barbarian', label: '{barbarian+s}', v: sc.map((x) => String(x.barb)) },
          { g: 'gi:coins', label: '{goldCoin} supply', v: sc.map((x) => String(x.supply)) },
          { g: 'card:action', label: '{soldier}', v: sc.map((x) => String(x.deck.knight)) },
          { g: 'road', label: '{roadBuilding}', v: sc.map((x) => String(x.deck.roadBuilding)) },
          { g: 'gi:wagon', label: '{swiftJourney}', v: sc.map((x) => String(x.deck.swiftJourney)) },
          { g: 'ui:vpCard', label: '{victoryPoint}', v: sc.map((x) => String(x.deck.victoryPoint)) },
        ] } },
      ];
    },
    points: (ctx) => [
      { g: 'gi:tools', label: ctx.t('Each delivery'), vp: '+1' },
      { g: 'gi:wagon', label: ctx.t('{baggage} card 5'), vp: '+1' },
      { g: 'ui:vpCard', label: ctx.t('{victoryPoint} card'), vp: '+1' },
    ],
    excludes: ['knights', 'raids', 'rivers', 'caravans', 'seafarers', 'explorers', 'events'],
  },

  board(gen, { n, rng }) {
    const sc = scaleOf(n);
    const tiles = gen.tiles, byKey = new Map(tiles.map((t) => [t.q + ',' + t.r, t]));
    const harborAt = new Set((gen.harbors || []).map((h) => h.q + ',' + h.r));
    const land = tiles.filter((t) => t.terrain !== 'sea' && t.terrain !== 'fog');
    const coast = (t) => neighbors(t.q, t.r).some(([a, b]) => { const o = byKey.get(a + ',' + b); return !o || o.terrain === 'sea'; });
    const kinds = [];
    for (const k of TRADE) for (let i = 0; i < sc.trade[k]; i++) kinds.push(k);
    shuffle(kinds, rng);
    const chosen = [];
    const desert = n <= 4 ? land.find((t) => t.terrain === 'desert') : null;
    if (desert) chosen.push(desert);
    while (chosen.length < kinds.length) {
      let best = null, bs = -1;
      for (const t of land) {
        if (chosen.includes(t) || !coast(t) || t.terrain === 'desert') continue;
        const d = chosen.length ? Math.min(...chosen.map((c) => hexDist(t, c))) : 3;
        const score = d + rng() * 1.2 - (harborAt.has(t.q + ',' + t.r) ? 1.5 : 0);
        if (score > bs) { bs = score; best = t; }
      }
      if (!best) best = land.find((t) => !chosen.includes(t) && t.terrain !== 'desert');
      chosen.push(best);
    }
    const freed = [];
    chosen.forEach((t, i) => { if (t.number) freed.push(t.number); t.terrain = kinds[i]; delete t.number; t.noProduce = true; t.noRobber = true; });
    // No 2 or 12 tokens: renumber the resource hexes.
    const res = land.filter((t) => !isTrade(t) && t.terrain !== 'desert');
    const pool = res.map((t) => t.number).filter((x) => x && x !== 2 && x !== 12);
    const spare = freed.filter((x) => x !== 2 && x !== 12);
    const fill = [3, 4, 5, 6, 8, 9, 10, 11];
    for (let i = 0; pool.length < res.length; i++) pool.push(spare.length ? spare.pop() : fill[i % fill.length]);
    const nums = assignShuffled(res.map((t) => [t.q, t.r]), pool, rng);
    for (const t of res) t.number = nums.get(t.q + ',' + t.r);
    gen.harbors = (gen.harbors || []).filter((h) => !isTrade(byKey.get(h.q + ',' + h.r)));
    return gen;
  },

  init(s, ctx, rng = Math.random) {
    const n = s.players.length, sc = scaleOf(n);
    const st = {
      gold: Array(n).fill(5), supply: sc.supply - 5 * n,
      tokens: Array.from({ length: n }, () => ({ tools: 0, sand: 0, marble: 0, glass: 0 })),
      level: Array(n).fill(1), cargo: Array(n).fill(null), pos: Array(n).fill(null),
      moved: Array.from({ length: n }, () => ({ turn: -1, n: 0 })), grain: Array(n).fill(-1), bonus: Array(n).fill(-1), goldBuy: Array.from({ length: n }, () => ({ turn: -1, n: 0 })),
      stacks: {}, barb: [], sea: {}, driven: {},
      hand: Array.from({ length: n }, () => []), deck: freshDeck(sc, rng),
    };
    s.mod[ID] = st;
    s.robber = null;
    // Goods are counted per kind (castle, quarry, glassworks) and dealt out evenly over the hexes of that kind.
    const pools = {}, seen = {};
    for (const k of TRADE) { const [x, y] = GIVES[k]; pools[k] = shuffle([...Array(sc.per / 2).fill(x), ...Array(sc.per / 2).fill(y)], rng); }
    for (const h of tradeHexes(s)) {
      const c = seen[h.terrain] = (seen[h.terrain] || 0) + 1, total = sc.trade[h.terrain];
      st.stacks[h.id] = pools[h.terrain].filter((_, i) => i % total === c - 1);
      for (const e of h.sides) if (s.board.edges[e].hexes.every((x) => x === h.id || !isLand(s.board.hexes[x]))) st.sea[e] = true;
    }
    const cand = s.board.edges.filter((e) => travelOk(s, e.id));
    for (let tries = 0; st.barb.length < sc.barb && tries < 400; tries++) {
      const e = cand[Math.floor(rng() * cand.length)];
      if (st.barb.includes(e.id)) continue;
      if (tries < 300 && st.barb.some((b) => Math.hypot(s.board.edges[b].x - e.x, s.board.edges[b].y - e.y) < 3.5)) continue;
      st.barb.push(e.id);
    }
    syncBlocked(s);
  },

  setupKind: (s, ctx, round) => (round === 2 ? 'city' : 'settlement'),
  built(s, ctx, p, kind, at, setup) {
    if (setup && kind === 'city') S(s).pos[p] = { v: at };
  },
  devCards: () => false,
  disableAwards: () => true,

  // 2 and 12 are rerolled with 3-4 players; with 5 or more they are rolled as normal.
  rollDice(s, ctx, p) {
    if (s.players.length > 4) return null;
    let a, b;
    do { a = ctx.d6(); b = ctx.d6(); } while (a + b === 2 || a + b === 12);
    return [a, b];
  },
  // No robber: the roller moves a barbarian (after everyone over the limit discards).
  onSeven(s, ctx, p) {
    const need = {};
    s.players.forEach((_, i) => { const k = ctx.handSize(s, i); if (k > ctx.handLimit(s, i)) need[i] = Math.floor(k / 2); });
    ctx.pushPhase(s, 'wagons.barb', { reason: 'seven' });
    ctx.discardPhase(s, need);
    return true;
  },
  vp: (s, ctx, p) => tokenCount(S(s), p) + (S(s).level[p] >= MAX_LEVEL ? 1 : 0),
  vpDetail: (s, ctx, p) => [['delivery', tokenCount(S(s), p), tokenCount(S(s), p)], ['baggage', 1, S(s).level[p] >= MAX_LEVEL ? 1 : 0]],
  hiddenVp: (s, ctx, p) => S(s).hand[p].filter((c) => c.type === 'victoryPoint').length,
  canBuildAny(s, ctx, p) {
    const st = S(s);
    if (canUpgrade(s, p) && ctx.R.canAfford(s.players[p].hand, UPGRADE[st.level[p] - 1])) return true;
    return st.deck.length > 0 && ctx.R.canAfford(s.players[p].hand, BUY);
  },

  actions: {
    'wagons.move': (s, ctx, p, a) => {
      const st = S(s);
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Not now');
      if (!canMove(s, p)) return ctx.err(ctx.t('Your {wagon} already moved this turn'));
      const grain = !!a.grain;
      if (grain && (grainUsed(s, p) || s.players[p].hand.grain < 1)) return ctx.err('You cannot pay for extra movement');
      const budget = ownMpBase(st, p) + (grain ? EXTRA_MP : 0);
      const rc = reach(s, p, budget);
      let dest, hex = null;
      if (a.hex != null) {
        hex = s.board.hexes[a.hex];
        const o = rc.hexes.find((x) => x.id === a.hex);
        if (!o) return ctx.err(ctx.t('Your {wagon} cannot get there'));
        dest = o.via;
      } else {
        if (!rc.vertices.includes(a.to)) return ctx.err(ctx.t('Your {wagon} cannot get there'));
        dest = a.to;
      }
      if (grain) { ctx.pay(s, p, { grain: 1 }); st.grain[p] = s.turn * 4 + movesDone(s, p); }
      let tolls = 0;
      for (const e of pathEdges(rc.r, dest)) {
        const o = s.roads[e];
        if (o !== undefined && o !== p) { st.gold[p]--; st.gold[o]++; tolls++; }
      }
      st.moved[p] = { turn: s.turn, n: movesDone(s, p) + 1 };
      st.pos[p] = hex ? { h: hex.id } : { v: dest };
      // The grain is logged so card counters reading the public log stay exact.
      const paid = [grain && `paid 1 ${ctx.N('grain')} for extra moves`, tolls && `paid ${tolls} ${ctx.N('goldCoin', tolls)} in tolls`].filter(Boolean);
      ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} moves their {wagon}${paid.length ? ` (${paid.join('; ')})` : ''}.`));
      if (hex) arrive(s, ctx, p, hex);
      return ctx.OK;
    },
    'wagons.goldRes': (s, ctx, p, a) => {
      const st = S(s), gb = st.goldBuy[p];
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!RES.includes(a.res)) return ctx.err('Pick a resource');
      if ((gb.turn === s.turn ? gb.n : 0) >= GOLD_PER_TURN) return ctx.err('Limit reached this turn');
      if (st.gold[p] < GOLD_COST) return ctx.err(ctx.t('Not enough {goldCoin+s}'));
      if (!ctx.give(s, p, a.res, 1)) return ctx.err('None left');
      st.gold[p] -= GOLD_COST; st.supply += GOLD_COST;
      st.goldBuy[p] = { turn: s.turn, n: (gb.turn === s.turn ? gb.n : 0) + 1 };
      ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} spends ${GOLD_COST} {goldCoin+s} for ${ctx.N(a.res)}.`));
      return ctx.OK;
    },
    'wagons.upgrade': (s, ctx, p) => {
      const st = S(s);
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!canUpgrade(s, p)) return ctx.err(ctx.t('Your {baggage} is complete'));
      const cost = UPGRADE[st.level[p] - 1];
      if (!ctx.R.canAfford(s.players[p].hand, cost)) return ctx.err('Not enough resources');
      ctx.pay(s, p, cost);
      st.level[p]++;
      ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} upgrades their {baggage} to card ${st.level[p]}${st.level[p] === MAX_LEVEL ? ' (+1 {vp})' : ''}.`));
      return ctx.OK;
    },
    'wagons.buy': (s, ctx, p) => {
      const st = S(s);
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!st.deck.length) return ctx.err(ctx.t('No {devCard+s} left'));
      if (!ctx.R.canAfford(s.players[p].hand, BUY)) return ctx.err('Not enough resources');
      ctx.pay(s, p, BUY);
      st.hand[p].push({ type: st.deck.pop(), turn: s.turn });
      ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} buys {a:devCard}.`));
      return ctx.OK;
    },
    'wagons.play': (s, ctx, p, a) => {
      const st = S(s);
      if (s.current !== p || (s.phase !== 'main' && s.phase !== 'roll')) return ctx.err('Play cards on your own turn');
      if (s.turnFlags.devPlayed >= 1) return ctx.err(ctx.t('Only one {devCard} per turn'));
      const i = st.hand[p].findIndex((c) => c.type === a.card && c.type !== 'victoryPoint' && c.turn < s.turn);
      if (i < 0) return ctx.err('You have no playable card of that kind (new cards wait a turn)');
      if (a.card === 'roadBuilding') {
        if (!ctx.R.legalRoads(s, p).length) return ctx.err('Nowhere to build');
        st.hand[p].splice(i, 1);
        ctx.freeRoads(s, p, 2);
      } else if (a.card === 'swiftJourney') {
        st.hand[p].splice(i, 1);
        st.bonus[p] = s.turn;
      } else if (a.card === 'knight') {
        st.hand[p].splice(i, 1);
        ctx.pushPhase(s, 'wagons.barb', { reason: 'knight' });
      } else return ctx.err('That card cannot be played');
      s.turnFlags.devPlayed++;
      ctx.log(s, p, `${ctx.nm(s, p)} plays ${ctx.N(CARD_NAME[a.card])}.`);
      return ctx.OK;
    },
    'wagons.moveBarb': (s, ctx, p, a) => {
      const st = S(s);
      if (s.phase !== 'wagons.barb' || s.current !== p) return ctx.err(ctx.t('Not time to move {a:barbarian}'));
      if (!st.barb.includes(a.from)) return ctx.err(ctx.t('Pick {a:barbarian} to move'));
      if (!barbTargets(s).includes(a.to)) return ctx.err('Cannot move there');
      moveBarbarian(s, ctx, p, a.from, a.to);
      ctx.popPhase(s);
      return ctx.OK;
    },
    'wagons.drive': (s, ctx, p, a) => {
      const st = S(s);
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Not now');
      if (st.level[p] < 2) return ctx.err(ctx.t('Upgrade your {baggage} first'));
      if (!adjacentBarbs(s, p).includes(a.edge)) return ctx.err(ctx.t('Your {wagon} must be next to that {barbarian}'));
      if (st.driven[a.edge] === s.turn) return ctx.err(ctx.t('Already tried on that {barbarian} this turn'));
      if (!barbTargets(s).includes(a.to)) return ctx.err('Cannot move there');
      st.driven[a.edge] = s.turn;
      const roll = ctx.d6();
      if (DRIVE[st.level[p] - 1].includes(roll)) {
        ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} rolls ${roll} and drives off {a:barbarian}.`));
        st.barb[st.barb.indexOf(a.edge)] = a.to;
        st.driven[a.to] = s.turn;
        syncBlocked(s);
      } else ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} rolls ${roll}: the {barbarian} stays.`));
      return ctx.OK;
    },
  },

  phases: {
    'wagons.barb': {
      who: (s) => [s.current],
      fallback: (s, ctx, p) => {
        if (s.current !== p) return null;
        const t = barbTargets(s), st = S(s);
        return { type: 'wagons.moveBarb', from: st.barb[Math.floor(Math.random() * st.barb.length)], to: t[Math.floor(Math.random() * t.length)] };
      },
    },
  },

  ui(s, ctx, p) {
    const st = S(s), out = { actions: [], prompt: null, off: [] };
    const off = (type, label, hint) => out.off.push({ label: ctx.t(label), action: { type }, hint: ctx.t(hint) }); // what can't be had now, and why
    const hand = s.players[p].hand;
    if (s.phase === 'wagons.barb' && s.current === p) {
      out.prompt = { late: 'random', text: ctx.t(s.pending.reason === 'seven' ? 'Move {a:barbarian} to an empty path. If it lands on {a:road}, take a card from its owner.' : 'Move {a:barbarian}.'), actions: [{
        label: ctx.t('Move {barbarian}'), action: { type: 'wagons.moveBarb' },
        picks: [{ key: 'from', kind: 'edge', label: ctx.t('Which {barbarian}?'), options: st.barb.slice() }, { key: 'to', kind: 'edge', label: 'Move it to', options: barbTargets(s) }],
      }] };
      return out;
    }
    if (st.pos[p] && s.phase === 'main' && s.current === p) {
      if (canMove(s, p)) {
        const base = ownMpBase(st, p);
        const r0 = reach(s, p, base);
        const addMove = (rc, grain) => {
          const x = grain ? { grain: true } : {}, cost = grain ? { grain: 1 } : undefined, tag = grain ? ` (+${EXTRA_MP})` : '';
          if (rc.vertices.length) out.actions.push({ label: ctx.t(`Move {wagon}${tag}`), cost, action: { type: 'wagons.move', ...x }, picks: [{ key: 'to', kind: 'vertex', label: ctx.t('Where should the {wagon} go?'), options: rc.vertices }] });
          if (rc.hexes.length) out.actions.push({ label: ctx.t(`{wagon} to trade hex${tag}`), cost, action: { type: 'wagons.move', ...x }, picks: [{ key: 'hex', kind: 'hex', label: 'Which trade hex?', options: rc.hexes.map((h) => h.id) }] });
        };
        addMove(r0, false);
        if (!grainUsed(s, p) && hand.grain >= 1) {
          const r1 = reach(s, p, base + EXTRA_MP, r0.r);
          if (r1.vertices.length > r0.vertices.length || r1.hexes.length > r0.hexes.length) addMove(r1, true);
        }
      } else off('wagons.move', 'Move {wagon}', 'Your {wagon} already moved this turn');
      if (canMove(s, p) && !out.actions.length) off('wagons.move', 'Move {wagon}', 'Your {wagon} cannot get there');
      const adj = adjacentBarbs(s, p).filter((e) => st.driven[e] !== s.turn);
      if (st.level[p] >= 2 && adj.length) out.actions.push({
        label: ctx.t('Drive off {barbarian}'), hint: `Roll ${DRIVE[st.level[p] - 1].join(' or ')}`, action: { type: 'wagons.drive' },
        picks: [{ key: 'edge', kind: 'edge', label: ctx.t('Which {barbarian}?'), options: adj }, { key: 'to', kind: 'edge', label: 'Move it to', options: barbTargets(s) }],
      });
      else off('wagons.drive', 'Drive off {barbarian}', st.level[p] < 2 ? 'Upgrade your {baggage} first' : adjacentBarbs(s, p).length ? 'Already tried on that {barbarian} this turn' : 'Your {wagon} must be next to {a:barbarian}');
    }
    if (ctx.canBuildNow(s, p)) {
      if (canUpgrade(s, p)) {
        const c = UPGRADE[st.level[p] - 1];
        out.actions.push({ label: ctx.t(`Upgrade {baggage} (card ${st.level[p] + 1})`), cost: c, enabled: ctx.R.canAfford(hand, c), action: { type: 'wagons.upgrade' }, text: ctx.t(`${MPS[st.level[p]]} movement, ${GOLD[st.level[p]]} {goldCoin} per delivery`) });
      } else off('wagons.upgrade', '{baggage}', 'Your {baggage} is complete');
      const gb = st.goldBuy[p];
      if (st.gold[p] >= GOLD_COST && (gb.turn === s.turn ? gb.n : 0) < GOLD_PER_TURN && RES.some((x) => s.bank[x] > 0)) out.actions.push({ label: ctx.t(`${GOLD_COST} {goldCoin+s} for a card`), action: { type: 'wagons.goldRes' }, picks: [{ key: 'res', kind: 'choice', label: 'Which resource?', options: RES.filter((x) => s.bank[x] > 0).map((x) => ({ value: x, label: ctx.N(x) })) }] });
      else off('wagons.goldRes', `${GOLD_COST} {goldCoin+s} for a card`, st.gold[p] < GOLD_COST ? 'Not enough {goldCoin+s}' : RES.some((x) => s.bank[x] > 0) ? 'Limit reached this turn' : 'None left');
      if (st.deck.length) out.actions.push({ label: ctx.t('Buy {devCard}'), cost: BUY, enabled: ctx.R.canAfford(hand, BUY), action: { type: 'wagons.buy' } });
      else off('wagons.buy', 'Buy {devCard}', 'No {devCard+s} left');
    }
    if (s.current === p && (s.phase === 'main' || s.phase === 'roll') && s.turnFlags.devPlayed < 1) {
      for (const type of ['knight', 'roadBuilding', 'swiftJourney']) {
        if (!st.hand[p].some((c) => c.type === type && c.turn < s.turn)) continue;
        if (type === 'roadBuilding' && !ctx.R.legalRoads(s, p).length) continue;
        out.actions.push({ label: ctx.t(`Play {${CARD_NAME[type]}}`), action: { type: 'wagons.play', card: type } });
      }
    }
    return out;
  },

  view(s, ctx, me) {
    const st = S(s);
    return {
      gold: st.gold, supply: st.supply, next: me != null ? UPGRADE[st.level[me] - 1] || null : null, tokens: st.tokens, level: st.level, cargo: st.cargo, pos: st.pos,
      moved: s.players.map((_, i) => !canMove(s, i)), moves: s.players.map((_, i) => movesDone(s, i)), grainUsed: s.players.map((_, i) => grainUsed(s, i)), barb: st.barb,
      stacks: Object.fromEntries(Object.entries(st.stacks).map(([h, a]) => [h, a.length])),
      hand: me != null ? st.hand[me] : [], handCounts: st.hand.map((h) => h.length), deck: st.deck.length,
    };
  },
  pieces(s, ctx) {
    const st = S(s), out = [];
    st.pos.forEach((pos, p) => {
      if (!pos) return;
      const c = st.cargo[p];
      out.push({ at: pos.h != null ? { h: pos.h } : { v: pos.v }, kind: 'wagon', p, title: ctx.t(`{wagon}${c ? ' carrying ' + ctx.N(c) : ''}`) });
    });
    st.barb.forEach((e) => out.push({ at: { e }, kind: 'barbarian', title: ctx.N('barbarian') }));
    for (const h of tradeHexes(s)) {
      if (h.terrain === 'castle') out.push({ at: { h: h.id }, kind: 'castle', title: ctx.N('castle') });
      const k = st.stacks[h.id].length;
      if (k) out.push({ at: { h: h.id }, kind: 'coin', label: String(k), title: `${ctx.N(h.terrain)}: ${k} left` });
    }
    return out;
  },
  playerTags(s, ctx, i) {
    const st = S(s);
    return [
      { icon: '🪙', value: st.gold[i], hint: ctx.N('goldCoin') },
      { icon: '📦', value: tokenCount(st, i), hint: 'Delivered' },
      { icon: '🛒', value: `${st.level[i]}/${MAX_LEVEL}`, hint: ctx.N('baggage') },
    ];
  },
  panels(s, ctx, p) {
    const st = S(s), out = [];
    out.push({ title: ctx.N('wagons'), rows: [
      { label: ctx.N('goldCoin') + ' left', value: st.supply },
      ...s.players.map((pl, i) => {
        const t = st.tokens[i];
        return { label: pl.name, value: `${st.cargo[i] ? ctx.N(st.cargo[i]) : '-'}`, hint: `${ctx.N('baggage')} ${st.level[i]}; ${Object.entries(t).filter(([, v]) => v).map(([k, v]) => v + ' ' + ctx.N(k)).join(', ') || 'nothing delivered'}` };
      }),
      ...tradeHexes(s).map((h) => ({ label: ctx.N(h.terrain), value: st.stacks[h.id].length, hint: `Gives ${GIVES[h.terrain].map((x) => ctx.N(x)).join(' and ')}` })),
    ] });
    if (p != null && st.hand[p].length) {
      const by = {};
      for (const c of st.hand[p]) (by[c.type] ||= []).push(c);
      const why = (type) => (s.turnFlags.devPlayed >= 1 ? ctx.t('Only one {devCard} per turn') : by[type].every((c) => c.turn >= s.turn) ? 'You bought this card this turn. You can play it from your next turn on.' : type === 'roadBuilding' && !ctx.R.legalRoads(s, p).length ? ctx.t('Nowhere to build {a:road}') : '');
      out.push({ title: ctx.N('devCard', 2), cards: Object.entries(by).map(([type, l]) => ({ type, name: ctx.N(CARD_NAME[type]), text: ctx.t(CARD_TEXT[type]), count: l.length, ...(s.current === p && type !== 'victoryPoint' && { why: why(type) }) })) });
    }
    return out;
  },

  bot(v, p, h) {
    const m = v.mod[ID], xy = (o) => (o.h != null ? v.board.hexes[o.h] : v.board.vertices[o.v]);
    if (h.prompt) {
      const pick = v.ui.prompt.actions[0].picks;
      const froms = pick[0].options, tos = pick[1].options;
      const myRoads = (e) => v.roads[e] === p;
      let best = null, bs = -1e9;
      for (const e of tos) {
        const o = v.roads[e];
        let sc = Math.random();
        if (o !== undefined && o !== p) sc += 5 + (v.players[o].vp || 0) + Math.min(5, v.players[o].handCount);
        if (o === p) sc -= 5;
        if (sc > bs) { bs = sc; best = e; }
      }
      // Prefer moving a barbarian that is hurting me (on my road or next to my wagon).
      const from = froms.find((e) => myRoads(e)) ?? froms[Math.floor(Math.random() * froms.length)];
      return { type: 'wagons.moveBarb', from, to: best };
    }
    const acts = v.ui.actions, find = (t, f) => acts.find((d) => d.action.type === t && d.enabled !== false && (!f || f(d)));
    const up = find('wagons.upgrade');
    if (h.windowOnly) {
      if (up) return { type: 'wagons.upgrade' };
      return find('wagons.buy') ? { type: 'wagons.buy' } : null;
    }
    // Wagon first: it costs nothing.
    if (m.pos[p] && !m.moved[p]) {
      const here = xy(m.pos[p]);
      const hexes = v.board.hexes.filter((x) => TRADE.includes(x.terrain));
      const cargo = m.cargo[p];
      const want = hexes.filter((x) => (cargo ? DEST[cargo] === x.terrain : m.stacks[x.id] > 0));
      const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      const hexActs = acts.filter((d) => d.action.type === 'wagons.move' && d.picks[0].kind === 'hex');
      for (const d of hexActs.sort((a, b) => (a.action.grain ? 1 : 0) - (b.action.grain ? 1 : 0))) {
        const opt = d.picks[0].options.filter((id) => want.some((x) => x.id === id));
        if (opt.length) { const id = opt.sort((a, b) => dist(here, v.board.hexes[a]) - dist(here, v.board.hexes[b]))[0]; return { ...d.action, hex: id }; }
      }
      if (want.length) {
        const tdist = (o) => Math.min(...want.map((x) => dist(o, x)));
        const cur = tdist(here);
        let bestA = null, bd = cur - 0.5;
        for (const d of acts) {
          if (d.action.type !== 'wagons.move' || d.picks[0].kind !== 'vertex') continue;
          if (d.action.grain && (v.hand.grain < 2)) continue;
          for (const id of d.picks[0].options) {
            const sc = tdist(v.board.vertices[id]) + (d.action.grain ? 0.4 : 0);
            if (sc < bd) { bd = sc; bestA = { ...d.action, to: id }; }
          }
        }
        if (bestA) return bestA;
      }
    }
    if (up) return { type: 'wagons.upgrade' };
    if (!v.turnFlags.devPlayed) {
      const rb = find('wagons.play', (d) => d.action.card === 'roadBuilding');
      if (rb) { const be = h.bestEdge(v, p, h.R.legalRoads(v, p), [], null); if (be && be.score > 0) return rb.action; }
      const kn = find('wagons.play', (d) => d.action.card === 'knight');
      if (kn) return kn.action;
      const sj = find('wagons.play', (d) => d.action.card === 'swiftJourney');
      if (sj && m.pos[p] && m.moves[p] === 1) return sj.action;
    }
    const total = Object.values(v.hand).reduce((a, b) => a + b, 0);
    if (total >= 6 && find('wagons.buy')) return { type: 'wagons.buy' };
    return null;
  },
};

function adjacentBarbs(s, p) {
  const st = S(s), pos = st.pos[p];
  if (!pos) return [];
  const edges = pos.h != null ? s.board.hexes[pos.h].sides : s.board.vertices[pos.v].edges;
  return edges.filter((e) => st.barb.includes(e));
}
