// Every language file: complete, placeholders intact, nothing left in English, the right alphabet, not too long for
// its button, and no word that is offensive in ANY language on the name filter's lists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { langKeys, FILLED } from '../scripts/lang-keys.js';
import { blockedWord } from '../server/name-filter.js';

const DIR = new URL('../public/lang/', import.meta.url);
const listed = [...fs.readFileSync(new URL('../public/js/i18n.js', import.meta.url), 'utf8').matchAll(/\['(\w\w)', '[^']+'\]/g)].map((m) => m[1]).filter((c) => c !== 'en');
assert.deepEqual(fs.readdirSync(DIR).sort(), listed.map((c) => c + '.json').sort(), 'the menu and the files agree');
const keys = Object.keys(langKeys());
// Ordinary words that the (deliberately strict) name filter stops. Each was looked at by hand; add with care.
const FINE = JSON.parse(fs.readFileSync(new URL('./lang-fine.json', import.meta.url), 'utf8'));
const SAME_OK = /^(\{n\} (s|min)|[A-Z][\w-]*)$/; // short words can be the same: "Bots", "Chat", "Host"
const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
const kinds = new RegExp(`\\{(?!(?:${FILLED.join('|')})\\})[^}]+\\}`, 'g');
const problems = [];
for (const code of listed) {
  const d = JSON.parse(fs.readFileSync(new URL(code + '.json', DIR), 'utf8'));
  const bad = (k, why) => problems.push(`${code}: ${JSON.stringify(k)} ${why}: ${JSON.stringify(d[k])}`);
  for (const k of keys) if (!Object.hasOwn(d, k)) bad(k, 'is missing');
  for (const [k, v] of Object.entries(d)) {
    if (!keys.includes(k)) { bad(k, 'is not used'); continue; }
    if (typeof v !== 'string' || !v.trim() || v !== v.trim()) { bad(k, 'is empty or has stray spaces'); continue; }
    // Game terms ({robber}) are written out; values filled in later ({n}, {name}) must stay.
    const kept = vars(k.replace(kinds, ''));
    if (vars(v) !== kept || /[{}]/.test(v.replace(/\{\w+\}/g, ''))) bad(k, `needs exactly the placeholders "${kept}"`);
    if (v === k && !SAME_OK.test(k)) bad(k, 'is still English');
    if (/[<>"\u2014\u200b-\u200f\u202a-\u202e]/.test(v)) bad(k, 'has a character that should not be there');
    const letters = v.replace(/\{\w+\}|\u{1F3C6}|CATAN|Catan|GmbH|Studio|The Settlers of|Settlers of|Google|Discord|VP/gu, '');
    if (code === 'ru' && /[a-z]/i.test(letters)) bad(k, 'has Latin letters');
    if ((code === 'ja' || code === 'zh') && /[a-z]{2}/i.test(letters)) bad(k, 'has Latin words');
    if (code === 'zh' && /[\u3040-\u30ff]/.test(v)) bad(k, 'has Japanese letters');
    if (!['ru', 'ja', 'zh'].includes(code) && /[^\u0000-\u024f\u2018-\u201e\u2026\u2013\u2019\u202f\u00a0]/.test(letters)) bad(k, 'has letters of another alphabet');
    if (k.length <= 14 && v.length > Math.max(24, k.length * 3)) bad(k, 'is long for its place');
    for (const w of v.replace(/\{\w+\}/g, ' ').split(/[^\p{L}\p{M}\p{N}'’]+/u)) {
      const hit = w && !(FINE[code] || []).includes(w.toLowerCase()) && blockedWord(w);
      if (hit) bad(k, `has "${w}" (blocked: ${hit})`);
    }
  }
}
assert.ok(!problems.length, problems.join('\n'));
console.log(`languages OK (${listed.length} languages, ${keys.length} texts each)`);
