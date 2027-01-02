// Notes of what SamBot remembers of a game (samNotes, samRecall): a bot in another process that takes over a seat knows
// what the one before it knew. See server/bots.js.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, samNotes, samRecall } from '../shared/bot.js';
import { createBots } from '../server/bots.js';
import { trackHands } from '../shared/sambot/tracker.js';
import { RES } from '../shared/constants.js';
import { mulberry } from './helpers.js';

const ok = (what) => console.log('  ok ' + what), copy = (x) => JSON.parse(JSON.stringify(x));
const table = (config, seed, people = false) => createGame(config, [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: 'c' + i, isBot: !people || i === 0 })), mulberry(seed));
// As on the server: whoever owes an answer to an offer goes before the one who made it.
const next = (s) => { const who = whoMustAct(s), from = s.phase === 'main' && s.trades?.length ? s.current : null; return who.find((p) => p !== from) ?? who[0]; };
const play = (s, p, a) => { if (!a || a.type === 'wait' || applyAction(s, p, a).error) assert.ok(!applyAction(s, p, fallbackAction(s, p)).error); };
const off = (s, id) => { const t = trackHands({ ...viewFor(s, 0), gameId: id }, 0); let e = 0; for (const q of [1, 2, 3]) for (const r of RES) e += Math.abs((t[q][r] || 0) - (s.players[q].hand[r] || 0)) / 2; return e / 3; };
/** Seat 0 is asked as 'kept' all game long; after its turn `at` its notes go to 'next', while 'late' starts with nothing. */
function switched(config, seed, at, each) {
  const s = table(config, seed), G = JSON.stringify(config) + seed; let on = false, last = null, n = 0;
  for (let k = 0; k < 4000 && s.phase !== 'over' && n < 60; k++) {
    const p = next(s), v = viewFor(s, p); let a;
    if (p === 0) {
      const luck = Math.random() * 1e9, as = (id) => { const r = Math.random; Math.random = mulberry(luck); try { return botAction(copy(v), 0, 'sam10', { gameId: G + id }); } finally { Math.random = r; } };
      a = as('kept');
      if (on) { n++; const b = as('next'), c = as('late'); each({ s, a, b, c, ids: ['kept', 'next', 'late'].map((x) => G + x), n }); }
      if (!on && s.turn >= at && a?.type === 'endTurn') { last = copy(samNotes(v, 0, G + 'kept')); assert.ok(last); assert.equal(samRecall(copy(v), 0, last, G + 'next'), true, JSON.stringify(last)); on = true; }
    } else a = botAction(v, p, 'hard');
    play(s, p, a);
  }
  return { s, last };
}

const real = Math.random; Math.random = mulberry(77);
{ // ---- the count after a switch
  const e = { kept: 0, next: 0, late: 0 }; let n = 0, same = 0, moves = 0, size = 0, told = 0;
  for (let g = 0; g < 10; g++) { const { last } = switched({}, 100 + g, 24, ({ s, a, b, ids, n: k }) => {
    moves++; if (JSON.stringify(a) === JSON.stringify(b)) same++;
    if (k > 12) return; // soon after the switch
    n++; ['kept', 'next', 'late'].forEach((w, i) => { e[w] += off(s, ids[i]); });
  }); size = Math.max(size, JSON.stringify(last).length); told += last.answers?.length || 0; }
  for (const k in e) e[k] /= n;
  assert.ok(told > 20, `${told} answers to offers learned from`);
  assert.ok(e.next <= e.kept + 0.03, JSON.stringify(e)); assert.ok(e.late > e.next + 0.2, JSON.stringify(e)); assert.ok(same / moves > 0.97, `${same} of ${moves}`);
  ok(`cards misplaced a hand soon after a switch: ${e.next.toFixed(2)} with notes, ${e.kept.toFixed(2)} without a switch, ${e.late.toFixed(2)} with nothing; the same move ${same} times of ${moves}; notes up to ${size} bytes`);
}
{
  let all = 0, same = 0, size = 0; const worst = [];
  for (const m of ['seafarers', 'knights', 'explorers', 'fishing', 'rivers', 'caravans', 'wagons', 'raids', 'events']) {
    let a1 = 0, s1 = 0; const e = [0, 0];
    for (const seed of [3, 4]) {
      const { s, last } = switched({ modules: { [m]: true } }, seed, 8, ({ s, a, b, ids }) => { a1++; if (JSON.stringify(a) === JSON.stringify(b)) s1++; if (m !== 'knights') { e[0] += off(s, ids[0]); e[1] += off(s, ids[1]); } });
      assert.ok(last, `${m} ${seed}: turn ${s.turn}, ${s.phase}`); size = Math.max(size, JSON.stringify(last).length);
    }
    assert.ok(a1 > 20, m); assert.ok(e[1] / a1 <= e[0] / a1 + 0.1, `${m}: ${e.map((x) => x / a1)}`); all += a1; same += s1; worst.push([s1 / a1, m]);
  }
  worst.sort((a, b) => a[0] - b[0]); assert.ok(worst[0][0] > 0.9, String(worst[0]));
  ok(`all expansions: the same move ${same} times of ${all}, least in ${worst[0][1]} (${Math.round(100 * worst[0][0])}%); notes up to ${size} bytes`);
}
{ // ---- notes that are wrong
  const { s, last } = switched({ modules: { events: true } }, 9, 20, () => {}), v = viewFor(s, 0);
  const then = { ...copy(v), players: copy(v.players).map((p) => ({ ...p, handCount: 60 })) };
  assert.equal(samRecall(then, 0, last, 'good'), true);
  const before = JSON.stringify(samNotes(v, 0, 'good'));
  const spoil = { 'no notes': () => null, 'a text': () => 'x', 'no hands': (n) => ({ ...n, hands: undefined }), 'a hand of text': (n) => { n.hands.hands[1] = 'x'; }, 'less than no cards': (n) => { n.hands.hands[1].wood = -3; }, 'more cards than held': (n) => { n.hands.hands[1].wood = 90; }, 'a text for a number': (n) => { n.hands.hands[1].wood = '1'; }, 'nothing for a number': (n) => { n.hands.hands[1].wood = null; }, 'a tenth seat': (n) => { n.hands.hands[9] = { ...n.hands.hands[1] }; }, 'a strange seat': (n) => { n.hands.hands.length = { ...n.hands.hands[1] }; }, 'the future': (n) => { n.hands.owner = { turn: 9999, p: 0 }; }, 'a strange deck': (n) => { n.deck.drawn = [1, 2]; }, 'a strange opening': (n) => { n.openings = { 1: { pips: 1e9, kinds: 1, rel: 1 } }; }, 'strange answers': (n) => { n.answers = [[1, 1, [99, 1]]]; }, 'too many answers': (n) => { n.answers = Array(101).fill([1, 1, [0, 1]]); }, 'strange offers': (n) => { n.offers = { turn: 1, now: [[{ __x: 1 }, {}]], before: [] }; }, 'no list': (n) => { n.offers = { turn: 1, now: 5, before: [] }; } };
  for (const [what, f] of Object.entries(spoil)) { const n = copy(last), m = f(n); assert.equal(samRecall(then, 0, m === undefined ? n : m, 'good'), false, what); assert.equal(JSON.stringify(samNotes(v, 0, 'good')), before, what + ': nothing may change'); }
  assert.ok(!/P\d/.test(JSON.stringify(last)), 'no names, no lines of the log');
  ok(`${Object.keys(spoil).length} kinds of wrong notes are refused, and the bot's own memory stays`);
}
Math.random = real;
{ // ---- who gets which notes (server/bots.js), with a helper played by the test
  const s = table({}, 5), sent = []; let up = true, visit = 1, reply = null;
  const helper = { on: true, ready: () => up, visit: () => visit, stats: () => undefined, ask(q) { sent.push(q.notes); if (!reply) { q.fail(); return true; } q.then({ type: 'endTurn' }, reply); return true; } };
  const bots = createBots({ botStart: () => ({ act: null, done: true }), think: (job, alive, then) => then(job.act), isSam: () => true, off: true, helper });
  const ask = (turn, gameId = 'a') => { const v = viewFor(s, 0); v.turn = turn; return new Promise((done) => bots.ask(() => v, 0, 'sam10', { gameId }, () => true, done, done)); };
  reply = { x: 1 }; await ask(1); await ask(2); assert.deepEqual(sent, [undefined, undefined], 'its own notes do not come back');
  visit = 2; reply = { x: 2 }; await ask(3); assert.deepEqual(sent[2].mem, { x: 1 }); assert.equal(sent[2].then.turn, 2, 'the newest'); await ask(4); assert.equal(sent[3], undefined, 'once');
  assert.deepEqual(Object.keys(sent[2].then.players[1]).sort(), ['devCount', 'handCount', 'soldiers']);
  visit = 3; await ask(40); assert.equal(sent[4], undefined, 'too old');
  visit = 4; await ask(41, 'b'); assert.equal(sent[5], undefined, 'another game'); bots.forget('a'); await ask(41); assert.equal(sent[6], undefined, 'the game is over');
  ok('the newest notes, once, to whoever did not write them; not old ones, not after the game'); bots.stop();
}
console.log('BOT NOTES OK');
