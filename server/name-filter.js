// Which player names are refused. Deliberately strict: a wrongly refused name costs someone a moment, an
// offensive one is read by a whole table. The words are in blocked-names.txt, and test/name-filter.test.js
// holds disguises that must be caught and ordinary names that must not.
import fs from 'node:fs';

const LOOKALIKE = { а: 'a', в: 'b', е: 'e', ё: 'e', к: 'k', м: 'm', н: 'h', о: 'o', р: 'p', с: 'c', т: 't', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', ԁ: 'd', ɡ: 'g', п: 'n', и: 'u', г: 'r',
  α: 'a', β: 'b', ε: 'e', η: 'n', ι: 'i', κ: 'k', μ: 'u', ν: 'v', ο: 'o', ρ: 'p', τ: 't', υ: 'u', χ: 'x', γ: 'y', ω: 'w', σ: 'o', ς: 's',
  ß: 'ss', ø: 'o', ł: 'l', đ: 'd', ð: 'd', æ: 'ae', œ: 'oe', ı: 'i', þ: 'th', ħ: 'h', ŋ: 'n', ɑ: 'a', ʜ: 'h', ɪ: 'i', ɴ: 'n', ʀ: 'r', ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm', ᴏ: 'o', ᴘ: 'p', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z' };
const SIGNS = { 0: 'o', 1: 'i', 2: 'z', 3: 'e', 4: 'a', 5: 's', 6: 'g', 7: 't', 8: 'b', 9: 'g', '@': 'a', $: 's', '!': 'i', '|': 'i', '+': 't', '€': 'e', '£': 'l', '¢': 'c', '(': 'c', '¡': 'i' };
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g;

const typed = (s) => String(s).normalize('NFKC').replace(INVISIBLE, '').toLowerCase().normalize('NFC');
/** Latin letters without accents, look-alikes from other alphabets turned into the letter they imitate. */
const latin = (s) => [...s.normalize('NFD').replace(/\p{M}/gu, '')].map((c) => LOOKALIKE[c] ?? c).join('');
const single = (s) => s.replace(/(.)\1+/gu, '$1');
const only = (s) => s.replace(/[^a-z]/g, '');

const CHAT = [['threat', 3], ['slur', 2], ['mention', 1]]; // sections for chat, worst first
const lists = { any: new Set(), edge: new Set(), word: new Set(), native: new Set(), nativeword: new Set(), allow: new Set(), slur: new Set(), threat: new Set(), mention: new Set() };
{
  let into = null;
  for (const line of fs.readFileSync(new URL('./blocked-names.txt', import.meta.url), 'utf8').split('\n')) {
    if (line.startsWith('#')) continue;
    const head = /^\[(\w+)\]$/.exec(line.trim());
    if (head) { into = lists[head[1]]; continue; }
    for (const w of line.trim().split(/\s+/)) if (w && into) into.add(into === lists.native || into === lists.nativeword || CHAT.some(([k]) => into === lists[k]) ? typed(w) : latin(typed(w)));
  }
}
const ANY = [...lists.any], EDGE = [...lists.edge], NATIVE = [...lists.native];
const WORDS = new Set([...lists.word, ...lists.edge, ...lists.any]);
const ENDINGS = ['s', 'es', 'ed', 'er', 'ers', 'ing', 'y', 'z'];
const isWord = (w) => WORDS.has(w) || ENDINGS.some((e) => w.endsWith(e) && w.length - e.length >= 3 && WORDS.has(w.slice(0, -e.length)));

/** The blocked word found in a name, or null when the name is fine. */
export function blockedWord(name) {
  const raw = typed(name);
  const words = raw.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  for (const w of words) if (lists.nativeword.has(w)) return w;
  const joined = raw.replace(/[^\p{L}\p{M}\p{N}]/gu, '');
  for (const w of NATIVE) if (joined.includes(w)) return w;

  // Every way of reading it: digits and signs as letters (1 as i or l), or left out.
  const camel = String(name).normalize('NFKC').replace(INVISIBLE, '').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  const readings = new Set();
  for (const src of [name, camel]) {
    const base = latin(typed(src));
    if (/1488/.test(base.replace(/\D/g, ''))) return '1488';
    const swap = (one) => [...base].map((c) => (one && /[1!|]/.test(c) ? one : SIGNS[c] ?? c)).join('');
    readings.add(swap()); readings.add(swap('l')); readings.add(base.replace(/\d/g, '')); readings.add(base.replace(/\d/g, ' '));
  }
  for (const text of readings) {
    const tokens = text.split(/[^a-z]+/).filter(Boolean);
    const bad = tokens.filter((w) => !lists.allow.has(w));
    for (const w of bad) {
      if (isWord(w) || (/(.)\1\1/.test(w) && isWord(single(w)))) return w;
      for (const e of EDGE) if (e.length >= 4 && (w.startsWith(e) || w.endsWith(e))) return e;
    }
    // Letters spaced out ("f u c k", "s.h.i.t") join up; whole ordinary words do not run into each other.
    const runs = new Set([...bad, tokens.map((w) => (w.length > 2 ? ` ${w} ` : w)).join('')].flatMap((r) => r.split(' ')).filter((r) => r && !lists.allow.has(r)));
    for (const r of runs) if (isWord(r) && r.length > 2) return r;
    const all = bad.join('');
    for (const run of new Set([...runs, all])) for (const w of ANY) {
      if (run.includes(w)) return w;
      if (/(.)\1/.test(run) && single(run).includes(w)) return w;                       // fuuuck
      if (/(.)\1\1/.test(run) && w !== single(w) && single(run).includes(single(w))) return w; // niiiggger
    }
  }
  // A letter hidden behind a sign: f*ck, sh#t.
  const masked = latin(typed(name)).replace(/\s/g, '');
  if (/[a-z][*#%&?._\-x]+[a-z]/.test(masked) && /[*#%&?._-]/.test(masked)) {
    for (const w of [...ANY, ...EDGE].filter((x) => x.length >= 4)) {
      for (let i = 0; i + w.length <= masked.length; i++) {
        let hidden = 0, hit = true;
        for (let k = 0; k < w.length && hit; k++) { const c = masked[i + k]; if (/[*#%&?._-]/.test(c)) hidden++; else hit = c === w[k]; }
        if (hit && hidden && hidden <= w.length - 2 && masked[i] === w[0]) return w;
      }
    }
  }
  return null;
}
// Chat is not filtered. This finds only the extreme: 3 threats and telling someone to hurt themselves, 2 slurs and
// Nazi praise, 1 words that may just be talked about.
const PHRASES = [
  [/(?<!\b(?:dont|not|never|didnt|wont) )\b(kill|hang) (yo)?u?r ?sel(f|ves)\b|\b(go|(yo)?u should|hope (yo)?u) (and )?(die|get cancer)\b(?! roll)|\b(go|just|please|(yo)?u should) (and )?commit suicide\b/, 3],
  [/\b(ill|i|we|gonna|will|to|wanna|should|imma|ima) (\w+ )?(rape|molest) (u|you|ur|your|her|him|them)\b|\b(hope|should|deserve|deserves|need|needs|gonna|will) (\w+ ){0,2}(get|be) raped\b/, 3],
  [/\b(heil hitler|sieg heil|gas the jews|white power)\b/, 2],
  [/\bcommit suicide\b/, 1],
];
/** The worst thing in a chat message, { word, level }, or null. Whole words only, so ordinary talk is left alone. */
export function severeWord(message) {
  let worst = null;
  const found = (word, level) => { if (!worst || level > worst.level) worst = { word, level }; };
  const raw = typed(message), ends = ['s', 'z', 'es'];
  const words = new Set(raw.split(/[^\p{L}\p{M}\p{N}]+/u));
  const base = latin(raw).replace(/['\u2019]/g, '');
  for (const text of new Set([base, ...['i', 'l'].map((one) => [...base].map((c) => (/[1!|]/.test(c) ? one : SIGNS[c] ?? c)).join(''))])) {
    const plain = text.split(/[^a-z]+/).filter(Boolean);
    const spaced = plain.map((w) => (w.length > 1 ? ` ${w} ` : w)).join('').split(' ').filter((w) => w.length > 2); // "k y s"
    for (const w of [...plain, ...spaced]) for (const x of [w, single(w), w.replace(/(.)\1{2,}/g, '$1'), w.replace(/(.)\1{2,}/g, '$1$1')]) {
      words.add(x);
      for (const e of ends) if (x.endsWith(e) && x.length - e.length > 2) words.add(x.slice(0, -e.length));
    }
    for (const [re, level] of PHRASES) { const m = re.exec(plain.join(' ')); if (m) found(m[0], level); }
  }
  for (const [k, level] of CHAT) for (const w of lists[k]) if (words.has(w) || (/[\u3040-\u30ff\u4e00-\u9fff]/.test(w) && raw.includes(w))) found(w, level); // Chinese and Japanese have no spaces
  return worst;
}
export const nameOk = (name) => blockedWord(name) === null;
export const NAME_REFUSED = 'That name can\u2019t be used here. Please pick another.';
