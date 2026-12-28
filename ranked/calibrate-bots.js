// Measures Tradefolk's bot levels against each other and writes their fixed
// ratings (anchors) for ranked play. Hard is pinned at 1500: it follows the
// same value-function approach as Catanatron's F bot, which the bot lab
// (catanai/) rates at about AlphaBeta = 1500, so human ratings land on the lab's scale.
//
//   node ranked/calibrate-bots.js [games=400] [dir=data/ranked] [--levels easy,normal,hard,sam1,...] [--refs easy,normal,hard] [--procs N]
//
// Levels: Tradefolk's BOT_LEVELS ids, plus sam1..sam10 for SamBot's strength
// levels (shared/sambot). Games run in parallel worker processes at low
// priority. Existing anchors for levels not in this run are kept. --refs seats
// each test level alone among reference bots (see tables()).
//
// Rating fit: Plackett-Luce on the full finishing order (winner, then by VP),
// maximum likelihood by Hunter's MM algorithm, the same model as
// `arena.py ratings --rank` in the lab.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createGame, applyAction, viewFor, whoMustAct, totalVp, fallbackAction } from '../shared/engine.js';
import { botAction, resetBot, BOT_LEVELS } from '../shared/bot.js';
import { samAction } from '../shared/sambot/index.js';
import { ranksFromVp } from './rating.js';

const ELO = 400 / Math.log(10);
const PIN = { level: 'hard', mu: 1500 };
const SAM = /^sam(\d+)(max)?$/; // sam1..sam10; sam10max = win-only trading with look-ahead

function rng(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

function act(view, p, level) {
  const m = SAM.exec(level);
  if (m) {
    const a = samAction(view, p, m[2] ? { level: Number(m[1]), mode: 'max', skill: true } : { level: Number(m[1]) });
    if (a !== undefined) return a;
    return botAction(view, p, 'hard');
  }
  return botAction(view, p, level);
}

function play(levels, seed) {
  resetBot();
  const s = createGame({}, levels.map((l, i) => ({ name: l + i, color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: true })), rng(seed));
  let guard = 0;
  while (s.phase !== 'over' && s.turn < 900 && guard++ < 300000) {
    for (const p of whoMustAct(s)) {
      const a = act(viewFor(s, p), p, levels[p]);
      if (a && a.type === 'wait') continue; // SamBot waiting for answers to its offer
      const r = a ? applyAction(s, p, a) : { error: 'none' };
      if (r.error) { const fb = fallbackAction(s, p); if (fb) applyAction(s, p, fb); }
      if (s.phase === 'over') break;
    }
  }
  if (s.phase !== 'over') return null;
  return ranksFromVp(s.players.map((_, i) => totalVp(s, i)), s.winner);
}

// stages: [set of levels, chosen level] for winner, 2nd, ... (stop at ties)
function stagesOf(levels, ranks) {
  const order = levels.map((l, i) => [ranks[i], l]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let k = 0; k < order.length - 1; k++) {
    if (k > 0 && order[k][0] === order[k + 1][0]) break;
    out.push([order.slice(k).map((x) => x[1]), order[k][1]]);
    if (order[k][0] === order[k + 1]?.[0]) break;
  }
  return out;
}

function fit(stages, levels) {
  const g = Object.fromEntries(levels.map((l) => [l, 1]));
  for (let it = 0; it < 800; it++) {
    const wins = Object.fromEntries(levels.map((l) => [l, 0]));
    const den = Object.fromEntries(levels.map((l) => [l, 0]));
    for (const [set, chosen] of stages) {
      wins[chosen]++;
      const tot = set.reduce((t, l) => t + g[l], 0);
      for (const l of set) den[l] += 1 / tot;
    }
    for (const l of levels) g[l] = (wins[l] + 0.5) / (den[l] + 0.5); // +0.5: mild prior, keeps it finite
  }
  const out = {};
  for (const l of levels) out[l] = Math.round(PIN.mu + ELO * Math.log(g[l] / g[PIN.level]));
  return out;
}

// Mixed tables: 4 random levels. With refs: one test level among 3 reference
// bots (or, one table in five, references only), so every level is measured
// against the same field instead of against each other. Use this when test
// levels interact (SamBots trade a lot among themselves).
function tables(levels, games, seed, refs = null) {
  const r = rng(seed);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const out = [];
  const tests = refs ? levels.filter((l) => !refs.includes(l)) : null;
  while (out.length < games) {
    let t;
    if (refs && tests.length && r() < 0.8) { t = [pick(tests), pick(refs), pick(refs), pick(refs)]; const k = Math.floor(r() * 4); [t[0], t[k]] = [t[k], t[0]]; }
    else t = Array.from({ length: 4 }, () => pick(refs || levels));
    if (new Set(t).size >= 2) out.push(t);
  }
  return out;
}

// ---------------------------------------------------------------- worker
if (process.env.CALIBRATE_WORKER) {
  try { os.setPriority(19); } catch { /* not allowed: run at normal priority */ }
  process.on('message', ({ jobs }) => {
    const stages = [];
    let done = 0;
    for (const [levels, seed] of jobs) {
      const ranks = play(levels, seed);
      if (!ranks) continue;
      stages.push(...stagesOf(levels, ranks));
      done++;
    }
    process.send({ stages, done }, () => process.exit(0));
  });
} else {
  const args = process.argv.slice(2);
  const flag = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
  const levels = flag('--levels', BOT_LEVELS.map((l) => l.id).join(',')).split(',');
  const procs = Math.max(1, Number(flag('--procs', Math.max(1, os.cpus().length - 2))));
  const refsArg = flag('--refs', null);
  const refs = refsArg ? refsArg.split(',') : null;
  if (refs) for (const x of refs) if (!levels.includes(x)) levels.push(x);
  const GAMES = Number(args[0] || 400);
  const DIR = args[1] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ranked');
  if (!levels.includes(PIN.level)) throw new Error(`--levels must include ${PIN.level} (the 1500 pin)`);
  const all = tables(levels, GAMES, 12345, refs).map((t, k) => [t, 1000 + k]);
  const t0 = Date.now();
  const parts = Array.from({ length: procs }, (_, i) => all.filter((_, k) => k % procs === i)).filter((p) => p.length);
  const results = await Promise.all(parts.map((jobs) => new Promise((resolve, reject) => {
    const w = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, CALIBRATE_WORKER: '1' } });
    let got = null;
    w.on('message', (m) => { got = m; });
    w.on('error', reject);
    w.on('exit', (code) => (got ? resolve(got) : reject(new Error(`worker exited ${code} without results`))));
    w.send({ jobs });
  })));
  const stages = results.flatMap((r) => r.stages);
  const done = results.reduce((t, r) => t + r.done, 0);
  const fitted = fit(stages, levels);
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, 'anchors.json');
  let old = {};
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  const anchors = { ...old, ...fitted };
  fs.writeFileSync(file, JSON.stringify(anchors, null, 1));
  if (!args[1]) fs.writeFileSync(new URL('./anchors.json', import.meta.url), JSON.stringify(anchors, null, 1)); // the copy that ships
  console.log(`${done} games in ${((Date.now() - t0) / 1000).toFixed(0)}s (${procs} procs) -> ${JSON.stringify(fitted)} (hard pinned at ${PIN.mu})`);
  console.log('wrote', file);
}
