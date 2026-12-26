// The site's languages. Text is written in English in the code as L('Play with friends'); each language has a
// file, public/lang/<code>.json, from the English text to its own. Anything missing shows in English.
// test/lang.test.js checks every file. Game log lines stay English (SamBot reads them).
import { t } from '/shared/names.js';

// Each language in its own words, the way people look for it. No flags: a flag is a country, not a language.
export const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['es', 'Español'], ['fr', 'Français'], ['it', 'Italiano'], ['nl', 'Nederlands'],
  ['pl', 'Polski'], ['pt', 'Português'], ['ru', 'Русский'], ['ja', '日本語'], ['zh', '简体中文']];
let code = 'en', dict = null;
export const lang = () => code;

/** The text in the chosen language. vars fills {braces}; without vars, {robber} and the like become game terms. */
export function L(en, vars) {
  const own = dict && Object.hasOwn(dict, en) ? dict[en] : null;
  if (!vars) return own ?? t(en);
  return (own ?? en).replace(/\{(?:[aA]:)?(\w+)(?:\+s)?\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : own ? m : t(m)));
}
L.has = (en) => !!dict && Object.hasOwn(dict, en);

async function load(next) {
  if (!LANGS.some(([c]) => c === next)) next = 'en';
  let d = null;
  if (next !== 'en') {
    const r = await fetch(`/lang/${next}.json`);
    if (!r.ok) throw new Error('language file');
    d = await r.json();
  }
  code = next; dict = d; document.documentElement.lang = next === 'zh' ? 'zh-Hans' : next;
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
  const note = document.createElement('p'); note.className = 'lang-note'; note.setAttribute('role', 'none');
  list.append(...items, note);
  const now = () => items[LANGS.findIndex(([c]) => c === code)];
  function draw() {
    btn.innerHTML = GLOBE; const s = document.createElement('span'); s.className = 'lang-name'; s.textContent = now().textContent; btn.append(s);
    // "Language" is said in English too, so someone lost in the wrong language can still find it.
    const label = code === 'en' ? 'Language' : `${L('Language')} / Language`;
    btn.setAttribute('aria-label', `${label}: ${now().textContent}`); btn.title = label; list.setAttribute('aria-label', label);
    note.hidden = code === 'en'; note.textContent = L('Expansion details, the rules and a few pages are still in English.');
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
