// Every rulebook page: glyph specs point at real art, {name} tokens resolve, no em dashes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODULE_LIST } from '../shared/mods/index.js';
import { NAMES, t, N } from '../shared/names.js';
import { COSTS } from '../shared/constants.js';

const src = (f) => readFileSync(new URL('../public/js/' + f, import.meta.url), 'utf8');
const { ICON_NAMES } = await import('../public/js/icons.js');
const { GI } = await import('../public/js/gicons.js');
const { TERRAIN_COLOR } = await import('../public/js/art.js');
const { card } = await import('../public/js/cards.js');
const icons = new Set(ICON_NAMES), gi = new Set(Object.keys(GI)), terr = new Set(Object.keys(TERRAIN_COLOR));
const modKinds = new Set([...src('art.js').matchAll(/case '([a-zA-Z]+)'/g)].map((m) => m[1]));
const resOk = (r) => !!r && !card(r).includes('rc-q');
// Every card of every deck has its picture: without one it is a letter on grey and never looks playable.
for (const k of ['soldier', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'victoryPoint', 'knight', 'swiftJourney', 'knighthood', 'swiftKnight', 'capture', 'treason']) if (!resOk(k)) throw new Error(`card without a picture: ${k}`);
const pieceKinds = new Set(['settlement', 'city', 'ship', 'robber', 'pirate', 'tower']);
const cardKinds = new Set(['back', 'action', 'science', 'trade', 'politics']);
const evKinds = new Set(['ship', 'science', 'trade', 'politics']);

function checkGlyph(g, where) { soft(() => checkGlyph0(g, where)); }
function checkGlyph0(g, where) {
  const [k, a] = String(g).split(':');
  const ok = { res: () => resOk(a), tile: () => terr.has(a), piece: () => pieceKinds.has(a), road: () => true, mod: () => modKinds.has(a),
    token: () => +a >= 2 && +a <= 12, harbor: () => a === 'any' || resOk(a), die: () => true, ev: () => evKinds.has(a),
    card: () => cardKinds.has(a), ui: () => icons.has(a), gi: () => gi.has(a) }[k];
  assert.ok(ok && ok(), `${where}: bad glyph "${g}"`);
}
function checkText(s, where) { soft(() => checkText0(s, where)); }
function checkText0(s, where) {
  if (s == null) return;
  const str = String(s);
  assert.ok(!/\u2014|\u2013/.test(str), `${where}: dash in "${str}"`);
  assert.ok(!/\b(a|an|A|An) \{[A-Za-z0-9]+\}/.test(str), `${where}: write "{a:name}" instead of a hard-coded article in "${str}"`);
  for (const m of str.matchAll(/\{(?:[aA]:)?([A-Za-z0-9]+)(?:\+s)?\}/g)) assert.ok(NAMES[m[1]] !== undefined, `${where}: unknown name {${m[1]}} in "${str}"`);
  assert.ok(!/\{[^}]*\}/.test(t(str)), `${where}: unresolved token in "${str}"`);
}
let pages = 0;
const errs = [];
const soft = (fn) => { try { fn(); } catch (e) { if (!errs.includes(e.message)) errs.push(e.message); } };
for (const info of MODULE_LIST) {
  for (const n of [2, 4, 5, 6, 7, 8]) {
    const cfg = { modules: { [info.id]: true }, variants: {} };
    const ctx = { n, cfg, N, t, vpTarget: 12, costs: COSTS };
    if (typeof info.help !== 'function') { console.log('no help:', info.id); break; }
    const list = info.help(ctx);
    assert.ok(Array.isArray(list) && list.length >= 2, `${info.id}: help returns pages`);
    for (const pg of list) {
      const w = `${info.id} n=${n} "${pg.title}"`;
      pages++;
      checkText(pg.title, w); checkText(pg.intro, w); checkText(pg.note, w); checkGlyph(pg.g, w);
      for (const c of pg.changes || []) { checkGlyph(c[0], w); c.slice(1).forEach((x) => checkText(x, w)); assert.equal(c.length, 4, `${w}: change row needs 4 fields`); }
      for (const c of pg.columns || []) { checkGlyph(c.g, w); checkText(c.name, w); checkText(c.text, w); for (const r of c.rows) { checkText(r.name, w); checkText(r.text, w); } if (c.rows[0].n) assert.equal(c.rows.length, 5, `${w}: five levels`); for (const r of c.rows) checkText(r.tag, w); }
      for (const it of pg.items || []) { [].concat(it.g || []).forEach((g) => checkGlyph(g, w)); checkText(it.name, w); checkText(it.tag, w); [].concat(it.text || []).forEach((x) => checkText(x, w)); }
      if (pg.table) for (const r of pg.table.rows) { if (r.g) checkGlyph(r.g, w); checkText(r.label, w); r.v.forEach((x) => checkText(x, w)); if (pg.table.byCount) assert.equal(r.v.length, 3, `${w}: byCount row needs 3 values`); }
    }
    for (const r of (info.points ? info.points(ctx) : [])) { checkGlyph(r.g, `${info.id} points`); checkText(r.label, `${info.id} points`); }
  }
}
// The slides before a game: every expansion has some, none too long, and what is known already is left out.
{ await import('../scripts/lang-keys.js'); // finds /shared/ for the page's files
  const { introSlides } = await import('../public/js/rulebook.js');
  const V = (modules) => ({ config: { modules, variants: {} }, players: [{}, {}, {}, {}], vpTarget: 13 });
  for (const i of MODULE_LIST) { const s = introSlides(V({ [i.id]: true })); assert.ok(s.length >= 1 && s.length <= 12, `${i.id}: ${s.length} slides`); assert.equal(introSlides(V({ [i.id]: true }), [i.id]).length, 0); }
  const k = introSlides(V({ knights: true })).flatMap((s) => s.pages.map((p) => t(p.title)));
  for (const x of ['Barbarians', 'Knights', 'Knight actions', 'Improvements', 'Metropolis', 'Event die']) assert.ok(k.includes(x), `slides: ${x}`);
  assert.equal(introSlides(V({})).length, 0, 'the base game has none'); }
if (errs.length) { console.log(errs.map((e) => e.replace(/ n=\d+/, '')).filter((e, i, a) => a.indexOf(e) === i).join('\n')); process.exit(1); }
console.log(`rulebook OK (${pages} pages checked)`);
