// Fishermen scenario (Traders & Barbarians 1). Fishing grounds in the sea and a lake in the middle of the land
// pay out fish tokens instead of cards. Fish are tokens kept in s.mod.fishing, never in hands.
import { RES } from '../constants.js';
import { hexKey, hexCenter, neighbors } from '../hex.js';

const ID = 'fishing';
const LAKE_NUMBERS = [2, 3, 11, 12];
const GROUND_NUMBERS = [4, 5, 6, 8, 9, 10, 5, 9, 4, 10, 6, 8];
const MAX_FISH = 7; // tokens, not fish; the boot does not count
// Fish spends: act -> cost in fish.
const SPEND = { robber: 2, steal: 3, bank: 4, road: 5, dev: 7 };
const WHAT = { robber: 'Takes it off the board until the next 7.', steal: 'Take 1 random card from a player who has cards.', bank: 'Take 1 resource of your choice.', road: 'Build 1 {road} for free.', dev: 'Draw 1 {devCard} for free.' };
// Token bag: [count of 1-fish, 2-fish, 3-fish tokens].
const BAG = (n) => (n <= 4 ? [11, 10, 8] : n <= 6 ? [15, 15, 13] : [19, 20, 18]);
const groundCount = (n) => (n <= 4 ? 6 : n <= 6 ? 8 : 10);

const st = (s) => s.mod[ID];
const sum = (a) => a.reduce((x, y) => x + y, 0);
const isLake = (h) => h.terrain === 'lake';
const fishOf = (s, p) => sum(st(s).held[p]);
const anyCards = (s, p) => Object.values(s.players[p].hand).some((x) => x > 0);

function pickSpread(cands, count, rng, penalty) {
  const chosen = [];
  const off = rng() * 2 * Math.PI / count;
  for (let k = 0; k < count; k++) {
    const t = -Math.PI + off + 2 * Math.PI * k / count;
    let best = null, bd = 1e9;
    for (const c of cands) {
      if (chosen.includes(c)) continue;
      let d = Math.abs(c.ang - t) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d;
      d += penalty(c);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) chosen.push(best);
  }
  return chosen;
}

// Cheapest set of held tokens worth at least `cost` (no change is given).
function payment(tokens, cost) {
  let best = null;
  for (let mask = 1; mask < (1 << tokens.length); mask++) {
    let v = 0, k = 0;
    for (let i = 0; i < tokens.length; i++) if (mask & (1 << i)) { v += tokens[i]; k++; }
    if (v < cost) continue;
    if (!best || v < best.v || (v === best.v && k < best.k)) best = { mask, v, k };
  }
  return best && tokens.map((x, i) => [x, !!(best.mask & (1 << i))]);
}

function refill(m, rng) {
  if (m.bag.length) return;
  m.bag = m.used.splice(0); // the old boot, while someone holds it, stays out
  for (let i = m.bag.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [m.bag[i], m.bag[j]] = [m.bag[j], m.bag[i]]; }
}

// Returns true when this player must stop drawing for the rest of this production.
function receive(s, ctx, p, tok) {
  const m = st(s), held = m.held[p];
  if (held.length < MAX_FISH) { held.push(tok); return false; }
  m.used.push(tok); // already full: the new token is discarded
  if ((m.swapped ||= {})[p] !== s.turn && held.length) {
    m.swapped[p] = s.turn; // once per turn: swap one held token for a fresh draw, then stop
    const low = Math.min(...held);
    held.splice(held.indexOf(low), 1); m.used.push(low);
    ctx.log(s, p, `${ctx.nm(s, p)} swaps a ${low} ${ctx.N('fish', low)} token.`);
    refill(m, Math.random);
    if (m.bag.length) {
      const t2 = m.bag.pop();
      if (t2 === 'boot') takeBoot(s, ctx, p); else held.push(t2);
    }
  } else ctx.log(s, p, `${ctx.nm(s, p)} cannot carry more than ${MAX_FISH} ${ctx.N('fish', 2)}.`);
  return true;
}

function takeBoot(s, ctx, p) {
  const m = st(s);
  m.boot = p;
  ctx.log(s, p, `${ctx.nm(s, p)} pulls up the ${ctx.N('oldBoot')}! (needs +1 ${ctx.N('vp')})`);
}

function drawFish(s, ctx, p) {
  const m = st(s);
  if (!m.bag.length) return false;
  const tok = m.bag.pop();
  let stop = false;
  if (tok === 'boot') takeBoot(s, ctx, p);
  else {
    ctx.log(s, p, `${ctx.nm(s, p)} catches ${tok} ${ctx.N('fish', tok)}.`);
    stop = receive(s, ctx, p, tok);
  }
  refill(m, Math.random);
  return stop;
}

export default {
  id: ID,
  info: {
    group: 'scenario',
    text: '{fishingGround+s} and {a:lake} pay out {fish} tokens: 1 for {a:settlement}, 2 for {a:city}. Spend {fish} on the {robber}, stealing, {bank} cards, a free {road} or {a:devCard}. Avoid the {oldBoot}.',
    excludes: ['seafarers', 'explorers', 'raids', 'wagons', 'caravans', 'rivers'],
    help(ctx) {
      const n = ctx.n, [a, b, c] = BAG(n);
      const L = LAKE_NUMBERS.join(', ');
      const cost = (k) => `${SPEND[k]} {fish+s}`;
      return [
        { title: 'What changes', g: 'mod:fish', intro: '{fish} tokens are a second kind of income.', changes: [
          ['tile:desert', '{desert}', 'Empty tile', 'Becomes {a:lake}, never on the coast'],
          ['piece:robber', '{robber}', 'Starts on the {desert}', 'Starts off the board until the first 7'],
          ['mod:fish', 'Second {settlement}', 'Gives starting cards', 'Next to {a:fishingGround} or {lake}: also 1 random {fish} token'],
          ['mod:fish', 'Production', 'Cards only', '{fishingGround+s} and the {lake} also pay {fish} tokens'],
          ['mod:boot', 'Win target', 'Normal', '+1 {vp} for whoever holds the {oldBoot}'],
        ] },
        { title: 'Tiles', g: 'tile:lake', intro: 'Two new kinds of tile pay out {fish} tokens.', items: [
          { g: 'mod:fish', name: '{fishingGround+s}', text: [`{sea} tiles that touch the coast, each with a number token (${GROUND_NUMBERS.slice(0, groundCount(n)).join(', ')} at this table).`, 'When the number rolls, each {settlement} next to it draws 1 {fish} token and each {city} draws 2.'] },
          { g: 'tile:lake', name: '{lake}', text: [`Replaces the {desert}. It pays on ${L}.`, '{A:settlement} next to it draws 1 {fish} token and {a:city} draws 2.', 'The {robber} blocks a tile it stands on.'] },
        ] },
        { title: '{fish} tokens', g: 'mod:fish', intro: '{fish} are tokens, never cards in your hand.', items: [
          { g: 'mod:fish', name: '1 {fish}', tag: `x${a}`, text: 'Worth 1.' },
          { g: 'token:2', name: '2 {fish+s}', tag: `x${b}`, text: 'Worth 2.' },
          { g: 'token:3', name: '3 {fish+s}', tag: `x${c}`, text: 'Worth 3.' },
          { g: 'mod:boot', name: '{oldBoot}', tag: 'x1', text: ['Shuffled in with the {fish} tokens. It does not count toward your {fish}.', 'Its holder needs +1 {vp} to win.', 'On your turn, give it to a player with the same or more {vp} than you.'] },
          { g: 'mod:fish', name: 'Carrying', text: [`You hold at most ${MAX_FISH} tokens.`, 'At the limit, the new token is lost. Once per turn you may swap your lowest token for a fresh draw, then stop drawing.', 'When the bag runs out, used tokens are shuffled back in.', '{fish} cannot be traded. No change is given when you spend them.'] },
        ] },
        { title: 'Spend {fish}', g: 'mod:fish', intro: 'On your turn, as often as you can pay.', items: [
          { g: 'piece:robber', name: 'Remove the {robber}', tag: cost('robber'), text: WHAT.robber },
          { g: 'card:back', name: 'Steal a card', tag: cost('steal'), text: WHAT.steal },
          { g: 'ui:bank', name: 'Take from the {bank}', tag: cost('bank'), text: WHAT.bank },
          { g: 'road', name: 'Free {road}', tag: cost('road'), text: WHAT.road },
          { g: 'card:action', name: 'Draw {a:devCard}', tag: cost('dev'), text: WHAT.dev },
        ] },
        { title: 'Setup', g: 'tile:lake', items: [
          { g: 'tile:lake', name: 'Board', text: ['Each {desert} becomes {a:lake}. One on the coast swaps places with an inland tile.', `{fishingGround+s}: ${groundCount(n)} at this table, spread around the coast.`] },
          { g: 'mod:fish', name: 'Bag', text: `All tokens and the {oldBoot} are shuffled face down: ${a} + ${b} + ${c} tokens.` },
          { g: 'piece:robber', name: '{robber}', text: 'Stays off the board until the first 7.' },
        ] },
        { title: 'More players', g: 'mod:fish', table: { byCount: true, title: 'Supply', rows: [
          { g: 'mod:fish', label: '{fishingGround+s}', v: [3, 5, 7].map((k) => groundCount(k)) },
          { g: 'mod:fish', label: '1 {fish} tokens', v: [3, 5, 7].map((k) => BAG(k)[0]) },
          { g: 'token:2', label: '2 {fish+s} tokens', v: [3, 5, 7].map((k) => BAG(k)[1]) },
          { g: 'token:3', label: '3 {fish+s} tokens', v: [3, 5, 7].map((k) => BAG(k)[2]) },
        ] } },
      ];
    },
    points() { return [{ g: 'mod:boot', label: '{oldBoot}', vp: '-1' }]; },
  },

  board(gen, { n, rng }) {
    const T = new Map(gen.tiles.map((t) => [hexKey(t.q, t.r), t]));
    const isLand = (q, r) => { const t = T.get(hexKey(q, r)); return !!t && t.terrain !== 'sea' && t.terrain !== 'fog'; };
    // Lakes replace the deserts and must be inland: swap a desert on the coast with an inland tile.
    const interior = (t) => isLand(t.q, t.r) && neighbors(t.q, t.r).every(([a, b]) => isLand(a, b));
    for (const d of gen.tiles.filter((t) => t.terrain === 'desert')) {
      if (!interior(d)) {
        const pool = gen.tiles.filter((t) => interior(t) && t.terrain !== 'desert' && t.terrain !== 'lake' && t.terrain !== 'gold');
        const x = pool[Math.floor(rng() * pool.length)];
        if (x) { d.terrain = x.terrain; d.number = x.number; x.terrain = 'lake'; delete x.number; continue; }
      }
      d.terrain = 'lake'; delete d.number;
    }
    // Fishing grounds: sea tiles that touch the coast, spread evenly around it.
    const harborSea = new Set((gen.harbors || []).map((h) => { const [a, b] = neighbors(h.q, h.r)[h.side]; return hexKey(a, b); }));
    const cands = gen.tiles.filter((t) => t.terrain === 'sea' && neighbors(t.q, t.r).some(([a, b]) => isLand(a, b)))
      .map((t) => { const c = hexCenter(t.q, t.r); return { t, ang: Math.atan2(c.y, c.x), harbor: harborSea.has(hexKey(t.q, t.r)) }; });
    const picked = pickSpread(cands, Math.min(groundCount(n), cands.length), rng, (c) => (c.harbor ? 0.6 : 0));
    picked.forEach((c, i) => { Object.assign(c.t, { number: GROUND_NUMBERS[i % GROUND_NUMBERS.length], keep: true, fishing: true }); });
    return gen;
  },

  init(s, ctx, rng) {
    const n = s.players.length, [a, b, c] = BAG(n);
    const bag = [...Array(a).fill(1), ...Array(b).fill(2), ...Array(c).fill(3), 'boot'];
    ctx.shuffle(bag, rng);
    s.mod[ID] = { bag, used: [], held: Array.from({ length: n }, () => []), boot: null };
    s.robber = null; // the robber stays off the board until the first 7
  },

  built(s, ctx, p, kind, at, setup) {
    if (!setup || s.phase !== 'setup' || !s.pending || s.pending.round !== 2 || kind === 'road' || kind === 'ship') return;
    if (!s.board.vertices[at].hexes.some((h) => s.board.hexes[h].fishing || isLake(s.board.hexes[h]))) return;
    drawFish(s, ctx, p); // a random token on top of the starting cards
  },

  produceExtra(s, ctx, sum2) {
    const draws = {};
    for (const h of s.board.hexes) {
      const hit = h.fishing ? h.number === sum2 : h.terrain === 'lake' && LAKE_NUMBERS.includes(sum2);
      if (!hit || h.id === s.robber) continue;
      for (const v of h.corners) { const b = s.buildings[v]; if (b) draws[b.p] = (draws[b.p] || 0) + (b.kind === 'settlement' ? 1 : 2); }
    }
    const n = s.players.length; // active player first, then clockwise
    for (let i = 0; i < n; i++) {
      const p = (s.current + i) % n;
      for (let k = 0; k < (draws[p] || 0); k++) if (drawFish(s, ctx, p)) break;
    }
  },

  vpDetail: (s, ctx, p) => [['oldBoot', 1, st(s) && st(s).boot === p ? -1 : 0]],
  vp(s, ctx, p) { return st(s) && st(s).boot === p ? -1 : 0; },

  actions: {
    'fishing.boot': (s, ctx, p, a) => {
      const m = st(s);
      if (s.phase !== 'main' || s.current !== p || m.boot !== p) return ctx.err('Only the holder on their turn');
      if (!Number.isInteger(a.player) || a.player === p || !s.players[a.player] || ctx.publicVp(s, a.player) < ctx.publicVp(s, p) + 1) return ctx.err('Pick a player with the same or more points');
      m.boot = a.player;
      ctx.log(s, p, `${ctx.nm(s, p)} passes the ${ctx.N('oldBoot')} to ${ctx.nm(s, a.player)}.`);
      return ctx.OK;
    },
    'fishing.use': (s, ctx, p, a) => {
      if (s.phase !== 'main' || s.current !== p) return ctx.err('Only on your own turn');
      const cost = typeof a.act === 'string' && Object.hasOwn(SPEND, a.act) ? SPEND[a.act] : null;
      if (!cost) return ctx.err(ctx.t('Unknown {fish} action'));
      const m = st(s), pay = payment(m.held[p], cost);
      if (!pay) return ctx.err(`You need ${cost} ${ctx.N('fish', cost)}`);
      switch (a.act) {
        case 'robber':
          if (s.robber == null) return ctx.err(ctx.t('The {robber} is already off the board'));
          break;
        case 'steal':
          if (!Number.isInteger(a.player) || a.player === p || !s.players[a.player] || !anyCards(s, a.player)) return ctx.err('Pick a player with cards');
          break;
        case 'bank':
          if (!RES.includes(a.res) || !(s.bank[a.res] > 0)) return ctx.err(ctx.t('Pick a resource the {bank} has'));
          break;
        case 'road':
          if (!ctx.R.legalRoads(s, p).length) return ctx.err(ctx.t('Nowhere to build {a:road}'));
          break;
        case 'dev':
          if (!ctx.devEnabled(s) || !s.devDeck.length) return ctx.err(ctx.t('No {devCard+s} left'));
          break;
      }
      m.held[p] = pay.filter(([, used]) => !used).map(([x]) => x);
      for (const [x, used] of pay) if (used) m.used.push(x);
      const who = ctx.nm(s, p);
      ctx.log(s, p, `${who} spends ${cost} ${ctx.N('fish', cost)}.`);
      if (a.act === 'robber') { s.robber = null; ctx.log(s, p, ctx.t(`${who} removes the {robber}.`)); }
      else if (a.act === 'steal') ctx.stealFrom(s, p, a.player);
      else if (a.act === 'bank') { ctx.give(s, p, a.res, 1); ctx.log(s, p, `${who} takes 1 ${ctx.N(a.res)}.`); }
      else if (a.act === 'road') ctx.freeRoads(s, p, 1);
      else { ctx.drawDev(s, p); ctx.log(s, p, ctx.t(`${who} draws {a:devCard}.`)); }
      return ctx.OK;
    },
  },

  ui(s, ctx, p) {
    const out = { actions: [], prompt: null, off: [] };
    if (s.phase !== 'main' || s.current !== p) return out;
    const m = st(s), have = fishOf(s, p);
    const d = (act, label, picks, no) => { // no: why not, when it is not for want of fish
      const cost = SPEND[act], tokens = { fish: cost }, text = WHAT[act] && ctx.t(WHAT[act]);
      if (have < cost || !payment(m.held[p], cost)) no = `You need ${cost} ${ctx.N('fish', cost)}`;
      if (no) return out.off.push({ label, hint: no, tokens, text, action: { type: 'fishing.use', act } });
      out.actions.push({ label, hint: `${cost} ${ctx.N('fish', cost)}`, tokens, text, group: ID, action: { type: 'fishing.use', act }, ...(picks ? { picks } : {}) });
    };
    if (m.boot === p) {
      const mine = ctx.publicVp(s, p) + 1; // standing without the boot
      const to = s.players.map((_, i) => i).filter((i) => i !== p && ctx.publicVp(s, i) >= mine);
      const text = ctx.t('On your turn, give it to a player with the same or more {vp} than you.');
      if (!to.length) out.off.push({ label: ctx.t('Pass the {oldBoot}'), text, hint: ctx.t('Nobody else has as many {vp} as you'), action: { type: 'fishing.boot' } });
      else out.actions.push({ label: ctx.t('Pass the {oldBoot}'), text, group: ID, action: { type: 'fishing.boot' }, picks: [{ key: 'player', kind: 'player', label: 'Give to', options: to }] });
    }
    d('robber', ctx.t('Remove the {robber}'), null, s.robber == null && ctx.t('The {robber} is already off the board'));
    const victims = s.players.map((_, i) => i).filter((i) => i !== p && anyCards(s, i));
    d('steal', 'Steal a card', [{ key: 'player', kind: 'player', label: 'Steal from', options: victims }], !victims.length && 'Nobody else has cards');
    const avail = RES.filter((r) => s.bank[r] > 0);
    d('bank', ctx.t('Take from the {bank}'), [{ key: 'res', kind: 'choice', label: 'Resource', options: avail.map((r) => ({ value: r, label: ctx.N(r) })) }], !avail.length && 'None left');
    d('road', ctx.t('Free {road}'), null, !ctx.R.legalRoads(s, p).length && ctx.t('Nowhere to build {a:road}'));
    if (ctx.devEnabled(s)) d('dev', ctx.t('Draw {a:devCard}'), null, !s.devDeck.length && ctx.t('No {devCard+s} left'));
    return out;
  },

  pieces(s, ctx) {
    const out = [];
    for (const h of s.board.hexes) {
      if (h.fishing) out.push({ at: { h: h.id }, kind: 'fish', title: ctx.N('fishingGround') });
      else if (h.terrain === 'lake') out.push({ at: { h: h.id }, kind: 'fish', label: LAKE_NUMBERS.join(' '), title: `${ctx.N('lake')}: ${LAKE_NUMBERS.join(', ')}` });
    }
    return out;
  },

  playerTags(s, ctx, i) {
    const m = st(s), tags = [{ icon: '🐟', value: fishOf(s, i), hint: ctx.N('fish', 2) }];
    if (m.boot === i) tags.push({ icon: '👢', value: '-1', hint: `${ctx.N('oldBoot')}: needs +1 ${ctx.N('vp')}` });
    return tags;
  },

  panels(s, ctx, p) {
    const m = st(s);
    const mine = p != null && m.held[p] ? m.held[p] : [];
    return [{ title: ctx.N('fish', 2), rows: [
      { label: 'Your tokens', value: mine.length ? `${mine.join(' + ')} = ${sum(mine)}` : 'none', hint: `At most ${MAX_FISH} tokens` },
      { label: 'Left in the bag', value: m.bag.length },
      { label: ctx.N('oldBoot'), value: m.boot == null ? 'In the bag' : ctx.nm(s, m.boot) },
      { label: ctx.N('lake'), value: LAKE_NUMBERS.join(', ') },
    ] }];
  },

  view(s, ctx, p) { const m = st(s); return { held: p != null ? m.held[p] : [], bag: m.bag.length, boot: m.boot }; },

  bot(v, p, h) {
    if (h.prompt || v.phase !== 'main' || v.current !== p) return null;
    const acts = (v.ui.actions || []).filter((d) => d.action.type === 'fishing.use');
    const by = (k) => acts.find((d) => d.action.act === k);
    const bt = (v.ui.actions || []).find((d) => d.action.type === 'fishing.boot');
    if (bt) return { type: 'fishing.boot', player: bt.picks[0].options.slice().sort((x, y) => v.players[y].vp - v.players[x].vp)[0] };
    if (by('dev')) return { type: 'fishing.use', act: 'dev' };
    if (v.saveFish && v.deckCount > 0 && v.mod[ID].held.length < MAX_FISH - 1) return null; // SamBot saves for the free card, until its token places run out
    if (by('road')) {
      const be = h.bestEdge(v, p, h.R.legalRoads(v, p), [], null);
      if (be && be.score > 1) return { type: 'fishing.use', act: 'road' };
    }
    if (by('bank')) {
      const want = h.pickRes(v, p, 1, h.target(v, p).cost);
      const r = Object.keys(want)[0];
      if (r) return { type: 'fishing.use', act: 'bank', res: r };
    }
    if (by('robber') && v.robber != null && v.board.hexes[v.robber].corners.some((k) => v.buildings[k] && v.buildings[k].p === p)) return { type: 'fishing.use', act: 'robber' };
    const st3 = by('steal');
    if (st3) {
      const opts = st3.picks[0].options.slice().sort((a, b) => v.players[b].handCount - v.players[a].handCount);
      return { type: 'fishing.use', act: 'steal', player: opts[0] };
    }
    return null;
  },
};
