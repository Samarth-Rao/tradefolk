// The game's texts in other languages (public/js/say.js): in real games, with every expansion, each log line is
// recognised, and putting its parts back into the English sentence gives exactly the line, so no name, number or
// card is lost. The same games show the expansions' buttons, questions and panels: none may stay in English.
import assert from 'node:assert/strict';
import { simulate, mulberry } from './helpers.js';
Math.random = mulberry(Number(process.env.SEED) || 4); // the same games every time
import { t, N as EN } from '../shared/names.js';
import { viewFor } from '../shared/engine.js';
import { MODULE_LIST } from '../shared/mods/index.js';

// A language in which every text is itself with a mark, so the parts can be compared with the line they came from.
const MARK = '\u00a7', plain = (x) => x.replaceAll(MARK, '');
let give; const dict = new Promise((r) => { give = r; }); // the list of texts comes from code that itself loads the language
globalThis.localStorage = { getItem: () => 'de' };
globalThis.document = { documentElement: {} };
globalThis.fetch = async () => ({ ok: true, json: () => dict });
const { langKeys } = await import('../scripts/lang-keys.js'); // also lets browser files import '/shared/...'
give(Object.fromEntries(Object.keys(langKeys()).map((k) => [k, MARK + (k[0] === '#' ? EN(k.slice(1).replace('+', ''), k.endsWith('+') ? 2 : 1) : k)])));
const { L, lang, langReady } = await import('../public/js/i18n.js');
const { logParts, goodsOf, say, part, N, LOG } = await import('../public/js/say.js');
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
  assert.equal(t(plain(L(m.key, { ...m.vals, game: EN('game') }))), line);
  for (const k in m.vals) if (!/^(who|other|names|n\d?|nums|cards2?|goods|list)$/.test(k)) assert.ok(part(k, m.vals[k]).includes(MARK), `${k} stays in English: ${line}`);
  return m;
}
const lines = new Map();
const shown = new Map();
// The texts of a view, as game.js and panels.js show them.
const TEXT = new Set(['short', 'text', 'hint', 'label', 'title', 'name', 'note', 'value']);
function texts(o, where) {
  if (Array.isArray(o)) for (const x of o) texts(x, where);
  else if (o && typeof o === 'object') for (const k in o) {
    if (typeof o[k] !== 'string') texts(o[k], `${where}.${k}`);
    else if (TEXT.has(k) && !(k === 'value' && /\.(options|by\.of\.[^.]+)$/.test(where)) && /\p{L}/u.test(o[k]) && !/^B\d$/.test(o[k])) shown.set(o[k], `${where}.${k}`);
  }
}
let step = 0;
const watchAll = (s) => {
  watch(s);
  if (step++ % 4 && s.phase !== 'over') return;
  s.players.forEach((_, p) => { const v = viewFor(s, p); texts(v.ui, 'ui'); texts(v.pieces, 'pieces'); texts(v.panels, 'panels'); v.players.forEach((x) => texts(x.tags, 'tags')); });
};
const watch = (s) => { for (const l of s.log.slice(-15)) lines.set(l.text, l.p == null ? null : s.players[l.p].name); };
for (const [cfg, n, games] of [[{}, 3, 2], [{}, 6, 1], [{ variants: { friendlyRobber: true, harbormaster: true, specialBuild: true } }, 5, 1],
  [{ modules: { seafarers: true, seaMap: 'islands' } }, 4, 2], [{ modules: { seafarers: true, seaMap: 'fog' } }, 4, 2]]) simulate(cfg, n, games, { seed: 5, check: watch });
for (const i of MODULE_LIST) if (i.id !== 'seafarers' && !i.disabled) {
  const sc = i.id === 'explorers' ? Object.keys(i.options.exScenario.choices) : [null];
  for (const exScenario of sc) simulate({ modules: { [i.id]: true, ...(exScenario && { exScenario }) } }, 4, 1, { seed: 11, check: watchAll });
}
assert.deepEqual([...lines.keys()].filter((l) => !logParts(l)), [], 'log lines not recognised');
for (const [line, who] of lines) check(line, who);
const english = [...shown].filter(([x]) => !say(x).includes(MARK) || /\b(null|undefined)\b/.test(say(x)));
assert.deepEqual(english, [], 'texts that stay in English');

// The rules pages and the points list, in every kind of game: each text is known, and has its own numbers in it.
const { ruleViews, pageTexts, isText } = await import('../scripts/rule-texts.js');
const { rule } = await import('../public/js/say.js');
const pages = new Set();
for (const V of ruleViews()) for (const [x] of pageTexts(V)) if (isText(x)) pages.add(x);
for (const x of pages) assert.equal(rule(x), MARK + x, 'rules text');

// Names that look like part of a sentence, and lines the bots rarely cause.
check('Ann rolls Royce rolls 8.');
assert.equal(check('Zoé trades 1 Sheep with Bob for 2 for 1 Ore.').vals.other, 'Bob for 2');
check('Ann trades 4 Wheat to the Bank for 1 Ore.', 'Ann');
check('Ann takes 1 Ore, 1 Wheat (Gold Field).', 'Ann');
check('Ann trades nothing with Bob for 1 Ore.', 'Ann');
check('Largest Army is unclaimed.');
assert.equal(logParts('Something nobody wrote.'), null);
// Refusals and terms that are not translated stay readable English.
assert.equal(plain(say('Illegal Road spot')), 'Illegal Road spot');
assert.equal(plain(say('At most 3 offers at once')), 'At most 3 offers at once');
assert.equal(plain(N('road', 2)), 'Roads');
assert.equal(plain(say('Move Knight')), 'Move {raidKnight}');
assert.equal(plain(say('Needs 2 Paper + 1 Ore')), 'Needs Paper \u00d72, Ore \u00d71');
assert.equal(say('Something nobody wrote.'), 'Something nobody wrote.');
console.log(`log sentences OK (${lines.size} lines, ${used.size} of ${LOG.length} sentences seen; ${shown.size} screen texts, ${pages.size} rules texts)`);
const miss = LOG.filter((k) => !used.has(k)); if (process.env.SHOW) console.log(miss);
