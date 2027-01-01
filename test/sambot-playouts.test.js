// SamBot's playouts of close moves (shared/sambot/playout.js, option playouts): off by default, fair, and move for
// move those of the C++ they were measured with.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction, totalVp } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { samAction, samReset, samSecond, samStart, samMemories } from '../shared/sambot/index.js';
import { playoutStats } from '../shared/sambot/playout.js';
import { mulberry } from './helpers.js';

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const TWO = { n1: 3, n2: 5, turns: 8, mine: true, others: true };
const PLAY = TWO;
const OFTEN = { ...PLAY, n1: 2, n2: 2, always: true }; // at every choice, for the tests that need many
// The C++'s game with these playouts in seat 0 against three hard bots: catanai/native/playout-fixture.mjs prints this line.
const CPP_TWO = {"seed":10,"winner":0,"vps":[10,4,4,5],"moves":303,"turns":"ef318403 4e30e0bc 7a429ad8 8d418314 7cdfa06b a0ccf1c8 201e5ab9 8779aa24 2b9b6588 667f4e84 e003fee5 1718c13e 37d08b82 43a7d3f0 0dbb3956 31467460 bd16c2ad af768c06 1a8f8dfa b93174eb 1ce78507 60297737 520de657 9143d04e 48b0e53c d51935b5 f043ffd8 2b4fdc78 794f140c b4dc09aa 1fa91009 cfb54c8a 7a116496 5f113dbc 3ef6c2c2 095e4fde bdf3ab86 7e494e8b"};
// The same with the race (playout-fixture.mjs 10 race).
const RACE = { ...PLAY, race: 2, cap: 40, lead: 0.04 };
const CPP_RACE = {"seed":10,"winner":0,"vps":[10,3,4,5],"moves":302,"turns":"ef318403 4e30e0bc 7a429ad8 8d418314 7cdfa06b a0ccf1c8 201e5ab9 8779aa24 2b9b6588 667f4e84 e003fee5 1718c13e 37d08b82 43a7d3f0 0dbb3956 31467460 bd16c2ad af768c06 1a8f8dfa b93174eb 1ce78507 45c79370 520de657 9143d04e 48b0e53c 8e302b87 f043ffd8 2b4fdc78 794f140c fc58366c 0b78877b cfb54c8a 7a116496 68f32a0f ad4cadbc 095e4fde dca95f67 3a34d5d4"};

// The same with my own seat at full strength, for the whole playout and for three turns (playout-fixture.mjs SEED full, SEED turns).
const FULL = { ...PLAY, full: { samples: 16 } }, CPP_FULL = {"seed":11,"winner":0,"vps":[10,3,5,5],"moves":450,"turns":"9fdb5725 b608ab4d 7a429ad8 7a90dd5a aab62a50 4dfc1477 02a751a8 8779aa24 2b9b6588 cb2281d8 f29a1336 84f79675 37d08b82 d2e710bd c7819366 d8e520d1 0829df1a dabb392f c80f47bc e3aceda6 f5aef7b0 3ae87d08 42de910e 9143d04e d12145a6 e2e37539 9e5afebd eadb8e0f 63266886 a08db76e dcd4e146 2c858568 db0d9d56 f661d30a 3122a3b2 d1209fb8 ae71142e 2a6164ff c448dacb c8d3ed2a d2cd4560 820a5d63 cca54382 dc4baa59 e1f2405a 4c3b417f 4f10079b 9e3be7dd b9811f26 607ac612"};
const SOME = { ...PLAY, full: { samples: 16, turns: 3 } }, CPP_SOME = {"seed":11,"winner":0,"vps":[10,3,5,5],"moves":450,"turns":"9fdb5725 b608ab4d 7a429ad8 7a90dd5a aab62a50 4dfc1477 02a751a8 8779aa24 2b9b6588 cb2281d8 f29a1336 84f79675 37d08b82 d2e710bd c7819366 d8e520d1 0829df1a dabb392f c80f47bc e3aceda6 f5aef7b0 3ae87d08 42de910e 9143d04e d12145a6 e2e37539 9e5afebd eadb8e0f 63266886 a08db76e dcd4e146 2c858568 db0d9d56 f661d30a 3122a3b2 d1209fb8 ae71142e 2a6164ff c448dacb c8d3ed2a d2cd4560 820a5d63 cca54382 dc4baa59 e1f2405a 4c3b417f 4f10079b 9e3be7dd b9811f26 607ac612"};

const hash = (t) => { let h = 0x811C9DC5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193); return (h >>> 0).toString(16).padStart(8, '0'); };
const real = Math.random;
let runs = 0;
const table = (k) => Array.from({ length: k }, (_, i) => ({ name: 'Player ' + (i + 1), color: ['crimson', 'cobalt', 'amber', 'ivory', 'jade'][i], isBot: true }));

/**
 * One game, stepped as the lab does (catanai/web/play.mjs playGame): the dice and steals of a move depend on the
 * seed, the turn and the move alone. bot(view, game): seat 0's move; the rest are hard bots. A generator: it stops
 * after every move of seat 0.
 */
function* play(seed, bot, { seats = 4, config = {}, trace = [], turns = 600 } = {}) {
  const s = createGame(config, table(seats), mulberry(seed)), g = { s, id: `po${++runs}`, trace, refused: 0 };
  const view = (p) => { const v = viewFor(s, p); v.gameId = g.id; return v; };
  let turn = -1, cnt = {};
  const luck = (p, a) => {
    if (turn !== s.turn) { turn = s.turn; cnt = {}; }
    const k = cnt[a.type] = (cnt[a.type] || 0) + 1;
    let h = 0; for (let i = 0; i < a.type.length; i++) h = Math.imul(h ^ a.type.charCodeAt(i), 0x01000193);
    Math.random = mulberry(Math.imul(seed, 0x2545F491) ^ Math.imul(s.turn + 1, 0x27D4EB2F) ^ Math.imul(k, 0x165667B1) ^ h);
    try { return applyAction(s, p, a); } finally { Math.random = real; }
  };
  while (s.phase !== 'over' && s.turn < turns) {
    const who = whoMustAct(s);
    if (s.trade && who.length > 1) who.push(who.shift());
    for (const p of who) for (let again = s.phase !== 'over'; again;) {
      again = false;
      if (!whoMustAct(s).includes(p)) continue;
      const a = (p === 0 ? bot(view(p), g) : undefined) ?? botAction(view(p), p, 'hard', { gameId: g.id });
      if (a.type === 'wait') continue;
      trace.push(`${s.turn}/${p}${JSON.stringify(a)}`);
      const r = luck(p, a);
      if (r.error) { if (p === 0) g.refused++; applyAction(s, p, fallbackAction(s, p)); }
      again = !r.error && p === 0 && a.type === 'offerTrade' && samSecond(view(0), 0);
      if (p === 0) yield g;
    }
  }
  return g;
}
const whole = (it) => { let x; do x = it.next(); while (!x.done); return x.value; };
const sam = (more = {}) => (v) => samAction(v, 0, { level: 10, ...more });
const fresh = () => { resetBot(); samReset(); };

// ---------------------------------------------------------------- off by default, and only where they are known
fresh();
playoutStats.log = [];
whole(play(3, sam(), { turns: 25 }));
assert.equal(playoutStats.log.length, 0);
whole(play(3, sam({ playouts: PLAY }), { turns: 12, config: { modules: { seafarers: true } } }));
whole(play(3, sam({ playouts: PLAY }), { turns: 12, config: { modules: { fishing: true } } }));
whole(play(3, sam({ playouts: PLAY }), { turns: 12, seats: 5 }));
whole(play(3, sam({ playouts: PLAY, level: 9 }), { turns: 12 }));
assert.equal(playoutStats.log.length, 0);
ok('no playouts unless asked for, nor with modules, Seafaring, 5 players or lower levels');

// ---------------------------------------------------------------- the C++'s games
for (const [CPP, PLAY] of [[CPP_TWO, TWO], [CPP_RACE, RACE], [CPP_FULL, FULL], [CPP_SOME, SOME]]) {
  fresh();
  playoutStats.log = [];
  const trace = [], g = whole(play(CPP.seed, sam({ playouts: PLAY, robdots: 0, roadguard: 0 }), { trace })) /* the C++ has neither rule */, by = new Map();
  for (const l of trace) { const t = l.split('/')[0]; by.set(t, [...(by.get(t) || []), l]); }
  const want = CPP.turns.split(' '), got = [...by.values()].map((l) => hash(l.join('\n')));
  const at = got.findIndex((h, i) => h !== want[i]);
  assert.equal(at, -1, `turn ${[...by.keys()][at]} differs from the C++: ${([...by.values()][at] || []).join('  ')}`);
  assert.deepEqual([g.s.winner, g.s.players.map((_, i) => totalVp(g.s, i)), trace.length, got.length], [CPP.winner, CPP.vps, CPP.moves, want.length]);
  assert.ok(playoutStats.log.length > 3, 'moves were played out');
  assert.equal(g.refused, 0);
  ok(`the C++'s ${trace.length} moves, ${playoutStats.log.length} decisions played out, all legal`);
  const plain = [];
  whole(play(CPP.seed, sam(), { trace: plain }));
  assert.notDeepEqual(plain, trace);
  ok('the playouts change moves of that game');
}

// ---------------------------------------------------------------- memories, luck and the view stay as they are
const text = (x) => JSON.stringify(x, (k, v) => (v instanceof Map ? ['M', ...v] : v instanceof Set ? ['S', ...v] : v));
{
  fresh();
  let jobs = 0, used = 0, how = OFTEN;
  const bot = (v) => {
    const seen = text(v), j = samStart(v, 0, { level: 10, playouts: how });
    if (j.done) return j.act;
    const before = text(samMemories());
    Math.random = () => { used++; return real(); };
    try { while (!j.step(1)); } finally { Math.random = real; }
    assert.equal(text(samMemories()), before, 'a memory changed');
    assert.equal(text(v), seen, 'the view changed');
    jobs++;
    return j.act;
  };
  whole(play(21, bot, { turns: 45 }));
  how = FULL; whole(play(22, bot, { turns: 30 }));
  assert.ok(jobs > 3);
  assert.equal(used, 0);
  ok(`${jobs} decisions leave the memories, the view and Math.random alone`);
}

// ---------------------------------------------------------------- hidden cards
{
  fresh();
  let tried = 0;
  const bot = (v, g) => {
    const o = { level: 10, playouts: OFTEN };
    const j = samStart(v, 0, o);
    if (j.done) return j.act;
    while (!j.step(1));
    // The same position with the others' cards changed: other hands of the same sizes, other action cards, another deck.
    const t = JSON.parse(JSON.stringify(g.s)), rnd = mulberry(g.s.turn);
    const mix = (l) => { for (let i = l.length - 1; i > 0; i--) { const k = Math.floor(rnd() * (i + 1)); [l[i], l[k]] = [l[k], l[i]]; } return l; };
    const cards = mix(t.players.slice(1).flatMap((pl) => Object.keys(pl.hand).flatMap((r) => Array(pl.hand[r]).fill(r))));
    for (const pl of t.players.slice(1)) { const size = Object.values(pl.hand).reduce((a, b) => a + b, 0); for (const r in pl.hand) pl.hand[r] = 0; for (const r of cards.splice(0, size)) pl.hand[r]++; }
    const devs = mix([...t.devDeck, ...t.players.slice(1).flatMap((pl) => pl.dev.map((c) => c.type))]);
    for (const pl of t.players.slice(1)) for (const c of pl.dev) c.type = devs.pop();
    t.devDeck = devs;
    const w = viewFor(t, 0); w.gameId = g.id;
    const k = samStart(w, 0, o);
    while (!k.step(1));
    assert.deepEqual(k.act, j.act);
    tried++;
    return j.act;
  };
  whole(play(33, bot, { turns: 40 }));
  assert.ok(tried > 3);
  ok(`other hidden cards, the same move (${tried} decisions)`);
}

// ---------------------------------------------------------------- slices, with another game in between
{
  const alone = [31, 32].map((seed) => { fresh(); const trace = []; whole(play(seed, sam({ playouts: OFTEN }), { trace, turns: 30 })); return trace; });
  fresh();
  const out = [[], []];
  const other = play(32, (v) => { const j = samStart(v, 0, { level: 10, playouts: OFTEN }); while (!j.step(4)); return j.act; }, { trace: out[1], turns: 30 });
  let sliced = 0;
  whole(play(31, (v) => {
    const j = samStart(v, 0, { level: 10, playouts: OFTEN });
    while (!j.done) { assert.ok(j.act && j.act.type, 'a move to play at any time'); j.step(2); other.next(); sliced++; }
    return j.act;
  }, { trace: out[0], turns: 30 }));
  whole(other);
  assert.ok(sliced > 5);
  assert.deepEqual(out, alone);
  ok(`${sliced} slices with another game's moves in between: the same moves`);
}

// ---------------------------------------------------------------- the server starts again in the middle of a game
{
  fresh();
  playoutStats.log = [];
  const bot = (v, g) => { if (g.s.turn > 20 && !g.again) { g.again = true; playoutStats.log = []; samReset(); g.id += 'b'; v.gameId = g.id; } return sam({ playouts: OFTEN })(v); };
  const g = whole(play(41, bot, { turns: 60 }));
  assert.equal(g.refused, 0);
  assert.ok(playoutStats.log.length > 0);
  ok('after a restart: legal moves');
}

console.log(`SamBot playouts: ${n} checks OK`);
