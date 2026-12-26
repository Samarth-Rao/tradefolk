// The log in other languages (public/js/say.js): in real games every line of the base game is recognised, and
// putting its parts back into the English sentence gives exactly the line, so no name, number or card is lost.
import assert from 'node:assert/strict';
import { simulate } from './helpers.js';
import { t, N as EN } from '../shared/names.js';

// A language in which every sentence is itself, so the parts can be compared with the line they came from.
const own = (k) => (k[0] === '#' ? undefined : { value: k, configurable: true, enumerable: true });
globalThis.localStorage = { getItem: () => 'de' };
globalThis.document = { documentElement: {} };
globalThis.fetch = async () => ({ ok: true, json: async () => new Proxy({}, { getOwnPropertyDescriptor: (_, k) => own(k), get: (_, k) => k }) });
await import('../scripts/lang-keys.js'); // lets browser files import '/shared/...'
const { L, lang, langReady } = await import('../public/js/i18n.js');
const { logParts, goodsOf, say, N, LOG } = await import('../public/js/say.js');
await langReady;
assert.equal(lang(), 'de');

const used = new Set();
function check(line, who) {
  const m = logParts(line);
  assert.ok(m, `not recognised: ${line}`);
  used.add(m.key);
  if (who != null && m.vals.who != null) assert.equal(m.vals.who, who, line);
  for (const k of ['cards', 'cards2']) if (m.vals[k]) {
    const g = goodsOf(m.vals[k]);
    assert.equal(g.map(([r, n]) => `${n} ${EN(r, n)}`).join(', ') || 'nothing', m.vals[k], line);
  }
  assert.equal(t(L(m.key, { ...m.vals, game: EN('game') })), line);
  return m;
}
const lines = new Map();
const watch = (s) => { for (const l of s.log.slice(-15)) lines.set(l.text, l.p == null ? null : s.players[l.p].name); };
for (const [cfg, n, games] of [[{}, 3, 2], [{}, 6, 1], [{ variants: { friendlyRobber: true, harbormaster: true, specialBuild: true } }, 5, 1],
  [{ modules: { seafarers: true, seaMap: 'islands' } }, 4, 2], [{ modules: { seafarers: true, seaMap: 'fog' } }, 4, 2]]) simulate(cfg, n, games, { seed: 5, check: watch });
for (const [line, who] of lines) check(line, who);

// Names that look like part of a sentence, and lines the bots rarely cause.
check('Ann rolls Royce rolls 8.');
assert.equal(check('Zoé trades 1 Sheep with Bob for 2 for 1 Ore.').vals.other, 'Bob for 2');
check('Ann trades 4 Wheat to the Bank for 1 Ore.', 'Ann');
check('Ann takes 1 Ore, 1 Wheat (Gold Field).', 'Ann');
check('Ann trades nothing with Bob for 1 Ore.', 'Ann');
check('Largest Army is unclaimed.');
assert.equal(logParts('Something nobody wrote.'), null);
// Refusals and terms that are not translated stay readable English.
assert.equal(say('Illegal Road spot'), 'Illegal Road spot');
assert.equal(say('At most 3 offers at once'), 'At most 3 offers at once');
assert.equal(N('road', 2), 'Roads');
console.log(`log sentences OK (${lines.size} lines, ${used.size} of ${LOG.length} sentences seen)`);
const miss = LOG.filter((k) => !used.has(k)); if (process.env.SHOW) console.log(miss);
