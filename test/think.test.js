// The strongest bot live: botStart (shared/bot.js) run in slices by think (shared/think.js), as the server and the practice page do.
import assert from 'node:assert/strict';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction, botStart } from '../shared/bot.js';
import { think, thinkLimit, THINK_MS } from '../shared/think.js';

const rng = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
Math.random = rng(5);
const seats = (n) => Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: true }));
const run = (job, alive = () => true, limit) => new Promise((ok) => think(job, alive, ok, () => ok('gone'), limit));

// 1. A game with one of them: sliced moves are the moves asked for at once, legal, and other work goes on meanwhile.
const s = createGame({}, seats(4), rng(3)), lag = monitorEventLoopDelay({ resolution: 5 });
let long = 0, moves = 0, worst = 0;
lag.enable();
for (let k = 0; k < 900 && s.phase !== 'over' && s.turn < 60; k++) {
  const who = whoMustAct(s), from = s.trades?.length ? s.current : null, p = who.find((i) => i !== from) ?? who[0];
  let a;
  if (p === 0) {
    const t = Date.now(), job = botStart(viewFor(s, 0), 0, 'sam10max', { gameId: 'think' });
    if (!job.done) long++;
    a = await run(job, undefined, !job.done && long === 2 ? 0 : undefined); worst = Math.max(worst, Date.now() - t);
  } else a = botAction(viewFor(s, p), p, 'hard');
  if (a?.type === 'wait') a = whoMustAct(s).length > 1 ? null : fallbackAction(s, p);
  const r = a ? applyAction(s, p, a) : { error: 'none' };
  if (p === 0 && a) { moves++; assert.ok(!r.error, `legal: ${JSON.stringify(a)} ${r.error}`); }
  if (r.error) applyAction(s, p, fallbackAction(s, p));
}
lag.disable();
assert.ok(long > 0, 'some moves are thought about');
console.log(`     ${moves} moves, ${long} thought about, the longest ${worst} ms; the event loop's longest wait ${Math.round(lag.max / 1e6)} ms`);
assert.ok(worst < THINK_MS + 1500, 'the time limit holds');

// 2. Out of time: the best move so far (the second one above was cut short, and was legal). The game moved on: no move at all.
{
  let n = 0;
  const endless = () => ({ act: 'best', done: false, step() { const t = performance.now(); while (performance.now() - t < 2); } });
  assert.equal(await run(endless(), () => true, 40), 'best');
  assert.equal(await run(endless(), () => ++n < 3), 'gone');
}
// 3. With modules or at 5 seats it is the max mode, at once.
for (const [n, config] of [[5, {}], [4, { modules: { knights: true } }]]) { const g = createGame(config, seats(n), rng(9)), p = whoMustAct(g)[0]; assert.ok(botStart(viewFor(g, p), p, 'sam10max', { gameId: 'x' }).done); }
// A turn's thinking has a limit too: twenty slow moves don't reach the clock.
for (const total of [30e3, 60e3, null]) {
  let gone = 0, thought = 0;
  for (let k = 0; k < 20; k++) { const ms = thinkLimit(thought, gone, total); thought += ms; gone += ms + 700; }
  assert.ok(thought < 16e3 && (!total || gone < total), `${total}: ${gone}`);
}
console.log('THINK OK');
