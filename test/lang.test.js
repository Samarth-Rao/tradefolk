// Every language file: complete, placeholders intact, nothing left in English, the right alphabet, not too long for
// its button, and no word that is offensive in ANY language on the name filter's lists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { langKeys, FILLED } from '../scripts/lang-keys.js';
import { blockedWord } from '../server/name-filter.js';
const { ruleViews, pageTexts, isText } = await import('../scripts/rule-texts.js');
const { renumber } = await import('../public/js/i18n.js');

const DIR = new URL('../public/lang/', import.meta.url);
const listed = [...fs.readFileSync(new URL('../public/js/i18n.js', import.meta.url), 'utf8').matchAll(/\['(\w\w)', '[^']+'\]/g)].map((m) => m[1]).filter((c) => c !== 'en');
assert.deepEqual(fs.readdirSync(DIR).sort(), listed.map((c) => c + '.json').sort(), 'the menu and the files agree');
const keys = Object.keys(langKeys());
// Ordinary words that the (deliberately strict) name filter stops. Each was looked at by hand; add with care.
const FINE = JSON.parse(fs.readFileSync(new URL('./lang-fine.json', import.meta.url), 'utf8'));
const SAME_OK = /^(\{n\} (s|min)|\d+ (s|Gold|faces)|x\d+|max \d+|Base \+ 5-6|[A-Z][\w-]*)$/; // short words can be the same: "Bots", "Chat", "Host"
const vars = (s) => (s.match(/\{\w+\}/g) || []).sort().join();
const kinds = new RegExp(`\\{(?!(?:${FILLED.join('|')})\\})[^}]+\\}`, 'g');
// Rules texts that are another text with other numbers in it: every language must be able to take those numbers.
const shape = (x) => x.replace(/\d+/g, '#'), others = new Map();
for (const V of ruleViews()) for (const [x] of pageTexts(V)) if (isText(x) && !keys.includes(x)) others.set(x, keys.filter((k) => shape(k) === shape(x)));
const problems = [];
const only = process.env.LANG_CODE; // one language, while working on it
for (const code of listed) {
  if (only && code !== only) continue;
  const d = JSON.parse(fs.readFileSync(new URL(code + '.json', DIR), 'utf8'));
  const bad = (k, why) => problems.push(`${code}: ${JSON.stringify(k)} ${why}: ${JSON.stringify(d[k])}`);
  for (const k of keys) if (!Object.hasOwn(d, k)) bad(k, 'is missing');
  for (const [x, from] of others) if (from.every((k) => d[k]) && from.every((k) => renumber(k, d[k], x) == null)) bad(from[0], `cannot take the numbers of "${x}"`);
  for (const [k, v] of Object.entries(d)) {
    if (!keys.includes(k)) { bad(k, 'is not used'); continue; }
    if (typeof v !== 'string' || !v.trim() || v !== v.trim()) { bad(k, 'is empty or has stray spaces'); continue; }
    // Game terms ({robber}) are written out; values filled in later ({n}, {name}) must stay.
    const kept = vars(k.replace(kinds, ''));
    if (vars(v) !== kept || /[{}]/.test(v.replace(/\{\w+\}/g, ''))) bad(k, `needs exactly the placeholders "${kept}"`);
    // Numbers in the text itself ("take 2 cards") must be the same in every language. 1 and 2 may be words in one and digits in the other.
    const nums = (x) => x.replace(/\{\w+\}/g, '').match(/\d+/g) || [], [inKey, inText] = [nums(k), nums(v)];
    if (inKey.some((n) => n !== '1' && !inText.includes(n)) || inText.some((n) => n > 2 && !inKey.includes(n))) bad(k, `needs the numbers "${inKey}"`);
    if (v === k && !SAME_OK.test(k)) bad(k, 'is still English');
    if (/[<>"\u2014\u200b-\u200f\u202a-\u202e]/.test(v)) bad(k, 'has a character that should not be there');
    const letters = v.replace(/\{\w+\}|\u{1F3C6}|CATAN|Catan|GmbH|Studio|The Settlers of|Settlers of|Google|Discord|VP|[Cc]ookies?|\b(IP|ID|N)\b/gu, '');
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
// Written in one go: a long error thrown into a pipe is cut off, and a cut list looks like fewer problems.
if (problems.length) { fs.writeSync(1, `${problems.length} problems\n`); for (const x of problems) fs.writeSync(1, x + '\n'); process.exit(1); }
console.log(`languages OK (${listed.length} languages, ${keys.length} texts each)`);
