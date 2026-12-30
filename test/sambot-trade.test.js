// SamBot trading under the counteroffer protocol (whole-table offers, counterTrade,
// confirmTrade takes a counter). Uses catanai/web/play.mjs, whose shim plays the
// protocol until engine.js supports it natively.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
if (!existsSync(new URL('../catanai/web/play.mjs', import.meta.url))) { console.log('skipped: the bot lab (catanai/) is not here'); process.exit(0); }
const { playGame } = await import('../catanai/web/play.mjs');

let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

{
  let counters = 0, fromCounters = 0;
  for (const [specs, seed] of [[['sam:10:::max', 'sam', 'hard', 'hard'], 3], [['sam', 'sam', 'hard', 'normal'], 4], [['sam:10:::max', 'sam', 'hard'], 5]]) {
    const stats = { ms: 0, calls: 0, max: 0, offers: 0, trades: 0, errs: {}, samErrs: {} };
    const r = playGame(specs, seed, { stats });
    assert.ok(r, `game ${specs.join(',')} finishes`);
    const samErrs = Object.entries(stats.samErrs || {}).filter(([, k]) => k > 0);
    assert.equal(samErrs.length, 0, `SamBot sends no illegal moves: ${JSON.stringify(stats.samErrs)}`);
    counters += stats.counters || 0;
    fromCounters += stats.counterTrades || 0;
  }
  assert.ok(counters > 0, 'SamBot makes counteroffers');
  assert.ok(fromCounters > 0, 'some trades close from counteroffers');
  ok('counteroffers: legal, made, and taken');
}

console.log(`SAMBOT TRADE OK (${n} checks)`);
