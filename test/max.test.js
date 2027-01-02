// The stronger Max (server/max, SAMBOT_MAX=3): off by default, only where it belongs, the page knows nothing of it, and any error leaves today's Max.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import * as classic from '../shared/bot-classic.js';
import { botStart } from '../shared/bot.js';
import { think } from '../shared/think.js';
import { createBots } from '../server/bots.js';
import { createMax, SET } from '../server/max/index.js';
import { mulberry } from './helpers.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), ok = (what) => console.log('  ok ' + what), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const table = (seed = 5, config = {}, n = 4) => createGame(config, Array.from({ length: n }, (_, i) => ({ name: 'P' + i, color: 'c' + i, isBot: i > 0 })), mulberry(seed));
const make = (o) => createBots({ botStart: classic.botStart, think, isSam: classic.isSam, off: false, log: () => {}, limitMs: 60e3, ...o });
const ask = (bots, s, gameId, opts = {}) => new Promise((done) => { const p = whoMustAct(s)[0]; bots.ask((raw) => viewFor(s, p, { raw }), p, 'sam10max', { gameId, ...opts }, () => true, done, () => done('gone')); });
const direct = (s, gameId, max) => { const p = whoMustAct(s)[0], v = viewFor(s, p), o = max?.of(v, {}), job = botStart(v, p, 'sam10max', { gameId, ...(o && { max: o }) }); while (!job.done) job.step(8); return job.act; };
const play = (s, a) => { const p = whoMustAct(s)[0]; if (!a || a.type === 'wait' || applyAction(s, p, a).error) { assert.ok(!a || a.type === 'wait', 'illegal: ' + JSON.stringify(a)); applyAction(s, p, fallbackAction(s, p)); } };
/** The moves of a game's start, asked from f. */
const moves = async (f, n = 14, s = table()) => { const l = []; for (let i = 0; i < n; i++) { const a = await f(s); l.push(JSON.stringify(a)); play(s, a); } return l; };

{ // the page
  const files = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : /\.(js|html)$/.test(e.name) ? [`${d}/${e.name}`] : []));
  for (const f of [...files('public'), ...files('shared')]) assert.ok(!/from '[^']*server\/|import\('[^']*server\/|useJudge\(judge/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), f);
  ok('the page loads nothing of it');
}
const max = createMax(), strong = await moves((s) => direct(s, 'a', max)), today = await moves((s) => direct(s, 'b'));
assert.notDeepEqual(strong, today);
{
  const off = make({ max3: false }), on = make({ max3: true });
  assert.deepEqual(await moves((s) => ask(off, s, 'c')), today); assert.deepEqual(await moves((s) => ask(on, s, 'c')), strong);
  assert.equal(on.stats().failed, 0); off.stop(); on.stop(); ok('off: today\'s Max; on: the stronger one, from the thread');
  delete process.env.SAMBOT_MAX; const plain = make(); assert.equal(JSON.stringify(await ask(plain, table(), 'd')), today[0]); plain.stop(); ok('off by default');
}
{
  const s = table();
  assert.ok(max.of(viewFor(s, 0), {})); assert.equal(max.of(viewFor(s, 0), { ratings: [1, 2, 3, 4] }), null, 'ranked');
  for (const [why, x] of [['3 seats', table(5, {}, 3)], ['5 seats', table(5, {}, 5)], ['a module it was not taught', table(5, { modules: { raids: true } })], ['another target', table(5, { vpTarget: 12 })]]) assert.equal(max.of(viewFor(x, 0), {}), null, why);
  ok('only unranked base games with four players, to 10 points');
  for (const m of Object.keys(SET.also)) {
    const on = { modules: { [m]: true } }; assert.ok(max.of(viewFor(table(5, on), 0), {}), m); assert.equal(max.of(viewFor(table(5, { ...on, vpTarget: 14 }), 0), {}), null, m + ' to 14');
    const t = table(6, on); let n = 0, differ = 0;
    for (; n < 120 && t.phase !== 'over'; n++) { const a = direct(t, 'm' + m, max), b = direct(t, 'n' + m); if (JSON.stringify(a) !== JSON.stringify(b)) differ++; play(t, a); }
    assert.ok(differ > 0, m);
  }
  assert.equal(max.of(viewFor(table(5, { modules: { events: true, fishing: true } }), 0), {}), null, 'two at once'); ok('and the small expansions, one at a time');
  // the expansions' judge: Knights as it was taught, nothing else
  const kn = (o = {}, n = 4) => table(5, { modules: { knights: true, ...o.modules }, ...(o.vpTarget && { vpTarget: o.vpTarget }), ...(o.variants && { variants: o.variants }) }, n), of = (x, o = {}) => max.of(viewFor(x, 0), o);
  assert.ok(of(kn()).xnet > 0); assert.ok(of(kn()).xntidy); assert.equal(of(kn(), { ratings: [1, 2, 3, 4] }), null, 'ranked');
  for (const [why, x] of [['3 seats', kn({}, 3)], ['5 seats', kn({}, 5)], ['6 seats', kn({}, 6)], ['another target', kn({ vpTarget: 10 })], ['with islands', kn({ modules: { seafarers: true } })], ['with another module', kn({ modules: { fishing: true } })], ['extra build', kn({ variants: { specialBuild: true } })]]) assert.equal(of(x), null, why);
  const s2 = kn(), a = await moves((x) => direct(x, 'k', max), 260, s2), b = await moves((x) => direct(x, 'l'), 260, kn());
  assert.notDeepEqual(a, b); assert.ok(s2.turn > 8, 'turn ' + s2.turn); ok('Knights with four players to 13 points: its own judge, by the rules; other tables and expansions: today\'s Max');
  // the full Explorers map and Wagons in the same way: own weights, own points to win, moves by the rules
  for (const [name, modules, goal] of [['explorers', { explorers: true, exScenario: 'full' }, 17], ['wagons', { wagons: true }, 13]]) {
    const t = (o = {}, n = 4) => table(5, { modules: { ...modules, ...o.modules }, ...(o.vpTarget && { vpTarget: o.vpTarget }) }, n); assert.equal(t().vpTarget, goal); assert.ok(of(t()).xnet > 0, name); assert.equal(of(t(), { ratings: [1, 2, 3, 4] }), null, name + ' ranked');
    for (const [why, x] of [['3 seats', t({}, 3)], ['5 seats', t({}, 5)], ['another target', t({ vpTarget: 10 })]]) assert.ok(of(x) === null, `${name} ${why}`);
    const s3 = t(), a = await moves((x) => direct(x, name + 'a', max), 260, s3), b = await moves((x) => direct(x, name + 'b'), 260, t()); assert.notDeepEqual(a, b, name); assert.ok(s3.turn > 5, `${name} turn ${s3.turn}`);
  }
  assert.ok(of(table(5, { modules: { explorers: true, exScenario: 'landHo' } })) === null, 'another Explorers map'); ok('the full Explorers map and Wagons too; the other Explorers maps: today\'s Max');
}
{
  const errors = console.error; console.error = () => {};
  const bots = make({ max3: { weights: '/nowhere' } }); assert.deepEqual(await moves((s) => ask(bots, s, 'e')), today);
  assert.deepEqual([bots.stats().failed, bots.stats().running], [0, true]); bots.stop(); console.error = errors;
  ok('without its weights today\'s Max plays, and the thread stays');
}
{
  const short = createMax({ restMs: 30 }); let freed = 0;
  assert.deepEqual(await moves(async (s) => { const a = direct(s, 'f', short); await sleep(60); if (!short.network.net) freed++; return a; }), strong);
  assert.equal(freed, 14); ok('the weights go when nobody asks and come back, and the moves are the same');
}
{
  const s = table(7), bots = make({ max3: true }); let n = 0;
  for (; n < 250 && s.phase !== 'over'; n++) play(s, await ask(bots, s, 'g'));
  assert.ok(s.turn > 12, 'turn ' + s.turn); assert.equal(bots.stats().failed, 0); bots.stop(); ok(`it plays on by the rules (${n} moves, turn ${s.turn})`);
}
