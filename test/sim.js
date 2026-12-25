// Core + every module: bot-only games at 2-8 players must all finish with a winner.
// Each (config, players) job runs on a worker thread; set TEST_JOBS to change how many run at once.
// node test/sim.js [config] runs a single config.
import os from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { simulate } from './helpers.js';
import { MODULE_LIST } from '../shared/mods/index.js';

const configs = {
  base: {},
  variants: { variants: { friendlyRobber: true, harbormaster: true, specialBuild: true } },
  'seafarers-islands': { modules: { seafarers: true, seaMap: 'islands' } },
  'seafarers-fog': { modules: { seafarers: true, seaMap: 'fog' } },
};
for (const info of MODULE_LIST) if (info.id !== 'seafarers' && !info.disabled) configs[info.id] = { modules: { [info.id]: true } };

function run({ name, n }) {
  const t0 = Date.now();
  try {
    const { winners, turns, acts, errs, samples } = simulate(configs[name], n, 3, { seed: name.length });
    return { name, n, winners, turns, acts, errs, samples, ms: Date.now() - t0 };
  } catch (e) {
    return { name, n, winners: [], turns: 0, acts: 0, errs: 0, samples: [], error: e.stack || String(e), ms: Date.now() - t0 };
  }
}

if (!isMainThread) {
  parentPort.on('message', (job) => parentPort.postMessage(run(job)));
} else {
  const only = process.argv[2];
  const jobs = [];
  for (const name of Object.keys(configs)) if (!only || name === only) for (let n = 2; n <= 8; n++) jobs.push({ name, n, i: jobs.length });
  const width = Math.max(1, Math.min(jobs.length, Number(process.env.TEST_JOBS) || os.availableParallelism() - 2));
  const results = new Array(jobs.length);
  const t0 = Date.now();
  // Biggest tables first, so the slowest games don't start last.
  const queue = jobs.slice().sort((a, b) => b.n - a.n || a.i - b.i);
  await new Promise((resolve, reject) => {
    let done = 0;
    if (!jobs.length) return resolve();
    for (let w = 0; w < width; w++) {
      const worker = new Worker(new URL(import.meta.url));
      let job = null;
      const next = () => { job = queue.shift(); if (job) worker.postMessage(job); else worker.terminate(); };
      worker.on('message', (r) => { results[job.i] = r; if (++done === jobs.length) resolve(); next(); });
      worker.on('error', reject);
      next();
    }
  });

  let failed = false, allActs = 0, allErrs = 0;
  const rows = [];
  for (const r of results) {
    allActs += r.acts; allErrs += r.errs;
    if (r.error) { failed = true; console.error(`  [${r.name} n=${r.n}] ${r.error}`); continue; }
    if (r.winners.some((w) => w == null)) failed = true;
    rows.push({ config: r.name, n: r.n, avgTurns: Math.round(r.turns / 3), errors: r.errs, winners: r.winners.join(','), sec: +(r.ms / 1000).toFixed(1) });
    if (r.samples.length) console.log(`  [${r.name} n=${r.n}] ${r.samples.slice(0, 3).join(' | ')}`);
    for (const x of r.samples.filter((x) => x.startsWith('NO WINNER'))) console.error(`  [${r.name}] ${x}`);
  }
  console.table(rows);
  const rate = allErrs / Math.max(1, allActs);
  console.log(`bot error rate ${(rate * 100).toFixed(3)}% (${allErrs}/${allActs}); ${jobs.length} jobs on ${width} workers in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (rate >= 0.01) failed = true;
  if (failed) { console.error('SIM FAILED'); process.exit(1); }
  console.log('SIM OK');
}
