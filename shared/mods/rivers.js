// Rivers scenario (Traders & Barbarians 2). Rivers run through the land and cut it in two: roads cannot cross them,
// only bridges can. Settling and building next to the water earns gold coins (tokens in s.mod.rivers, not cards),
// which buy resources. Richest settler +1 VP, poorest -2 VP.
import { RES } from '../constants.js';
import { hexKey, neighbors } from '../hex.js';

const ID = 'rivers';
const MAX_BRIDGES = 3;
const BRIDGE_COST = { brick: 2, wood: 1 };
const BRIDGE_COINS = 3;
const GOLD_PER_RESOURCE = 2;
const EXCHANGES_PER_TURN = 2;
const SUPPLY = (n) => (n <= 4 ? 40 : n <= 6 ? 60 : 80);
const SIZE = (n) => (n <= 4 ? 'S' : n <= 6 ? 'M' : 'L');
const RIVER_LENGTHS = { S: [3, 3], M: [3, 4, 3], L: [3, 4, 3, 3] };
const SWAMPS = { S: 2, M: 2, L: 2 };

const st = (s) => s.mod[ID];
const riverHex = (s, h) => !!s.board.hexes[h].river;

function coins(s, ctx, p, k, why) {
  const m = st(s), got = Math.min(k, m.supply);
  if (got <= 0) return;
  m.supply -= got; m.gold[p] += got;
  ctx.log(s, p, `${ctx.nm(s, p)} gets ${got} ${ctx.N('goldCoin', got)}${why ? ' ' + why : ''}.`);
}

// Sites where player p could build a bridge right now (ignoring cost).
function bridgeSites(s, ctx, p) {
  const m = st(s);
  if ((s.noRoads && s.noRoads[p]) || Object.values(m.bridges).filter((x) => x === p).length >= MAX_BRIDGES || ctx.R.piecesLeft(s, p).road <= 0) return [];
  const out = [];
  for (const e of m.sites) {
    if (m.bridges[e] !== undefined || s.roads[e] !== undefined) continue;
    const ok = s.board.edges[e].v.some((v) => {
      const b = s.buildings[v];
      if (b) return b.p === p;
      return !ctx.R.vertexBlocks(s, v, p) && s.board.vertices[v].edges.some((f) => f !== e && s.roads[f] === p);
    });
    if (ok) out.push(e);
  }
  return out;
}

const goldLeft = (s, p) => { const u = st(s).used; return EXCHANGES_PER_TURN - (u.turn === s.turn && u.p === p ? u.n : 0); };

export default {
  id: ID,
  info: {
    group: 'scenario',
    text: '{river+s} cut the land: {road+s} cannot cross, only {bridge+s}. Building next to {a:river} earns {goldCoin}, which buys resources. {richest} +1 {vp}, {poorest} -2 {vp}.',
    excludes: ['seafarers', 'explorers', 'raids', 'wagons', 'caravans', 'fishing'],
    help(ctx) {
      const { t } = ctx, n = ctx.n;
      const sz = SIZE(n);
      return [
        { title: 'What changes', g: 'gi:river', intro: t('{river+s} split the land. {road+s} cannot cross them.'),
          changes: [
            ['gi:river', t('Crossing {a:river}'), t('{road+s} go anywhere'), t('Only {a:bridge} crosses')],
            ['tile:swamp', t('{desert}'), t('{desert}'), t('{swamp}, no number')],
            ['piece:robber', t('{robber} start'), t('{desert}'), t('On {a:swamp}')],
            ['gi:coins', t('Resources'), t('{bank} trade or players'), t('Also {goldCoin} for resources')],
            ['ui:star', t('{richest}'), t('None'), t('+1 {vp}')],
            ['ui:star', t('{poorest}'), t('None'), t('-2 {vp}')],
          ] },
        { title: '{river+s}', g: 'gi:river', intro: t('Each {river} is a line of land hexes. {river+s} never touch each other.'),
          items: [
            { g: 'gi:river', name: t('{river}'), text: [t(`A line of ${[...new Set(RIVER_LENGTHS[sz])].sort().join(' or ')} land hexes.`), t('Tiles still produce as normal.')] },
            { g: 'mod:bridge', name: t('{bridge} site'), text: [t('A path that crosses {a:river} or ends at its mouth.'), t('No {road} can be built there. Only {a:bridge}.')] },
            { g: 'tile:swamp', name: t('{swamp}'), text: [t('Has no number and makes no resources.'), t('Replaces the desert. The {robber} starts on one.')] },
          ] },
        { title: '{bridge+s}', g: 'mod:bridge', intro: t('{A:bridge} is {a:road} on {a:bridge} site.'),
          items: [
            { g: 'mod:bridge', name: t('{bridge}'), cost: BRIDGE_COST, text: [
              t('Must connect to your {road+s} or buildings.'),
              t(`You get ${BRIDGE_COINS} {goldCoin} when you build it.`),
              t(`You can have ${MAX_BRIDGES} at most.`),
              t('It counts as {a:road} for every rule, including {longestRoad}.')] },
          ] },
        { title: '{goldCoin}', g: 'gi:coins', intro: t('{goldCoin} comes as tokens, not cards. It cannot be stolen.'),
          items: [
            { g: ['piece:settlement', 'gi:river'], name: t('Settle by {a:river}'), tag: '+1 {goldCoin}', text: t('Build {a:settlement} touching {a:river} hex. Upgrading to {a:city} gives nothing.') },
            { g: ['road', 'gi:river'], name: t('{road} by {a:river}'), tag: '+1', text: t('Build {a:road} along {a:river} hex.') },
            { g: 'mod:bridge', name: t('Build {a:bridge}'), tag: '+' + BRIDGE_COINS, text: t('Paid when the {bridge} is built.') },
            { g: ['res:wood', 'gi:coins'], name: t('Buy {goldCoin}'), tag: '1', text: [t('Give 4 of one resource to the {bank} for 1 {goldCoin}.'), t('3 with a 3:1 harbor. 2 with a 2:1 harbor for that resource.')] },
            { g: ['gi:coins', 'res:grain'], name: t('Spend {goldCoin}'), text: [t(`Pay ${GOLD_PER_RESOURCE} {goldCoin} for 1 resource of your choice.`), t(`Up to ${EXCHANGES_PER_TURN} times a turn, on your turn.`), t('The {bank} must have the resource.')] },
            { g: 'gi:coins', name: t('Supply'), tag: String(SUPPLY(n)), text: t('Spent {goldCoin} goes back to the supply. When it is empty, no more {goldCoin} is paid.') },
          ] },
        { title: 'Awards', g: 'ui:star', intro: t('Counted by who holds the most {goldCoin}. Not counted during setup.'),
          items: [
            { g: 'ui:star', name: t('{richest}'), tag: '+1 {vp}', text: t('Most {goldCoin}, with at least 1. Alone in first. A tie means nobody gets it.') },
            { g: 'ui:crown', name: t('{poorest}'), tag: '-2 {vp}', text: t('Fewest {goldCoin}. Every tied player loses 2. Nobody loses if all are equal.') },
          ] },
        { title: 'More players', g: 'ui:crown', table: { byCount: true, title: 'By table size', rows: [
          { g: 'gi:coins', label: t('{goldCoin} supply'), v: [SUPPLY(4), SUPPLY(6), SUPPLY(8)] },
          { g: 'gi:river', label: t('{river+s}'), v: [RIVER_LENGTHS.S.length, RIVER_LENGTHS.M.length, RIVER_LENGTHS.L.length] },
          { g: 'tile:swamp', label: t('{swamp+s}'), v: [SWAMPS.S, SWAMPS.M, SWAMPS.L] },
        ] } },
      ].map((pg) => ({ ...pg, title: t(pg.title) }));
    },
    points(ctx) {
      return [{ g: 'ui:star', label: ctx.t('{richest}'), vp: '+1' }, { g: 'ui:crown', label: ctx.t('{poorest}'), vp: '-2' }];
    },
  },

  board(gen, { n, rng }) {
    const size = SIZE(n);
    const T = new Map(gen.tiles.map((t) => [hexKey(t.q, t.r), t]));
    const isLand = (t) => !!t && t.terrain !== 'sea' && t.terrain !== 'fog';
    const taken = new Set(); // river hexes and their neighbours: rivers do not touch each other
    const rivers = [];
    const land = gen.tiles.filter(isLand);
    const dirs = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
    for (const want of RIVER_LENGTHS[size]) {
      for (let len = want; len >= 2 && rivers.length < RIVER_LENGTHS[size].length; len--) {
        let found = null;
        for (let att = 0; att < 300 && !found; att++) {
          const start = land[Math.floor(rng() * land.length)], d = Math.floor(rng() * 6);
          const chain = [];
          let q = start.q, r = start.r, ok = true;
          for (let i = 0; i < len; i++) {
            const t = T.get(hexKey(q, r));
            if (!isLand(t) || taken.has(hexKey(q, r))) { ok = false; break; }
            chain.push(t); q += dirs[d][0]; r += dirs[d][1];
          }
          if (ok) found = { chain, d };
        }
        if (found) {
          found.chain.forEach((t, i) => { t.river = rivers.length + 1; t.rpos = i; t.rdir = found.d; taken.add(hexKey(t.q, t.r)); for (const [a, b] of neighbors(t.q, t.r)) taken.add(hexKey(a, b)); });
          rivers.push(found);
          break;
        }
      }
    }
    // Swamps: no number. They replace the desert(s); extra ones come from ordinary land away from the water.
    for (const t of gen.tiles.filter((x) => x.terrain === 'desert')) { t.terrain = 'swamp'; delete t.number; }
    const extra = land.filter((t) => t.terrain !== 'swamp' && !t.river);
    let have = gen.tiles.filter((t) => t.terrain === 'swamp').length;
    while (have < SWAMPS[size] && extra.length) {
      const t = extra.splice(Math.floor(rng() * extra.length), 1)[0];
      t.terrain = 'swamp'; delete t.number; have++;
    }
    return gen;
  },

  init(s, ctx, rng = Math.random) {
    const n = s.players.length;
    const sites = new Set();
    const hexes = s.board.hexes, byRiver = {};
    for (const h of hexes) if (h.river) (byRiver[h.river] = byRiver[h.river] || []).push(h);
    const other = (e, h) => s.board.edges[e].hexes.find((x) => x !== h.id);
    for (const chain of Object.values(byRiver)) {
      chain.sort((a, b) => a.rpos - b.rpos);
      const d = chain[0].rdir, edgeOf = (h, side) => h.sides[side];
      for (let i = 0; i < chain.length; i++) {
        for (const side of [d, (d + 3) % 6]) {
          const e = edgeOf(chain[i], side), o = other(e, chain[i]);
          // inner crossings, plus the mouth where the river runs into the sea
          if (o == null || !ctx.R.isLandHex(hexes[o]) || hexes[o].river === chain[i].river) sites.add(e);
        }
      }
    }
    s.mod[ID] = { gold: Array(n).fill(0), supply: SUPPLY(n), sites: [...sites].sort((a, b) => a - b), bridges: {}, used: { p: -1, turn: -1, n: 0 } };
    for (const e of s.mod[ID].sites) s.eblocked[e] = true;
    const swamps = hexes.filter((h) => h.terrain === 'swamp');
    s.robber = swamps.length ? swamps[Math.floor(rng() * swamps.length)].id : null;
  },

  built(s, ctx, p, kind, at, setup) {
    if (kind === 'settlement') { if (s.board.vertices[at].hexes.some((h) => riverHex(s, h))) coins(s, ctx, p, 1, ctx.t('for settling by {a:river}')); }
    else if (kind === 'road') { if (s.board.edges[at].hexes.some((h) => riverHex(s, h))) coins(s, ctx, p, 1, ctx.t('for {a:road} by {a:river}')); }
  },

  vp(s, ctx, p) {
    const m = st(s);
    if (!m || s.phase === 'setup') return 0;
    const g = m.gold, max = Math.max(...g), min = Math.min(...g);
    let v = 0;
    if (max >= 1 && g[p] === max && g.filter((x) => x === max).length === 1) v += 1;
    if (min !== max && g[p] === min) v -= 2;
    return v;
  },

  vpDetail(s, ctx, p) { const v = this.vp(s, ctx, p); return v > 0 ? [['richest', 1, v]] : v < 0 ? [['poorest', 1, v]] : []; },

  canBuildAny(s, ctx, p) { return ctx.R.canAfford(s.players[p].hand, BRIDGE_COST) && bridgeSites(s, ctx, p).length > 0; },

  actions: {
    'rivers.bridge': (s, ctx, p, a) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!bridgeSites(s, ctx, p).includes(a.edge)) return ctx.err(ctx.t('You cannot build {a:bridge} there'));
      if (!ctx.R.canAfford(s.players[p].hand, BRIDGE_COST)) return ctx.err('Not enough resources');
      ctx.pay(s, p, BRIDGE_COST);
      s.roads[a.edge] = p; // a bridge is a road for every rule (longest road, connecting, piece count)
      st(s).bridges[a.edge] = p;
      ctx.log(s, p, ctx.t(`${ctx.nm(s, p)} builds {a:bridge}.`));
      coins(s, ctx, p, BRIDGE_COINS, ctx.t('for the {bridge}'));
      return ctx.OK;
    },
    'rivers.exchange': (s, ctx, p, a) => {
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Only on your own turn');
      const m = st(s);
      if (goldLeft(s, p) <= 0) return ctx.err(`Only ${EXCHANGES_PER_TURN} times per turn`);
      if (m.gold[p] < GOLD_PER_RESOURCE) return ctx.err(`You need ${GOLD_PER_RESOURCE} ${ctx.N('goldCoin', 2)}`);
      if (!RES.includes(a.res) || !(s.bank[a.res] > 0)) return ctx.err(ctx.t('Pick a resource the {bank} has'));
      m.gold[p] -= GOLD_PER_RESOURCE; m.supply += GOLD_PER_RESOURCE;
      m.used = { p, turn: s.turn, n: (m.used.turn === s.turn && m.used.p === p ? m.used.n : 0) + 1 };
      ctx.give(s, p, a.res, 1);
      ctx.log(s, p, `${ctx.nm(s, p)} trades ${GOLD_PER_RESOURCE} ${ctx.N('goldCoin', 2)} for 1 ${ctx.N(a.res)}.`);
      return ctx.OK;
    },
    'rivers.buyGold': (s, ctx, p, a) => {
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Only on your own turn');
      const m = st(s);
      if (!RES.includes(a.res)) return ctx.err('Pick a resource');
      const rate = ctx.R.bankRates(s, p)[a.res];   // harbors only: 4, 3 or 2
      if (s.players[p].hand[a.res] < rate) return ctx.err(`You need ${rate} of one resource`);
      if (m.supply < 1) return ctx.err(ctx.t('No {goldCoin} left'));
      ctx.pay(s, p, { [a.res]: rate });
      m.supply--; m.gold[p]++;
      ctx.log(s, p, `${ctx.nm(s, p)} trades ${rate} ${ctx.N(a.res, rate)} to the ${ctx.N('bank')} for 1 ${ctx.N('goldCoin')}.`);
      return ctx.OK;
    },
  },

  ui(s, ctx, p) {
    const out = { actions: [], prompt: null, off: [] };
    const m = st(s), hand = s.players[p].hand;
    const sites = bridgeSites(s, ctx, p);
    if (ctx.canBuildNow(s, p) && sites.length) {
      out.actions.push({ label: ctx.N('bridge'), cost: BRIDGE_COST, enabled: ctx.R.canAfford(hand, BRIDGE_COST), group: ID,
        action: { type: 'rivers.bridge' }, picks: [{ key: 'edge', kind: 'edge', label: ctx.t('Where to build the {bridge}'), options: sites }] });
    } else if (ctx.canBuildNow(s, p)) out.off.push({ label: ctx.N('bridge'), cost: BRIDGE_COST, action: { type: 'rivers.bridge' }, hint: s.noRoads?.[p] ? ctx.t('Repair your damaged {road} first') : Object.values(m.bridges).filter((x) => x === p).length >= MAX_BRIDGES ? `You can have ${MAX_BRIDGES} at most.` : 'no legal spot' });
    if (s.phase === 'main' && s.current === p) {
      const avail = RES.filter((r) => s.bank[r] > 0);
      if (m.gold[p] >= GOLD_PER_RESOURCE && goldLeft(s, p) > 0 && avail.length) {
        out.actions.push({ label: ctx.t(`${GOLD_PER_RESOURCE} {goldCoin} for a resource`), hint: `${goldLeft(s, p)} left this turn`, group: ID,
          action: { type: 'rivers.exchange' }, picks: [{ key: 'res', kind: 'choice', label: 'Resource', options: avail.map((r) => ({ value: r, label: ctx.N(r) })) }] });
      } else out.off.push({ label: ctx.t(`${GOLD_PER_RESOURCE} {goldCoin} for a resource`), action: { type: 'rivers.exchange' }, hint: m.gold[p] < GOLD_PER_RESOURCE ? `You need ${GOLD_PER_RESOURCE} ${ctx.N('goldCoin', 2)}` : goldLeft(s, p) <= 0 ? `Only ${EXCHANGES_PER_TURN} times per turn` : 'None left' });
      const rates = ctx.R.bankRates(s, p), pay = RES.filter((r) => hand[r] >= rates[r]);
      if (pay.length && m.supply > 0) {
        out.actions.push({ label: ctx.t('Buy {goldCoin}'), group: ID, action: { type: 'rivers.buyGold' },
          picks: [{ key: 'res', kind: 'choice', label: 'Pay with', options: pay.map((r) => ({ value: r, label: `${rates[r]} ${ctx.N(r)}` })) }] });
      } else out.off.push({ label: ctx.t('Buy {goldCoin}'), action: { type: 'rivers.buyGold' }, hint: m.supply > 0 ? `You need ${Math.min(...RES.map((r) => rates[r]))} of one resource` : ctx.t('No {goldCoin} left') });
    }
    return out;
  },

  pieces(s, ctx) {
    const m = st(s), out = [];
    for (const e of m.sites) out.push(m.bridges[e] !== undefined ? { at: { e }, kind: 'bridge', p: m.bridges[e], title: ctx.N('bridge') } : { at: { e }, kind: 'bridge', dim: true, title: ctx.t('{bridge} site') });
    return out;
  },

  playerTags(s, ctx, i) {
    const m = st(s), v = this.vp(s, ctx, i);
    const tags = [{ icon: '🪙', value: m.gold[i], hint: ctx.N('goldCoin', 2) }];
    if (v > 0) tags.push({ icon: '★', value: '+1', hint: ctx.N('richest') });
    if (v < 0) tags.push({ icon: '☹', value: '-2', hint: ctx.N('poorest') });
    return tags;
  },

  panels(s, ctx, p) {
    const m = st(s), n = Object.values(m.bridges).filter((x) => x === p).length;
    return [{ title: ctx.N('rivers'), rows: [
      { label: ctx.N('goldCoin', 2), value: p != null ? m.gold[p] : 'none', hint: `${GOLD_PER_RESOURCE} for a resource, ${EXCHANGES_PER_TURN} times a turn` },
      { label: ctx.N('bridge', 2), value: `${n} / ${MAX_BRIDGES}` },
      { label: 'In supply', value: m.supply },
      { label: ctx.N('richest'), value: '+1 ' + ctx.N('vp') }, { label: ctx.N('poorest'), value: '-2 ' + ctx.N('vp') },
    ] }];
  },

  view(s) { return { gold: st(s).gold.slice(), supply: st(s).supply }; },

  bot(v, p, h) {
    if (h.prompt || v.phase !== 'main' || v.current !== p) return null;
    const acts = (v.ui.actions || []).filter((d) => d.action.type.startsWith('rivers.'));
    const by = (t) => acts.find((d) => d.action.type === t);
    const tg = h.target(v, p), miss = h.missing(v.hand, tg.cost);
    const need = Object.keys(miss).filter((r) => v.bank[r] > 0);
    const ex = by('rivers.exchange');
    if (ex && need.length) return { type: 'rivers.exchange', res: need[0] };
    const br = by('rivers.bridge');
    if (br && br.enabled && br.picks[0].options.length) return { type: 'rivers.bridge', edge: br.picks[0].options[Math.floor(Math.random() * br.picks[0].options.length)] };
    const bg = by('rivers.buyGold');
    if (bg) {
      const gold = v.mod.rivers.gold, mine = gold[p], min = Math.min(...gold);
      const spare = bg.picks[0].options.map((o) => o.value).filter((r) => (v.hand[r] || 0) - (tg.cost[r] || 0) >= parseInt(bg.picks[0].options.find((o) => o.value === r).label, 10));
      const total = Object.values(v.hand).reduce((a, b) => a + b, 0);
      if (spare.length && (total > 7 || (mine === min && mine < Math.max(...gold)))) return { type: 'rivers.buyGold', res: spare[0] };
    }
    return null;
  },
};
