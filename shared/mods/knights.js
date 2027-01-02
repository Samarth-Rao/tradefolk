// Knights expansion (Cities & Knights rules): commodities, knights, walls, city improvements with metropolises,
// the barbarian track + event die, and 54 progress cards. See docs/rules/knights.md and docs/MODULES.md.
import { RES, COMMODITIES, TERRAIN_RES, pips, handSize as handN } from '../constants.js';
import * as R from '../rules.js';
import { t } from '../names.js';

const ID = 'knights';
const TRACKS = ['science', 'trade', 'politics'];
const TRACK_COM = { science: 'paper', trade: 'cloth', politics: 'coin' };
const TRACK_LEVEL3 = { science: 'aqueduct', trade: 'tradingHouse', politics: 'fortress' };
const BARB_STEPS = 7, HAND_CAP = 4, WALL_MAX = 3, LEVEL_MAX = 3;
const VP_CARDS = new Set(['printer', 'constitution']);
const NOSWAP = [2, 6, 8, 12];
const COST = { recruit: { wool: 1, stone: 1 }, promote: { wool: 1, stone: 1 }, activate: { grain: 1 }, wall: { brick: 2 }, medicine: { grain: 1, stone: 2 } };

const CARDS = {
  science: { alchemist: 2, crane: 2, engineer: 1, inventor: 2, irrigation: 2, medicine: 2, mining: 2, printer: 1, roadBuilding: 2, smith: 2 },
  trade: { commercialHarbor: 2, masterMerchant: 2, merchantCard: 6, merchantFleet: 2, resourceMonopoly: 4, tradeMonopoly: 2 },
  politics: { bishop: 2, constitution: 1, deserter: 2, diplomat: 2, intrigue: 2, saboteur: 2, spy: 3, warlord: 2, wedding: 2 },
};
const COLOR_OF = {};
for (const c of TRACKS) for (const id of Object.keys(CARDS[c])) COLOR_OF[id] = c;
const NAME_KEY = { roadBuilding: 'pcRoadBuilding' };
const CARD_TEXT = {
  alchemist: 'Before rolling, choose the result of both dice.',
  crane: 'Buy one {city} improvement for 1 {commodity} less (use it when improving).',
  engineer: 'Build {a:wall} on one of your {city+s} for free.',
  inventor: 'Swap two number tokens (not 2, 6, 8 or 12).',
  irrigation: 'Take 2 {grain} for each {fields} next to your {settlement+s} and {city+s}.',
  medicine: 'Upgrade {a:settlement} to {a:city} for 1 {grain} and 2 {stone}.',
  mining: 'Take 2 {stone} for each {mountains} next to your {settlement+s} and {city+s}.',
  printer: '+1 {vp}. Played at once.',
  roadBuilding: 'Build 2 {road+s} for free.',
  smith: 'Promote up to 2 of your {knight+s} one level for free.',
  commercialHarbor: 'Offer 1 resource: every opponent with {a:commodity} must give you one of their choice for it.',
  masterMerchant: 'Look at a player with more {vp} and take 2 cards.',
  merchantCard: 'Place the {merchant} next to your {settlement} or {city}: trade that resource 2:1 and +1 {vp}.',
  merchantFleet: 'This turn one resource or {commodity} of your choice trades 2:1.',
  resourceMonopoly: 'Name a resource: every opponent gives you up to 2.',
  tradeMonopoly: 'Name {a:commodity}: every opponent gives you 1.',
  bishop: 'Move the {robber}; take 1 card from each opponent next to it.',
  constitution: '+1 {vp}. Played at once.',
  deserter: 'An opponent removes one of their {knight+s} (their choice); you may place one of yours of the same or a lower level, active or not like theirs.',
  diplomat: 'Remove an open {road}. If it was yours you may rebuild it for free.',
  intrigue: 'Displace an opponent {knight} next to one of your {road+s}.',
  saboteur: 'Every player with as many or more {vp} as you discards half their cards.',
  spy: 'Look at a player\'s {progressCard+s} and take one.',
  warlord: 'Activate all your {knight+s} for free.',
  wedding: 'Every opponent with more {vp} gives you 2 cards.',
};
const LEVEL_KEY = ['', 'basicKnight', 'strongKnight', 'mightyKnight'];

const st = (s) => s.mod[ID];
const cname = (ctx, id) => ctx.N(NAME_KEY[id] || id);
const sum = (a) => a.reduce((t, x) => t + x, 0);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const afford = R.canAfford;

// ------------------------------------------------------------------ geometry / piece helpers (work on state or view)
const knightsOf = (s, p) => Object.keys(s.vpieces).map(Number).filter((v) => s.vpieces[v].kind === 'knight' && s.vpieces[v].p === p);
const countLevel = (s, p, l) => knightsOf(s, p).filter((v) => s.vpieces[v].level === l).length;
const isLandV = (s, v) => s.board.vertices[v].hexes.some((h) => R.isLandHex(s.board.hexes[h]));
const emptyV = (s, v) => !s.buildings[v] && !s.vpieces[v];
const ownEdge = (s, p, e) => s.roads[e] === p || (s.ships[e] && s.ships[e].p === p);
const citiesOf = (s, p) => Object.keys(s.buildings).map(Number).filter((v) => s.buildings[v].p === p && s.buildings[v].kind === 'city');
const wallsOf = (s, p) => citiesOf(s, p).filter((v) => s.buildings[v].wall);
const metroOwner = (s, track) => { for (const v in s.buildings) if (s.buildings[v].metro === track) return { p: s.buildings[v].p, v: Number(v) }; return null; };
const strengthOf = (s, p, activeOnly = true) => sum(knightsOf(s, p).map((v) => s.vpieces[v]).filter((k) => !activeOnly || k.active).map((k) => k.level));
const canAct = (s, v) => { const k = s.vpieces[v]; return !!k && k.active && k.turnBuilt !== s.turn; };

function reach(s, p, from) {
  const seen = new Set([from]), out = new Set(), q = [from];
  while (q.length) {
    const a = q.shift();
    for (const e of s.board.vertices[a].edges) {
      if (!ownEdge(s, p, e)) continue;
      const ev = s.board.edges[e].v, w = ev[0] === a ? ev[1] : ev[0];
      if (seen.has(w)) continue;
      seen.add(w); out.add(w);
      if (!R.vertexBlocks(s, w, p)) q.push(w);
    }
  }
  return out;
}
const moveTargets = (s, p, from) => [...reach(s, p, from)].filter((w) => emptyV(s, w) && isLandV(s, w));
const displaceTargets = (s, p, from) => {
  const lv = s.vpieces[from].level;
  return [...reach(s, p, from)].filter((w) => s.vpieces[w] && s.vpieces[w].kind === 'knight' && s.vpieces[w].p !== p && s.vpieces[w].level < lv);
};
const recruitSpots = (s, p) => {
  const out = [];
  for (const v of s.board.vertices) if (emptyV(s, v.id) && isLandV(s, v.id) && v.edges.some((e) => ownEdge(s, p, e))) out.push(v.id);
  return out;
};
const canPromote = (s, p, v) => {
  const k = s.vpieces[v], m = st(s);
  if (!k || k.p !== p || k.kind !== 'knight' || k.level >= LEVEL_MAX) return false;
  if (k.level === 2 && m.imp[p].politics < 3) return false;
  return countLevel(s, p, k.level + 1) < 2;
};
const promotable = (s, p) => knightsOf(s, p).filter((v) => canPromote(s, p, v) && s.vpieces[v].promT !== s.turn);
const adjacentHexes = (s, p, terrain) => {
  const out = new Set();
  for (const v of Object.keys(s.buildings)) if (s.buildings[v].p === p) for (const h of s.board.vertices[v].hexes) if (s.board.hexes[h].terrain === terrain) out.add(h);
  return [...out];
};
// "Open": one end touches none of its owner's other roads, buildings or knights.
const openRoad = (s, e) => {
  const o = s.roads[e];
  return s.board.edges[e].v.some((v) => !(s.buildings[v] && s.buildings[v].p === o) && !(s.vpieces[v] && s.vpieces[v].p === o)
    && !s.board.vertices[v].edges.some((f) => f !== e && (s.roads[f] === o || (s.ships[f] && s.ships[f].p === o))));
};
const vpOf = (s, i) => s.players[i].vp || 0;

function impCost(s, p, track, crane) {
  const lvl = st(s).imp[p][track];
  return lvl >= 5 ? null : { [TRACK_COM[track]]: Math.max(0, lvl + 1 - (crane ? 1 : 0)) };
}
// What a purchase of the next level of `track` does to the metropolis: 'claim' | 'steal' | null
function metroEffect(s, p, track) {
  const m = st(s), nl = m.imp[p][track] + 1, h = metroOwner(s, track);
  if (nl >= 4 && !h) return 'claim';
  if (nl === 5 && h && h.p !== p && m.imp[h.p][track] < 5) return 'steal';
  return null;
}
function improveError(s, p, track, crane, at) {
  const m = st(s);
  if (!TRACKS.includes(track)) return 'Pick a track';
  if (m.imp[p][track] >= 5) return 'Already at the top';
  if (!citiesOf(s, p).length) return t('You need {a:city} first');
  if (crane && !m.prog[p].includes('crane')) return t('You have no {crane}');
  const cost = impCost(s, p, track, crane);
  if (!afford(s.players[p].hand, cost)) return t('Not enough {commodity+s}');
  if (metroEffect(s, p, track) && !citiesOf(s, p).some((v) => !s.buildings[v].metro)) return t('You need {a:city} that is not yet {a:metropolis}');
  if (metroEffect(s, p, track) && at != null && !(s.buildings[at] && s.buildings[at].p === p && s.buildings[at].kind === 'city' && !s.buildings[at].metro)) return 'Pick a city to become the metropolis';
  return null;
}

// ------------------------------------------------------------------ cards
function drawCard(s, ctx, p, color) {
  const m = st(s), d = m.decks[color];
  if (!d.length && m.discard[color].length) d.push(...ctx.shuffle(m.discard[color].splice(0)));
  if (!d.length) return null;
  const c = d.pop();
  if (VP_CARDS.has(c)) { m.vpCards[p]++; ctx.log(s, p, `${ctx.nm(s, p)} reveals ${cname(ctx, c)}: +1 ${ctx.N('vp')}.`); }
  else { m.prog[p].push(c); ctx.log(s, p, `${ctx.nm(s, p)} draws a ${ctx.N('progressCard')} (${ctx.N(color)}).`); }
  return c;
}
function spend(s, p, id) {
  const m = st(s), i = m.prog[p].indexOf(id);
  m.prog[p].splice(i, 1);
  m.discard[COLOR_OF[id]].push(id);
}
// Off your own turn you discard at once; on your own turn you have until the end of your Action phase.
function enforceCap(s, ctx, atEnd = false) {
  const need = {};
  s.players.forEach((_, i) => { if (st(s).prog[i].length > HAND_CAP && (i !== s.current || atEnd)) need[i] = true; });
  if (Object.keys(need).length) ctx.pushPhase(s, 'knights.ask', { kind: 'cap', need });
}

// ------------------------------------------------------------------ barbarians
function pillageable(s, p) { return citiesOf(s, p).filter((v) => !s.buildings[v].metro); }
function pillage(s, ctx, p, v) {
  const b = s.buildings[v];
  b.kind = 'settlement'; delete b.wall;
  ctx.log(s, p, `${ctx.nm(s, p)}'s ${ctx.N('city')} is pillaged and becomes ${ctx.t('{a:settlement}')}.`);
}
function needText(ctx, hand, cost) {
  if (afford(hand, cost)) return undefined;
  const parts = Object.entries(cost || {}).filter(([r, n]) => (hand[r] || 0) < n).map(([r, n]) => `${n - (hand[r] || 0)} ${ctx.N(r, n - (hand[r] || 0))}`);
  return 'Needs ' + parts.join(' + ');
}

function attack(s, ctx) {
  const m = st(s), n = s.players.length;
  const cities = Object.values(s.buildings).filter((b) => b.kind === 'city').length;
  const per = s.players.map((_, i) => strengthOf(s, i));
  const defense = sum(per);
  m.attacked = true;
  ctx.log(s, null, `The ${ctx.N('barbarians')} attack! Their ${ctx.N('city')} count ${cities} vs your ${ctx.N('knight')} ${defense}: ${defense >= cities ? 'safe' : 'at risk'}.`);
  if (defense >= cities) {
    const mx = Math.max(...per);
    const lead = per.map((x, i) => [x, i]).filter(([x]) => x === mx && x > 0).map(([, i]) => i);
    if (lead.length === 1) { m.defender[lead[0]]++; ctx.log(s, lead[0], `${ctx.nm(s, lead[0])} is the ${ctx.N('defender')}: +1 ${ctx.N('vp')}.`); }
    else if (lead.length > 1) {
      ctx.log(s, null, `${ctx.N('barbarians')} are beaten; tied defenders each draw a ${ctx.N('progressCard')}.`);
      ctx.pushPhase(s, 'knights.ask', { kind: 'tie', need: Object.fromEntries(lead.map((i) => [i, true])) });
    }
  } else {
    const elig = [...Array(n).keys()].filter((i) => pillageable(s, i).length);
    ctx.log(s, null, `The ${ctx.N('barbarians')} win!`);
    if (elig.length) {
      const low = Math.min(...elig.map((i) => per[i]));
      const need = {};
      for (const i of elig.filter((x) => per[x] === low)) {
        const opts = pillageable(s, i);
        if (opts.length === 1) pillage(s, ctx, i, opts[0]); else need[i] = { options: opts };
      }
      if (Object.keys(need).length) ctx.pushPhase(s, 'knights.ask', { kind: 'pillage', need });
    }
  }
  for (const v of Object.keys(s.vpieces)) if (s.vpieces[v].kind === 'knight') s.vpieces[v].active = false;
}

// A knight at v is forced out (displaced): its owner relocates it along their roads or loses it.
function displaceKnight(s, ctx, v) {
  const k = s.vpieces[v], owner = k.p;
  const opts = moveTargets(s, owner, v);
  if (!opts.length) { delete s.vpieces[v]; ctx.log(s, owner, `${ctx.nm(s, owner)}'s ${ctx.N('knight')} is driven out and lost.`); return; }
  delete s.vpieces[v];
  if (opts.length === 1) { s.vpieces[opts[0]] = { ...k }; ctx.log(s, owner, `${ctx.nm(s, owner)}'s ${ctx.N('knight')} retreats.`); return; }
  ctx.pushPhase(s, 'knights.ask', { kind: 'displaced', need: { [owner]: { from: v, knight: { ...k }, options: opts } } });
}

// ------------------------------------------------------------------ answers to opponent / forced decisions
function doneAsk(s, ctx, p) {
  delete s.pending.need[p];
  if (!Object.keys(s.pending.need).length) ctx.popPhase(s);
}
const heldTypes = (hand) => Object.keys(hand).filter((r) => hand[r] > 0);
function answer(s, ctx, p, a) {
  if (s.phase !== 'knights.ask' || !s.pending.need[p]) return ctx.err('Nothing to answer');
  const m = st(s), d = s.pending.need[p], pd = s.pending, hand = s.players[p].hand;
  switch (pd.kind) {
    case 'pillage':
      if (!d.options.includes(a.at) || !s.buildings[a.at] || s.buildings[a.at].kind !== 'city') return ctx.err(ctx.t('Pick {a:city} to lose'));
      pillage(s, ctx, p, a.at);
      break;
    case 'cap': {
      if (!m.prog[p].includes(a.card)) return ctx.err('Pick a card you hold');
      spend(s, p, a.card);
      ctx.log(s, p, `${ctx.nm(s, p)} discards a ${ctx.N('progressCard')}.`);
      if (m.prog[p].length > HAND_CAP) return ctx.OK;
      break;
    }
    case 'tie':
      if (!TRACKS.includes(a.color)) return ctx.err('Pick a color');
      drawCard(s, ctx, p, a.color);
      if (m.prog[p].length > HAND_CAP && p !== s.current) { doneAsk(s, ctx, p); enforceCap(s, ctx); return ctx.OK; }
      break;
    case 'wedding': {
      const k = Math.min(2, handN(hand));
      if (!ctx.validCards(s, a.cards) || handN(a.cards) !== k || !ctx.hasCards(hand, a.cards)) return ctx.err(`Give exactly ${k} cards`);
      ctx.transfer(s, p, d.to, a.cards);
      ctx.log(s, p, `${ctx.nm(s, p)} gives ${k} cards to ${ctx.nm(s, d.to)}.`);
      break;
    }
    case 'harbor': {
      if (!COMMODITIES.includes(a.give) || !(hand[a.give] > 0)) return ctx.err(ctx.t('Give one {commodity} you hold'));
      const ph = s.players[d.to].hand;
      if (ph[d.res] > 0) {
        ctx.transfer(s, p, d.to, { [a.give]: 1 }); ctx.transfer(s, d.to, p, { [d.res]: 1 });
        ctx.log(s, p, `${ctx.nm(s, p)} trades 1 ${ctx.N(a.give)} to ${ctx.nm(s, d.to)} for 1 ${ctx.N(d.res)}.`);
      }
      break;
    }
    case 'deserter': {
      const k = s.vpieces[a.at];
      if (!k || k.p !== p || k.kind !== 'knight') return ctx.err(ctx.t('Pick one of your {knight+s}'));
      delete s.vpieces[a.at];
      ctx.log(s, p, `${ctx.nm(s, p)} loses a ${ctx.N('knight')} to desertion.`);
      // The player may place a knight of the same or a lower level, with the same active state.
      const by = d.by, spots = recruitSpots(s, by);
      let lvl = k.level;
      while (lvl > 0 && countLevel(s, by, lvl) >= 2) lvl--;
      if (spots.length && lvl > 0) {
        s.vpieces[spots[0]] = { p: by, kind: 'knight', level: lvl, active: k.active, turnBuilt: s.turn - 1 };
        ctx.log(s, by, `${ctx.nm(s, by)} gains a ${ctx.N(LEVEL_KEY[lvl])}.`);
      }
      break;
    }
    case 'displaced': {
      if (!d.options.includes(a.at) || !emptyV(s, a.at)) return ctx.err(ctx.t('Pick an open spot for your {knight}'));
      s.vpieces[a.at] = { ...d.knight };
      break;
    }
    case 'mm': {
      const vh = s.players[d.victim].hand, k = Math.min(2, handN(vh)), take = {};
      for (const t of [a.a, a.b].slice(0, k)) { if (!s.res.includes(t)) return ctx.err('Pick a card'); take[t] = (take[t] || 0) + 1; }
      if (handN(take) !== k || !ctx.hasCards(vh, take)) return ctx.err('They do not hold those');
      ctx.transfer(s, d.victim, p, take);
      for (const r in take) ctx.noteTaken(s, p, d.victim, r, take[r], 'masterMerchant');
      ctx.log(s, p, `${ctx.nm(s, p)} takes ${k} cards from ${ctx.nm(s, d.victim)}.`);
      break;
    }
    case 'spy': {
      if (!m.prog[d.victim].includes(a.card) || VP_CARDS.has(a.card)) return ctx.err('Pick one of their cards');
      m.prog[d.victim].splice(m.prog[d.victim].indexOf(a.card), 1); m.prog[p].push(a.card);
      ctx.log(s, p, `${ctx.nm(s, p)} steals a ${ctx.N('progressCard')} from ${ctx.nm(s, d.victim)}.`);
      break;
    }
    default: return ctx.err('Unknown question');
  }
  doneAsk(s, ctx, p);
  return ctx.OK;
}

function fallbackAnswer(s, ctx, p) {
  const m = st(s), d = s.pending.need[p], hand = s.players[p].hand;
  if (!d) return null;
  const A = { type: 'knights.answer' };
  switch (s.pending.kind) {
    case 'pillage': return { ...A, at: d.options.find((v) => s.buildings[v] && s.buildings[v].kind === 'city') };
    case 'cap': return { ...A, card: m.prog[p][0] };
    case 'tie': return { ...A, color: TRACKS.find((c) => m.decks[c].length || m.discard[c].length) || 'science' };
    case 'wedding': { const c = {}, pool = RES.concat(COMMODITIES).flatMap((r) => Array(hand[r] || 0).fill(r)); for (const r of pool.slice(0, 2)) c[r] = (c[r] || 0) + 1; return { ...A, cards: c }; }
    case 'harbor': { const pool = COMMODITIES.flatMap((r) => Array(hand[r] || 0).fill(r)); return { ...A, give: pool[Math.floor(Math.random() * pool.length)] }; } // drawn at random, as the question says
    case 'deserter': return { ...A, at: knightsOf(s, p).sort((x, y) => s.vpieces[x].level - s.vpieces[y].level)[0] };
    case 'displaced': return { ...A, at: d.options.find((v) => emptyV(s, v)) };
    case 'mm': { const vh = s.players[d.victim].hand, t = RES.concat(COMMODITIES).flatMap((r) => Array(vh[r] || 0).fill(r)); return { ...A, a: t[0], b: t[1] }; }
    case 'spy': return { ...A, card: m.prog[d.victim].find((c) => !VP_CARDS.has(c)) };
  }
  return null;
}

// ------------------------------------------------------------------ play a progress card
function playCard(s, ctx, p, a) {
  const m = st(s), pl = s.players[p], id = a.card;
  if (!m.prog[p].includes(id)) return ctx.err(`You do not hold that ${ctx.N('progressCard')}`);
  if (id === 'alchemist') {
    if (s.phase !== 'roll' || s.current !== p) return ctx.err('Play it before you roll');
    const [x, y] = [a.a, a.b];
    if (![x, y].every((d) => Number.isInteger(d) && d >= 1 && d <= 6)) return ctx.err('Choose two dice values');
    m.forced = [x, y];
    spend(s, p, id);
    ctx.log(s, p, `${ctx.nm(s, p)} plays ${cname(ctx, id)}.`);
    return ctx.OK;
  }
  if (id === 'crane') return ctx.err(ctx.t('Use it when you improve {a:city}'));
  if (s.phase !== 'main' || s.current !== p) return ctx.err('Play cards on your own turn');
  const opp = (i) => Number.isInteger(i) && i !== p && s.players[i];
  const last = s.log.at(-1), log = () => ctx.logPlayed(s, p, last, `${ctx.nm(s, p)} plays ${cname(ctx, id)}.`);
  switch (id) {
    case 'engineer': {
      const b = s.buildings[a.at];
      if (!b || b.p !== p || b.kind !== 'city' || b.wall || wallsOf(s, p).length >= WALL_MAX) return ctx.err(ctx.t('Pick {a:city} without {a:wall}'));
      b.wall = true; break;
    }
    case 'inventor': {
      const [x, y] = [s.board.hexes[a.h1], s.board.hexes[a.h2]];
      if (!x || !y || x === y || !x.number || !y.number || !R.isLandHex(x) || !R.isLandHex(y) || NOSWAP.includes(x.number) || NOSWAP.includes(y.number)) return ctx.err('Pick two number tokens (not 2, 6, 8, 12)');
      [x.number, y.number] = [y.number, x.number];
      s.boardV++; break;
    }
    case 'irrigation': case 'mining': {
      const terr = id === 'irrigation' ? 'fields' : 'mountains', r = id === 'irrigation' ? 'grain' : 'stone';
      const k = adjacentHexes(s, p, terr).length;
      if (!k) return ctx.err('No matching hex next to your buildings');
      ctx.give(s, p, r, 2 * k); break;
    }
    case 'medicine': {
      if (!R.legalCities(s, p).includes(a.at)) return ctx.err(ctx.t('Pick {a:settlement}'));
      if (!afford(pl.hand, COST.medicine)) return ctx.err('Not enough resources');
      ctx.pay(s, p, COST.medicine);
      s.buildings[a.at].kind = 'city';
      ctx.built(s, p, 'city', a.at); break;
    }
    case 'roadBuilding':
      if (!R.legalRoads(s, p).length) return ctx.err('Nowhere to build');
      ctx.freeRoads(s, p, 2); break;
    case 'smith': {
      const picks = [a.a, a.b].filter((x) => x != null).map(Number);
      if (!picks.length || new Set(picks).size !== picks.length) return ctx.err(ctx.t('Pick up to 2 different {knight+s}'));
      for (const v of picks) if (!s.vpieces[v] || s.vpieces[v].p !== p || s.vpieces[v].kind !== 'knight' || s.vpieces[v].promT === s.turn) return ctx.err(ctx.t('Pick your {knight+s}'));
      // validate sequentially on a scratch copy of the levels
      const lv = {}; for (const v of picks) lv[v] = s.vpieces[v].level;
      const cnt = (l) => knightsOf(s, p).filter((v) => (lv[v] ?? s.vpieces[v].level) === l).length;
      for (const v of picks) {
        const l = lv[v];
        if (l >= LEVEL_MAX || (l === 2 && m.imp[p].politics < 3) || cnt(l + 1) >= 2) return ctx.err(ctx.t('Cannot promote that {knight}'));
        lv[v] = l + 1;
      }
      for (const v of picks) { s.vpieces[v].level = lv[v]; s.vpieces[v].promT = s.turn; }
      break;
    }
    case 'commercialHarbor': {
      if (!RES.includes(a.res) || !(pl.hand[a.res] > 0)) return ctx.err('Offer a resource you hold');
      const need = {};
      s.players.forEach((o, i) => { if (i !== p && COMMODITIES.some((c) => o.hand[c] > 0)) need[i] = { to: p, res: a.res }; });
      if (!Object.keys(need).length) return ctx.err(ctx.t('No opponent has {a:commodity}'));
      log(); spend(s, p, id);
      ctx.pushPhase(s, 'knights.ask', { kind: 'harbor', need });
      return ctx.OK;
    }
    case 'masterMerchant': {
      if (!opp(a.victim) || vpOf(s, a.victim) <= vpOf(s, p) || !handN(s.players[a.victim].hand)) return ctx.err(ctx.t('Pick a player with more {vp} and cards'));
      log(); spend(s, p, id);
      ctx.pushPhase(s, 'knights.ask', { kind: 'mm', need: { [p]: { victim: a.victim } } });
      return ctx.OK;
    }
    case 'merchantCard': {
      const h = s.board.hexes[a.hex];
      if (!h || !TERRAIN_RES[h.terrain] || !h.corners.some((v) => s.buildings[v] && s.buildings[v].p === p)) return ctx.err(ctx.t('Pick a hex next to your {settlement} or {city}'));
      m.merchant = { hex: a.hex, p }; break;
    }
    case 'merchantFleet':
      if (!s.res.includes(a.what)) return ctx.err(ctx.t('Pick a resource or {commodity}'));
      m.fleet = { p, turn: s.turn, type: a.what }; break;
    case 'resourceMonopoly': case 'tradeMonopoly': {
      const pool = id === 'resourceMonopoly' ? RES : COMMODITIES, per = id === 'resourceMonopoly' ? 2 : 1;
      if (!pool.includes(a.res)) return ctx.err('Name a valid type');
      let tot = 0;
      s.players.forEach((o, i) => { if (i === p) return; const k = Math.min(per, o.hand[a.res] || 0); o.hand[a.res] -= k; pl.hand[a.res] += k; tot += k; ctx.noteTaken(s, p, i, a.res, k, id); });
      ctx.log(s, p, `${ctx.nm(s, p)} collects ${tot} ${ctx.N(a.res, tot)}.`);
      break;
    }
    case 'bishop':
      if (!m.attacked) return ctx.err(ctx.t('The {robber} cannot move before the first {barbarians} attack'));
      log(); spend(s, p, id);
      ctx.startRobber(s, { allowSea: false, stealAll: true, reason: 'bishop' });
      return ctx.OK;
    case 'deserter': {
      if (!opp(a.victim) || !knightsOf(s, a.victim).length) return ctx.err(ctx.t('Pick a player with {a:knight}'));
      log(); spend(s, p, id);
      ctx.pushPhase(s, 'knights.ask', { kind: 'deserter', need: { [a.victim]: { by: p } } });
      return ctx.OK;
    }
    case 'diplomat': {
      const e = a.edge;
      if (s.roads[e] === undefined || !openRoad(s, e)) return ctx.err(ctx.t('Pick an open {road}'));
      const mine = s.roads[e] === p;
      delete s.roads[e];
      if (s.mod.rivers) delete s.mod.rivers.bridges[e];
      log(); spend(s, p, id);
      if (mine) ctx.freeRoads(s, p, 1);
      return ctx.OK;
    }
    case 'intrigue': {
      const k = s.vpieces[a.at];
      if (!k || k.kind !== 'knight' || k.p === p || !s.board.vertices[a.at].edges.some((e) => s.roads[e] === p)) return ctx.err(ctx.t('Pick an opponent {knight} next to your {road}'));
      log(); spend(s, p, id);
      displaceKnight(s, ctx, a.at);
      return ctx.OK;
    }
    case 'saboteur': {
      const need = {};
      s.players.forEach((o, i) => { if (i !== p && vpOf(s, i) >= vpOf(s, p) && handN(o.hand) >= 2) need[i] = Math.floor(handN(o.hand) / 2); });
      log(); spend(s, p, id);
      ctx.discardPhase(s, need);
      return ctx.OK;
    }
    case 'spy': {
      if (!opp(a.victim) || !m.prog[a.victim].some((c) => !VP_CARDS.has(c))) return ctx.err(ctx.t('Pick a player with {a:progressCard}'));
      log(); spend(s, p, id);
      ctx.pushPhase(s, 'knights.ask', { kind: 'spy', need: { [p]: { victim: a.victim } } });
      return ctx.OK;
    }
    case 'warlord':
      for (const v of knightsOf(s, p)) if (!s.vpieces[v].active) { s.vpieces[v].active = true; s.vpieces[v].turnBuilt = s.turn; }
      break;
    case 'wedding': {
      const need = {};
      s.players.forEach((o, i) => { if (i !== p && vpOf(s, i) > vpOf(s, p) && handN(o.hand) > 0) need[i] = { to: p }; });
      if (!Object.keys(need).length) return ctx.err(ctx.t('Nobody has more {vp}'));
      log(); spend(s, p, id);
      ctx.pushPhase(s, 'knights.ask', { kind: 'wedding', need });
      return ctx.OK;
    }
    default: return ctx.err('That card cannot be played');
  }
  log(); spend(s, p, id);
  return ctx.OK;
}

// ------------------------------------------------------------------ actions
const mainOnly = (s, p) => s.phase === 'main' && s.current === p;
function placeKnight(s, p, v) { s.vpieces[v] = { p, kind: 'knight', level: 1, active: false, turnBuilt: s.turn }; }

const actions = {
  'knights.recruit': (s, ctx, p, a) => {
    if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
    if (countLevel(s, p, 1) >= 2) return ctx.err(ctx.t('You have no {basicKnight} left'));
    if (!recruitSpots(s, p).includes(a.at)) return ctx.err('Pick an open spot on your roads');
    if (!afford(s.players[p].hand, COST.recruit)) return ctx.err('Not enough resources');
    ctx.pay(s, p, COST.recruit); placeKnight(s, p, a.at);
    ctx.log(s, p, `${ctx.nm(s, p)} recruits ${ctx.t('{a:basicKnight}')}.`);
    return ctx.OK;
  },
  'knights.activate': (s, ctx, p, a) => {
    if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
    const k = s.vpieces[a.at];
    if (!k || k.p !== p || k.kind !== 'knight' || k.active) return ctx.err(ctx.t('Pick an inactive {knight}'));
    if (!afford(s.players[p].hand, COST.activate)) return ctx.err('Not enough resources');
    ctx.pay(s, p, COST.activate); k.active = true; k.turnBuilt = s.turn;
    ctx.log(s, p, `${ctx.nm(s, p)} activates a ${ctx.N('knight')}.`);
    return ctx.OK;
  },
  'knights.promote': (s, ctx, p, a) => {
    if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
    if (!promotable(s, p).includes(a.at)) return ctx.err(ctx.t('That {knight} cannot be promoted'));
    if (!afford(s.players[p].hand, COST.promote)) return ctx.err('Not enough resources');
    ctx.pay(s, p, COST.promote);
    const k = s.vpieces[a.at]; k.level++; k.promT = s.turn;
    ctx.log(s, p, `${ctx.nm(s, p)} promotes a ${ctx.N('knight')} to ${ctx.N(LEVEL_KEY[k.level])}.`);
    return ctx.OK;
  },
  'knights.move': (s, ctx, p, a) => {
    if (!mainOnly(s, p)) return ctx.err('Not now');
    const k = s.vpieces[a.from];
    if (!k || k.p !== p || k.kind !== 'knight' || !canAct(s, a.from)) return ctx.err(ctx.t('That {knight} cannot act'));
    if (!moveTargets(s, p, a.from).includes(a.to)) return ctx.err('Cannot move there');
    delete s.vpieces[a.from]; s.vpieces[a.to] = { ...k, active: false };
    ctx.log(s, p, `${ctx.nm(s, p)} moves a ${ctx.N('knight')}.`);
    return ctx.OK;
  },
  'knights.displace': (s, ctx, p, a) => {
    if (!mainOnly(s, p)) return ctx.err('Not now');
    const k = s.vpieces[a.from];
    if (!k || k.p !== p || k.kind !== 'knight' || !canAct(s, a.from)) return ctx.err(ctx.t('That {knight} cannot act'));
    if (!displaceTargets(s, p, a.from).includes(a.to)) return ctx.err(ctx.t('Cannot displace that {knight}'));
    const moved = s.vpieces[a.to];
    ctx.log(s, p, `${ctx.nm(s, p)} displaces a ${ctx.N('knight')} of ${ctx.nm(s, moved.p)}.`);
    delete s.vpieces[a.from];
    s.vpieces[a.to] = { ...k, active: false };
    // the loser relocates from the contested spot (which is now occupied: compute options from there)
    const owner = moved.p, opts = moveTargets(s, owner, a.to);
    if (!opts.length) ctx.log(s, owner, `${ctx.nm(s, owner)}'s ${ctx.N('knight')} is driven out and lost.`);
    else if (opts.length === 1) s.vpieces[opts[0]] = { ...moved };
    else ctx.pushPhase(s, 'knights.ask', { kind: 'displaced', need: { [owner]: { from: a.to, knight: { ...moved }, options: opts } } });
    return ctx.OK;
  },
  'knights.chase': (s, ctx, p, a) => {
    if (!mainOnly(s, p)) return ctx.err('Not now');
    const k = s.vpieces[a.from];
    if (!st(s).attacked) return ctx.err(ctx.t('The {robber} cannot move before the first {barbarians} attack'));
    if (!k || k.p !== p || k.kind !== 'knight' || !canAct(s, a.from)) return ctx.err(ctx.t('That {knight} cannot act'));
    if (s.robber == null || !s.board.hexes[s.robber].corners.includes(a.from)) return ctx.err(ctx.t('The {knight} must be next to the {robber}'));
    k.active = false;
    ctx.log(s, p, `${ctx.nm(s, p)}'s ${ctx.N('knight')} chases the ${ctx.N('robber')}.`);
    ctx.startRobber(s, { allowSea: false, reason: 'knight' });
    return ctx.OK;
  },
  'knights.wall': (s, ctx, p, a) => {
    if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
    const b = s.buildings[a.at];
    if (!b || b.p !== p || b.kind !== 'city' || b.wall || wallsOf(s, p).length >= WALL_MAX) return ctx.err(ctx.t('Pick {a:city} without {a:wall}'));
    if (!afford(s.players[p].hand, COST.wall)) return ctx.err('Not enough resources');
    ctx.pay(s, p, COST.wall); b.wall = true;
    ctx.log(s, p, `${ctx.nm(s, p)} builds ${ctx.t('{a:wall}')}.`);
    return ctx.OK;
  },
  'knights.improve': (s, ctx, p, a) => {
    if (!ctx.canBuildNow(s, p)) return ctx.err('Not now');
    const m = st(s), track = a.track, crane = !!a.crane;
    if (crane && s.phase !== 'main') return ctx.err('Play cards on your own turn');
    const e = improveError(s, p, track, crane, null);
    if (e) return ctx.err(e);
    const eff = metroEffect(s, p, track);
    if (eff && !(s.buildings[a.at] && s.buildings[a.at].p === p && s.buildings[a.at].kind === 'city' && !s.buildings[a.at].metro)) return ctx.err(ctx.t('Pick {a:city} to become the {metropolis}'));
    ctx.pay(s, p, impCost(s, p, track, crane));
    if (crane) spend(s, p, 'crane');
    m.imp[p][track]++;
    ctx.log(s, p, `${ctx.nm(s, p)} improves ${ctx.N(track)} to level ${m.imp[p][track]}.`);
    if (eff) {
      const h = metroOwner(s, track);
      if (h) delete s.buildings[h.v].metro;
      s.buildings[a.at].metro = track;
      ctx.log(s, p, `${ctx.nm(s, p)} ${eff === 'steal' ? 'takes over' : 'founds'} the ${ctx.N('metropolis')} of ${ctx.N(track)}.`);
    }
    return ctx.OK;
  },
  'knights.play': (s, ctx, p, a) => playCard(s, ctx, p, a),
  'knights.answer': answer,
};

// ------------------------------------------------------------------ UI
function legalMoveSets(s, p) {
  const acting = knightsOf(s, p).filter((v) => canAct(s, v));
  return {
    move: acting.filter((v) => moveTargets(s, p, v).length),
    displace: acting.filter((v) => displaceTargets(s, p, v).length),
    chase: st(s).attacked && s.robber != null ? acting.filter((v) => s.board.hexes[s.robber].corners.includes(v)) : [],
  };
}
const choice = (arr, label) => arr.map((x) => ({ value: x, label: label(x) }));
const otherPlayers = (s, p, f = () => true) => s.players.map((_, i) => i).filter((i) => i !== p && f(i));

const each = (list, f) => Object.fromEntries(list.map((x) => [x, f(x)]));
/** The knights the smith can promote after first: each level holds two, and the first one just moved up. */
function secondSmith(s, p, list, first) {
  const after = (v) => s.vpieces[v].level + (v === first ? 1 : 0);
  return list.filter((v) => v !== first && knightsOf(s, p).filter((u) => after(u) === s.vpieces[v].level + 1).length < 2);
}
function cardPicks(s, ctx, p, id) {
  const m = st(s), hand = s.players[p].hand;
  const pl = (opts, label) => ({ key: 'victim', kind: 'player', label, options: opts });
  switch (id) {
    case 'alchemist': return [0, 1].map((i) => ({ key: i ? 'b' : 'a', kind: 'choice', label: i ? 'Second die' : 'First die', options: choice([1, 2, 3, 4, 5, 6], String) }));
    case 'engineer': { const o = citiesOf(s, p).filter((v) => !s.buildings[v].wall); return wallsOf(s, p).length < WALL_MAX && o.length ? [{ key: 'at', kind: 'vertex', label: ctx.t('Your {city}'), options: o }] : null; }
    case 'inventor': { const o = s.board.hexes.filter((h) => R.isLandHex(h) && h.number && !NOSWAP.includes(h.number)).map((h) => h.id); return o.length >= 2 ? [1, 2].map((i) => ({ key: 'h' + i, kind: 'hex', label: 'Number token ' + i, options: o, ...(i > 1 ? { not: ['h1'] } : {}) })) : null; }
    case 'irrigation': return adjacentHexes(s, p, 'fields').length ? [] : null;
    case 'mining': return adjacentHexes(s, p, 'mountains').length ? [] : null;
    case 'medicine': { const o = R.legalCities(s, p); return o.length && afford(hand, COST.medicine) ? [{ key: 'at', kind: 'vertex', label: ctx.t('Your {settlement}'), options: o }] : null; }
    case 'roadBuilding': return R.legalRoads(s, p).length ? [] : null;
    case 'smith': {
      const o = promotable(s, p);
      if (!o.length) return null;
      return o.length > 1 ? [{ key: 'a', kind: 'vertex', label: ctx.t('First {knight}'), options: o }, { key: 'b', kind: 'vertex', label: ctx.t('Second {knight}'), options: o, by: { key: 'a', of: each(o, (v) => secondSmith(s, p, o, v)) }, optional: true }] : [{ key: 'a', kind: 'vertex', label: ctx.t('{knight}'), options: o }];
    }
    case 'commercialHarbor': { const o = RES.filter((r) => hand[r] > 0); return o.length && otherPlayers(s, p, (i) => COMMODITIES.some((c) => s.players[i].hand[c] > 0)).length ? [{ key: 'res', kind: 'choice', label: 'Offer', options: choice(o, (r) => ctx.N(r)) }] : null; }
    case 'masterMerchant': { const o = otherPlayers(s, p, (i) => vpOf(s, i) > vpOf(s, p) && handN(s.players[i].hand) > 0); return o.length ? [pl(o, 'From whom?')] : null; }
    case 'merchantCard': { const o = s.board.hexes.filter((h) => TERRAIN_RES[h.terrain] && h.corners.some((v) => s.buildings[v] && s.buildings[v].p === p)).map((h) => h.id); return o.length ? [{ key: 'hex', kind: 'hex', label: ctx.t('Place the {merchant}'), options: o }] : null; }
    case 'merchantFleet': return [{ key: 'what', kind: 'choice', label: 'Trade 2:1', options: choice(s.res, (r) => ctx.N(r)) }];
    case 'resourceMonopoly': return [{ key: 'res', kind: 'choice', label: 'Name a resource', options: choice(RES, (r) => ctx.N(r)) }];
    case 'tradeMonopoly': return [{ key: 'res', kind: 'choice', label: ctx.t('Name {a:commodity}'), options: choice(COMMODITIES, (r) => ctx.N(r)) }];
    case 'bishop': return m.attacked ? [] : null;
    case 'deserter': { const o = otherPlayers(s, p, (i) => knightsOf(s, i).length); return o.length ? [pl(o, ctx.t('Whose {knight}?'))] : null; }
    case 'diplomat': { const o = Object.keys(s.roads).map(Number).filter((e) => openRoad(s, e)); return o.length ? [{ key: 'edge', kind: 'edge', label: ctx.t('Open {road}'), options: o }] : null; }
    case 'intrigue': { const o = Object.keys(s.vpieces).map(Number).filter((v) => s.vpieces[v].p !== p && s.board.vertices[v].edges.some((e) => s.roads[e] === p)); return o.length ? [{ key: 'at', kind: 'vertex', label: ctx.t('Opponent {knight}'), options: o }] : null; }
    case 'saboteur': case 'warlord': return [];
    case 'spy': { const o = otherPlayers(s, p, (i) => m.prog[i].some((c) => !VP_CARDS.has(c))); return o.length ? [pl(o, 'Whose cards?')] : null; }
    case 'wedding': return otherPlayers(s, p, (i) => vpOf(s, i) > vpOf(s, p) && handN(s.players[i].hand) > 0).length ? [] : null;
  }
  return null;
}

function promptFor(s, ctx, p) {
  const d = s.pending.need[p], m = st(s), A = { type: 'knights.answer' };
  const one = (text, picks, label = 'Choose') => ({ text, actions: [{ label, action: A, picks }] });
  switch (s.pending.kind) {
    case 'pillage': return one(ctx.t('The {barbarians} win! Choose {a:city} to lose.'), [{ key: 'at', kind: 'vertex', label: ctx.t('Lose which {city}?'), options: d.options }]);
    case 'cap': return one(ctx.t(`Too many {progressCard+s}: discard one (max ${HAND_CAP}).`), [{ key: 'card', kind: 'choice', label: 'Discard', options: choice([...new Set(m.prog[p])], (c) => cname(ctx, c)) }], 'Discard');
    case 'tie': return one(ctx.t('Tied {defender}: draw {a:progressCard}.'), [{ key: 'color', kind: 'choice', label: 'Which deck?', options: choice(TRACKS, (c) => ctx.N(c)) }], 'Draw');
    case 'wedding': return one(`${ctx.nm(s, d.to)} gets married: give ${Math.min(2, handN(s.players[p].hand))} cards.`, [{ key: 'cards', kind: 'cards', count: Math.min(2, handN(s.players[p].hand)), from: 'hand', types: s.res, label: 'Cards to give' }], 'Give');
    case 'harbor': return one(`${ctx.nm(s, d.to)} plays ${ctx.N('commercialHarbor')}. You must give 1 ${ctx.N('commodity')} and get 1 ${ctx.N(d.res)}.${s.config.timer === 'off' ? '' : ' If your time runs out, one is drawn at random.'}`, [{ key: 'give', kind: 'choice', label: 'Give', options: choice(COMMODITIES.filter((c) => s.players[p].hand[c] > 0), (c) => ctx.N(c)) }], 'Give');
    case 'deserter': return one(ctx.t('A deserter! Remove one of your {knight+s}.'), [{ key: 'at', kind: 'vertex', label: ctx.t('Your {knight}'), options: knightsOf(s, p) }], 'Remove');
    case 'displaced': return one(ctx.t('Your {knight} was displaced: move it to a free spot.'), [{ key: 'at', kind: 'vertex', label: 'New spot', options: d.options.filter((v) => emptyV(s, v)) }], 'Move');
    case 'mm': {
      const vh = s.players[d.victim].hand, k = Math.min(2, handN(vh)), o = choice(heldTypes(vh), (r) => `${ctx.N(r)} (${vh[r]})`);
      return one(`${ctx.nm(s, d.victim)}'s hand: take ${k} cards.`, [{ key: 'a', kind: 'choice', label: 'First card', options: o }, ...(k > 1 ? [{ key: 'b', kind: 'choice', label: 'Second card', options: o, by: { key: 'a', of: each(heldTypes(vh), (r) => o.filter((x) => x.value !== r || vh[r] > 1)) } }] : [])], 'Take');
    }
    case 'spy': return one(`${ctx.nm(s, d.victim)}'s ${ctx.N('progressCard', 2)}: take one.`, [{ key: 'card', kind: 'choice', label: 'Take', options: choice([...new Set(m.prog[d.victim].filter((c) => !VP_CARDS.has(c)))], (c) => cname(ctx, c)) }], 'Take');
  }
  return null;
}

/** What level n of a track brings, in a line or two. */
const LEVEL3 = { science: 'When a roll other than 7 gives you nothing, take 1 resource of your choice.', trade: 'Trade any {commodity} 2:1 with the {bank}.', politics: 'Lets you promote {strongKnight+s} to {mightyKnight+s}.' };
const levelText = (ctx, tr, n) => [...(n === 3 ? [ctx.t(LEVEL3[tr])] : n === 4 ? [ctx.t('The first to get here builds the {metropolis}: +2 {vp}.')] : n === 5 ? [ctx.t('Takes the {metropolis} from a player at level 4. Yours is then safe.')] : []),
  ctx.t(`Draws {a:progressCard} when the event die shows this color and the red die ${Math.min(6, n + 1)} or less.`)];

function ui(s, ctx, p) {
  const out = { actions: [], prompt: null };
  if (s.phase === 'knights.ask' && s.pending.need[p]) { out.prompt = promptFor(s, ctx, p); return out; }
  const m = st(s), hand = s.players[p].hand, act = out.actions;
  const build = ctx.canBuildNow(s, p), mine = mainOnly(s, p);
  if (s.phase === 'roll' && s.current === p && m.prog[p].includes('alchemist')) {
    act.push({ label: cname(ctx, 'alchemist'), group: 'cards', hint: ctx.t(CARD_TEXT.alchemist), action: { type: 'knights.play', card: 'alchemist' }, picks: cardPicks(s, ctx, p, 'alchemist') });
  }
  if (build) {
    const spots = recruitSpots(s, p);
    if (countLevel(s, p, 1) < 2 && spots.length) act.push({ label: ctx.t('Recruit {basicKnight}'), text: ctx.t('Strength 1. Starts inactive.'), cost: COST.recruit, enabled: afford(hand, COST.recruit), hint: needText(ctx, hand, COST.recruit), group: 'knights', action: { type: 'knights.recruit' }, picks: [{ key: 'at', kind: 'vertex', label: 'Where?', options: spots }] });
    const idle = knightsOf(s, p).filter((v) => !s.vpieces[v].active);
    if (idle.length) act.push({ label: ctx.t('Activate {knight}'), text: ctx.t('Now it counts against the {barbarians}. It can act from your next turn.'), cost: COST.activate, enabled: afford(hand, COST.activate), hint: needText(ctx, hand, COST.activate), group: 'knights', action: { type: 'knights.activate' }, picks: [{ key: 'at', kind: 'vertex', label: ctx.t('Which {knight}?'), options: idle }] });
    const pr = promotable(s, p);
    if (pr.length) act.push({ label: ctx.t('Promote {knight}'), text: ctx.t('One level stronger, up to 3. Level 3 needs the {fortress}.'), cost: COST.promote, enabled: afford(hand, COST.promote), hint: needText(ctx, hand, COST.promote), group: 'knights', action: { type: 'knights.promote' }, picks: [{ key: 'at', kind: 'vertex', label: ctx.t('Which {knight}?'), options: pr }] });
    const cw = citiesOf(s, p).filter((v) => !s.buildings[v].wall);
    if (cw.length && wallsOf(s, p).length < WALL_MAX) act.push({ label: ctx.t('Build {wall}'), cost: COST.wall, enabled: afford(hand, COST.wall), hint: needText(ctx, hand, COST.wall), group: 'build', action: { type: 'knights.wall' }, picks: [{ key: 'at', kind: 'vertex', label: ctx.t('Which {city}?'), options: cw }] });
    if (citiesOf(s, p).length) for (const tr of TRACKS) {
      if (m.imp[p][tr] >= 5) continue;
      for (const crane of m.prog[p].includes('crane') && s.phase !== 'window' ? [false, true] : [false]) {
        const cost = impCost(s, p, tr, crane), eff = metroEffect(s, p, tr), free = citiesOf(s, p).filter((v) => !s.buildings[v].metro);
        if (eff && !free.length) continue;   // this level needs a city for the metropolis and none is free
        const picks = eff ? [{ key: 'at', kind: 'vertex', label: ctx.t('Which {city} becomes the {metropolis}?'), options: free }] : undefined;
        act.push({ label: ctx.t(`Improve {${tr}}`) + ` (${m.imp[p][tr]} to ${m.imp[p][tr] + 1})` + (crane ? ' + ' + cname(ctx, 'crane') : ''), text: levelText(ctx, tr, m.imp[p][tr] + 1), cost, enabled: afford(hand, cost), group: 'improve', hint: !afford(hand, cost) ? needText(ctx, hand, cost) : m.imp[p][tr] + 1 === 3 ? ctx.N(TRACK_LEVEL3[tr]) : undefined, action: { type: 'knights.improve', track: tr, crane }, picks });
      }
    }
  }
  if (mine) {
    const ms = legalMoveSets(s, p);
    const tos = (f) => [...new Set(ms[f].flatMap((v) => (f === 'move' ? moveTargets(s, p, v) : displaceTargets(s, p, v))))];
    if (ms.move.length) act.push({ label: ctx.t('Move {knight}'), text: ctx.t('To an empty corner along your {road+s}. It is inactive afterward.'), group: 'knights', action: { type: 'knights.move' }, picks: [{ key: 'from', kind: 'vertex', label: ctx.t('Which {knight}?'), options: ms.move }, { key: 'to', kind: 'vertex', label: 'To', options: tos('move'), by: { key: 'from', of: each(ms.move, (v) => moveTargets(s, p, v)) } }] });
    if (ms.displace.length) act.push({ label: ctx.t('Displace {knight}'), text: ctx.t('Pushes out a weaker {knight} of another player. Yours is inactive afterward.'), group: 'knights', action: { type: 'knights.displace' }, picks: [{ key: 'from', kind: 'vertex', label: ctx.t('Which {knight}?'), options: ms.displace }, { key: 'to', kind: 'vertex', label: 'Target', options: tos('displace'), by: { key: 'from', of: each(ms.displace, (v) => displaceTargets(s, p, v)) } }] });
    if (ms.chase.length) act.push({ label: ctx.t('Chase the {robber}'), text: ctx.t('Moves the {robber} and steals a card. Your {knight} is inactive afterward.'), group: 'knights', action: { type: 'knights.chase' }, picks: [{ key: 'from', kind: 'vertex', label: ctx.t('Which {knight}?'), options: ms.chase }] });
    for (const id of [...new Set(m.prog[p])]) {
      if (id === 'crane' || id === 'alchemist') continue;
      const picks = cardPicks(s, ctx, p, id);
      if (!picks) continue;
      act.push({ label: cname(ctx, id), group: 'cards', hint: ctx.t(CARD_TEXT[id]), action: { type: 'knights.play', card: id }, picks: picks.length ? picks : undefined });
    }
  }
  return out;
}

const progSummary = (s, ctx, p) => {
  const c = {};
  for (const id of st(s).prog[p]) c[id] = (c[id] || 0) + 1;
  return Object.keys(c).map((id) => ({ deck: COLOR_OF[id], name: cname(ctx, id), text: ctx.t(CARD_TEXT[id]), count: c[id] }));
};


// ------------------------------------------------------------------ rulebook pages (docs/MODULES.md)
const PATHS = 'Three paths with 5 levels each. Buy the levels in order, with the cards shown. You need at least one {city}. You draw {a:progressCard} of a path when the event die shows its color and the red die one of the numbers at your level.';
const DECK_FOR = { science: 'Cards for building and harvests.', trade: 'Cards for trading and taking from others.', politics: 'Cards for {knight+s} and hindering others.' };
const TRACK_COLOR = { science: '#4f9a4a', trade: '#d9a82b', politics: '#3f6fb5' };
const TRACK_G = { science: 'ui:science', trade: 'ui:tradeTrack', politics: 'ui:politics' };
function helpPages(ctx) {
  const n = ctx.n, col = n <= 4 ? 0 : n <= 6 ? 1 : 2;
  const deckSize = (c) => sum(Object.values(CARDS[c]));
  return [
    { title: 'What changes', g: 'ui:info', changes: [
      ['ui:crown', '{vp} to win', '10', '13'],
      ['piece:city', 'Second setup piece', '{settlement}', '{city}'],
      ['card:action', 'Cards you can get', '{devCard+s}, bought', '{progressCard+s}, drawn by the event die'],
      ['gi:swords', '{largestArmy}', '2 {vp}', 'Gone. {defender} points instead'],
      ['piece:robber', '{robber} on a 7', 'Moves', `Stays on the {desert} until the first {barbarians} attack`],
      ['card:back', 'Discard on a 7', 'Over 7 cards', 'Over 7, plus 2 per {wall}'],
      ['die:red:4', 'Dice', '2 dice', '2 dice + the event die'],
      ['piece:city', '{city} on {forest}, {pasture}, {mountains}', '2 resources', '1 resource + 1 {commodity}'],
    ], note: 'Everything else in the base game stays the same, including {longestRoad}, trading and building costs.' },
    { title: 'Points', under: true, g: 'ui:crown', intro: 'First to 13 {vp} wins, counted on your own turn.', items: [
      { g: 'piece:settlement', name: '{settlement}', tag: '1 {vp}', text: 'Same as the base game.' },
      { g: 'piece:city', name: '{city}', tag: '2 {vp}', text: 'Same as the base game.' },
      { g: 'mod:metropolis', name: '{metropolis}', tag: '+2 {vp}', text: 'Sits on one of your {city+s}, so that {city} is worth 4 in total.' },
      { g: 'ui:longestRoad', name: '{longestRoad}', tag: '2 {vp}', text: 'Same as the base game.' },
      { g: 'ui:shield', name: '{defender}', tag: '1 {vp} each', text: 'Given to the player with the most active {knight} strength when the {barbarians} are beaten. Kept for good.' },
      { g: 'mod:merchant', name: '{merchant}', tag: '1 {vp}', text: 'Whoever has the {merchant} on the board holds this point. It moves when someone else plays {a:merchantCard}.' },
      { g: 'card:science', name: '{printer}', tag: '1 {vp}', text: 'Played face up the moment you draw it. Kept for good.' },
      { g: 'card:politics', name: '{constitution}', tag: '1 {vp}', text: 'Played face up the moment you draw it. Kept for good.' },
    ] },
    { title: '{commodity+s}', g: 'res:paper', intro: '{A:city} next to these tiles gives 1 resource and 1 {commodity} instead of 2 resources.', items: [
      { g: ['tile:forest', 'res:wood', 'res:paper'], color: TRACK_COLOR.science, name: '{paper}', text: '{forest}: 1 {wood} + 1 {paper}. Buys {science} improvements.' },
      { g: ['tile:pasture', 'res:wool', 'res:cloth'], color: TRACK_COLOR.trade, name: '{cloth}', text: '{pasture}: 1 {wool} + 1 {cloth}. Buys {trade} improvements.' },
      { g: ['tile:mountains', 'res:stone', 'res:coin'], color: TRACK_COLOR.politics, name: '{coin}', text: '{mountains}: 1 {stone} + 1 {coin}. Buys {politics} improvements.' },
      { g: ['tile:fields', 'tile:hills'], name: '{fields} and {hills}', text: '{A:city} still gives 2 {grain} or 2 {brick}.' },
      { g: 'card:back', name: 'In your hand', text: '{commodity+s} count toward the discard limit, can be stolen, and trade like resources: 4:1 with the {bank}, 3:1 at a 3:1 {harbor}. A 2:1 {harbor} only takes its own resource.' },
    ] },
    { title: '{barbarians}', g: 'ui:barbarian', items: [
      { g: 'ui:barbarian', name: 'Attack', text: `When the {ship} reaches step ${BARB_STEPS} it attacks, then goes back to the start.` },
      { g: 'piece:city', name: 'Their strength', text: 'The number of {city+s} on the board, every player counted, {metropolis+s} included.' },
      { g: 'mod:knight:2', name: 'Your strength', text: 'The levels of all active {knight+s} on the board added up, every player counted.' },
      { g: 'ui:shield', name: 'If the players win', text: 'The player with the most active {knight} strength becomes {defender}: +1 {vp}. If several tie, each draws {a:progressCard} of their choice instead.' },
      { g: ['piece:city', 'piece:settlement'], name: 'If the {barbarians} win', text: 'The player(s) with the least active {knight} strength lose one {city}: it becomes {a:settlement}, and its {wall} is lost. Players with no {city}, or only {metropolis+s}, are skipped.' },
      { g: 'mod:knight:1', name: 'After every attack', text: 'Every {knight} becomes inactive.' },
      { g: 'piece:robber', name: 'First attack', text: 'From now on the {robber} moves on a 7 as normal.' },
    ] },
    { title: 'Event die', under: true, g: 'ev:science', intro: 'Rolled with the two dice every turn, before anyone collects.', items: [
      { g: 'ev:ship', name: '{barbarians} {ship}', tag: '3 faces', text: `The {ship} moves 1 step. When it reaches step ${BARB_STEPS} the {barbarians} attack.` },
      { g: ['ev:science', 'ev:trade', 'ev:politics'], name: '{city} gate', tag: '3 faces', text: 'One face per color. Every player with improvements in that color may draw {a:progressCard} of that color.' },
      { g: ['die:red:2', 'ev:science'], name: 'Who draws', text: 'You draw if the red die is at most your level in that color plus 1. Level 1 draws on red 1-2, level 2 on 1-3, up to level 5 on any red die.' },
    ] },
    { title: '{knight+s}', g: 'mod:knight:1', intro: 'Each player has 2 of each level. {A:knight} sits on an empty corner joined to your {road}.', items: [
      { g: 'mod:knight:1', name: 'Recruit {a:basicKnight}', cost: COST.recruit, tag: 'strength 1', text: 'Placed inactive on an empty corner your {road} touches. The spacing rule does not apply.' },
      { g: 'mod:knight:2', name: 'Promote to {strongKnight}', cost: COST.promote, tag: 'strength 2', text: 'Once per {knight} per turn. Keeps its active or inactive state.' },
      { g: 'mod:knight:3', name: 'Promote to {mightyKnight}', cost: COST.promote, tag: 'strength 3', text: 'Only with {politics} level 3 ({fortress}).' },
      { g: 'mod:knight:1', name: 'Activate', cost: COST.activate, text: 'Turns the {knight} on. Only active {knight+s} count against the {barbarians} and can act. One activated this turn acts next turn at the earliest.' },
      { g: 'road', name: 'Blocking', text: '{A:knight} blocks other players\' {road+s} the same way {a:settlement} does, and can break their {longestRoad}.' },
      { g: 'gi:tools', name: 'When', text: 'Recruit, promote and activate during your Action phase.' },
    ] },
    { title: '{knight} actions', under: true, g: 'mod:knight:2', intro: 'On your own turn, each active {knight} may do one of these. It becomes inactive afterward.', items: [
      { g: 'mod:knight:1', name: 'Move', text: 'Along your {road+s} to any empty corner they reach.' },
      { g: ['mod:knight:2', 'mod:knight:1'], name: 'Displace', text: 'Move onto a corner your {road+s} reach that holds a weaker {knight} of another player. That {knight} moves along its owner\'s {road+s} to an empty corner, or is removed if there is none.' },
      { g: ['mod:knight:1', 'piece:robber'], name: 'Chase the {robber}', text: '{A:knight} next to the {robber} tile moves the {robber} and steals as on a 7. Not before the first {barbarians} attack.' },
    ] },
    { title: '{wall+s}', under: true, g: 'mod:wall', items: [
      { g: 'mod:wall', name: '{wall}', cost: COST.wall, tag: `max ${WALL_MAX}`, text: [`On one of your {city+s}, one per {city}, at most ${WALL_MAX}.`, 'Each raises your discard limit by 2: with 3 you only discard when holding more than 13.', 'Lost if its {city} is pillaged by the {barbarians}.'] },
    ] },
    { title: 'Improvements', g: 'ui:improve', intro: PATHS,
      columns: TRACKS.map((tr) => ({ name: `{${tr}}`, g: TRACK_G[tr], color: TRACK_COLOR[tr], text: DECK_FOR[tr],
        rows: [1, 2, 3, 4, 5].map((l) => ({ n: l, cost: { [TRACK_COM[tr]]: l }, draws: Math.min(6, l + 1), ...(l === 3 ? { name: `{${TRACK_LEVEL3[tr]}}`, text: LEVEL3[tr] } : l === 4 ? { name: '{metropolis}', text: 'The first to get here builds the {metropolis}: +2 {vp}.' } : l === 5 ? { name: 'Safe {metropolis}', text: 'Takes the {metropolis} from a player at level 4. Yours is then safe.' } : {}) })) })), items: [
      { g: 'card:science', color: TRACK_COLOR.science, name: '{crane}', text: '{A:science} card that makes one improvement cost 1 {commodity} less.' },
    ] },
    { title: '{metropolis}', under: true, g: 'mod:metropolis', items: [
      { g: 'mod:metropolis', name: 'Founding', text: 'The first player to reach level 4 in a track places that track\'s {metropolis} on one of their {city+s}. One {metropolis} per track, so 3 in total.' },
      { g: 'mod:metropolis', name: 'Taking one', text: 'Reaching level 5 takes the {metropolis} from a player who is only at level 4. At level 5 yours is safe.' },
      { g: 'piece:city', name: 'Rules', text: 'Worth +2 {vp}. Cannot be pillaged by the {barbarians}. Each {city} holds at most one. Levels 4 and 5 need {a:city} without one.' },
    ] },
    { title: '{progressCard+s}', g: 'card:trade', intro: `${deckSize('science') + deckSize('trade') + deckSize('politics')} cards in 3 decks. You cannot buy them.`, items: [
      { g: ['card:science', 'card:trade', 'card:politics'], name: 'Drawing', text: 'Only through the event die or a tied {defender}.' },
      { g: 'card:back', name: `Hand limit: ${HAND_CAP}`, text: `Hold at most ${HAND_CAP}. If you go over, discard down at once. {printer} and {constitution} are played at once and never count.` },
      { g: 'card:action', name: 'Playing', text: 'Any number per turn, on your own turn after the roll. {alchemist} is the only one played before the roll. Cards are not traded.' },
    ] },
    { title: 'The three decks', g: 'card:science', under: true, brief: false, columns: TRACKS.map((c) => ({ name: `{${c}}`, g: TRACK_G[c], color: TRACK_COLOR[c], text: DECK_FOR[c],
      rows: Object.entries(CARDS[c]).map(([id, k]) => ({ name: `{${NAME_KEY[id] || id}}`, tag: `${k} in deck`, text: CARD_TEXT[id] })) })) },
    { title: 'More players', g: 'ui:robot', table: { byCount: true, title: 'Supply', rows: [
      ...COMMODITIES.map((c) => ({ g: `res:${c}`, label: `{${c}} in the {bank}`, v: ['12', '18', '24'] })),
      { g: 'card:trade', label: '{progressCard+s}', v: ['54', '54', '54'] },
      { g: 'gi:tools', label: 'Turn', v: ['One player', 'Paired', 'Paired'] },
    ] }, note: 'Board, resource {bank}, {harbor+s} and paired turns work as in the 5-8 players tab. {barbarians} strength and the 13 {vp} target stay the same.' },
  ];
}

// ------------------------------------------------------------------ module
export default {
  id: ID,
  info: {
    group: 'expansion',
    text: '{knight+s}, {wall+s}, {commodity+s}, {city} improvements, {progressCard+s} and the {barbarians}. First to 13 {vp} wins.',
    vp: 3,
    excludes: ['events', 'raids', 'wagons', 'explorers'],
    help: (ctx) => helpPages(ctx),
    points: () => [
      { g: 'mod:metropolis', label: '{metropolis}', vp: '+2' },
      { g: 'ui:shield', label: '{defender}', vp: '+1 each' },
      { g: 'mod:merchant', label: '{merchant}', vp: '+1' },
      { g: 'card:science', label: '{printer}', vp: '+1' },
      { g: 'card:politics', label: '{constitution}', vp: '+1' },
    ],
  },
  resTypes: COMMODITIES,
  bankStock: (sc, n) => (n <= 4 ? 12 : n <= 6 ? 18 : 24),

  init(s, ctx, rng) {
    const decks = {}, discard = {};
    for (const c of TRACKS) {
      decks[c] = ctx.shuffle(Object.entries(CARDS[c]).flatMap(([id, k]) => Array(k).fill(id)), rng);
      discard[c] = [];
    }
    const n = s.players.length, zero = () => Array(n).fill(0);
    s.mod[ID] = {
      barb: 0, attacked: false, event: null, forced: null, decks, discard,
      imp: s.players.map(() => ({ science: 0, trade: 0, politics: 0 })),
      prog: s.players.map(() => []), vpCards: zero(), defender: zero(), merchant: null, fleet: null,
    };
  },

  setupKind: (s, ctx, round) => (round === 2 ? 'city' : null),
  devCards: () => false,
  robberLocked: (s) => !st(s).attacked,
  onSeven(s, ctx) { if (!st(s).attacked) ctx.log(s, null, ctx.t('Rolled 7: the {robber} stays put until the first attack.')); return false; },
  handLimit: (s, ctx, p) => 2 * wallsOf(s, p).length,
  vpDetail(s, ctx, p) {
    const m = st(s), k = Object.values(s.buildings).filter((b) => b.p === p && b.metro).length;
    return [['metropolis', k, 2 * k], ['defender', m.defender[p], m.defender[p]], ['progressCard', m.vpCards[p], m.vpCards[p]], ['merchant', 1, m.merchant && m.merchant.p === p ? 1 : 0]];
  },
  vp(s, ctx, p) {
    const m = st(s);
    return 2 * Object.values(s.buildings).filter((b) => b.p === p && b.metro).length + m.defender[p] + m.vpCards[p] + (m.merchant && m.merchant.p === p ? 1 : 0);
  },
  rollDice(s) { const m = st(s), f = m.forced; m.forced = null; return f; },

  yieldFor(s, ctx, hex, b) {
    if (b.kind !== 'city') return null;
    switch (hex.terrain) {
      case 'forest': return { wood: 1, paper: 1 };
      case 'pasture': return { wool: 1, cloth: 1 };
      case 'mountains': return { stone: 1, coin: 1 };
    }
    return null;
  },

  beforeProduce(s, ctx, p, dice) {
    const m = st(s), face = ctx.d6();
    if (face <= 3) {
      m.event = 'ship'; m.barb++;
      ctx.log(s, null, `${ctx.N('barbarians')} ${ctx.N('ship')} ${m.barb}/${BARB_STEPS}: lands at ${BARB_STEPS}.`);
      if (m.barb >= BARB_STEPS) { m.barb = 0; attack(s, ctx); }
    } else {
      const color = TRACKS[face - 4];
      m.event = color;
      ctx.log(s, null, `Event die shows ${ctx.N(color)}: cards for levels ${dice[0] - 1}+ in ${ctx.N(color)}.`);
      const n = s.players.length;
      for (let k = 0; k < n; k++) {
        const i = (s.current + k) % n, lvl = m.imp[i][color];
        if (lvl >= 1 && dice[0] <= lvl + 1) drawCard(s, ctx, i, color);
      }
    }
    enforceCap(s, ctx);
  },
  // Aqueduct (Science level 3): nothing received on a non-7 roll -> take 1 resource of choice.
  afterProduce(s, ctx, sum, got, gold) {
    if (sum === 7) return;
    const need = {};
    s.players.forEach((_, i) => { if (st(s).imp[i].science >= 3 && !gold[i] && !Object.values(got[i] || {}).some((x) => x > 0)) need[i] = 1; });
    if (Object.keys(need).length) { ctx.log(s, null, `${ctx.N('aqueduct')} helps.`); ctx.goldPhase(s, need); }
  },

  bankRates(s, ctx, p, rates) {
    const m = st(s);
    if (m.imp[p].trade >= 3) for (const c of COMMODITIES) rates[c] = Math.min(rates[c], 2);
    if (m.merchant && m.merchant.p === p) { const r = TERRAIN_RES[s.board.hexes[m.merchant.hex].terrain]; if (r) rates[r] = Math.min(rates[r], 2); }
    if (m.fleet && m.fleet.p === p && m.fleet.turn === s.turn) rates[m.fleet.type] = Math.min(rates[m.fleet.type], 2);
  },
  beforeEndTurn(s, ctx, p) {
    if (st(s).prog[p].length <= HAND_CAP) return false;
    enforceCap(s, ctx, true);
    return true;
  },
  canBuildAny(s, ctx, p) {
    const h = s.players[p].hand, m = st(s);
    if (afford(h, COST.recruit) && countLevel(s, p, 1) < 2 && recruitSpots(s, p).length) return true;
    if (afford(h, COST.activate) && knightsOf(s, p).some((v) => !s.vpieces[v].active)) return true;
    if (afford(h, COST.promote) && promotable(s, p).length) return true;
    if (afford(h, COST.wall) && wallsOf(s, p).length < WALL_MAX && citiesOf(s, p).some((v) => !s.buildings[v].wall)) return true;
    return TRACKS.some((tr) => m.imp[p][tr] < 5 && citiesOf(s, p).length && !improveError(s, p, tr, false, null));
  },

  actions,
  phases: { 'knights.ask': { who: (s) => Object.keys(s.pending.need).map(Number), fallback: fallbackAnswer } },
  ui,

  pieces(s, ctx) {
    const out = [];
    for (const v of Object.keys(s.vpieces)) {
      const k = s.vpieces[v];
      if (k.kind === 'knight') out.push({ at: { v: Number(v) }, kind: 'knight', p: k.p, label: k.level, dim: !k.active, title: `${ctx.N(LEVEL_KEY[k.level])}${k.active ? '' : ' (inactive)'}` });
    }
    for (const v of Object.keys(s.buildings)) {
      const b = s.buildings[v];
      if (b.wall) out.push({ at: { v: Number(v) }, kind: 'wall', p: b.p, title: ctx.N('wall') });
      if (b.metro) out.push({ at: { v: Number(v) }, kind: 'metropolis', p: b.p, title: `${ctx.N('metropolis')}: ${ctx.N(b.metro)}` });
    }
    const m = st(s);
    if (m.merchant) out.push({ at: { h: m.merchant.hex }, kind: 'merchant', p: m.merchant.p, title: ctx.N('merchant') });
    return out;
  },
  panels(s, ctx, p) {
    const m = st(s), cities = Object.values(s.buildings).filter((b) => b.kind === 'city').length;
    const defense = sum(s.players.map((_, i) => strengthOf(s, i)));
    const out = [{
      title: ctx.N('barbarians'),
      track: { label: ctx.N('barbarians'), steps: BARB_STEPS, at: m.barb, start: { icon: 'barbarian' }, end: { icon: 'castle', label: ctx.N('city') }, marker: { icon: 'barbarian' } },
      rows: [
        { label: `Your ${ctx.N('knight')} ${defense} vs their ${ctx.N('city')} ${cities}`, value: defense >= cities ? 'Safe' : 'At risk', hint: `Active ${ctx.N('knight')} total against all ${ctx.N('city')} on the board` },
        { label: ctx.N('robber'), value: m.attacked ? 'Free' : 'Stays put', hint: ctx.t('The {robber} stays put until the first attack') },
        { label: 'Event die', value: m.event ? (m.event === 'ship' ? ctx.t('{ship}: {barbarians} move 1') : `${ctx.N(m.event)}: cards for low dice`) : 'Not rolled' },
      ],
    }];
    const columns = TRACKS.map((tr) => {
      const h = metroOwner(s, tr);
      return {
        name: ctx.N(tr), icon: tr, color: TRACK_COLOR[tr], commodity: TRACK_COM[tr],
        note: `${ctx.N(TRACK_COM[tr])}`,
        metro: h ? s.players[h.p].color : null,
        levels: [1, 2, 3, 4, 5].map((n) => ({
          n, cost: n, dice: Array.from({ length: Math.min(6, n + 1) }, (_, k) => k + 1),
          label: n === 3 ? ctx.N(TRACK_LEVEL3[tr]) : `Level ${n}`, text: levelText(ctx, tr, n),
          owners: s.players.filter((_, i) => m.imp[i][tr] === n).map((pl) => pl.color),
          mine: p != null && m.imp[p][tr] >= n,
        })),
      };
    });
    out.push({ title: 'Improvements', chart: { columns, help: PATHS } });
    if (p != null) {
      const cards = progSummary(s, ctx, p);
      if (cards.length) out.push({ title: ctx.N('progressCard', 2), cards });
    }
    return out;
  },
  playerTags(s, ctx, i) {
    const m = st(s), im = m.imp[i];
    return [
      { icon: 'knight', value: `${strengthOf(s, i)}/${strengthOf(s, i, false)}`, hint: ctx.t('{knight+s}: active / total strength') },
      { icon: 'science', value: im.science, hint: ctx.N('science') },
      { icon: 'tradeTrack', value: im.trade, hint: ctx.N('trade') },
      { icon: 'politics', value: im.politics, hint: ctx.N('politics') },
      { icon: 'progress', value: m.prog[i].length, hint: ctx.N('progressCard', 2) },
    ];
  },
  view(s, ctx, p) {
    const m = st(s);
    return {
      barb: m.barb, steps: BARB_STEPS, attacked: m.attacked, event: m.event, imp: m.imp, vpCards: m.vpCards, defender: m.defender,
      merchant: m.merchant, fleet: m.fleet, progCounts: m.prog.map((x) => x.length),
      prog: p != null ? m.prog[p].slice() : [], decks: Object.fromEntries(TRACKS.map((c) => [c, m.decks[c].length])),
    };
  },

  bot(v, p, h) { return h.prompt ? botPrompt(v, p) : botMain(v, p, h); },
};

// ------------------------------------------------------------------ bot
function botPrompt(v, p) {
  const pr = v.ui.prompt;
  if (!pr || !pr.actions.length) return null;
  const d = pr.actions[0], pk = d.picks || [], a = { ...d.action };
  const first = (k) => (pk.find((x) => x.key === k) || { options: [] }).options.map((o) => (o && typeof o === 'object' ? o.value : o));
  const hand = v.hand, mod = v.mod[ID];
  const kind = v.phase === 'knights.ask' ? v.pending.kind : null;
  switch (kind) {
    case 'cap': {
      const rank = ['alchemist', 'inventor', 'crane', 'diplomat', 'saboteur', 'commercialHarbor'];
      const o = first('card');
      a.card = rank.find((c) => o.includes(c)) || o[o.length - 1];
      return a;
    }
    case 'wedding': case 'harbor': {
      if (kind === 'harbor') { a.give = first('give').sort((x, y) => hand[y] - hand[x])[0]; return a; }
      const pool = RES.concat(COMMODITIES).sort((x, y) => (hand[y] || 0) - (hand[x] || 0)), c = {}, k = pk[0].count, h2 = { ...hand };
      for (let i = 0; i < k; i++) { const r = pool.sort((x, y) => (h2[y] || 0) - (h2[x] || 0))[0]; h2[r]--; c[r] = (c[r] || 0) + 1; }
      a.cards = c; return a;
    }
    case 'tie': a.color = pick(first('color')); return a;
    case 'deserter': { const o = first('at'); a.at = o.sort((x, y) => (v.vpieces[x].level - v.vpieces[y].level))[0]; return a; }
    case 'mm': { const o = first('a'); a.a = o[0]; if (pk.length > 1) a.b = o[o.length - 1]; return a; }
    case 'spy': a.card = pick(first('card')); return a;
    case 'pillage': { const o = first('at'); a.at = o.find((x) => !v.buildings[x].wall) ?? o[0]; return a; }
    case 'displaced': a.at = pick(first('at')); return a;
  }
  return null;
}

const TRACK_CARD = { science: 'paper', trade: 'cloth', politics: 'coin' };
/** One or two cards short of an improvement, the highest track first: a bank trade for one of them, if I have enough to spare for all. */
function buyCommodity(v, p) {
  const imp = v.mod[ID].imp[p], hand = v.hand;
  for (const t of Object.keys(TRACK_CARD).filter((x) => imp[x] < 5).sort((a, b) => imp[b] - imp[a])) {
    const c = TRACK_CARD[t], need = imp[t] + 1 - (hand[c] || 0);
    if (need < 1 || need > 2 || !(v.bank[c] >= need)) continue;
    const keep = (r) => (!RES.includes(r) ? 0 : r === 'stone' || r === 'grain' ? 2 : 1); // toward the next city, or a road
    const lots = (r) => Math.max(0, Math.floor(((hand[r] || 0) - keep(r)) / v.rates[r]));
    const from = COMMODITIES.concat(RES).filter((r) => r !== c && lots(r) > 0).sort((a, b) => hand[b] - v.rates[b] - (hand[a] - v.rates[a]));
    if (from.reduce((n, r) => n + lots(r), 0) >= need) return { type: 'bankTrade', give: { [from[0]]: v.rates[from[0]] }, get: { [c]: 1 } };
  }
  return null;
}

function botMain(v, p, h) {
  const m = v.mod[ID], hand = v.hand, mine = v.phase === 'main' && v.current === p, acts = v.ui.actions || [];
  const L = (type) => acts.filter((d) => d.action.type === type && d.enabled !== false);
  const cities = citiesOf(v, p);
  const total = Object.values(v.buildings).filter((b) => b.kind === 'city').length;
  const my = strengthOf(v, p), mineAll = strengthOf(v, p, false);
  const threat = m.barb >= 4 || !m.attacked;
  // progress cards
  if (mine) {
    for (const id of m.prog) {
      const d = acts.find((x) => x.action.type === 'knights.play' && x.action.card === id);
      if (!d) continue;
      const a = { ...d.action }, pk = d.picks || [], opt = (k) => (pk.find((x) => x.key === k) || { options: [] }).options.map((o) => (o && typeof o === 'object' ? o.value : o));
      switch (id) {
        case 'irrigation': case 'mining': case 'roadBuilding': case 'warlord': case 'engineer': case 'medicine':
          if (id === 'warlord' && !knightsOf(v, p).some((x) => !v.vpieces[x].active)) break;
          if (id === 'roadBuilding') { const be = h.bestEdge(v, p, R.legalRoads(v, p), [], null); if (!be || be.score <= 0) break; }
          if (opt('at').length) a.at = opt('at')[0];
          return a;
        case 'smith': a.a = opt('a')[0]; return a;
        case 'merchantCard': {
          const o = opt('hex').filter((x) => v.board.hexes[x].number).sort((x, y) => pips(v.board.hexes[y].number) - pips(v.board.hexes[x].number));
          if (!o.length || (m.merchant && m.merchant.p === p)) break;
          a.hex = o[0]; return a;
        }
        case 'inventor': {
          const o = opt('h1'); const mineH = new Set(Object.keys(v.buildings).filter((k) => v.buildings[k].p === p).flatMap((k) => v.board.vertices[k].hexes));
          const bad = o.filter((x) => mineH.has(x)).sort((x, y) => pips(v.board.hexes[x].number) - pips(v.board.hexes[y].number))[0];
          const good = o.filter((x) => !mineH.has(x)).sort((x, y) => pips(v.board.hexes[y].number) - pips(v.board.hexes[x].number))[0];
          if (bad == null || good == null || pips(v.board.hexes[good].number) <= pips(v.board.hexes[bad].number)) break;
          a.h1 = bad; a.h2 = good; return a;
        }
        case 'wedding': return a;
        case 'saboteur': if (handN(hand) <= 3 && v.players.filter((x, i) => i !== p && x.vp >= v.players[p].vp).length >= 2) return a; break;
        case 'bishop': if (m.attacked) return a; break;
        case 'masterMerchant': case 'spy': case 'deserter': a.victim = opt('victim').sort((x, y) => v.players[y].vp - v.players[x].vp)[0]; return a;
        case 'intrigue': a.at = opt('at')[0]; return a;
        case 'diplomat': { const e = opt('edge').find((x) => v.roads[x] !== p); if (e != null) { a.edge = e; return a; } break; }
        case 'resourceMonopoly': { const o = RES.slice().sort((x, y) => (hand[x] || 0) - (hand[y] || 0)); if (v.players.reduce((t, x, i) => t + (i === p ? 0 : x.handCount), 0) >= 8) { a.res = o[0]; return a; } break; }
        case 'tradeMonopoly': if (v.players.reduce((t, x, i) => t + (i === p ? 0 : x.handCount), 0) >= 8) { a.res = COMMODITIES.slice().sort((x, y) => (hand[x] || 0) - (hand[y] || 0))[0]; return a; } break;
        case 'commercialHarbor': { const r = opt('res').sort((x, y) => hand[y] - hand[x])[0]; if (r && hand[r] >= 2) { a.res = r; return a; } break; }
        case 'merchantFleet': { const r = Object.keys(hand).find((x) => hand[x] >= 4); if (r) { a.what = r; return a; } break; }
      }
    }
    // chase the robber off our hexes
    const ch = L('knights.chase')[0];
    if (ch && v.board.hexes[v.robber].corners.some((x) => v.buildings[x] && v.buildings[x].p === p)) return { ...ch.action, from: ch.picks[0].options[0] };
  }
  // defence: activate knights as the barbarians close in
  const act = L('knights.activate')[0];
  if (act && m.barb >= 4 && my < total) return { ...act.action, at: act.picks[0].options[0] };
  // city improvements (commodities have no other use)
  const imps = L('knights.improve').filter((d) => afford(hand, d.cost));
  if (v.buyCommodities && mine && cities.length && !imps.length) { const a = buyCommodity(v, p); if (a) return a; }
  if (imps.length) {
    const d = imps.sort((x, y) => (y.action.crane ? 1 : 0) - (x.action.crane ? 1 : 0) || lvlOf(m, p, x) - lvlOf(m, p, y))[0];
    const best = imps.filter((x) => !x.action.crane).sort((x, y) => lvlOf(m, p, y) - lvlOf(m, p, x))[0] || d;
    const a = { ...best.action };
    if (best.picks) a.at = best.picks[0].options.find((x) => !v.buildings[x].wall) ?? best.picks[0].options[0];
    return a;
  }
  const rec = L('knights.recruit')[0];
  if (rec && mineAll < Math.max(3, total) + (v.players.length > 4 ? 0 : 1) && knightsOf(v, p).length < 4) {
    const o = rec.picks[0].options, w = o.find((x) => v.board.vertices[x].hexes.some((hx) => v.board.hexes[hx].corners.some((c) => v.buildings[c] && v.buildings[c].p === p))) ?? o[0];
    return { ...rec.action, at: w };
  }
  const pro = L('knights.promote')[0];
  if (pro && (threat || mineAll < total)) return { ...pro.action, at: pro.picks[0].options[0] };
  if (act && my < mineAll) return { ...act.action, at: act.picks[0].options[0] };
  const wall = L('knights.wall')[0];
  if (wall && (handN(hand) >= 6 || v.handLimit <= 8) && hand.brick >= 2 && (v.hand.brick > 2 || handN(hand) > 6)) return { ...wall.action, at: wall.picks[0].options[0] };
  return null;
}
const lvlOf = (m, p, d) => m.imp[p][d.action.track];
