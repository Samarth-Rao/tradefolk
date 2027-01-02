// A bot's second offer comes in the same step as its first, and neither is taken back while a person can still answer,
// not even by a withdrawal marked `now` (its cards have not changed: see holdCancel in shared/trade-clock.js).
// Runs the real server and the real practice mode with a scripted bot in place of shared/bot.js.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGame, applyAction, whoMustAct, fallbackAction, viewFor } from '../shared/engine.js';
import { botAction, resetBot } from '../shared/bot.js';
import { SAM_LEVELS } from '../shared/sambot/index.js';
import { secondOffer, TRADE_ANSWER_MS } from '../shared/trade-clock.js';
import { mulberry } from './helpers.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = (f) => pathToFileURL(path.join(ROOT, f)).href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offers-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what, ms = 60000) => { const end = Date.now() + ms; for (;;) { const x = await f(); if (x) return x; assert.ok(Date.now() < end, 'timed out: ' + what); await sleep(40); } };

{ // the helper: one extra question, only after an offer that went through
  const offer = { type: 'offerTrade' }, run = (a, r, next) => { let asked = 0; const made = []; secondOffer(a, r, () => { asked++; if (next === 'throw') throw new Error('expected in this test'); return next; }, (b) => made.push(b)); return [asked, made.length]; };
  assert.deepEqual(run(offer, { ok: true }, { type: 'offerTrade', n: 2 }), [1, 1], 'a second offer is made, and no third is asked for');
  for (const b of [{ type: 'wait' }, { type: 'cancelTrade', now: true }, { type: 'endTurn' }, null, undefined]) assert.deepEqual(run(offer, { ok: true }, b), [1, 0], 'anything else is dropped');
  assert.deepEqual(run(offer, { error: 'no' }, offer), [0, 0], 'a refused offer has no follow-up');
  assert.deepEqual(run({ type: 'endTurn' }, { ok: true }, offer), [0, 0]);
  assert.deepEqual(run(null, null, offer), [0, 0]);
  const err = console.error; console.error = () => {};
  try { assert.deepEqual(run(offer, { ok: true }, 'throw'), [1, 0], 'a bot error does not undo the first offer'); } finally { console.error = err; }
  ok('one follow-up question, offers only');
}

// The scripted bot. Seat 1 offers two deals, then keeps trying to withdraw the first, soon marked now: held while an answer is due.
// It leaves its calls in globalThis.__calls. Every other move is the engine's default one.
fs.writeFileSync(path.join(tmp, 'bot.js'), `
import { fallbackAction, tradesOf } from '${url('shared/engine.js')}';
export const BOT_LEVELS = [{ id: 'normal', label: 'x' }], BOT_PRESETS = BOT_LEVELS, DEFAULT_BOT = 'normal', botLabel = (x) => x, resetBot = () => {}, isSam = () => false, samReady = () => true;
const RES = ['wood', 'brick', 'wool', 'grain', 'stone'];
let made = 0, cancels = 0;
export function botAction(v, p) {
  if (p !== 1 || v.phase !== 'main' || v.current !== p) return fallback(v, p);
  const have = RES.find((r) => v.hand[r]), want = RES.filter((r) => r !== have), open = tradesOf(v).length;
  if (have && made < 3 && (made || !open)) { made++; if (made < 3) return { type: 'offerTrade', give: { [have]: 1 }, get: { [want[made]]: 1 } }; return { type: 'wait' }; }
  if (made && open === 2) { cancels++; return { type: 'cancelTrade', id: tradesOf(v)[0].id, ...(cancels > 3 ? { now: true } : {}) }; }
  if (made && open) return { type: 'wait' };
  return fallback(v, p);
}
export const botStart = (v, p) => ({ act: botAction(v, p), done: true, step: () => true });
function fallback(v, p) {
  if (v.phase === 'main') return v.current === p ? { type: 'endTurn' } : null;
  return null; // server and practice mode then use the engine's default move
}
`);
for (const f of ['engine.js', 'timers.js', 'trade-clock.js']) fs.writeFileSync(path.join(tmp, f), `export * from '${url('shared/' + f)}';\n`);

// What a watcher sees: open offers per update, from the first offer until the first offer is withdrawn.
function check(seen, where) {
  const counts = seen.map((v) => v.trades.length), first = counts.findIndex((c) => c > 0);
  assert.ok(first >= 0, where + ': the bot offered');
  assert.equal(counts[first], 2, where + ': both offers arrive together');
}

{ // the server
  const port = 41000 + Math.floor(Math.random() * 8000), B = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: path.join(tmp, 'data'), HEXSTEAD_ENGINE_DIR: tmp, NO_OPEN: '1', PUBLIC_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((ready, fail) => { const t = setTimeout(() => fail(new Error('server did not start')), 30000); proc.stdout.on('data', (d) => { if (/running on/.test(d)) { clearTimeout(t); ready(); } }); proc.on('exit', (c) => fail(new Error('server exited ' + c))); });
    const post = async (p, body) => (await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    const room = await post('/api/rooms', { name: 'Host' });
    const act = (action) => post(`/api/rooms/${room.roomId}/action`, { token: room.token, action });
    for (let i = 0; i < 2; i++) await act({ type: 'lobby.addBot' });
    const st = await act({ type: 'lobby.start' });
    assert.ok(!st.error, st.error);
    const seen = [];
    let shownAt = 0;
    await until(async () => {
      const { view: v } = await (await fetch(`${B}/api/rooms/${room.roomId}/state?token=${room.token}`)).json();
      seen.push(v);
      if (!shownAt && v.trades?.length) shownAt = Date.now();
      if (shownAt) return (v.trades?.length || 0) < 2;
      if (whoMustAct(v).includes(0)) { v.players[0].hand = v.hand; const a = fallbackAction(v, 0); if (a) await act(a); }
      return false;
    }, 'server: the withdrawal');
    check(seen.map((v) => ({ trades: v.trades || [] })), 'server');
    const broke = !Object.values(seen.at(-1).hand || {}).some((n) => n > 0); // no cards: declined for me at once
    assert.ok(broke || Date.now() - shownAt > TRADE_ANSWER_MS - 1000, 'server: both offers stayed for my full time to answer');
    ok('server: two offers in one step; both stay while I can answer');
  } finally { proc.kill('SIGKILL'); }
}

{ // practice mode, with a stand-in for the page
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  globalThis.window = {};
  fs.writeFileSync(path.join(tmp, 'game.js'), 'export const mountGame = (root, api) => { root.api = api; return { update: root.update }; };\n');
  registerHooks({ resolve: (s, c, next) => next(s === '/shared/bot-classic.js' ? pathToFileURL(path.join(tmp, 'bot.js')).href : s.startsWith('/shared/') ? url(s.slice(1)) : s === './game.js' && c.parentURL.endsWith('/local.js') ? pathToFileURL(path.join(tmp, 'game.js')).href : s, c) });
  const { startPractice } = await import('../public/js/local.js');
  const seen = [];
  let shownAt = 0, done = 0;
  const root = { update({ view: v }) {
    if (done) return;
    v = structuredClone(v); seen.push(v);
    const c = v.trades?.length || 0;
    if (c && !shownAt) shownAt = Date.now();
    if (shownAt) { if (c < 2) done = Date.now(); return; }
    if (whoMustAct(v).includes(0)) setTimeout(() => { const a = fallbackAction(window.__hx, 0); if (a) root.api.send(a); }, 0);
  } };
  const game = startPractice(root, { name: 'Me', bots: 2, config: {}, toast: (m) => assert.fail(m) });
  try { await until(() => done, 'practice: the withdrawal'); } finally { game.stop(); }
  check(seen.map((v) => ({ trades: v.trades || [] })), 'practice');
  const broke = !Object.values(seen.at(-1).hand || {}).some((n) => n > 0); // as above
  assert.ok(broke || done - shownAt > TRADE_ANSWER_MS - 1000, 'practice: both offers stayed for my full time to answer');
  ok('practice: two offers in one step; both stay while I can answer');
}

if (SAM_LEVELS.length) { // the real SamBot plays the same game whether or not it gets the extra question
  let games = 0;
  const play = (level, extra) => {
    const gameId = 'offers' + games++; // SamBot remembers each game's offers, so every run is its own game
    resetBot();
    const random = Math.random, now = Date.now; let t = 1e12;
    Math.random = mulberry(5); Date.now = () => t;
    const s = createGame({}, [0, 1, 2, 3].map((i) => ({ name: 'P' + i, color: 'c' + i, isBot: i > 0 })), mulberry(77));
    const moves = [], answers = {};
    try {
      for (let k = 0; k < 1500 && s.phase !== 'over' && s.turn < 30; k++) {
        t += 700;
        const who = whoMustAct(s), from = s.phase === 'main' && s.trades?.length ? s.current : null;
        const p = who.find((i) => i !== from) ?? from ?? who[0];
        const ask = () => botAction(viewFor(s, p), p, level, { gameId });
        const a = ask();
        if (a?.type === 'wait') continue;
        let r = a ? applyAction(s, p, a) : { error: 'none' };
        if (extra) secondOffer(a, r, () => { const b = ask(); answers[b?.type] = (answers[b?.type] || 0) + 1; return b; }, (b) => applyAction(s, p, b));
        if (r.error) applyAction(s, p, fallbackAction(s, p));
        moves.push(JSON.stringify([p, a]));
      }
    } finally { Math.random = random; Date.now = now; }
    return { moves, answers };
  };
  for (const level of ['sam10', 'sam10max']) {
    const plain = play(level, false), again = play(level, false), asked = play(level, true);
    console.log(`     ${level}: ${plain.moves.length} moves, extra answers ${JSON.stringify(asked.answers)}`);
    assert.ok(Object.values(asked.answers).length, level + ' made offers');
    assert.deepEqual(again.moves, plain.moves, level + ': the same game twice (control)');
    if (!asked.answers.offerTrade) assert.deepEqual(asked.moves, plain.moves, level + ': the extra question changes nothing');
  }
  ok('SamBot plays the same with the extra question');
}
console.log(`bot offers OK (${n} checks)`);
