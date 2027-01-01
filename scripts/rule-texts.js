// Every text of the rules pages and the points list, found by opening them in many different games.
// Texts that differ only in their numbers are listed once (L.near in public/js/i18n.js puts the right numbers in).
import { NAMES, N, t } from '../shared/names.js';
import { createGame, viewFor } from '../shared/engine.js';
import { TIMER_PRESETS } from '../shared/timers.js';
import { rulebookTabs, modulePoints, PAGE_TEXTS } from '../public/js/rulebook.js';
import { renumber } from '../public/js/i18n.js';

// Maps are made by trying until one fits, so this has to be a real random sequence, the same every time.
const rng = (a) => () => { a = (a * 48271) % 2147483647; return a / 2147483647; };
const ALL = { friendlyRobber: true, harbormaster: true, specialBuild: true };
const SETS = [{}, { seafarers: true, seaMap: 'islands' }, { seafarers: true, seaMap: 'fog' }, ...['knights', 'fishing', 'rivers', 'caravans', 'raids', 'wagons', 'events'].map((m) => ({ [m]: true })),
  ...['landHo', 'lairs', 'fish', 'spices', 'full'].map((exScenario) => ({ explorers: true, exScenario })), { knights: true, seafarers: true, seaMap: 'islands' }];

/** All views the rules can be opened with, as far as their texts differ. */
export function* ruleViews() {
  for (const modules of SETS) for (let n = 2; n <= 8; n++) for (const [variants, timer] of [[{}, 'off'], [ALL, 'normal'], ...(n === 4 ? Object.keys(TIMER_PRESETS).map((k) => [{}, k]) : [])]) {
    const s = createGame({ modules, variants, timer }, Array.from({ length: n }, (_, i) => ({ name: 'B' + i, color: '#777', isBot: true })), rng(n));
    yield viewFor(s, 0);
  }
}
/** The texts of one view, as the rules window and the points list show them: [text, where it stands]. */
export function pageTexts(V) {
  const out = PAGE_TEXTS.map((x) => [x, 'rules: general']), add = (where, ...x) => { for (const y of x.flat(9)) if (y != null) out.push([String(y), where]); };
  for (const [, label, pages, ctx] of rulebookTabs(V)) {
    const tab = t(label);
    add('rules: name of a tab', label); add(`rules, ${tab}: text around the page`, ctx.before, ctx.after);
    for (const p of pages) {
      const at = `rules, ${tab}, page "${t(p.title || '')}"`;
      add(`${at}: heading`, p.title); add(`${at}: introduction or note`, p.intro, p.note);
      for (const c of p.changes || []) { const [what, ...v] = c.slice(1); add(`${at}, list of changes: what changes`, what); add(`${at}, list of changes: before or now, for "${t(String(what))}"`, v); }
      for (const c of p.columns || []) { add(`${at}: what the cards of the path "${t(c.name)}" are for`, c.name, c.text); for (const r of c.rows) add(`${at}, "${t(c.name)}"${r.n ? `, level ${r.n}` : ''}`, r.name, r.tag, r.text); }
      for (const i of p.items || []) { add(`${at}: name of a rule about: ${t(String(i.text || '')).slice(0, 90)}`, i.name); add(`${at}: small tag at "${t(String(i.name))}"`, i.tag); add(`${at}, rule "${t(String(i.name))}"`, i.text); }
      if (p.table) { add(`${at}: heading of a table`, p.table.title); if (!p.table.byCount) add(`${at}, table: column heading`, p.table.head); for (const r of p.table.rows) { add(`${at}, table "${t(p.table.title || '')}": row label`, r.label); add(`${at}, table: value for "${t(String(r.label))}"`, r.v); } }
    }
  }
  for (const r of modulePoints(V)) { add('list of what gives points', r.label); add(`points for "${t(String(r.label))}"`, r.vp); }
  return out;
}
// Game terms alone are translated elsewhere, and numbers need no translation.
const TERMS = new Set(Object.keys(NAMES).flatMap((k) => [N(k), N(k, 2)]));
export const isText = (x) => /\p{L}/u.test(x) && !TERMS.has(t(x));
const shape = (x) => x.replace(/\d+/g, '#');
/** { text: where it stands } */
export function ruleTexts() {
  const byShape = new Map(), seen = new Set(), out = {};
  for (const V of ruleViews()) for (const [x, where] of pageTexts(V)) {
    if (seen.has(x)) continue;
    seen.add(x);
    if (!isText(x)) continue;
    const same = byShape.get(shape(x)) || [];
    if (same.some((k) => renumber(k, k, x) != null)) continue;
    byShape.set(shape(x), [...same, x]);
    out[x] = where;
  }
  return out;
}
