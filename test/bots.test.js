// The server's bots (server/bots.js): SamBot thinks in a thread of its own, and a table never waits for ever.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import * as classic from '../shared/bot-classic.js';
import { SAM_LEVEL_IDS } from '../shared/sambot/levels.js';
import { think } from '../shared/think.js';
import { createBots } from '../server/bots.js';

const ok = (what) => console.log('  ok ' + what), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { botStart, isSam, samReady } = classic, quiet = () => {};
const make = (o = {}) => createBots({ botStart, think, isSam, off: false, log: quiet, ...o });
const ask = (bots, s, level, alive = () => true, gameId = 'g', more = {}) => new Promise((done) => { const p = whoMustAct(s)[0]; bots.ask((raw) => viewFor(s, p, { raw }), p, level, { gameId, ...more }, alive, (a) => done([p, a]), () => done('gone')); });
const table = (config = {}) => createGame(config, [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })));

assert.equal(samReady(), false, 'SamBot is not loaded in the main thread');
{
  const bots = make(), s = table();
  assert.equal(bots.stats().running, false);
  await ask(bots, s, 'hard');
  assert.equal(bots.stats().running, false, 'no thread for the Classic bots');
  let n = 0;
  for (; n < 160 && s.phase !== 'over'; n++) { const [p, a] = await ask(bots, s, 'sam7'); if (!a || a.type === 'wait' || applyAction(s, p, a).error) { const f = fallbackAction(s, p); if (f) applyAction(s, p, f); } }
  assert.ok(s.turn > 8, 'the game goes on: turn ' + s.turn);
  assert.equal(bots.stats().asked, n); assert.equal(bots.stats().failed, 0);
  ok(`SamBot plays from its thread (${n} moves, turn ${s.turn})`);
  assert.equal(await ask(bots, s, 'sam7', () => false), 'gone');
  const many = await Promise.all(Array.from({ length: 12 }, (_, i) => ask(bots, table(), 'sam10max', undefined, 'm' + i)));
  assert.ok(many.every(([, a]) => a?.type === 'placeSettlement'));
  ok('a table that moved on is told so; many tables at once are answered');
  bots.stop(); assert.equal(bots.stats().running, false);
}
{
  const bots = make({ idleMs: 300 }), s = table();
  await ask(bots, s, 'sam3'); assert.equal(bots.stats().running, true);
  await sleep(500); assert.equal(bots.stats().running, false, 'the thread ends when nobody asks');
  assert.equal((await ask(bots, s, 'sam3'))[1].type, 'placeSettlement', 'and starts again');
  ok('a quiet server has no bot thread'); bots.stop();
}
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bots-')), file = (n, text) => { fs.writeFileSync(path.join(dir, n), text); return path.join(dir, n); };
  for (const [name, text] of [['crash.mjs', "import { parentPort } from 'node:worker_threads'; parentPort.on('message', () => process.exit(3));"], ['stuck.mjs', "import { parentPort } from 'node:worker_threads'; parentPort.on('message', () => { for (;;); });"], ['broken.mjs', 'not javascript']]) {
    const bots = make({ file: file(name, text), slowMs: 400 }), s = table();
    const two = await Promise.all([ask(bots, s, 'sam10'), ask(bots, s, 'sam10')]);
    assert.ok(two.every(([, a]) => a?.type === 'placeSettlement'), name);
    assert.equal(bots.stats().running, false); assert.equal(bots.stats().failed, 1);
    await ask(bots, s, 'sam10'); assert.equal(bots.stats().running, false, 'not started again at once');
    bots.stop();
  }
  ok('a thread that crashes, hangs or does not start: the Classic hard bot answers');
}
{ // busy is not stuck: as long as the thread gives signs of life, its answer is waited for
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bots-')), 'busy.mjs');
  fs.writeFileSync(f, "import { parentPort } from 'node:worker_threads'; setInterval(() => parentPort.postMessage({ beat: true }), 50); parentPort.on('message', ({ id }) => setTimeout(() => parentPort.postMessage({ id, act: { type: 'late' }, cut: true }), 1500));");
  const bots = make({ file: f, slowMs: 700 });
  assert.equal((await ask(bots, table(), 'sam10'))[1].type, 'late');
  assert.deepEqual([bots.stats().failed, bots.stats().cut, bots.stats().running], [0, 1, true]);
  bots.stop(); ok('a busy thread is waited for');
}
{
  const bots = make({ off: true });
  assert.equal((await ask(bots, table(), 'sam10'))[1].type, 'placeSettlement'); assert.equal(bots.stats().running, false);
  ok('SAMBOT=off: the Classic hard bot plays');
}
{
  const { SAM_LEVELS } = await import('../shared/sambot/index.js');
  assert.deepEqual(SAM_LEVEL_IDS, SAM_LEVELS.map((l) => l.level));
  const full = await import('../shared/bot.js');
  assert.equal(samReady(), true); assert.equal(full.BOT_LEVELS, classic.BOT_LEVELS);
  ok('the list of levels matches the bot');
}
{ // many tables at once: every close choice is thought through as far as when its table is the only one
  const { botStart: full } = await import('../shared/bot.js'), real = Math.random, spots = [];
  let x = 7; const rng = () => (x = (x * 16807) % 2147483647) / 2147483647; Math.random = rng;
  for (let n = 0; spots.length < 8 && n < 40; n++) {
    const s = createGame({}, [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: 'c' + i, isBot: true })), rng);
    for (let k = 0; k < 1500 && s.phase !== 'over'; k++) {
      const p = whoMustAct(s)[0];
      if (s.turn > 3 && s.phase === 'main' && !s.trades?.length && !full(viewFor(s, p), p, 'sam10max', { gameId: `spot${n}.${k}` }).done) { spots.push(s); break; }
      const a = classic.botAction(viewFor(s, p), p, 'hard');
      if (!a || a.type === 'wait' || applyAction(s, p, a).error) applyAction(s, p, fallbackAction(s, p));
    }
  }
  Math.random = real;
  assert.equal(spots.length, 8);
  const noClock = { budgetMs: 300e3 }; // or a slow machine ends the same search at different points
  const bots = make({ limitMs: 300e3 }), alone = []; let t = Date.now();
  for (const [i, s] of spots.entries()) alone.push((await ask(bots, s, 'sam10max', undefined, 'one' + i, noClock))[1]);
  const one = Date.now() - t; t = Date.now();
  const together = await Promise.all(spots.map((s, i) => ask(bots, s, 'sam10max', undefined, 'all' + i, noClock)));
  assert.deepEqual(together.map(([, a]) => a), alone);
  assert.deepEqual([bots.stats().cut, bots.stats().failed], [0, 0]);
  ok(`eight close choices at once get the moves each gets alone (${Date.now() - t} ms together, ${Math.round(one / 8)} ms alone)`);
  const brief = make({ limitMs: 250 }); await ask(brief, table(), 'sam10'); t = Date.now(); // the thread is up
  const quick = await Promise.all(spots.map((s, i) => ask(brief, s, 'sam10max', undefined, 'brief' + i)));
  assert.ok(Date.now() - t < 4000, `${Date.now() - t} ms`); assert.ok(brief.stats().cut > 0);
  quick.forEach(([, a], i) => assert.ok(a && !applyAction(structuredClone(spots[i]), whoMustAct(spots[i])[0], a).error, 'cut short: still a legal move'));
  brief.stop(); ok('out of time: the best move so far');
  let on = true; t = Date.now();
  const many = Promise.all(Array.from({ length: 40 }, (_, i) => ask(bots, spots[i % 8], 'sam10max', () => on, 'gone' + i))); await sleep(300); on = false;
  const left = await many; assert.ok(left.filter((r) => r === 'gone').length > 30 && Date.now() - t < 6000, 'dropped when their games moved on');
  assert.equal(bots.stats().waiting, 0); ok('nothing is thought about for a game that has moved on'); bots.stop();
}
console.log('BOTS OK');
