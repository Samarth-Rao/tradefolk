// Player-facing text: flags the mechanical tells listed in docs/WRITING.md.
// Scans rulebook pages, module texts and every 3+ word string literal in the game's UI, log and rule files.
import { readFileSync } from 'node:fs';
import { MODULE_LIST } from '../shared/mods/index.js';
import { t, N } from '../shared/names.js';
import { COSTS, VARIANTS, DEV_TEXT } from '../shared/constants.js';

const RULES = [
  [/[\u2014\u2013]/, 'dash'],
  [/[\u2018\u2019\u201c\u201d]/, 'curly quote'],
  [/\b(delve|robust|pivotal|landscape|realm|crucial|seamless(ly)?|leverage|elevate|utili[sz]e|comprehensive|vibrant|essentially|certainly|simply|truly|testament|tapestry)\b/i, 'stock word'],
  [/\b(in order to|due to the fact|has the ability to|it is important to|it's important to|note that)\b/i, 'wrapper'],
  [/(^|[.!?]\s+)(Moreover|Furthermore|Additionally|In addition|In conclusion|Overall|Ultimately),/, 'padding transition'],
  [/\bnot (just|only) [^.]{1,40}\b(but|it's|it is)\b/i, 'not-just-but'],
  [/(^|[.!?]\s+)(Here's|Here is|Let's|Let us)\b/, 'run-up'],
  [/,\s(making|ensuring|highlighting|underscoring|showcasing|emphasizing|reflecting) (it|this|the|a|sure)\b/i, '-ing tail'],
  [/\b(great question|hope this helps|let me know|feel free)\b/i, 'chat residue'],
  [/\b(serves as|boasts)\b/i, 'copula avoidance'],
];

const hits = [];
let scanned = 0;
const check = (s, where) => {
  if (s == null) return;
  scanned++;
  const str = t(String(s));
  for (const [re, why] of RULES) if (re.test(str)) hits.push(`${why}: ${where}: "${str.slice(0, 110)}"`);
};

// 1. Rulebook pages and module texts, as players see them.
for (const info of MODULE_LIST) {
  check(info.text, `${info.id} text`);
  if (typeof info.help !== 'function') continue;
  const ctx = { n: 4, cfg: { modules: { [info.id]: true } }, N, t, vpTarget: 12, costs: COSTS };
  for (const pg of info.help(ctx)) {
    const w = `${info.id} book "${t(pg.title)}"`;
    [pg.title, pg.intro, pg.note].forEach((x) => check(x, w));
    for (const c of pg.changes || []) c.slice(1).forEach((x) => check(x, w));
    for (const c of pg.columns || []) [c.name, c.text, ...c.rows.flatMap((r) => [r.name, r.text])].forEach((x) => check(x, w));
    for (const it of pg.items || []) [it.name, it.tag, ...[].concat(it.text || [])].forEach((x) => check(x, w));
    for (const r of pg.table?.rows || []) [r.label, ...r.v].forEach((x) => check(x, w));
  }
  for (const r of info.points ? info.points({ n: 4, cfg: {}, N, t }) : []) check(r.label, `${info.id} points`);
}
for (const [k, v] of Object.entries(VARIANTS)) { check(v.label, `variant ${k}`); check(v.text, `variant ${k}`); }
for (const [k, v] of Object.entries(DEV_TEXT)) check(v, `card ${k}`);

// 2. String literals with 3+ words in UI, log and rule code.
const FILES = ['public/js/game.js', 'public/js/app.js', 'public/js/modals.js', 'public/js/rulebook.js', 'public/js/panels.js', 'public/js/local.js', 'public/js/sandbox.js', 'public/js/winscreen.js', 'public/js/maps.js', 'public/js/ranked.js',
  'shared/engine.js', 'shared/names.js', 'shared/constants.js', ...MODULE_LIST.filter((i) => i.id !== 'seafarers').map((i) => `shared/mods/${i.id}.js`)];
for (const f of FILES) {
  let src; try { src = readFileSync(new URL('../' + f, import.meta.url), 'utf8'); } catch { continue; }
  src = src.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.){12,})'|`([^`]{12,})`/g)) {
    const s = (m[1] || m[2] || '').replace(/\$\{[^}]*\}/g, 'X');
    if (/[<>{};=]|^[#.@]|https?:/.test(s.replace(/\{[A-Za-z0-9+:]+\}/g, ''))) continue; // markup, CSS, code
    if (s.trim().split(/\s+/).length < 3) continue;
    const line = src.slice(0, m.index).split('\n').length;
    check(s, `${f}:${line}`);
  }
}

if (hits.length) { console.log([...new Set(hits)].join('\n')); console.log(`writing: ${new Set(hits).size} issue(s)`); process.exit(1); }
console.log(`writing OK (${scanned} strings)`);
