// Module actions SamBot plays itself (lab flag `mx`, then per module by default
// once measured), scored by its search like any core move, in place of the
// module bot's rule of thumb. Everything here reads public module state from
// the view (view.mod) and works on SamBot's hypothetical copies (sim.js).
//
//   mxOptions(opts, view, t)  the set of parts on for this game (or null)
//   mxPrepare(w, view, on)    copy the module state these moves need into w
//   mxMoves(w, root)          [{ act, outs }] for my turn (root, and fewer inside the search)
//   mxStrip(view, on)         the view the module bot sees: without the actions SamBot now decides
//   mxOwnFirst(act, on)       my pick is one of these: play it before asking the module bot
//
// Parts:
//   exg  Explorers gold: buying a resource for 2 coins (twice a turn) is SamBot's move,
//        so idle coins become cards when its search finds a use for them (the module bot
//        buys only the last missing card of its target, and SamBot ended games holding
//        11.6 coins against the hard bots' 7.5).
//   exh  Explorers harbor settlements (+1 VP for 2 grain + 2 stone) inside the search,
//        so bank trades and coin purchases toward them are seen.
//   exs  Explorers: SamBot picks where its settlers found settlements, see mxExMove. Lab only (worse on land ho).
//   kna  Knights: SamBot plays the alchemist itself (choose the dice), see mxRoll.
//   knp  Knights: inventor hexes, resource monopoly and the city to lose to the barbarians by the model.
//   knb  Knights: the next barbarian attack in the win model (expected points, see knightsAdj).
//   knk  Knights: recruit, activate and promote are SamBot's moves, scored with knb (kbwN: weight N).
//        Lab only, not measured: in smoke games SamBot then recruited and activated far less than the
//        module bot (0.5 recruits a game vs 3.7, even at weight 6) and lost more cities; the term
//        needs calibrating (e.g. fitted on game outcomes) before it can replace the module bot.
//   kcb  Knights: bank trades for the one or two commodities the next improvement lacks (before, no bot ever
//        bought any, and winners have about twice the improvements of losers).
//   kdf  Knights: never the weakest when the barbarians land (see mxDefend): one knight above the weakest
//        other city owner, recruited at once and woken from barbarian step 3 (kdaN: from step N; kdrN:
//        recruit from step N; kdp: others' sleeping knights count as awake; kdcN: give up above strength N;
//        kdt: one card short of it with the ship at step 3 or later (kdtN: step N), a bank trade for that card).
//        With knb+knk alone, four such bots lost 93% of attacks and 3.9 cities a seat and game.
//   kbl  Knights: in knb's term every seat tied for weakest loses a city (it shared one loss among them),
//        and my sleeping knights count by the chance of a turn before the landing.
//   kca  Knights: answers offers with commodities in them (before, every one was refused); kct, kcx also make such
//        offers: lab only, +1 to +3 ±3 and 9 to 35 more offers a game (comtrade.js).
//   wgr  Wagons: roads valued by the wagon trips they shorten (wagonsAdj; wgwN weight N/2).
//   wg   Wagons: SamBot steers its wagon by path cost (see wgMove) instead of the module bot's straight line.
//   exw  Explorers: 1 wool for 2 more movement when that brings a ship to its goal this turn (mods/explorers.js botMove).
//   exp  Explorers: my ships share the jobs out by points a turn (mods/explorers.js shipPlan); before, each took the first goal of a fixed
//        list, two for one target. Against three of the bots before it, paired: full map +11.3 ±5.8 (400 fresh boards),
//        Land Ho +6.7 ±5.6 (300), Lairs +6.2 ±9.0, Fish +11.5 ±11.0, Spices +10.0 ±10.7 (130 each).
//   rkp  Raids: my knights are moved together, to the fights they win at the end of my turn (mods/raids.js raidPlay); before, each went by
//        itself. Against three of the bots before it, paired: 26.3 to 32.5%, +6.2 ±4.1 (600 fresh boards).
//   cvote Caravans: SamBot votes by the junctions a camel makes, and bids 1 or 2 cards for a point (mxVote).
//   fsave Fishing: fish are kept for the free action card (mods/fishing.js bot).
//   kncN Knights: a city on forest, pasture or mountains counts 1 resource + a commodity worth
//        N/10 of a wild card in the win model's production (it counted 2 resources).
//        knc5 on top of kna+knp: -1.0 ±3.4 (1,000 paired games): dropped.

import * as R from '../rules.js';
import { RES, TERRAIN_RES } from '../constants.js';
import { forkCards, fork, giveCards } from './sim.js';

const EX_HARBOR = { grain: 2, stone: 2 };
const PIRATE_SC = new Set(['lairs', 'fish', 'spices', 'full']);

/** Parts on for this game: opts.mx (lab; [] = none) or, at a level that plays its best move, the per-module defaults. */
export function mxOptions(opts, view, temperature = 0) {
  const mods = (view && view.config && view.config.modules) || {};
  let on = opts.mx;
  if (on == null && temperature > 0) return null; // the lower levels are calibrated as they are (as next.js)
  if (on == null) on = DEFAULTS.filter(([id]) => mods[id] === true).flatMap(([, parts]) => parts);
  if (!on || !on.length) return null;
  const set = new Set(on);
  if (!mods.explorers) for (const k of [...set]) if (/^ex/.test(k)) set.delete(k);
  if (!mods.knights) for (const k of [...set]) if (/^k/.test(k)) set.delete(k);
  return set.size ? set : null;
}
// [moduleId, [parts]] where a part measured a gain (paired games vs three hard bots, catanai/web/pairbench.mjs).
// Explorers: exg+exh+exs, full scenario, 2,000 games: 30.7% vs 24.7%, +6.0 ±2.5; lairs +7.0 ±4.9, fish
// +0.2, spices +1.8 (500 each), land ho -4.2 ±4.8. On land ho (1,000 each): exg +3.7 ±3.1, exh +3.8 ±2.3,
// exs -4.0 ±3.1 (-3.1 ±3.1 when kept to the nearest spots' turn count), so exs stays off.
// Knights: kna+knp, 2,200 games: 35.0% vs 28.7%, +6.3 ±2.2.
const DEFAULTS = [['explorers', ['exg', 'exh', 'exw', 'exp']], ['caravans', ['cvote']], ['fishing', ['fsave']], ['raids', ['rkp']], ['knights', ['kna', 'knp', 'knb', 'knk', 'kcb', 'kdf', 'kdt', 'kca']]];

// ---------------------------------------------------------------- explorers
export function mxPrepare(w, view, on) {
  if (on) for (const k of on) if (/^knc\d$/.test(k)) w.comCity = Number(k[3]) / 10; // knights: commodity cities (features.js production)
  if (on && view.mod && view.mod.knights) {
    knPrepare(w, view, on);
    w.kbImp = (view.mod.knights.imp || [])[w.you];
    const rec = ((view.ui && view.ui.actions) || []).find((d) => d.action && d.action.type === 'knights.recruit');
    const o = rec && rec.picks && rec.picks[0] ? rec.picks[0].options : [];
    const near = o.find((x) => w.board.vertices[x].hexes.some((hx) => w.board.hexes[hx].corners.some((c) => w.buildings[c] && w.buildings[c].p === w.you)));
    w.kbSpot = near ?? o[0] ?? null;
  }
  if (on && on.has('wgr') && view.mod && view.mod.wagons) wgPrepare(w, view, on);
  const m = view.mod && view.mod.explorers;
  if (!m || !on) return;
  const sc = view.config.modules.exScenario || 'landHo';
  const buys = m.buys && m.buys.turn === view.turn && m.buys.p === w.you ? m.buys.n : 0;
  w.ex = { gold: m.gold.slice(), buys, reserve: PIRATE_SC.has(sc) && view.pirate != null ? 1 : 0, g: on.has('exg'), h: on.has('exh') };
}

const sail = (B, e) => B.edges[e].hexes.some((h) => B.hexes[h].terrain === 'sea');
function upgradable(w, p) {
  const B = w.board;
  let n = 0;
  const out = [];
  for (const k in w.buildings) {
    const b = w.buildings[k];
    if (b.p !== p) continue;
    if (b.kind === 'harbor') { n++; continue; }
    if (b.kind !== 'settlement') continue;
    const v = Number(k);
    if (B.vertices[v].hexes.some((h) => B.hexes[h].terrain === 'sea') && B.vertices[v].edges.some((e) => sail(B, e))) out.push(v);
  }
  return n >= 4 ? [] : out;
}

function addVp(x, q, n) {
  x.players[q].vp = (x.players[q].vp || 0) + n;
  if (q === x.you) x.vpTotal = (x.vpTotal || 0) + n;
}

// Inside the search (not at the root) only coin purchases that complete a build are tried: fewer branches.
const EX_COSTS = [EX_HARBOR, { wood: 1, brick: 1, wool: 1, grain: 1 }, { wood: 1, brick: 1 }, { wood: 1, wool: 1 }, { stone: 1, wool: 1 }];
function lastCards(h) {
  const out = new Set();
  for (const c of EX_COSTS) {
    const miss = Object.keys(c).filter((r) => (h[r] || 0) < c[r]);
    if (miss.length === 1 && c[miss[0]] - (h[miss[0]] || 0) === 1) out.add(miss[0]);
  }
  return out;
}
function exMoves(w, root) {
  const me = w.you, ex = w.ex, out = [];
  if (w.phase !== 'main' || w.current !== me) return out;
  if (ex.g && ex.buys < 2 && ex.gold[me] >= 2 + ex.reserve) {
    const want = root ? null : lastCards(w.hand);
    for (const r of RES) {
      if (!((w.bank[r] || 0) > 0) || (want && !want.has(r))) continue;
      out.push({ act: { type: 'explorers.buy', res: r }, outs: () => {
        const x = forkCards(w);
        giveCards(x, me, { [r]: 1 }, 1);
        x.bank[r]--;
        const gold = ex.gold.slice(); gold[me] -= 2;
        x.ex = { ...ex, gold, buys: ex.buys + 1 };
        return [[x, 1]];
      } });
    }
  }
  if (ex.h && R.canAfford(w.hand, EX_HARBOR)) {
    for (const v of upgradable(w, me)) {
      out.push({ act: { type: 'explorers.harbor', vertex: v }, outs: () => {
        const x = fork(w);
        x.pk = { parent: w.pk, kind: 'city', q: me }; // like a city: my production (unchanged here) and others' stay
        giveCards(x, me, EX_HARBOR, -1);
        for (const r in EX_HARBOR) x.bank[r] = (x.bank[r] || 0) + EX_HARBOR[r];
        x.buildings[v] = { ...x.buildings[v], kind: 'harbor' };
        x.players[me].piecesLeft.settlement = (x.players[me].piecesLeft.settlement || 0) + 1;
        addVp(x, me, 1);
        return [[x, 1]];
      } });
    }
  }
  return out;
}

// ---------------------------------------------------------------- plumbing
export function mxMoves(w, root = true) {
  if (w.kk) return knMoves(w);
  return w.ex ? exMoves(w, root) : [];
}

const STRIP = { exg: ['explorers.buy'], knk: ['knights.recruit', 'knights.activate', 'knights.promote'] };
export function mxStrip(view, on) {
  if (!on) return view;
  if (on.has('kcb') && view.mod && view.mod.knights) view = { ...view, buyCommodities: true }; // read by the module bot (mods/knights.js)
  if (on.has('fsave') && view.mod && view.mod.fishing) view = { ...view, saveFish: true }; // read by the module bot (mods/fishing.js)
  const drop = new Set([...on].flatMap((k) => STRIP[k] || []));
  if (!drop.size) return view;
  const acts = (view.ui && view.ui.actions) || [];
  const ok = acts.filter((d) => !(d.action && drop.has(d.action.type)));
  return ok.length === acts.length ? view : { ...view, ui: { ...view.ui, actions: ok } };
}

const FIRST = new Set(['explorers.harbor', 'explorers.buy', 'knights.recruit', 'knights.activate', 'knights.promote']);
export const mxOwnFirst = (act, on) => !!on && FIRST.has(act.type);

// ---------------------------------------------------------------- knights: the alchemist (part kna)
// The module bot never plays it (it is a before-the-roll card and the bot only plays cards after
// the roll), and discards it first at the hand cap. SamBot picks the roll whose production its
// model likes best and plays the card when that beats an ordinary roll by a margin.
const COM_OF = { forest: 'paper', pasture: 'cloth', mountains: 'coin' };
const P2 = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1].map((x) => x / 36);
function produce(w, sum) {
  const x = forkCards(w);
  for (const k in w.buildings) {
    const b = w.buildings[k];
    const got = {};
    for (const hid of w.board.vertices[k].hexes) {
      const h = w.board.hexes[hid];
      if (h.number !== sum || hid === w.robber) continue;
      const r = TERRAIN_RES[h.terrain];
      if (!r) continue;
      if (b.kind === 'city' && COM_OF[h.terrain]) { got[r] = (got[r] || 0) + 1; got[COM_OF[h.terrain]] = (got[COM_OF[h.terrain]] || 0) + 1; }
      else got[r] = (got[r] || 0) + (b.kind === 'city' ? 2 : 1);
    }
    if (Object.keys(got).length) giveCards(x, b.p, got, 1);
  }
  return x;
}
/** In my roll phase: { type: 'knights.play', card: 'alchemist', a, b } or null. */
export function mxRoll(w, view, on, valueOf) {
  if (!on || !on.has('kna')) return null;
  const m = view.mod && view.mod.knights;
  if (!m || !(m.prog || []).includes('alchemist')) return null;
  if (!((view.ui && view.ui.actions) || []).some((d) => d.action && d.action.type === 'knights.play' && d.action.card === 'alchemist')) return null;
  const base = valueOf(w);
  let exp = 0, best = -1, bv = -Infinity;
  for (let s = 2; s <= 12; s++) {
    const v = s === 7 ? base : valueOf(produce(w, s));
    exp += P2[s] * v;
    if (s !== 7 && v > bv) { bv = v; best = s; }
  }
  if (best < 0 || bv < exp + ALCH_MARGIN) return null;
  const a = Math.max(1, best - 6); // the red die low: the event die then gives progress cards on more levels
  return { type: 'knights.play', card: 'alchemist', a, b: best - a };
}
const ALCH_MARGIN = 0.005;

/** Knights hand cap: keep the alchemist (the module bot discards it first). An action or undefined. */
export function mxCap(view, on) {
  if (!on || !on.has('kna') || view.phase !== 'knights.ask' || !view.pending || view.pending.kind !== 'cap') return undefined;
  const pr = view.ui && view.ui.prompt && view.ui.prompt.actions && view.ui.prompt.actions[0];
  const opts = ((pr && pr.picks && pr.picks[0] && pr.picks[0].options) || []).map((o) => (o && typeof o === 'object' ? o.value : o));
  if (!opts.includes('alchemist') || opts.length < 2) return undefined;
  const rank = ['inventor', 'crane', 'diplomat', 'saboteur', 'commercialHarbor'];
  const card = rank.find((c) => opts.includes(c)) || opts.filter((c) => c !== 'alchemist').pop();
  return { type: 'knights.answer', card };
}

// ---------------------------------------------------------------- explorers: where settlers go (part exs)
// The module bot sails a settler to the nearest free coastal spot and founds a settlement there.
// SamBot picks, among the spots it can reach in as few turns as the nearest one, the one its model
// values most, and steers its settler ships itself; the module bot moves the other ships, seeing the
// settler ships as someone else's (so they still block edges). (Trading a turn of sailing for a
// better spot at 0.004 win chance per turn lost 4.0 ±3.1 points on the land ho map: the race for
// spots and the stops at fog make far spots dearer than their distance says.)
const TURN_COST = 1; // any extra turn of sailing outweighs a better spot
const SHIP_PTS = 4;
function seaDist(B, starts) {
  const dist = new Map(), q = [];
  for (const e of starts) { if (!dist.has(e)) { dist.set(e, 0); q.push(e); } }
  for (let i = 0; i < q.length; i++) {
    const e = q[i], d = dist.get(e);
    for (const u of B.edges[e].v) for (const f of B.vertices[u].edges) {
      if (dist.has(f) || !sail(B, f)) continue;
      dist.set(f, d + 1); q.push(f);
    }
  }
  return dist;
}
function settleSpots(w, me) {
  const B = w.board, out = [];
  if (!((w.players[me].piecesLeft || {}).settlement > 0)) return out;
  for (const vert of B.vertices) {
    if (vert.hexes.some((h) => B.hexes[h].home)) continue;
    if (!vert.hexes.some((h) => TERRAIN_RES[B.hexes[h].terrain])) continue;
    if (!vert.edges.some((e) => sail(B, e))) continue;
    if (!R.distanceOk(w, vert.id) || (w.vblocked && w.vblocked[vert.id])) continue;
    out.push(vert.id);
  }
  return out;
}
/**
 * My movement phase: an action for a settler ship, or (via modMain on a view where my settler ships
 * look foreign) the module bot's action for the rest. undefined: leave it all to the module bot.
 * ctx: { w, value(x), build(w, q, kind, at, opts), modMain(view, p) }.
 */
export function mxExMove(ctx, view) {
  const on = ctx.bot.mx;
  if (!on || !on.has('exs') || view.phase !== 'explorers.move' || view.current !== ctx.w.you) return undefined;
  const w = ctx.w, me = w.you, B = w.board, m = view.mod.explorers, mv = m.move || {};
  const ships = m.ships.filter((x) => x.p === me && x.cargo.includes('settler')).sort((a, b) => (b.id === mv.cur ? 1 : 0) - (a.id === mv.cur ? 1 : 0));
  if (!ships.length) return undefined;
  const acts = (view.ui && view.ui.prompt && view.ui.prompt.actions) || [];
  const spots = settleSpots(w, me);
  const val = new Map();
  for (const v of spots) val.set(v, ctx.value(ctx.build(w, me, 'settlement', v, { free: true })));
  for (const sh of ships) {
    const from = seaDist(B, [sh.e]);
    let target = null, ts = -Infinity;
    for (const v of spots) {
      let d = Infinity;
      for (const e of B.vertices[v].edges) if (from.has(e)) d = Math.min(d, from.get(e));
      if (d === Infinity) continue;
      const s = val.get(v) - TURN_COST * Math.ceil(d / SHIP_PTS) - (v === sh.bow ? 0 : 1e-6);
      if (s > ts) { ts = s; target = v; }
    }
    if (target == null) continue;
    if (sh.bow === target) {
      if (acts.some((d) => d.action.type === 'explorers.settle' && d.action.ship === sh.id)) return { type: 'explorers.settle', ship: sh.id };
      continue;
    }
    const sailA = acts.find((d) => d.action.type === 'explorers.move' && d.action.ship === sh.id && d.picks);
    if (B.edges[sh.e].v.includes(target)) {
      const turn = acts.find((d) => d.action.type === 'explorers.move' && d.action.ship === sh.id && !d.picks && d.action.bow === target);
      if (turn) return { ...turn.action };
    }
    if (!sailA) continue;
    const goal = seaDist(B, B.vertices[target].edges.filter((e) => sail(B, e)));
    const cur = goal.has(sh.e) ? goal.get(sh.e) : Infinity;
    let best = null, bd = cur;
    for (const o of sailA.picks[0].options) {
      const f = o && typeof o === 'object' ? o.value : o;
      const d = goal.has(f) ? goal.get(f) : Infinity;
      if (d < bd) { bd = d; best = f; }
    }
    if (best == null) continue;
    const a = { type: 'explorers.move', ship: sh.id, to: best };
    if (bd === 0 && B.edges[best].v.includes(target)) a.bow = target;
    return a;
  }
  // The rest is the module bot's, with my settler ships out of its hands.
  const hide = new Set(ships.map((x) => x.id));
  const v2 = { ...view, mod: { ...view.mod, explorers: { ...m, ships: m.ships.map((x) => (hide.has(x.id) ? { ...x, p: -1 } : x)) } } };
  return ctx.modMain(v2, me) || { type: 'explorers.endMove' };
}

// ---------------------------------------------------------------- knights: progress cards and prompts by the model (part knp)
// When the module bot plays the inventor or a resource monopoly, SamBot chooses the hexes / the
// resource by its model (or holds the card if no choice helps); when the barbarians pillage, it
// gives up the city whose loss costs it least.
const NOSWAP = new Set([2, 6, 8, 12]);
const pipsOf = (n) => (n ? 6 - Math.abs(7 - n) : 0);
function swapNumbers(w, h1, h2) {
  const x = fork(w);
  const hexes = w.board.hexes.slice();
  hexes[h1] = { ...hexes[h1], number: w.board.hexes[h2].number };
  hexes[h2] = { ...hexes[h2], number: w.board.hexes[h1].number };
  x.board = { ...w.board, hexes };
  x.pk = {}; // every seat's production changes
  return x;
}
function bestInventor(w, valueOf) {
  const me = w.you, B = w.board;
  const owner = new Map(); // hex -> [pip weight per seat]
  for (const k in w.buildings) {
    const b = w.buildings[k];
    for (const hid of B.vertices[k].hexes) {
      if (!owner.has(hid)) owner.set(hid, w.players.map(() => 0));
      owner.get(hid)[b.p] += b.kind === 'city' ? 2 : 1;
    }
  }
  const opts = B.hexes.filter((h) => h.number && !NOSWAP.has(h.number) && TERRAIN_RES[h.terrain]).map((h) => h.id);
  // Screen pairs by pips (mine up, others' down), then judge the best few by the model.
  const pairs = [];
  for (let i = 0; i < opts.length; i++) for (let j = i + 1; j < opts.length; j++) {
    const a = opts[i], b = opts[j], oa = owner.get(a), ob = owner.get(b);
    if (!oa && !ob) continue;
    const d = pipsOf(B.hexes[b].number) - pipsOf(B.hexes[a].number); // a gets b's number
    let s = 0;
    w.players.forEach((_, q) => { const g = d * ((oa ? oa[q] : 0) - (ob ? ob[q] : 0)); s += q === me ? g : -0.4 * g; });
    if (s > 0) pairs.push([s, a, b]);
  }
  pairs.sort((x, y) => y[0] - x[0]);
  const base = valueOf(w);
  let best = null, bv = base + 0.002;
  for (const [, a, b] of pairs.slice(0, 10)) {
    const v = valueOf(swapNumbers(w, a, b));
    if (v > bv) { bv = v; best = [a, b]; }
  }
  return best;
}
function bestMonopoly(w, valueOf) {
  const me = w.you;
  let best = null, bv = valueOf(w);
  for (const r of RES) {
    const x = forkCards(w);
    let got = 0;
    w.players.forEach((_, q) => {
      if (q === me) return;
      const k = Math.min(2, (w.est[q] && w.est[q][r]) || 0);
      if (k > 0) { giveCards(x, q, { [r]: k }, -1); got += k; }
    });
    if (!got) continue;
    giveCards(x, me, { [r]: got }, 1);
    const v = valueOf(x);
    if (v > bv) { bv = v; best = r; }
  }
  return best;
}
/**
 * The module bot's main-turn action, with SamBot's choices for some progress cards. When SamBot
 * holds a card the module bot wanted to play, the module bot is asked again without it (ask(view)).
 */
export function mxRefine(a, w, view, on, valueOf, ask) {
  if (a && on && on.has('wg') && a.type === 'wagons.move') { const b = wgMove(view, w.you); wgStats.asked++; if (b && JSON.stringify(b) !== JSON.stringify(a)) wgStats.changed++; if (b) return b; } // part wg: the wagon by path cost
  for (let k = 0; k < 4; k++) {
    if (!a || !on || !on.has('knp') || a.type !== 'knights.play') return a;
    let b = a;
    if (a.card === 'inventor') { const h = bestInventor(w, valueOf); b = h ? { ...a, h1: h[0], h2: h[1] } : null; }
    else if (a.card === 'resourceMonopoly') { const r = bestMonopoly(w, valueOf); b = r ? { ...a, res: r } : null; }
    if (b) return b;
    const card = a.card;
    view = { ...view, ui: { ...view.ui, actions: view.ui.actions.filter((d) => !(d.action && d.action.type === 'knights.play' && d.action.card === card)) } };
    view = { ...view, mod: { ...view.mod, knights: { ...view.mod.knights, prog: view.mod.knights.prog.filter((c) => c !== card) } } };
    a = ask(view);
  }
  return a;
}
/** Knights pillage prompt: the city whose loss costs least. */
export function mxPillage(view, on, w, valueOf) {
  if (!on || !on.has('knp') || view.phase !== 'knights.ask' || !view.pending || view.pending.kind !== 'pillage') return undefined;
  const pr = view.ui && view.ui.prompt && view.ui.prompt.actions && view.ui.prompt.actions[0];
  const opts = ((pr && pr.picks && pr.picks[0] && pr.picks[0].options) || []).map((o) => (o && typeof o === 'object' ? o.value : o));
  if (opts.length < 2) return undefined;
  let best = null, bv = -Infinity;
  for (const v of opts) {
    const x = fork(w);
    x.pk = { parent: w.pk, kind: 'city', q: w.you };
    x.buildings[v] = { p: w.you, kind: 'settlement' };
    // a wall goes with the city: a lower hand limit
    if (w.buildings[v] && w.buildings[v].wall && x.handLimit > 7) x.handLimit -= 2;
    const val = valueOf(x);
    if (val > bv) { bv = val; best = v; }
  }
  return { type: 'knights.answer', at: best };
}

// ---------------------------------------------------------------- knights: the barbarians in the model (parts knb, knk)
// knb: every seat's points get the expected change at the next barbarian attack, discounted by how
//      far off it is: +1 to the strongest defender when the knights hold, -1.5 (a city's point and
//      half its production) to the weakest seat with a city when they don't. So more cities on the
//      board (a stronger attack), more knight strength, and timing all move the win model.
// knk: recruiting, activating and promoting knights are SamBot's own moves, scored with knb.
const BARB_STEPS = 7;
const KN_COST = { recruit: { wool: 1, stone: 1 }, promote: { wool: 1, stone: 1 }, activate: { grain: 1 } };
export function knightsAdj(w) {
  const kb = w.kb, n = w.players.length;
  const act = new Array(n).fill(0), idle = new Array(n).fill(0), city = new Array(n).fill(0);
  for (const v in w.vpieces) { const k = w.vpieces[v]; if (k.kind !== 'knight') continue; if (k.active) act[k.p] += k.level; else idle[k.p] += k.level; }
  let C = 0;
  for (const v in w.buildings) { const b = w.buildings[v]; if (b.kind === 'city') { C++; if (!b.metro) city[b.p]++; } }
  const steps = Math.max(1, BARB_STEPS - kb.barb);
  const rounds = (2 * steps) / n; // the ship moves on half the rolls
  if (kb.low) return knightsAdjLow(kb, n, act, idle, city, C, steps, rounds);
  const lam = steps <= 1 ? 0.3 : 0.7; // idle knights still get activated before the attack, mostly
  const str = act.map((a, i) => a + lam * idle[i]);
  const D = str.reduce((a, b) => a + b, 0);
  const pHold = 1 / (1 + Math.exp(-(D - C + 0.5)));
  const ed = str.map((x) => Math.exp(2 * x)), zd = ed.reduce((a, b) => a + b, 0);
  const el = str.map((x, i) => (city[i] > 0 ? Math.exp(-2 * x) : 0)), zl = el.reduce((a, b) => a + b, 0);
  const om = kb.weight / (1 + rounds);
  return str.map((_, i) => om * (pHold * (D > 0 ? ed[i] / zd : 0) - (1 - pHold) * (zl > 0 ? el[i] / zl : 0) * 1.5));
}

// Part kbl. The rule: when the barbarians win, every seat with a city whose active strength is the lowest
// loses one, so a seat is safe with one point more than the weakest, and four seats at 0 lose four cities.
// A sleeping knight of mine is awake at the landing with the chance that I get a turn before it (a ship
// on half the rolls, four rolls a round) and have the grain.
const KB_WAKE = [0, 0.05, 0.25, 0.55, 0.75, 0.8, 0.8, 0.8];
function knightsAdjLow(kb, n, act, idle, city, C, steps, rounds) {
  const pw = KB_WAKE[Math.min(7, steps)];
  const str = act.map((a, i) => a + pw * idle[i]);
  const D = str.reduce((a, b) => a + b, 0);
  const pHold = 1 / (1 + Math.exp(-(D - C + 0.5)));
  const ed = str.map((x) => Math.exp(2 * x)), zd = ed.reduce((a, b) => a + b, 0);
  const lowest = (i, x) => { let p = 1; for (let j = 0; j < n; j++) if (j !== i && city[j] > 0) p *= 1 / (1 + Math.exp(-(6 * (str[j] - x) + 3))); return p; };
  const om = kb.weight / (1 + rounds);
  return str.map((_, i) => {
    const lose = city[i] > 0 ? (idle[i] > 0 ? pw * lowest(i, act[i] + idle[i]) + (1 - pw) * lowest(i, act[i]) : lowest(i, act[i])) : 0;
    return om * (pHold * (D > 0 ? ed[i] / zd : 0) - (1 - pHold) * lose * 1.5);
  });
}

function knPrepare(w, view, on) {
  const m = view.mod && view.mod.knights;
  if (!m) return;
  if (on.has('knb') || on.has('knk')) {
    let weight = 1;
    for (const k of on) if (/^kbw\d+$/.test(k)) weight = Number(k.slice(3));
    w.kb = { barb: m.barb || 0, weight, low: on.has('kbl') };
    w.vpAdj = knightsAdj;
  }
  if (on.has('knk')) w.kk = true;
}

const isLandV = (w, v) => w.board.vertices[v].hexes.some((h) => R.isLandHex(w.board.hexes[h]));
const ownEdge = (w, p, e) => w.roads[e] === p || (w.ships && w.ships[e] && w.ships[e].p === p);
function knMoves(w) {
  const me = w.you, out = [];
  if (w.phase !== 'main' || w.current !== me) return out;
  const vp = w.vpieces || {};
  const mine = Object.keys(vp).map(Number).filter((v) => vp[v].kind === 'knight' && vp[v].p === me);
  const cnt = (l) => mine.filter((v) => vp[v].level === l).length;
  const put = (v, k) => { const x = forkCards(w); x.vpieces = { ...vp, [v]: k }; return x; };
  const pay = (x, cost) => { giveCards(x, me, cost, -1); for (const r in cost) x.bank[r] = (x.bank[r] || 0) + cost[r]; };
  if (R.canAfford(w.hand, KN_COST.activate)) {
    const v = mine.find((u) => !vp[u].active);
    if (v != null) out.push({ act: { type: 'knights.activate', at: v }, outs: () => { const x = put(v, { ...vp[v], active: true, turnBuilt: w.turn }); pay(x, KN_COST.activate); return [[x, 1]]; } });
  }
  if (R.canAfford(w.hand, KN_COST.promote)) {
    const pol = (w.kbImp && w.kbImp.politics) || 0;
    const v = mine.filter((u) => vp[u].level < 3 && !(vp[u].level === 2 && pol < 3) && cnt(vp[u].level + 1) < 2 && vp[u].promT !== w.turn)
      .sort((a, b) => (vp[b].active ? 1 : 0) - (vp[a].active ? 1 : 0))[0];
    if (v != null) out.push({ act: { type: 'knights.promote', at: v }, outs: () => { const x = put(v, { ...vp[v], level: vp[v].level + 1, promT: w.turn }); pay(x, KN_COST.promote); return [[x, 1]]; } });
  }
  if (R.canAfford(w.hand, KN_COST.recruit) && cnt(1) < 2 && w.kbSpot != null) {
    const v = w.kbSpot;
    if (!w.buildings[v] && !vp[v]) out.push({ act: { type: 'knights.recruit', at: v }, outs: () => { const x = put(v, { p: me, kind: 'knight', level: 1, active: false, turnBuilt: w.turn }); pay(x, KN_COST.recruit); return [[x, 1]]; } });
  }
  return out;
}

// ---------------------------------------------------------------- knights: never the weakest (part kdf)
// When the barbarians win, every city owner with the lowest active strength loses a city. So one active
// knight more than the weakest other city owner keeps mine (or enough for the knights to hold, if that is
// less). The knight is recruited as soon as it is missing and woken once the ship is close; the action is
// played before SamBot's other moves, like a forced one.
const kOpt = (on, re, dflt) => { for (const k of on) { const m = re.exec(k); if (m) return Number(m[1]); } return dflt; };
export function mxDefend(view, w, on) {
  if (!on || !on.has('kdf')) return null;
  const m = view.mod && view.mod.knights, me = w.you;
  if (!m || w.phase !== 'main' || w.current !== me) return null;
  const n = w.players.length, vp = w.vpieces || {};
  const act = new Array(n).fill(0), idle = new Array(n).fill(0), city = new Array(n).fill(0);
  let C = 0;
  for (const v in vp) { const k = vp[v]; if (k.kind !== 'knight') continue; if (k.active) act[k.p] += k.level; else idle[k.p] += k.level; }
  for (const v in w.buildings) { const b = w.buildings[v]; if (b.kind === 'city') { C++; if (!b.metro) city[b.p]++; } }
  if (!city[me]) return null; // nothing to lose
  const pot = on.has('kdp');
  let low = Infinity, others = 0;
  for (let q = 0; q < n; q++) if (q !== me) { others += act[q]; if (city[q]) low = Math.min(low, act[q] + (pot ? idle[q] : 0)); }
  const target = Math.min(low + 1, C - others); // above the weakest, or enough for all the knights to hold
  if (act[me] >= target || target > kOpt(on, /^kdc(\d)$/, 3)) return null;
  const barb = m.barb || 0;
  const every = ((view.ui && view.ui.actions) || []).filter((d) => d.action), acts = every.filter((d) => d.enabled !== false);
  const find = (t) => acts.find((d) => d.action.type === t);
  // Part kdt: one card short of that action with the ship at step kdtN (default 3) or later: a bank trade for it.
  const kdt = kOpt(on, /^kdt(\d?)$/, -1), hand = w.hand || {}, rates = view.rates || {};
  const bank = (t) => {
    const d = kdt >= 0 && barb >= (kdt || 3) && !find(t) ? every.find((x) => x.action.type === t && x.cost) : null;
    if (!d) return null;
    const miss = Object.keys(d.cost).filter((r) => (hand[r] || 0) < d.cost[r]);
    if (miss.length !== 1 || d.cost[miss[0]] - (hand[miss[0]] || 0) !== 1 || !((w.bank[miss[0]] || 0) > 0)) return null;
    const spare = (r) => (hand[r] || 0) - (d.cost[r] || 0) - (rates[r] || 4);
    const from = Object.keys(hand).filter((r) => r !== miss[0] && spare(r) >= 0).sort((x, y) => spare(y) - spare(x))[0];
    return from ? { type: 'bankTrade', give: { [from]: rates[from] || 4 }, get: { [miss[0]]: 1 } } : null;
  };
  const opts = (d) => ((d.picks && d.picks[0] && d.picks[0].options) || []).map((o) => (o && typeof o === 'object' ? o.value : o));
  if (barb >= kOpt(on, /^kda(\d)$/, 3)) {
    const d = find('knights.activate'), o = d ? opts(d).filter((v) => vp[v]).sort((a, b) => vp[b].level - vp[a].level) : [];
    if (o.length) return { ...d.action, at: o[0] };
    const t = bank('knights.activate');
    if (t) return t;
  }
  if (act[me] + idle[me] >= target || barb < kOpt(on, /^kdr(\d)$/, 0)) return null; // enough knights: they wake later
  const r = find('knights.recruit');
  if (r) { const o = opts(r), at = o.includes(w.kbSpot) ? w.kbSpot : o[0]; if (at != null) return { ...r.action, at }; }
  const p = find('knights.promote');
  if (p) { const o = opts(p).filter((v) => vp[v]).sort((a, b) => (vp[b].active ? 1 : 0) - (vp[a].active ? 1 : 0)); if (o.length) return { ...p.action, at: o[0] }; }
  return bank('knights.recruit') || bank('knights.promote');
}

// ---------------------------------------------------------------- wagons: where the wagon goes (part wg)
// The module bot steers the wagon by straight-line distance to the nearest wanted trade hex. Part wg
// steers it by path cost (the engine's: 1 movement point on a road, 2 on a bare path, +2 past a
// barbarian, 2 into and out of a plaza; a rival's road costs a gold toll): each move it can make is
// scored by the movement points still needed to finish its delivery (empty: to load at a trade hex,
// then the average trip to where that hex's goods go), in whole turns first. A delivery this move
// comes first; the extra 2 points for a grain only where they save a whole turn.
const WG_GIVES = { castle: ['tools', 'sand'], quarry: ['marble', 'sand'], glassworks: ['glass', 'tools'] };
const WG_DEST = { glass: 'castle', marble: 'castle', tools: 'quarry', sand: 'glassworks' };
const WG_MPS = [4, 5, 6, 7, 7];
const WG_TOLL = 0.5; // a toll, in movement points
function wgDist(view, me, hex, barb) {
  const B = view.board, V = B.vertices.length, eb = view.eblocked || {};
  const d = new Float64Array(V).fill(Infinity), done = new Uint8Array(V);
  for (const v of hex.corners) d[v] = 2; // the plaza's interior path
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < V; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
    if (u < 0) break;
    done[u] = 1;
    for (const e of B.vertices[u].edges) {
      if ((eb[e] && !barb.has(e)) || !B.edges[e].hexes.some((h) => R.isLandHex(B.hexes[h]))) continue; // sea paths
      const [a, c] = B.edges[e].v, x = a === u ? c : a, road = view.roads[e];
      const nc = d[u] + (road === undefined ? 2 : 1) + (road !== undefined && road !== me ? WG_TOLL : 0) + (barb.has(e) ? 2 : 0);
      if (nc < d[x]) d[x] = nc;
    }
  }
  return d;
}
export const wgStats = { asked: 0, changed: 0 }; // research: how often part wg moves the wagon elsewhere than the module bot
export function wgMove(view, me) {
  const m = view.mod && view.mod.wagons;
  if (!m || !m.pos || !m.pos[me] || !view.ui) return null;
  const opts = (view.ui.actions || []).filter((d) => d.action && d.action.type === 'wagons.move' && d.enabled !== false && d.picks && d.picks[0]);
  if (!opts.length) return null;
  const B = view.board, barb = new Set(m.barb || []);
  const trade = B.hexes.filter((h) => WG_GIVES[h.terrain]);
  const dist = new Map(trade.map((h) => [h.id, wgDist(view, me, h, barb)]));
  const toHex = (v, h) => dist.get(h.id)[v];
  const hexHex = (h1, h2) => (h1.id === h2.id ? 0 : 2 + Math.min(...h1.corners.map((c) => toHex(c, h2))));
  const toKind = (from, kind) => { let b = Infinity; for (const h of trade) if (h.terrain === kind) b = Math.min(b, from(h)); return b; };
  const load = (h) => { const g = WG_GIVES[h.terrain]; return g.reduce((t, x) => t + toKind((y) => hexHex(h, y), WG_DEST[x]), 0) / g.length; }; // the trip after loading at h
  const stocked = trade.filter((h) => (m.stacks[h.id] || 0) > 0);
  const cargo = m.cargo[me];
  // Movement points to finish the job from vertex v (or from the plaza of hex `at`).
  const jobFrom = (from) => {
    if (cargo) return toKind(from, WG_DEST[cargo]);
    let b = Infinity;
    for (const h of stocked) b = Math.min(b, from(h) + load(h));
    return b;
  };
  const mps = WG_MPS[(m.level[me] || 1) - 1];
  let best = null, bk = Infinity;
  for (const d of opts) {
    const grain = !!d.action.grain, kind = d.picks[0].kind;
    for (const id of d.picks[0].options) {
      let J, now = false;
      if (kind === 'hex') {
        const h = B.hexes[id];
        if (cargo && WG_DEST[cargo] === h.terrain) { now = true; J = (m.stacks[h.id] || 0) > 0 ? load(h) : 0; }
        else if (!cargo && (m.stacks[h.id] || 0) > 0) J = load(h);
        else J = jobFrom((y) => hexHex(h, y));
      } else J = jobFrom((h) => toHex(id, h));
      if (!(J < Infinity)) continue;
      const k = (now ? -100 : 0) + Math.ceil(J / mps - 1e-9) + (0.01 * J) / mps + (grain ? 0.6 : 0);
      if (k < bk) { bk = k; best = kind === 'hex' ? { ...d.action, hex: id } : { ...d.action, to: id }; }
    }
  }
  return best;
}

// ---------------------------------------------------------------- wagons: roads by the deliveries they speed up (part wgr)
// The win model values a road by expansion and by Longest Road, which wagons doesn't have; a road's real use
// there is a cheaper wagon trip (1 movement point instead of 2) and tolls. wgr adds to each seat's points
// the change, against the position at the decision, in deliveries over the next WG_H rounds: a delivery
// takes (mean trip between trade hexes, by the seat's path costs) / (its movement points) turns. Only my own
// trips are recomputed in the search (one cost table per road layout); the others' stay as at the decision.
// wgwN: weight N/2 of a point per delivery (default 1).
const WG_H = 6;
function wgLoop(w, q) {
  const B = w.board, barb = w.wg.barb;
  const trade = B.hexes.filter((h) => WG_GIVES[h.terrain]);
  if (!trade.length) return 0;
  const dist = new Map(trade.map((h) => [h.id, wgDist(w, q, h, barb)]));
  const hexHex = (h1, h2) => (h1.id === h2.id ? 0 : 2 + Math.min(...h1.corners.map((c) => dist.get(h2.id)[c])));
  let tot = 0, n = 0;
  for (const g in WG_DEST) {
    let b = Infinity;
    for (const s of trade) if (WG_GIVES[s.terrain].includes(g)) for (const d of trade) if (d.terrain === WG_DEST[g]) b = Math.min(b, hexHex(s, d));
    if (b < Infinity) { tot += b; n++; }
  }
  return n ? tot / n : 0;
}
const wgRate = (w, q, L) => (L > 0 ? Math.min(1, WG_MPS[(w.wg.level[q] || 1) - 1] / L) : 0); // deliveries a turn
const wgMine = new WeakMap(); // roads -> my mean trip
function wgPrepare(w, view, on) {
  const m = view.mod.wagons;
  let weight = 1;
  for (const k of on) if (/^wgw\d+$/.test(k)) weight = Number(k.slice(3)) / 2;
  w.wg = { barb: new Set(m.barb || []), level: m.level.slice(), weight };
  w.wg.r0 = w.players.map((_, q) => wgRate(w, q, wgLoop(w, q)));
  w.vpAdj = wagonsAdj;
}
export function wagonsAdj(w) {
  const g = w.wg, me = w.you;
  let L = wgMine.get(w.roads);
  if (L === undefined) { L = wgLoop(w, me); wgMine.set(w.roads, L); }
  return g.r0.map((r0, q) => (q === me ? g.weight * WG_H * (wgRate(w, me, L) - r0) : 0));
}

// ---------------------------------------------------------------- caravans: the vote (part cvote)
// The module bot counts the corner a camel leaves as scored: wrong for a new caravan's first camel and for a corner
// that already is a junction, and it ignores where the camel points (the next camel makes that corner a junction).
// cvote counts the junctions a camel makes now, half of the next one, and bids a card or two when a point is at stake.
export function mxVote(view, on, me) {
  if (!on || !on.has('cvote') || view.phase !== 'caravans.vote') return undefined;
  const pr = view.ui && view.ui.prompt && view.ui.prompt.actions && view.ui.prompt.actions[0];
  if (!pr || pr.action.type !== 'caravans.bid') return undefined;
  const B = view.board, m = view.mod.caravans, camel = new Set((view.pieces || []).filter((x) => x.kind === 'camel').map((x) => x.at.e));
  const top = Math.max(...view.players.map((x, q) => (q === me ? 0 : x.vp || 0)));
  const at = (u) => {
    if (m.junctions[u]) return 0;
    const b = view.buildings[u];
    if (b) return b.p === me ? 1 : -0.3 - ((view.players[b.p].vp || 0) === top ? 0.2 : 0);
    if (!R.distanceOk(view, u) || !B.vertices[u].hexes.some((h) => R.isLandHex(B.hexes[h]))) return 0;
    const near = new Set(B.vertices[u].edges.map((e) => view.roads[e]).filter((q) => q !== undefined));
    return near.has(me) ? 0.35 : near.size ? -0.1 : 0;
  };
  const lines = (u) => B.vertices[u].edges.filter((e) => camel.has(e)).length;
  const sc = pr.picks[0].options.map((e) => {
    const from = m.from[e], front = B.edges[e].v.find((u) => u !== from);
    let s = lines(from) >= 1 ? at(from) : 0;
    s += at(front) * (lines(front) >= 1 ? 1 : 0.5);
    if (view.roads[e] === me) s += 0.15; else if (view.roads[e] !== undefined) s -= 0.05;
    return [s, e];
  }).sort((a, b) => b[0] - a[0]);
  const [best, e] = sc[0], stake = best - sc.reduce((t, x) => t + x[0], 0) / sc.length;
  const own = view.pending && view.pending.owner === me, hand = view.hand, out = { type: 'caravans.bid', e, wool: 0, grain: 0 };
  let n = stake >= 0.9 ? 2 : stake >= 0.45 ? 1 : 0;
  if (own && n) n--; // a tie, or nobody bidding, is mine anyway
  while (n-- > 0) { const w = (hand.wool || 0) - out.wool, g = (hand.grain || 0) - out.grain; if (w + g <= 0) break; out[w >= g ? 'wool' : 'grain']++; }
  return out;
}
