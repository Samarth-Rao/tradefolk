// Event Cards variant (from the Trader scenarios): a 36-card deck with the exact dice odds replaces the dice,
// some cards carry an event that resolves before production. "New Year" (5 cards from the bottom) reshuffles.
// Reference module, see docs/MODULES.md.
import { RES, TERRAIN_RES } from '../constants.js';

const ID = 'events';
// [eventKey, number], 36 cards, same distribution as two dice.
const DECK = [
  ...Array(6).fill(['robberAttacks', 7]), ['epidemic', 6], ['epidemic', 8], ['earthquake', 6], ['goodNeighbors', 6],
  ['tournament', 5], ['tradeAdvantage', 5], ['calmSeas', 9], ['calmSeas', 12], ['robberFlees', 4], ['robberFlees', 4],
  ['neighborlyHelp', 10], ['neighborlyHelp', 11], ['conflict', 3], ['plentifulYear', 2],
  ...[3, 4, 5, 5, 6, 6, 8, 8, 8, 8, 9, 9, 9, 10, 10, 11].map((n) => ['goodTimes', n]),
];
const TEXT = {
  robberAttacks: 'Cards over the limit are halved; move the {robber} and steal.',
  epidemic: 'Each {city} produces only 1 resource this roll.',
  earthquake: 'Everyone damages one of their {road+s}. Until it is repaired (1 {wood} + 1 {brick}) they cannot build {road+s}.',
  goodNeighbors: 'Everyone gives 1 resource of their choice to the next player.',
  tournament: 'Whoever has played the most {soldier+s} takes 1 resource from the {bank}.',
  tradeAdvantage: 'The {longestRoad} holder takes 1 random card from a player of their choice.',
  calmSeas: 'Whoever has the most {harbor+s} takes 1 resource from the {bank}.',
  robberFlees: 'The {robber} returns to the {desert}.',
  neighborlyHelp: 'The {vp} leader gives 1 resource to a player with fewer {vp}.',
  conflict: 'The {largestArmy} holder, else whoever has played the most {soldier+s}, steals 1 random card from a player of their choice (ties: nothing).',
  plentifulYear: 'Everyone takes 1 resource from the {bank}.',
  goodTimes: 'No event.',
};

const st = (s) => s.mod[ID];
const leaders = (vals, min = 1) => { const m = Math.max(...vals); return m >= min ? vals.map((v, i) => [v, i]).filter(([v]) => v === m).map(([, i]) => i) : []; };
const harborCount = (s, p) => Object.keys(s.buildings).filter((v) => s.buildings[v].p === p && s.board.vertices[v].harbor != null).length;
const handRes = (s, p) => RES.filter((r) => s.players[p].hand[r] > 0);
const anyCards = (s, p) => Object.values(s.players[p].hand).some((x) => x > 0);

function freshDeck(rng = Math.random) {
  const cards = DECK.map((c) => [...c]);
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  // Draw from the end: the first 5 entries are the bottom 5, then New Year above them.
  return [...cards.slice(0, 5), ['newYear', 0], ...cards.slice(5)];
}
const split = (n) => { const opts = []; for (let a = 1; a <= 6; a++) { const b = n - a; if (b >= 1 && b <= 6) opts.push([a, b]); } return opts[Math.floor(Math.random() * opts.length)]; };

// Players who must answer the current event, with what they owe.
function asks(s, ctx, ev, p) {
  const n = s.players.length, need = {};
  switch (ev) {
    case 'goodNeighbors': s.players.forEach((_, i) => { if (handRes(s, i).length) need[i] = { kind: 'give', to: (i + 1) % n }; }); break;
    case 'plentifulYear': s.players.forEach((_, i) => { need[i] = { kind: 'bank' }; }); break;
    case 'tournament': leaders(s.players.map((pl) => pl.soldiers)).forEach((i) => { need[i] = { kind: 'bank' }; }); break;
    case 'calmSeas': leaders(s.players.map((_, i) => harborCount(s, i))).forEach((i) => { need[i] = { kind: 'bank' }; }); break;
    case 'tradeAdvantage': { const h = s.awards.longestRoad; if (h != null && s.players.some((_, i) => i !== h && anyCards(s, i))) need[h] = { kind: 'steal' }; break; }
    case 'conflict': { const h = s.awards.largestArmy, l = h != null ? [h] : leaders(s.players.map((pl) => pl.soldiers)); if (l.length === 1 && s.players.some((_, i) => i !== l[0] && anyCards(s, i))) need[l[0]] = { kind: 'steal' }; break; }
    case 'neighborlyHelp': {
      const vp = s.players.map((_, i) => ctx.publicVp(s, i));
      for (const i of leaders(vp, 0)) if (handRes(s, i).length && vp.some((x) => x < vp[i])) need[i] = { kind: 'help' };
      break;
    }
    case 'earthquake': s.players.forEach((_, i) => { if (Object.keys(s.roads).some((e) => s.roads[e] === i && !st(s).damaged[e])) need[i] = { kind: 'quake' }; }); break;
  }
  return need;
}

function resolveEvent(s, ctx, p, ev) {
  ctx.log(s, null, ctx.t(`${ctx.N('eventCard')}: ${ctx.N(ev)}. ${TEXT[ev]}`));
  if (ev === 'robberFlees') {
    const d = s.board.hexes.find((h) => h.terrain === 'desert');
    s.robber = d ? d.id : null;
    return;
  }
  const need = openAsks(s, asks(s, ctx, ev, p));
  if (Object.keys(need).length) ctx.pushPhase(s, 'events.choose', { ev, need });
}

/** An empty bank has nothing to take: whoever still waits for a card gets none, and the game goes on. */
function openAsks(s, need) {
  if (!RES.some((r) => s.bank[r] > 0)) for (const i in need) if (need[i].kind === 'bank') delete need[i];
  return need;
}

// No settlements next to a damaged road: mirror into the engine's blocked-vertex map.
function syncBlocked(s) {
  const m = st(s);
  // (Raids blocks the corners of conquered hexes in the same map: those stay.)
  for (const v of m.blocked || []) if (!s.board.vertices[v].hexes.some((h) => s.board.hexes[h].conquered)) delete s.vblocked[v];
  m.blocked = [...new Set(Object.keys(m.damaged).flatMap((e) => s.board.edges[e].v))];
  s.vblocked = s.vblocked || {};
  for (const v of m.blocked) s.vblocked[v] = true;
  // No new roads for a player while one of theirs is damaged (rules.legalRoads reads this).
  s.noRoads = {};
  for (const e of Object.keys(m.damaged)) if (s.roads[e] != null) s.noRoads[s.roads[e]] = true;
}

function finish(s, ctx, p) {
  delete s.pending.need[p];
  openAsks(s, s.pending.need);
  if (!Object.keys(s.pending.need).length) ctx.popPhase(s);
}

export default {
  id: ID,
  info: {
    group: 'variant',
    text: 'A deck of {eventCard+s} with the exact dice odds replaces the dice; many cards also trigger an event.',
    excludes: ['knights', 'explorers'],
    help(ctx) {
      const cnt = (k) => DECK.filter((c) => c[0] === k).length;
      const nums = (k) => [...new Set(DECK.filter((c) => c[0] === k).map((c) => c[1]))].join(', ');
      const below = 5, above = DECK.length - below;
      const ev = (k, g, text) => ({ g, name: `{${k}}`, tag: `x${cnt(k)}, on ${nums(k)}`, text });
      return [
        { title: 'What changes', g: 'gi:dice', intro: 'A deck of {eventCard+s} replaces the dice. The card sets the number, and some cards add an event.',
          changes: [
            ['gi:dice', 'Roll', 'Two dice', `Draw 1 of ${DECK.length} cards`],
            ['token:7', 'A 7', '1 in 6', `${cnt('robberAttacks')} of ${DECK.length} cards`],
            ['piece:robber', 'Moving the {robber}', 'Only on a 7 or {a:soldier}', 'Also on {robberFlees}'],
            ['road', 'Roads', 'Never break', 'Can be damaged by {earthquake}'],
          ] },
        { title: 'The deck', g: 'card:back', intro: `The deck has ${DECK.length} cards with the same odds as two dice. Each card shows a number. Players get production for that number.`,
          items: [
            { g: 'card:back', name: `${DECK.length} cards`, text: 'Same count of each number as two dice. A 7 appears 6 times, a 2 or a 12 once.' },
            { g: 'ev:politics', name: '{newYear}', text: `It sits ${below} cards from the bottom. When it comes up, shuffle all cards and draw again. That is after ${above} draws.` },
            { g: 'gi:dice', name: 'Order', text: 'The event resolves first. Then players get production.' },
          ] },
        { title: '{events}', g: 'ev:trade', intro: 'Each card lists how many are in the deck and its number.',
          items: [
            ev('robberAttacks', 'piece:robber', 'Players over the hand limit discard half. Move the {robber} and steal.'),
            ev('epidemic', 'piece:city', 'Each {city} makes only 1 resource this roll.'),
            ev('earthquake', 'road', 'Everyone damages one of their {road+s}. Repair costs 1 {wood} and 1 {brick}. No {road+s} until repaired. No {settlement} next to a damaged {road}.'),
            ev('goodNeighbors', 'ui:trade', 'Everyone gives 1 resource of their choice to the next player.'),
            ev('tournament', 'piece:robber', 'Whoever played the most {soldier+s} takes 1 resource from the {bank}.'),
            ev('tradeAdvantage', 'road', 'The {longestRoad} holder takes 1 random card from a player they choose.'),
            ev('calmSeas', 'harbor:any:3', 'Whoever has the most {harbor+s} takes 1 resource from the {bank}.'),
            ev('robberFlees', 'tile:desert', 'The {robber} goes to the {desert}. Nobody is robbed.'),
            ev('neighborlyHelp', 'ui:trade', 'The {vp} leader gives 1 resource to a player with fewer {vp}.'),
            ev('conflict', 'piece:robber', 'The {largestArmy} holder, else the player with the most {soldier+s}, steals 1 random card from a player they choose. Ties do nothing.'),
            ev('plentifulYear', 'ui:trade', 'Everyone takes 1 resource from the {bank}.'),
            ev('goodTimes', 'card:back', 'No event. Only production.'),
          ] },
        { title: '{road} repair', g: 'road', intro: 'A damaged {road} shows a flag on the board.',
          items: [
            { g: 'mod:flag', name: 'Damaged', text: 'You cannot build {road+s} while one of yours is damaged. Nobody can build {a:settlement} next to it.' },
            { g: 'road', name: 'Repair', cost: { wood: 1, brick: 1 }, text: 'Pay on your turn to fix one damaged {road}.' },
          ] },
      ];
    },
  },
  init(s, ctx, rng) { s.mod[ID] = { deck: freshDeck(rng), last: null, damaged: {} }; },

  rollDice(s, ctx) {
    const m = st(s);
    let card = m.deck.pop();
    if (card[0] === 'newYear') { ctx.log(s, null, ctx.t(`${ctx.N('newYear')}: the {eventCard+s} are reshuffled.`)); m.deck = freshDeck(); card = m.deck.pop(); }
    m.last = card[0];
    return split(card[1]);
  },
  beforeProduce(s, ctx, p) { const ev = st(s).last; if (ev && ev !== 'goodTimes' && ev !== 'robberAttacks') resolveEvent(s, ctx, p, ev); },
  yieldFor(s, ctx, hex, b) {
    if (st(s).last !== 'epidemic' || b.kind !== 'city') return null;
    const r = TERRAIN_RES[hex.terrain];
    return r ? { [r]: 1 } : hex.terrain === 'gold' ? { gold: 1 } : null;
  },
  canBuild(s, ctx, p, kind) {
    if (kind === 'road' && Object.keys(st(s).damaged).some((e) => s.roads[e] === p)) return ctx.t('Repair your damaged {road} first');
    return null;
  },
  canBuildAny(s, ctx, p) { return Object.keys(st(s).damaged).some((e) => s.roads[e] === p) && ctx.R.canAfford(s.players[p].hand, { wood: 1, brick: 1 }); },

  actions: {
    'events.resolve': (s, ctx, p, a) => {
      if (s.phase !== 'events.choose' || !s.pending.need[p]) return ctx.err('Nothing to answer');
      const q = s.pending.need[p], one = (c) => ctx.validCards(s, c) && ctx.handSize({ players: [{ hand: c }] }, 0) === 1;
      if (q.kind === 'give' || q.kind === 'help') {
        if (!one(a.cards) || !ctx.hasCards(s.players[p].hand, a.cards) || Object.keys(a.cards).some((r) => a.cards[r] && !RES.includes(r))) return ctx.err('Give exactly 1 resource you hold');
        let to = q.to;
        if (q.kind === 'help') {
          const vp = s.players.map((_, i) => ctx.publicVp(s, i));
          if (!Number.isInteger(a.player) || !(vp[a.player] < vp[p])) return ctx.err(ctx.t('Pick a player with fewer {vp}'));
          to = a.player;
        }
        ctx.transfer(s, p, to, a.cards);
        ctx.log(s, p, `${ctx.nm(s, p)} gives 1 card to ${ctx.nm(s, to)}.`);
      } else if (q.kind === 'bank') {
        if (!one(a.cards) || !ctx.hasCards(s.bank, a.cards) || Object.keys(a.cards).some((r) => a.cards[r] && !RES.includes(r))) return ctx.err(ctx.t('Take 1 resource the {bank} has'));
        const r = Object.keys(a.cards).find((k) => a.cards[k]);
        ctx.give(s, p, r, 1);
        ctx.log(s, p, `${ctx.nm(s, p)} takes 1 ${ctx.N(r)}.`);
      } else if (q.kind === 'steal') {
        if (!Number.isInteger(a.player) || a.player === p || !s.players[a.player] || !anyCards(s, a.player)) return ctx.err('Pick a player with cards');
        ctx.stealFrom(s, p, a.player);
      } else if (q.kind === 'quake') {
        if (s.roads[a.edge] !== p || st(s).damaged[a.edge]) return ctx.err(ctx.t('Pick one of your {road+s}'));
        st(s).damaged[a.edge] = true;
        syncBlocked(s);
        ctx.log(s, p, `${ctx.nm(s, p)}'s ${ctx.N('road')} is damaged.`);
      }
      finish(s, ctx, p);
      return ctx.OK;
    },
    'events.repair': (s, ctx, p, a) => {
      if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
      if (!st(s).damaged[a.edge] || s.roads[a.edge] !== p) return ctx.err(ctx.t('That {road} is not damaged'));
      const cost = { wood: 1, brick: 1 };
      if (!ctx.R.canAfford(s.players[p].hand, cost)) return ctx.err('Not enough resources');
      ctx.pay(s, p, cost);
      delete st(s).damaged[a.edge];
      syncBlocked(s);
      ctx.log(s, p, `${ctx.nm(s, p)} repairs a ${ctx.N('road')}.`);
      return ctx.OK;
    },
  },
  phases: {
    'events.choose': {
      who: (s) => Object.keys(s.pending.need).map(Number),
      fallback: (s, ctx, p) => {
        const q = s.pending.need[p];
        if (!q) return null;
        const pick = (a) => a[Math.floor(Math.random() * a.length)];
        if (q.kind === 'give') return { type: 'events.resolve', cards: { [pick(handRes(s, p))]: 1 } };
        if (q.kind === 'help') { const vp = s.players.map((_, i) => ctx.publicVp(s, i)); return { type: 'events.resolve', cards: { [pick(handRes(s, p))]: 1 }, player: vp.findIndex((x) => x < vp[p]) }; }
        if (q.kind === 'bank') { const r = RES.filter((x) => s.bank[x] > 0); return r.length ? { type: 'events.resolve', cards: { [pick(r)]: 1 } } : null; }
        if (q.kind === 'steal') return { type: 'events.resolve', player: s.players.findIndex((_, i) => i !== p && anyCards(s, i)) };
        if (q.kind === 'quake') return { type: 'events.resolve', edge: Number(Object.keys(s.roads).find((e) => s.roads[e] === p && !st(s).damaged[e])) };
        return null;
      },
    },
  },

  ui(s, ctx, p) {
    const out = { actions: [], prompt: null, off: [] };
    const dmg = Object.keys(st(s).damaged).map(Number).filter((e) => s.roads[e] === p);
    if (dmg.length && ctx.canBuildNow(s, p)) out.actions.push({ label: ctx.t('Repair {road}'), cost: { wood: 1, brick: 1 }, enabled: ctx.R.canAfford(s.players[p].hand, { wood: 1, brick: 1 }), action: { type: 'events.repair' }, picks: [{ key: 'edge', kind: 'edge', label: ctx.t('Pick the damaged {road}'), options: dmg }] });
    else if (!dmg.length) out.off.push({ label: ctx.t('Repair {road}'), cost: { wood: 1, brick: 1 }, action: { type: 'events.repair' }, hint: ctx.t('None of your {road+s} is damaged') });
    if (s.phase === 'events.choose' && s.pending.need[p]) {
      const q = s.pending.need[p], ev = ctx.N(s.pending.ev);
      const a = { type: 'events.resolve' };
      if (q.kind === 'give') out.prompt = { text: `${ev}: give 1 resource to ${ctx.nm(s, q.to)}`, actions: [{ label: 'Give', action: a, picks: [{ key: 'cards', kind: 'cards', count: 1, from: 'hand', types: RES, label: 'Card to give' }] }] };
      if (q.kind === 'bank') out.prompt = { text: `${ev}: take 1 resource`, actions: [{ label: 'Take', action: a, picks: [{ key: 'cards', kind: 'cards', count: 1, from: 'bank', types: RES, label: 'Resource' }] }] };
      if (q.kind === 'steal') out.prompt = { text: `${ev}: steal 1 random card`, actions: [{ label: 'Steal', action: a, picks: [{ key: 'player', kind: 'player', label: 'From whom?', options: s.players.map((_, i) => i).filter((i) => i !== p && anyCards(s, i)) }] }] };
      if (q.kind === 'help') {
        const vp = s.players.map((_, i) => ctx.publicVp(s, i));
        out.prompt = { text: ctx.t(`${ev}: give 1 resource to a player with fewer {vp}`), actions: [{ label: 'Give', action: a, picks: [
          { key: 'player', kind: 'player', label: 'To whom?', options: s.players.map((_, i) => i).filter((i) => vp[i] < vp[p]) },
          { key: 'cards', kind: 'cards', count: 1, from: 'hand', types: RES, label: 'Card to give' }] }] };
      }
      if (q.kind === 'quake') out.prompt = { text: ctx.t(`${ev}: pick one of your {road+s} to damage`), actions: [{ label: 'Damage', action: a, picks: [{ key: 'edge', kind: 'edge', label: ctx.t('Your {road}'), options: Object.keys(s.roads).map(Number).filter((e) => s.roads[e] === p && !st(s).damaged[e]) }] }] };
      if (out.prompt) out.prompt.late = 'random';
    }
    return out;
  },
  pieces(s) { return Object.keys(st(s).damaged).map((e) => ({ at: { e: Number(e) }, kind: 'flag', title: 'Damaged' })); },
  panels(s, ctx) {
    const m = st(s), left = m.deck.length - 1 - m.deck.findIndex((c) => c[0] === 'newYear');
    return [{ title: ctx.N('events'), rows: [
      { label: 'Last card', value: m.last ? ctx.N(m.last) : 'none', hint: m.last ? ctx.t(TEXT[m.last]) : '' },
      { label: `Until ${ctx.N('newYear')}`, value: m.deck.some((c) => c[0] === 'newYear') ? left : 0 },
    ] }];
  },
  bot(v, p, h) {
    if (!h.prompt) {
      const a = (v.ui.actions || []).find((d) => d.action.type === 'events.repair' && d.enabled);
      return a ? { type: 'events.repair', edge: a.picks[0].options[0] } : null;
    }
    return null; // generic random answers are fine for these prompts
  },
};
