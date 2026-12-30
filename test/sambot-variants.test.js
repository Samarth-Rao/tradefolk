// SamBot in every game variant the website offers: full games must finish,
// SamBot seats must never send an illegal move (its own or delegated to the
// module bots), and cards must be conserved.
//
//   node test/sambot-variants.test.js [name]     (SAMBOT_SEEDS=1,2,3 for more games per variant)
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction } from '../shared/sambot/index.js';
import { diceOdds } from '../shared/sambot/dice.js';
import { fastStats } from '../shared/sambot/fast.js';
import { setPieceCache } from '../shared/sambot/features.js';
import { PLAYER_COLORS } from '../shared/constants.js';
import { mulberry } from './helpers.js';

const only = process.argv[2];
const CASES = [
  ['friendly robber', { variants: { friendlyRobber: true } }, 4],
  ['harbormaster', { variants: { harbormaster: true } }, 4],
  ['special build', { variants: { specialBuild: true } }, 4],
  ['5 players (paired turns)', {}, 5],
  ['6 players, special build', { variants: { specialBuild: true } }, 6],
  ['events', { modules: { events: true } }, 4],
  ['seafaring islands', { modules: { seafarers: true, seaMap: 'islands' } }, 4],
  ['seafaring fog', { modules: { seafarers: true, seaMap: 'fog' } }, 4],
  ['fishing', { modules: { fishing: true } }, 4],
  ['rivers', { modules: { rivers: true } }, 4],
  ['caravans', { modules: { caravans: true } }, 4],
  ['raids', { modules: { raids: true } }, 4],
  ['wagons', { modules: { wagons: true } }, 4],
  ['knights', { modules: { knights: true } }, 4],
  ['explorers', { modules: { explorers: true, exScenario: 'full' } }, 4],
  ['explorers land ho, 3 players', { modules: { explorers: true, exScenario: 'landHo' } }, 3],
  ['seafaring + events + all variants', { modules: { seafarers: true, events: true }, variants: { friendlyRobber: true, harbormaster: true, specialBuild: true } }, 4],
];

const totals = (s) => s.res.map((r) => (s.bank[r] || 0) + s.players.reduce((t, p) => t + (p.hand[r] || 0), 0));

function play(config, n, seed, samSeats) {
  resetBot();
  const s = createGame(config, Array.from({ length: n }, (_, i) => ({ name: 'Player ' + (i + 1), color: PLAYER_COLORS[i].id, isBot: true })), mulberry(seed));
  const t0 = totals(s);
  const out = { s, own: 0, delegated: 0, samples: [], samMoves: 0, maxMs: 0 };
  let guard = 0;
  while (s.phase !== 'over' && s.turn < 700 && guard++ < 150000) {
    const who = whoMustAct(s);
    if (s.trade && who.length > 1) who.push(who.shift());
    for (const p of who) {
      if (!whoMustAct(s).includes(p)) continue; // an earlier move this pass may have changed who has to act
      const v = viewFor(s, p);
      const sam = samSeats.includes(p);
      let a, mine = false;
      if (sam) {
        const t = performance.now();
        a = samAction(v, p, { level: 10, mode: p === samSeats[1] ? 'max' : undefined, budgetMs: 25, forecast: 1 });
        out.maxMs = Math.max(out.maxMs, performance.now() - t);
        mine = a !== undefined;
        if (mine) out.samMoves++;
        if (!mine) a = botAction(v, p, 'hard');
      } else a = botAction(v, p, 'hard');
      if (a && a.type === 'wait') continue;
      const r = a ? applyAction(s, p, a) : { error: 'no action' };
      if (r.error) {
        if (sam) { if (mine) out.own++; else out.delegated++; if (out.samples.length < 5) out.samples.push(`${mine ? 'own' : 'delegated'} ${s.phase} ${JSON.stringify(a)} -> ${r.error}`); }
        const fb = fallbackAction(s, p);
        if (fb) applyAction(s, p, fb);
      }
      assert.deepEqual(totals(s), t0, 'cards are conserved');
      if (s.phase === 'over') break;
    }
  }
  return out;
}

let checks = 0;
const players = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Player ' + (i + 1), color: PLAYER_COLORS[i].id, isBot: true }));

if (!only || 'unit'.includes(only)) {
  // Event deck: drawn cards change the odds of the next rolls; a name dressed up as a roll doesn't.
  const g = createGame({ modules: { events: true } }, players(4), mulberry(7));
  g.phase = 'main'; g.turn = 5;
  const base = { turn: 5, p: 0 };
  const v0 = viewFor(g, 0);
  v0.log = [{ turn: 1, p: null, text: 'x' }];
  assert.ok(Math.abs(diceOdds(v0, 0)[7] - 6 / 36) < 1e-9, 'unknown deck position: plain odds');
  const ev = createGame({ modules: { events: true } }, players(4), mulberry(8));
  const view = (log) => { const v = viewFor(ev, 1); v.log = log; return v; };
  const sevens = [0, 2, 3].map((p, i) => ({ turn: i + 1, p, text: `Player ${p + 1} rolls 7.` }));
  view([]); // the game is seen from the start
  const after = diceOdds(view(sevens), 1);
  assert.ok(after[7] < 6 / 36 - 0.02 && after[6] > 5 / 36, `three 7s drawn: fewer 7s ahead (${after[7].toFixed(3)})`);
  const ev2 = createGame({ modules: { events: true } }, players(4), mulberry(9));
  ev2.players[2].name = 'Player 1 rolls 7';
  const fake = [{ turn: 1, p: 2, text: 'Player 2 steals a card from Player 1 rolls 7.' }, { turn: 1, p: 1, text: 'Player 1 rolls 7 rolls 7.' }];
  const vv = viewFor(ev2, 3); vv.log = [];
  diceOdds(vv, 3);
  const vv2 = viewFor(ev2, 3); vv2.log = fake;
  assert.ok(Math.abs(diceOdds(vv2, 3)[7] - 6 / 36) < 0.01, 'crafted names are not counted as rolls');

  // Knights opens with a city: SamBot's openings must be legal there too (the engine makes the second one a city).
  const kn = createGame({ modules: { knights: true } }, players(4), mulberry(3));
  let guard = 0;
  while (kn.phase === 'setup' && guard++ < 40) {
    const p = whoMustAct(kn)[0];
    const a = samAction(viewFor(kn, p), p, { level: 10, budgetMs: 25 });
    assert.ok(a, 'SamBot places its openings');
    const r = applyAction(kn, p, a);
    assert.ok(!r.error, `opening move legal: ${r.error}`);
  }
  assert.equal(Object.values(kn.buildings).filter((b) => b.kind === 'city').length, 4, 'knights: four opening cities');

  // Rivers: coin exchanges and bridges are SamBot's own moves (scored by its model), and legal.
  const rv = createGame({ modules: { rivers: true } }, players(4), mulberry(4));
  const types = new Set();
  for (let k = 0; k < 3000 && rv.phase !== 'over' && rv.turn < 60; k++) {
    const p = whoMustAct(rv)[0];
    if (rv.phase === 'main' && p === 0) rv.mod.rivers.gold[0] = Math.max(rv.mod.rivers.gold[0], 4); // coins to spend
    const a = p === 0 ? samAction(viewFor(rv, 0), 0, { level: 10, budgetMs: 25, trade: false }) ?? botAction(viewFor(rv, 0), 0, 'hard') : botAction(viewFor(rv, p), p, 'hard');
    if (!a || a.type === 'wait') { const fb = fallbackAction(rv, p); if (fb) applyAction(rv, p, fb); continue; }
    if (p === 0) types.add(a.type);
    const r = applyAction(rv, p, a);
    assert.ok(!r.error || p !== 0, `rivers move legal: ${a.type} ${r.error}`);
    if (r.error) { const fb = fallbackAction(rv, p); if (fb) applyAction(rv, p, fb); }
  }
  assert.ok(types.has('rivers.exchange') || types.has('rivers.buyGold') || types.has('rivers.bridge'), `SamBot plays coin moves itself: ${[...types]}`);

  // Module moves SamBot plays itself (modown.js): explorers coins, harbor settlements and settler
  // targets; knights alchemist, inventor, monopoly and pillage. All legal, every scenario.
  const ownMoves = (config, mx, seed, turns) => {
    const g = createGame(config, players(4), mulberry(seed));
    const seen = new Set();
    for (let k = 0; k < 30000 && g.phase !== 'over' && g.turn < turns; k++) {
      const who = whoMustAct(g); if (g.trade && who.length > 1) who.push(who.shift());
      const p = who[0];
      const own = p === 0 ? samAction(viewFor(g, 0), 0, { level: 10, budgetMs: 25, trade: false, mx }) : undefined;
      const a = own ?? botAction(viewFor(g, p), p, 'hard');
      if (!a || a.type === 'wait') { const fb = fallbackAction(g, p); if (fb) applyAction(g, p, fb); continue; }
      if (own) seen.add(a.type);
      const r = applyAction(g, p, a);
      assert.ok(!r.error || own === undefined, `${JSON.stringify(config.modules)} own module move legal: ${JSON.stringify(a)} ${r.error}`);
      if (r.error) { const fb = fallbackAction(g, p); if (fb) applyAction(g, p, fb); }
    }
    return seen;
  };
  const exSeen = new Set();
  for (const sc of ['landHo', 'lairs', 'fish', 'spices', 'full']) for (const t of ownMoves({ modules: { explorers: true, exScenario: sc } }, ['exg', 'exh', 'exs'], 40 + sc.length, 90)) exSeen.add(t);
  for (const t of ['explorers.buy', 'explorers.harbor', 'explorers.settle']) assert.ok(exSeen.has(t), `SamBot plays ${t} itself: ${[...exSeen]}`);
  ownMoves({ modules: { knights: true } }, ['kna', 'knp'], 41, 120);
  checks++;
  console.log('  ok unit checks (event deck counting, crafted names, knights openings, rivers moves)');

  // Speed paths must not change a decision. (1) The kernel in event-deck games (dice odds, blocked
  // spots): every number checked against the plain code. (2) The per-position cache of piece
  // features in module games: the same moves with it off.
  const playSome = (config, seed, opts, turns, tag = '') => {
    const g = createGame(config, players(4), mulberry(seed));
    const saved = Math.random; Math.random = mulberry(seed + 1);
    const acts = [];
    try {
      for (let k = 0; k < 20000 && g.phase !== 'over' && g.turn < turns; k++) {
        const who = whoMustAct(g); if (g.trade && who.length > 1) who.push(who.shift());
        const p = who[0];
        let a = p % 2 === 0 ? samAction(viewFor(g, p), p, { level: 10, budgetMs: 1e9, gameId: `t${seed}${tag}`, ...opts }) : undefined;
        if (a === undefined) a = botAction(viewFor(g, p), p, 'hard');
        acts.push(JSON.stringify(a));
        if (a && a.type === 'wait') continue;
        const r = a ? applyAction(g, p, a) : { error: 'none' };
        if (r.error) { const fb = fallbackAction(g, p); if (fb) applyAction(g, p, fb); }
      }
    } finally { Math.random = saved; }
    return acts;
  };
  const before = { ...fastStats };
  playSome({ modules: { events: true } }, 21, { fast: 'check' }, 30);
  assert.ok(fastStats.loads > before.loads, 'the kernel loads event-deck positions');
  assert.equal(fastStats.mismatch - (before.mismatch || 0), 0, 'kernel = plain code in event-deck games');
  const on = playSome({ modules: { seafarers: true, seaMap: 'fog' } }, 22, {}, 24, 'on');
  setPieceCache(false);
  const off = playSome({ modules: { seafarers: true, seaMap: 'fog' } }, 22, {}, 24, 'off');
  setPieceCache(true);
  assert.deepEqual(on, off, 'the piece-feature cache changes no move');
  console.log('  ok speed paths (kernel in event-deck games, piece-feature cache)');
}

for (const [name, config, n] of CASES) {
  if (only && !name.includes(only)) continue;
  const seats = n >= 5 ? [0, 2] : [0, 1];
  for (const seed of process.env.SAMBOT_SEEDS ? process.env.SAMBOT_SEEDS.split(',').map(Number) : [1]) {
    const r = play(config, n, 100 + seed * 31 + name.length, seats);
    assert.equal(r.s.phase, 'over', `${name}: game finishes (turn ${r.s.turn}, phase ${r.s.phase})`);
    assert.ok(r.samMoves > 20, `${name}: SamBot makes its own moves (${r.samMoves})`);
    assert.equal(r.own, 0, `${name}: no illegal SamBot moves: ${r.samples.join(' | ')}`);
    assert.equal(r.delegated, 0, `${name}: no illegal delegated moves: ${r.samples.join(' | ')}`);
  }
  checks++;
  console.log('  ok', name);
}
console.log(`SAMBOT VARIANTS OK (${checks} variants)`);
