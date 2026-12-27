// The site's languages. Text is written in English in the code as L('Play with friends'); each language has a
// file, public/lang/<code>.json, from the English text to its own. Anything missing shows in English.
// test/lang.test.js checks every file. Game log lines stay English (SamBot reads them).
import { t } from '/shared/names.js';

// Each language in its own words, the way people look for it. No flags: a flag is a country, not a language.
export const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['nl', 'Nederlands'],
  ['pl', 'Polski'], ['pt', 'Português'], ['ru', 'Русский'], ['ja', '日本語'], ['zh', '简体中文']];
let code = 'en', dict = null, shown = null, near = null; // shown: the English as it appears on screen -> its key
export const lang = () => code;

/** The text in the chosen language. vars fills {braces}; without vars, {robber} and the like become game terms. */
export function L(en, vars) {
  const own = dict && Object.hasOwn(dict, en) ? dict[en] : null;
  if (!vars) return own ?? t(en);
  return (own ?? en).replace(/\{(?:[aA]:)?(\w+)(?:\+s)?\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : own ? m : t(m)));
}
L.has = (en) => !!dict && Object.hasOwn(dict, en);
/** The translation of a fixed text, also when its game terms are already written out ("Move Knight" for "Move {knight}"); else null. */
L.find = (en) => {
  if (!dict) return null;
  if (Object.hasOwn(dict, en)) return dict[en];
  shown ||= new Map(Object.keys(dict).filter((k) => k.includes('{')).map((k) => [t(k), k]));
  return shown.has(en) ? dict[shown.get(en)] : null;
};

/** Like L.find for the rules pages, where a text can differ from its key in the numbers alone ("30 cards", listed as
 * "19 cards"): the translation with the new numbers in it. null when it is not known or a number has two meanings. */
const digits = /\d+/g, shape = (s) => s.replace(digits, '#');
export function renumber(key, own, en) {
  const to = new Map(), a = key.match(digits) || [], b = en.match(digits) || [];
  for (let i = 0; i < a.length; i++) { if (to.has(a[i]) && to.get(a[i]) !== b[i]) return null; to.set(a[i], b[i]); }
  // Where the translation has a digit more or less than the English ("one card" as "1 card"), it is unclear which one to change.
  const count = (s, n) => (s.match(digits) || []).filter((x) => x === n).length;
  for (const [n, x] of to) if (n !== x && count(key, n) !== count(own, n)) return null;
  return own.replace(digits, (n) => to.get(n) ?? n);
}
L.near = (en) => {
  if (!dict) return null;
  if (Object.hasOwn(dict, en)) return dict[en];
  if (!near) { near = new Map(); for (const k in dict) if (/\d/.test(k)) { const s = shape(k); near.set(s, [...(near.get(s) || []), k]); } }
  for (const k of near.get(shape(en)) || []) { const r = renumber(k, dict[k], en); if (r != null) return r; }
  return null;
};

async function load(next) {
  if (!LANGS.some(([c]) => c === next)) next = 'en';
  let d = null;
  if (next !== 'en') {
    const r = await fetch(`/lang/${next}.json`);
    if (!r.ok) throw new Error('language file');
    d = await r.json();
  }
  code = next; dict = d; shown = near = null; document.documentElement.lang = next === 'zh' ? 'zh-Hans' : next;
}
/** At start: the language picked earlier on this device. English until someone picks another. */
export const langReady = (async () => { try { await load(localStorage.getItem('hx_lang') || 'en'); } catch { /* English */ } })();

const GLOBE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><ellipse cx="12" cy="12" rx="4" ry="9.2"/><path d="M2.8 12h18.4M4.4 7.2h15.2M4.4 16.8h15.2"/></svg>';

/** The globe button and its list. onChange runs after a new language is in. */
export function langMenu(root, onChange, onFail) {
  const btn = document.createElement('button'), list = document.createElement('div');
  btn.type = 'button'; btn.className = 'acct-btn lang-btn';
  btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', 'false');
  list.className = 'lang-pop panel'; list.hidden = true; list.setAttribute('role', 'menu');
  const items = LANGS.map(([c, name]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.lang = c; b.textContent = name; b.tabIndex = -1; b.setAttribute('role', 'menuitemradio');
    b.addEventListener('click', async () => {
      open(false);
      if (c === code) return btn.focus();
      try { await load(c); } catch { btn.focus(); return onFail(); }
      localStorage.setItem('hx_lang', c); draw(); onChange(); btn.focus(); // last, so its tooltip is in the new language
    });
    return b;
  });
  list.append(...items);
  const now = () => items[LANGS.findIndex(([c]) => c === code)];
  function draw() {
    btn.innerHTML = GLOBE; const s = document.createElement('span'); s.className = 'lang-name'; s.textContent = now().textContent; btn.append(s);
    // "Language" is said in English too, so someone lost in the wrong language can still find it.
    const label = code === 'en' ? 'Language' : `${L('Language')} / Language`;
    btn.setAttribute('aria-label', `${label}: ${now().textContent}`); btn.title = label; list.setAttribute('aria-label', label);
    for (const b of items) b.setAttribute('aria-checked', String(b === now()));
  }
  function open(on) { list.hidden = !on; btn.setAttribute('aria-expanded', String(on)); if (on) now().focus(); }
  btn.addEventListener('click', () => open(list.hidden));
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !list.hidden) { open(false); btn.focus(); return; }
    if (list.hidden) { if (e.key === 'ArrowDown' && e.target === btn) { e.preventDefault(); open(true); } return; }
    const i = items.indexOf(document.activeElement), n = items.length;
    const to = { ArrowDown: (i + 1) % n, ArrowUp: (i - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
    if (to != null) { e.preventDefault(); items[to].focus(); }
    if (e.key === 'Tab') open(false);
  });
  document.addEventListener('click', (e) => { if (!root.contains(e.target)) open(false); }, true);
  root.replaceChildren(btn, list); draw();
}
