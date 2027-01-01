// Caravans scenario (Traders & Barbarians). An oasis replaces the desert; every settlement or city built after setup
// earns one camel (once per turn), placed after the turn by a wool/grain bidding vote. Camels form caravans that leave the oasis.
// Roads on camel paths count double for the longest road; a settlement/city between two camels is worth +1 VP.
import { N } from '../names.js';

const ID = 'caravans';
const st = (s) => s.mod[ID];
const camelCount = (n) => (n <= 4 ? 22 : n <= 6 ? 33 : 44);
const otherEnd = (s, e, v) => { const ev = s.board.edges[e].v; return ev[0] === v ? ev[1] : ev[0]; };
const landEdge = (s, ctx, e) => s.board.edges[e].hexes.some((h) => ctx.R.isLandHex(s.board.hexes[h]));

// Every legal camel spot: free oasis arrows (new caravan) and the front of each running caravan.
function options(s, ctx) {
  const m = st(s), out = [], seen = new Set();
  const add = (e, c, from) => {
    if (seen.has(e) || m.camelAt[e] !== undefined || !landEdge(s, ctx, e)) return;
    seen.add(e); out.push({ e, c, from, front: otherEnd(s, e, from) });
  };
  if (m.supply <= 0) return out;
  m.caravans.forEach((cv, c) => {
    if (cv.last == null) return;
    const last = m.camels[cv.last];
    for (const e of s.board.vertices[last.front].edges) if (e !== last.e) add(e, c, last.front);
  });
  for (const a of m.arrows) add(a.e, -1, a.from);
  return out;
}

function placeCamel(s, ctx, owner, o) {
  const m = st(s);
  let c = o.c;
  if (c < 0) { c = m.caravans.length; m.caravans.push({ last: null }); }
  m.camels.push({ e: o.e, c, from: o.from, front: o.front });
  m.camelAt[o.e] = m.camels.length - 1;
  for (const v of s.board.edges[o.e].v) if (s.board.vertices[v].edges.filter((e) => m.camelAt[e] !== undefined).length >= 2) m.junctions[v] = true;
  m.caravans[c].last = m.camels.length - 1;
  m.supply--;
  ctx.log(s, owner, ctx.t(`{A:camel} is placed${o.c < 0 ? ' and a new {caravan} leaves the {oasis}' : ''}.`));
}

// Voting: every player proposes a spot and bids wool/grain cards (1 vote each).
function startVote(s, ctx, owner, late) {
  const opts = options(s, ctx);
  if (!opts.length) { st(s).owed = []; st(s).late = []; return false; }
  ctx.pushPhase(s, 'caravans.vote', { owner, late: !!late, bids: {}, opts: opts.map((o) => o.e) });
  return true;
}
const voters = (s) => {
  const pd = s.pending;
  return s.players.map((_, i) => i).filter((i) => !pd.bids[i] && (i === pd.owner || (s.players[i].hand.wool || 0) + (s.players[i].hand.grain || 0) > 0));
};

function resolveVote(s, ctx) {
  const pd = s.pending, m = st(s);
  const tally = {}; let total = 0;
  const part = Object.entries(pd.bids).map(([p, b]) => ({ p: Number(p), e: b.e, v: b.wool + b.grain })).filter((x) => x.v > 0);
  for (const x of part) { tally[x.e] = (tally[x.e] || 0) + x.v; total += x.v; }
  const act = pd.bids[pd.owner].e;
  const uniq = (arr, f) => { const mx = Math.max(...arr.map(f)); const w = arr.filter((x) => f(x) === mx); return w.length === 1 ? w[0] : null; };
  let pick = act, second = null;
  const topP = part.length ? uniq(part, (x) => x.v) : null;
  if (topP && topP.v * 2 > total) pick = topP.e;                                    // one player holds a majority of votes
  else if (part.length) {
    const locs = Object.keys(tally).map((e) => ({ e: Number(e), v: tally[e] }));
    const l = uniq(locs, (x) => x.v);
    if (l) pick = l.e; else if (topP) pick = topP.e;                                // else most votes; else the active player
  }
  if (s.players.length === 2) {
    if (topP && topP.v * 2 > total) second = 'same';
    else if (part.length === 0 || !topP) second = Object.values(pd.bids).map((b, i) => ({ p: Number(Object.keys(pd.bids)[i]), e: b.e })).filter((x) => x.p !== pd.owner)[0];
    else second = 'same';
  }
  for (const [p, b] of Object.entries(pd.bids)) {
    const cost = {}; if (b.wool) cost.wool = b.wool; if (b.grain) cost.grain = b.grain;
    if (b.wool + b.grain) { ctx.pay(s, Number(p), cost); ctx.log(s, Number(p), `${ctx.nm(s, Number(p))} bids ${ctx.fmt(cost)}.`); }
  }
  const o = options(s, ctx).find((x) => x.e === pick) || options(s, ctx)[0];
  const owner = pd.owner, late = pd.late;
  ctx.popPhase(s);
  if (o) placeCamel(s, ctx, owner, o);
  if (second && m.supply > 0) {
    const all = options(s, ctx);
    let o2 = null;
    if (second !== 'same') o2 = all.find((x) => x.e === second.e);   // two players: a tie gives each one wagon
    if (!o2 && o) o2 = all.find((x) => x.c !== o.c && (x.c >= 0 || o.c >= 0 || x.from !== o.from)) || all[0];   // otherwise both go to different trains
    if (o2) placeCamel(s, ctx, owner, o2);
  }
  ctx.recompute(s);
  nextVote(s, ctx, owner, late);
}

// After a vote: more camels owed to the same player, then the turn ends (or the next late vote starts).
function nextVote(s, ctx, owner, late) {
  const m = st(s);
  const list = late ? m.late : m.owed;
  if (m.supply <= 0) { m.owed = []; m.late = []; }
  const i = list.indexOf(owner);
  if (i >= 0 && m.supply > 0) { list.splice(i, 1); if (startVote(s, ctx, owner, late)) return; }
  if (late) { if (m.late.length && m.supply > 0) { const nx = m.late.shift(); if (startVote(s, ctx, nx, true)) return; } return; }
  if (ctx.totalVp(s, owner) >= s.vpTarget) return;   // the win is declared by the engine; stay in the main phase
  ctx.finishTurn(s);
}

// Longest road with camel-path roads counting double, minus the plain longest road (the engine adds this bonus).
// One walk over every trail gives both lengths.
function camelBonus(s, ctx, p, camel) {
  const mine = Object.keys(s.roads).filter((e) => s.roads[e] === p).map(Number);
  const set = new Set(mine), used = new Set();
  let best = 0, bestW = 0;
  const dfs = (v, len, w) => {
    if (len > best) best = len;
    if (w > bestW) bestW = w;
    if (ctx.R.vertexBlocks(s, v, p)) return;
    for (const f of s.board.vertices[v].edges) {
      if (used.has(f) || !set.has(f)) continue;
      used.add(f); dfs(otherEnd(s, f, v), len + 1, w + (camel(f) ? 2 : 1)); used.delete(f);
    }
  };
  for (const e of mine) for (const v of s.board.edges[e].v) { used.add(e); dfs(otherEnd(s, e, v), 1, camel(e) ? 2 : 1); used.delete(e); }
  return bestW - best;
}

export default {
  id: ID,
  info: {
    group: 'expansion',
    text: '{A:oasis} replaces the {desert}. Building any {settlement} or {city} in a turn earns {a:camel}, placed after your turn by a vote (bid {wool} and {grain}). {road+s} on {a:camel} path count double for the {longestRoad}; {a:settlement} or {city} between two {camel+s} is worth +1 {vp}. The {robber} stays off the board until the first 7.',
    vp: 2,
    help: (ctx) => [
      { title: 'What changes', g: 'tile:oasis', intro: 'The {oasis} and the {camel+s} change how you build and how you score.',
        changes: [
          ['tile:oasis', '{desert}', '{A:desert} with no number', '{A:oasis}. The {robber} cannot stand on it'],
          ['piece:robber', 'Start of the {robber}', 'On the {desert}', 'Off the board until the first 7'],
          ['piece:settlement', 'Building', 'Nothing extra', 'Any {settlement} or {city} earns one {camel} that turn'],
          ['road', '{longestRoad}', 'Each {road} counts 1', '{A:road} on {a:camel} path counts 2'],
          ['ui:trophy', '{vp} to win', '10', String(10 + 2)],
        ] },
      { title: '{oasis}', g: 'tile:oasis', intro: 'The {oasis} is where every {caravan} starts.',
        items: [
          { g: 'tile:oasis', name: '{oasis}', text: ['It replaces the {desert}. It has no number.', 'The {robber} cannot be placed on it.'] },
          { g: 'mod:camel', name: 'Start arrows', text: 'Each {oasis} has 3 arrows. A new {caravan} leaves along one arrow.' },
        ] },
      { title: '{camel+s}', g: 'mod:camel', intro: '{A:camel} sits on a path between two corners. A line of {camel+s} is {a:caravan}.',
        items: [
          { g: 'mod:camel', name: '{camel}', text: ['You earn one when you build {a:settlement} or {city}.', 'You earn at most one per turn, however many you build.', 'It is placed after your turn.'] },
          { g: 'mod:camel', name: 'Where it goes', text: ['The first {camel} of a caravan goes on a free path next to {a:oasis} arrow.', 'Each next {camel} goes on a free path at the front of the last one.', 'A caravan never branches.', 'A caravan stops when it cannot grow. All stop when the supply is empty.'] },
          { g: 'mod:camel', name: 'Supply', text: 'There are ' + camelCount(ctx.n) + ' {camel+s} for ' + ctx.n + ' players.' },
        ] },
      { title: 'The vote', g: 'res:wool', intro: 'Players vote on where the new {camel} goes.',
        items: [
          { g: ['res:wool', 'res:grain'], name: 'Bid', text: ['Every player picks a spot.', 'Each {wool} or {grain} you bid is 1 vote.', 'Bid cards are discarded.', 'The active player always votes, even with 0 cards.'] },
          { g: 'ui:trophy', name: 'Majority', text: 'One player with more than half of all votes picks the spot.' },
          { g: 'ui:trophy', name: 'Ties', text: ['Otherwise the spot with the most votes wins.', 'If spots tie, the player with the most votes picks.', 'If that fails, the active player picks.'] },
          { g: 'mod:camel', name: 'Two players', text: 'Two players place 2 {camel+s} per vote, on different {caravans}. If nobody has a majority, each player picks one.' },
        ] },
      { title: 'Scoring', g: 'ui:trophy', intro: 'Two rules reward building along {caravans}.',
        items: [
          { g: ['road', 'mod:camel'], name: '{longestRoad}', tag: 'x2', text: 'Each of your {road+s} on {a:camel} path counts as 2 when you count your {longestRoad}.' },
          { g: ['piece:settlement', 'piece:city'], name: 'Between {camel+s}', tag: '+1 {vp}', text: '{A:settlement} or {city} on a corner where 2 {camel+s} meet is worth +1 {vp}.' },
        ] },
      { title: 'More players', g: 'ui:trophy', intro: 'The supply grows with the table.',
        table: { byCount: true, title: 'Supply', rows: [{ g: 'mod:camel', label: '{camel+s}', v: [camelCount(4), camelCount(6), camelCount(8)].map(String) }] } },
    ],
    points: () => [
      { g: 'mod:camel', label: '{settlement} or {city} between 2 {camel+s}', vp: '+1' },
    ],
    excludes: ['raids', 'seafarers', 'rivers', 'wagons', 'explorers'],
  },

  board(gen, { n }) {
    const T = gen.tiles;
    const center = T.find((t) => t.q === 0 && t.r === 0);
    const deserts = T.filter((t) => t.terrain === 'desert');
    if (n <= 4 && center && center.terrain !== 'desert' && deserts[0]) {
      const d = deserts[0];
      [center.terrain, d.terrain] = [d.terrain, center.terrain];
      d.number = center.number; delete center.number;
    }
    for (const t of T) if (t.terrain === 'desert') { t.terrain = 'oasis'; delete t.number; t.noRobber = true; }
    return gen;
  },

  init(s, ctx, rng) {
    const arrows = [];
    for (const h of s.board.hexes) {
      if (h.terrain !== 'oasis') continue;
      for (const i of [0, 2, 4]) {
        const v = h.corners[i];
        for (const e of s.board.vertices[v].edges) if (!h.sides.includes(e)) arrows.push({ e, from: v });
      }
    }
    s.robber = null;
    s.mod[ID] = { camels: [], camelAt: {}, caravans: [], junctions: {}, arrows, supply: camelCount(s.players.length), owed: [], late: [] };
  },

  built(s, ctx, p, kind, at, setup) {
    if (setup || (kind !== 'settlement' && kind !== 'city')) return;
    const m = st(s);
    if (m.supply <= 0) return;
    const l = s.phase === 'window' ? m.late : m.owed;
    if (!l.includes(p)) l.push(p);   // one wagon per turn, however many buildings
  },
  beforeEndTurn(s, ctx, p) {
    const m = st(s);
    if (s.phase !== 'main' || s.current !== p || !m.owed.includes(p)) return false;
    const i = m.owed.indexOf(p);
    m.owed.splice(i, 1);
    return startVote(s, ctx, p, false);
  },
  turnStart(s, ctx) {
    const m = st(s);
    while (m.late.length && m.supply > 0) { const p = m.late.shift(); if (startVote(s, ctx, p, true)) return; }
    m.late = [];
  },

  roadBonus(s, ctx, p) {
    const m = st(s);
    if (!Object.keys(s.roads).some((e) => s.roads[e] === p && m.camelAt[e] !== undefined)) return 0;
    return camelBonus(s, ctx, p, (e) => m.camelAt[e] !== undefined);
  },
  vp(s, ctx, p) {
    let k = 0;
    for (const v in st(s).junctions) { const b = s.buildings[v]; if (b && b.p === p) k++; }
    return k;
  },

  actions: {
    'caravans.bid': (s, ctx, p, a) => {
      if (s.phase !== 'caravans.vote' || !voters(s).includes(p)) return ctx.err('Not your vote');
      const pd = s.pending, h = s.players[p].hand;
      if (!pd.opts.includes(a.e)) return ctx.err(ctx.t('Pick a spot for the {camel}'));
      const wool = a.wool || 0, grain = a.grain || 0;
      if (!Number.isInteger(wool) || !Number.isInteger(grain) || wool < 0 || grain < 0 || wool > h.wool || grain > h.grain) return ctx.err(ctx.t('Bid {wool} and {grain} you hold'));
      pd.bids[p] = { e: a.e, wool, grain };
      if (!voters(s).length) resolveVote(s, ctx);
      return ctx.OK;
    },
  },
  phases: {
    'caravans.vote': {
      who: (s) => voters(s),
      fallback: (s, ctx, p) => (s.pending.opts.length ? { type: 'caravans.bid', e: s.pending.opts[Math.floor(Math.random() * s.pending.opts.length)], wool: 0, grain: 0 } : null),
    },
  },

  ui(s, ctx, p) {
    if (s.phase !== 'caravans.vote' || !voters(s).includes(p)) return { actions: [], prompt: null };
    const h = s.players[p].hand, rng = (k) => Array.from({ length: k + 1 }, (_, i) => ({ value: i, label: String(i) }));
    return { actions: [], prompt: {
      text: ctx.t(`Vote on where the next {camel} goes${p === s.pending.owner ? ' (you are the active player)' : ''}. Each {wool} or {grain} you bid is one vote and is discarded.`), late: 'vote',
      actions: [{ label: 'Vote', action: { type: 'caravans.bid' }, picks: [
        { key: 'e', kind: 'edge', label: ctx.t('Where should the {camel} go?'), options: s.pending.opts },
        { key: 'wool', kind: 'choice', label: ctx.t('{wool} to bid'), options: rng(h.wool) },
        { key: 'grain', kind: 'choice', label: ctx.t('{grain} to bid'), options: rng(h.grain) }] }],
    } };
  },
  view(s, ctx) {
    const m = st(s);
    return { junctions: m.junctions, from: s.phase === 'caravans.vote' ? Object.fromEntries(options(s, ctx).map((o) => [o.e, o.from])) : {} };
  },
  pieces(s) { return st(s).camels.map((c) => ({ at: { e: c.e }, kind: 'camel', title: N('camel') })); },
  panels(s, ctx) {
    const m = st(s);
    return [{ title: ctx.N('caravans'), rows: [
      { label: ctx.N('camel', 2), value: m.supply, hint: 'left in the supply' },
      { label: ctx.N('caravans'), value: m.caravans.length, hint: 'running' },
    ] }];
  },

  bot(v, p, h) {
    if (!h.prompt) return null;
    const pr = v.ui.prompt && v.ui.prompt.actions[0];
    if (!pr || pr.action.type !== 'caravans.bid') return null;
    const info = v.mod.caravans, edges = pr.picks[0].options;
    let best = edges[0], bs = -Infinity;
    for (const e of edges) {
      const from = info.from[e], b = v.buildings[from];
      let sc = Math.random() * 0.5;
      if (b) sc += (b.p === p ? 3 : -3) * (b.kind === 'city' ? 1.3 : 1);
      if (v.roads[e] === p) sc += 1.5;
      if (sc > bs) { bs = sc; best = e; }
    }
    const hand = v.hand;
    let wool = 0, grain = 0;
    if (bs >= 2 && hand.wool + hand.grain >= 5) { if (hand.wool >= hand.grain) wool = Math.min(2, hand.wool - 1); else grain = Math.min(2, hand.grain - 1); }
    return { type: 'caravans.bid', e: best, wool: Math.max(0, wool), grain: Math.max(0, grain) };
  },
};
