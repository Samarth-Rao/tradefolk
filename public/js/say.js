// The game's own sentences in the chosen language. The server and the rules write English (and SamBot reads the
// log in English), so a line is matched to its sentence here and said again on this screen only.
// A line that matches nothing is shown in English.
import { NAMES, N as EN, t } from '/shared/names.js';
import { L, lang } from './i18n.js';

const TERRAINS = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'desert', 'gold', 'sea'];
const GOODS = ['wood', 'brick', 'wool', 'grain', 'stone', 'paper', 'cloth', 'coin'];
const CARDS = ['soldier', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'victoryPoint'];

// {who} {other}: players. {cards} {cards2}: "2 Sheep, 1 Ore". {n} {n2}: numbers. {terrain} {res} {card}: one term.
// Other braces are game terms. The first match counts, so the narrower sentence comes first.
export const LOG = [
  'A new game of {game} for {n} players. First to {n2} {vp} wins.', 'Setup done. First roll.',
  '{who} takes {longestRoad}.', '{who} takes {largestArmy}.', '{who} takes {harbormaster}.', '{longestRoad} is unclaimed.', '{largestArmy} is unclaimed.', '{harbormaster} is unclaimed.',
  '\u{1F3C6} {who} wins with {n} {vp}!', '{who} finds open {sea}.', '{who} discovers {terrain}!', '{who} gets {cards} for the discovery.', '{who} settles a new island: {islandBonus} +2 {vp}.',
  'The {bank} is short of {res}; nobody receives it.', '{who} gets {cards}.', '{who} rolls {n}.', '{who} takes the paired Action phase.',
  '{who} places {a:settlement} and collects {cards}.', '{who} places {a:city} and collects {cards}.', '{who} places {a:settlement}.', '{who} places {a:city}.', '{who} places {a:road}.', '{who} places {a:ship}.',
  '{who} discards {n}.', '{who} moves the {robber} to {terrain} {n}.', '{who} moves the {robber} to {terrain}.', '{who} moves the {pirate}.', '{who} takes {cards} ({gold}).', '{who} moves a {ship}.',
  '{who} buys {a:devCard}.', '{who} trades {cards} to the {bank} for {cards2}.', '{who} offers {cards} for {cards2}.', '{who} trades {cards} with {other} for {cards2}.', '{who} steals a card from {other}.',
  '{who} builds {a:road} (free).', '{who} builds {a:ship} (free).', '{who} builds {a:road}.', '{who} builds {a:ship}.', '{who} builds {a:settlement}.', '{who} builds {a:city}.',
  '{who} takes {cards}.', '{who} collects {cards}.', '{who} plays {card}.',
];
// Refusals from the rules and the server that carry a number or a term.
export const REFUSALS = ['Illegal {piece} spot', 'Discard exactly {n} cards you hold', 'Choose {n} resources the {bank} has', 'Pick {n} resources the {bank} has', '{res} trades at {n}:1', 'At most {n} offers at once',
  'You cannot build {a:road} there', 'You cannot build {a:ship} there', 'You cannot build {a:settlement} there', 'You cannot build {a:city} there'];

const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const any = (keys) => keys.flatMap((k) => [EN(k), EN(k, 2)]).filter((w, i, a) => a.indexOf(w) === i).sort((a, b) => b.length - a.length).map(rx).join('|');
const HOLES = { who: '.+?', other: '.+', n: '\\d+', n2: '\\d+', terrain: any(TERRAINS), res: any(GOODS), card: any(CARDS), piece: any(['road', 'ship', 'settlement', 'city']) };
HOLES.cards = HOLES.cards2 = `(?:\\d+ (?:${HOLES.res})(?:, \\d+ (?:${HOLES.res}))*|nothing)`;
const isHole = (k) => Object.hasOwn(HOLES, k);
const compile = (list) => list.map((key) => {
  const holes = [];
  const src = key.split(/(\{(?:[aA]:)?\w+(?:\+s)?\})/).map((part) => {
    const k = /^\{(\w+)\}$/.exec(part)?.[1];
    if (k && isHole(k)) { holes.push(k); return `(${HOLES[k]})`; }
    return rx(part[0] === '{' ? t(part) : part);
  }).join('');
  return { key, holes, re: new RegExp(`^${src}$`, 'u') };
});
let log = null, refusals = null;
const terms = new Map(); // English word -> its key in NAMES
const keyOf = (word) => { if (!terms.size) for (const k in NAMES) for (const c of [2, 1]) terms.set(EN(k, c), k); return terms.get(word); };

/** A game term in the chosen language, like N() in names.js. */
export function N(key, count = 1) {
  const en = EN(key, count);
  if (lang() === 'en' || !Object.hasOwn(NAMES, key)) return en;
  const one = `#${key}`, own = L(count === 1 || EN(key, 2) === EN(key) ? one : `${one}+`, {});
  if (own[0] !== '#') return own;
  return L.has(en) ? L(en, {}) : en; // expansion and scenario names are listed by their English name
}
const term = (word) => { const k = keyOf(word); return k ? N(k) : word; };
/** "2 Sheep, 1 Ore" -> [['wool', 2], ['stone', 1]] */
export const goodsOf = (s) => (s === 'nothing' ? [] : s.split(', ').map((x) => { const i = x.indexOf(' '); return [keyOf(x.slice(i + 1)), +x.slice(0, i)]; }));

function match(list, text) {
  for (const { key, holes, re } of list) {
    const m = re.exec(text);
    if (m) return { key, vals: Object.fromEntries(holes.map((h, i) => [h, m[i + 1]])) };
  }
  return null;
}
/** A log line as { key, vals }, or null for English and for lines not known here. */
export function logParts(text) {
  if (lang() === 'en') return null;
  const m = match(log ||= compile(LOG), text);
  return m && L.has(m.key) ? m : null;
}
export { term };
/** Any other text from the rules, the server or an expansion, in the chosen language when it is known. */
export function say(text) {
  const s = String(text ?? '');
  if (lang() === 'en') return t(s);
  if (L.has(s)) return L(s);
  const m = match(refusals ||= compile(REFUSALS), t(s));
  if (m && L.has(m.key)) return L(m.key, Object.fromEntries(Object.entries(m.vals).map(([k, v]) => [k, k === 'n' ? v : term(v)])));
  const k = keyOf(t(s));
  return k ? N(k, EN(k) === t(s) ? 1 : 2) : t(s);
}
export const low = (s) => (lang() === 'en' ? s.toLowerCase() : s); // German nouns keep their capital
