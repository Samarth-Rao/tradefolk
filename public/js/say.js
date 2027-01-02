// The game's own sentences in the chosen language. The server and the rules write English (and SamBot reads the
// log in English), so a line is matched to its sentence here and said again on this screen only.
// A line that matches nothing is shown in English.
import { NAMES, N as EN, t } from '/shared/names.js';
import { L, lang } from './i18n.js';

const TERRAINS = ['forest', 'hills', 'pasture', 'fields', 'mountains', 'desert', 'gold', 'sea'];
const GOODS = ['wood', 'brick', 'wool', 'grain', 'stone', 'paper', 'cloth', 'coin'];

// {who} {other} {names}: players. {cards} {cards2}: "2 Sheep, 1 Ore". {n} {n2}: numbers. {terrain} {res}: one term;
// {card} {what} {what2}: any one term. {goods}: "1 Paper + 2 Ore", any terms. {list}: terms. {nums}: numbers.
// {text}: another whole sentence of ours.
// Other braces are game terms. The first match counts, so the narrower sentence comes first.
export const LOG = [
  'A new game of {game} for {n} players. First to {n2} {vp} wins.', 'Setup done. First roll.',
  '{who} loses {longestRoad}.', '{who} loses {largestArmy}.', '{who} loses {harbormaster}.', '{who} takes {longestRoad}.', '{who} takes {largestArmy}.', '{who} takes {harbormaster}.', '{longestRoad} is unclaimed.', '{largestArmy} is unclaimed.', '{harbormaster} is unclaimed.',
  '\u{1F3C6} {who} wins with {n} {vp}!', '{who} finds open {sea}.', '{who} discovers {terrain}!', '{who} gets {cards} for the discovery.', '{who} settles a new island: {islandBonus} +2 {vp}.',
  'The {bank} is short of {res}; nobody receives it.', '{who} gets {cards}.', '{who} rolls {n}.', '{who} takes the paired Action phase.', '{who} takes back the last move.',
  '{who} places {a:settlement} and collects {cards}.', '{who} places {a:city} and collects {cards}.', '{who} places {a:settlement}.', '{who} places {a:city}.', '{who} places {a:road}.', '{who} places {a:ship}.',
  '{who} discards {n}.', '{who} moves the {robber} to {terrain} {n}.', '{who} moves the {robber} to {terrain}.', '{who} moves the {pirate}.', '{who} takes {cards} ({gold}).', '{who} moves a {ship}.',
  '{who} buys {a:devCard}.', '{who} trades {cards} to the {bank} for {cards2}.', '{who} offers {cards} for {cards2}.', '{who} trades {cards} with {other} for {cards2}.', '{who} steals a card from {other}.',
  '{who} builds {a:road} (free).', '{who} builds {a:ship} (free).', '{who} builds {a:road}.', '{who} builds {a:ship}.', '{who} builds {a:settlement}.', '{who} builds {a:city}.',
  '{who} takes {cards}.', '{who} collects {cards}.', '{who} plays {card}.',
  // Fishing, Rivers, Caravans
  '{who} swaps a {n} {fish} token.', '{who} cannot carry more than {n} {fish}.', '{who} pulls up the {oldBoot}! (needs +1 {vp})', '{who} catches {n} {fish}.', '{who} passes the {oldBoot} to {other}.',
  '{who} spends {n} {fish}.', '{who} removes the {robber}.', '{who} draws {a:devCard}.', '{who} builds {a:bridge}.',
  '{who} gets {n} {goldCoin} for settling by {a:river}.', '{who} gets {n} {goldCoin} for {a:road} by {a:river}.', '{who} gets {n} {goldCoin} for the {bridge}.', '{who} gets {n} {goldCoin}.',
  '{who} trades {n} {goldCoin} for {cards}.', '{who} trades {cards} to the {bank} for {n} {goldCoin}.', '{who} trades {cards} for {n} {goldCoin}.',
  '{A:camel} is placed.', '{A:camel} is placed and a new {caravan} leaves the {oasis}.', '{who} bids {cards}.',
  // Event Cards
  '{newYear}: the {eventCard+s} are reshuffled.', '{eventCard}: {what}. {text}', '{who} gives 1 card to {other}.', "{who}'s {road} is damaged.", '{who} repairs a {road}.',
  // Exploration
  '{who} places {a:harbor} and collects {cards}.', '{who} places {a:harbor}.', '{who} takes {n} {goldCoin} for finding {a:pirateLair}.', '{who} takes {n} {goldCoin} for finding {a:fishingGround}.', '{who} takes {n} {goldCoin} for finding {a:spiceVillage}.', '{who} takes {n} {goldCoin} for finding open {sea}.',
  '{who} takes {n} {goldCoin} for the {pirateLair}.', '{who} takes {n} {goldCoin} from {a:gold}.', '{who} takes {n} {goldCoin} from the {pirate}.', '{who} takes {n} {goldCoin} (no production).', '{who} takes {n} {what}.',
  '{A:fishHaul} appears ({n}).', '{pirateLair} captured by {names}!', '{who} is the hero.', '{who} gets {a:settler}.', '{who} gets {a:crew}.', '{who} builds {a:harborSettlement}.', '{who} pays {n} {goldCoin} for {cards}.', '{who} pays {n} {goldCoin} to the {pirate}.',
  '{who} founds {a:settlement} with {a:settler}.', '{who} loads {a:fishHaul}.', '{who} delivers {what} to the {council}.', '{who} lands {a:crew} at a {pirateLair}.', '{who} claims a {spiceVillage} ({what}).', '{who} rolls {n} to chase away the {pirate}.', '{who} places the {pirate}.',
  // Knights
  '{who} reveals {card}: +1 {vp}.', '{who} draws a {progressCard} ({what}).', "{who}'s {city} is pillaged and becomes {a:settlement}.", 'The {barbarians} attack! Their {city} count {n} vs your {knight} {n2}: safe.', 'The {barbarians} attack! Their {city} count {n} vs your {knight} {n2}: at risk.',
  '{who} is the {defender}: +1 {vp}.', '{barbarians} are beaten; tied defenders each draw a {progressCard}.', 'The {barbarians} win!', "{who}'s {knight} is driven out and lost.", "{who}'s {knight} retreats.", '{who} discards a {progressCard}.', '{who} gives {n} cards to {other}.',
  '{who} trades {cards} to {other} for {cards2}.', '{who} loses a {knight} to desertion.', '{who} gains a {what}.', '{who} takes {n} cards from {other}.', '{who} steals a {progressCard} from {other}.', '{who} recruits {a:basicKnight}.', '{who} activates a {knight}.', '{who} promotes a {knight} to {what}.',
  '{who} moves a {knight}.', '{who} displaces a {knight} of {other}.', "{who}'s {knight} chases the {robber}.", '{who} builds {a:wall}.', '{who} improves {what} to level {n}.', '{who} takes over the {metropolis} of {what}.', '{who} founds the {metropolis} of {what}.',
  'Rolled 7: the {robber} stays put until the first attack.', '{barbarians} {ship} {n}/{n2}: lands at {n3}.', 'Event die shows {what}: cards for levels {n}+ in {what2}.', '{aqueduct} helps.',
  // Barbarian Raids
  'The {barbarian+s} conquer the {n} hex', 'The {n} hex is free again.', '{A:barbarian} lands on the {n} hex ({n2}).', 'The {barbarian+s} are defeated at the {n} hex!', '{who} loses a {raidKnight} and receives {n} {goldCoin}.', '{A:raidKnight} must leave the {castle} first.', 'An unplayed card is discarded.',
  'Stalemate: {who} wins with the most {vp} ({n}).', '{card} has no effect and is discarded.', '{who} moves a {raidKnight} ({cards}).',
  // Merchant Wagons
  '{who} loads {what} at the {terrain} (deliver it to the {what2}).', '{who} delivers {what} to the {terrain}: +1 {vp}, +{n} {goldCoin}.', '{who} moves {a:barbarian}.', '{who} moves their {wagon}.', '{who} moves their {wagon} (paid 1 {grain} for extra moves).',
  '{who} moves their {wagon} (paid {n} {goldCoin} in tolls).', '{who} moves their {wagon} (paid 1 {grain} for extra moves; paid {n} {goldCoin} in tolls).', '{who} spends {n} {goldCoin} for {res}.', '{who} upgrades their {baggage} to card {n}.', '{who} upgrades their {baggage} to card {n} (+1 {vp}).',
  '{who} rolls {n} and drives off {a:barbarian}.', '{who} rolls {n}: the {barbarian} stays.',
];
// Refusals from the rules and the server that carry a number or a term.
export const REFUSALS = ['Illegal {piece} spot', 'Discard exactly {n} cards you hold', 'Choose {n} resources the {bank} has', 'Pick {n} resources the {bank} has', '{res} trades at {n}:1', 'At most {n} offers at once',
  'You cannot build {a:road} there', 'You cannot build {a:ship} there', 'You cannot build {a:settlement} there', 'You cannot build {a:city} there',
  'Give exactly {n} cards', 'You need {n} {fish}', 'You need {n} {goldCoin}', 'You need {n} of one resource', 'Only {n} times per turn', 'You do not hold that {progressCard}',
  'You are muted in chat for offensive messages. Hours left: {n}.', 'You are permanently muted in chat for offensive messages.'];
// Buttons, questions and panels of the expansions that carry a value. Fixed texts are found by themselves (L.find).
export const TEXTS = ['{n} left', 'Draws {a:progressCard} when the event die shows this color and the red die {n} or less.', '{n} left this turn', 'Needs {goods}', 'Improve {what} ({n} to {n2})', 'Improve {what} ({n} to {n2}) + {card}', 'Level {n}', 'Number token {n}', 'Too many {progressCard+s}: discard one (max {n}).',
  '{who} gets married: give {n} cards.', '{who} plays {commercialHarbor}. You must give 1 {commodity} and get {cards}. If your time runs out, one is drawn at random.', '{who} plays {commercialHarbor}. You must give 1 {commodity} and get {cards}.', "{who}'s hand: take {n} cards.", "{who}'s {progressCard+s}: take one.", '{what} (inactive)', 'Your {knight} {n} vs their {city} {n2}', '{what}: cards for low dice',
  '{what}: give 1 resource to {who}', '{what}: take 1 resource', '{what}: steal 1 random card', '{what}: give 1 resource to a player with fewer {vp}', '{what}: pick one of your {road+s} to damage', 'Until {newYear}',
  'At most {n} tokens', '{oldBoot}: needs +1 {vp}', '{n} {goldCoin} for a resource', '{n} for a resource, {n2} times a turn', '{n} hex', 'Hex {n}',
  'Move {wagon} (+{n})', '{wagon} to trade hex (+{n})', 'Roll {nums}', 'Upgrade {baggage} (card {n})', '{n} movement, {n2} {goldCoin} per delivery', '{n} {goldCoin} for a card', '{wagon} carrying {what}', '{baggage} {n}; nothing delivered', 'Gives {list}', '{goldCoin} left',
  'Sail {ship} {n} ({n2}) [{list}]', 'Turn {ship} {n}', 'Sail ({n})', '{settler+s} / {crew+s} in port',
  'Steal a card', 'Move {wagon}', '{wagon} to trade hex', 'Play {card}',
  'Load {settler}', 'Load {crew}', 'Unload {settler}', 'Unload {crew}', 'none', 'running', 'left in the supply', 'Active {knight} total against all {city} on the board',
  'Vote on where the next {camel} goes. Each {wool} or {grain} you bid is one vote and is discarded.', 'Vote on where the next {camel} goes (you are the active player). Each {wool} or {grain} you bid is one vote and is discarded.'];
// The same in every language: only the terms in them change.
const PLAIN = ['{text} ({ship} {n})', '{baggage} {n}; {goods}', '{ship} {n}', '{fish} {n}', '{goods}', '+{n} {vp}', '-{n} {vp}', '{what}: {n} left', '{what} ({n})', '{what}: {nums}', '{what}: {what2}', '{what}: {who}'];

const rx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const any = (keys) => keys.flatMap((k) => [EN(k), EN(k, 2)]).filter((w, i, a) => a.indexOf(w) === i).sort((a, b) => b.length - a.length).map(rx).join('|');
const ANY = any(Object.keys(NAMES).filter((k) => k !== 'game'));
const HOLES = { who: '.+?', other: '.+', names: '.+', text: '.+', n: '\\d+', n2: '\\d+', n3: '\\d+', nums: '\\d+(?:(?:, | or )\\d+)*', terrain: any([...TERRAINS, 'castle', 'quarry', 'glassworks']), res: any(GOODS), card: ANY, what: ANY, what2: ANY,
  piece: any(['road', 'ship', 'settlement', 'city']), goods: `\\d+ (?:${ANY})(?:(?: \\+ |, )\\d+ (?:${ANY}))*`, list: `(?:${ANY})(?:(?:, | and )(?:${ANY}))*|-` };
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
let log = null, texts = null, plain = null;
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
const term = (word) => { const k = keyOf(word); return k ? N(k, EN(k) === word ? 1 : 2) : word; };
/** What to show for one part of a sentence. Players' names and numbers stay as they are. */
export function part(hole, v) {
  if (hole === 'text') return say(v);
  if (hole === 'goods') return v.split(/ \+ |, /).map((x) => { const i = x.indexOf(' '); return `${N(keyOf(x.slice(i + 1)))} \u00d7${x.slice(0, i)}`; }).join(', ');
  if (hole === 'list') return v.split(/, | and /).map(term).join(', ');
  if (hole === 'nums') return v.replaceAll(' or ', ', ');
  if (hole === 'cards' || hole === 'cards2') return part('goods', v);
  return /^(who|other|names|n\d?)$/.test(hole) ? v : term(v);
}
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
  const en = t(s), fixed = L.find(s) ?? L.find(en);
  if (fixed != null) return fixed;
  if (keyOf(en)) return term(en);
  const fill = (m) => L(m.key, Object.fromEntries(Object.entries(m.vals).map(([k, v]) => [k, part(k, v)])));
  const m = match(texts ||= compile([...REFUSALS, ...TEXTS]), en);
  if (m && L.has(m.key)) return fill(m);
  const p = match(plain ||= compile(PLAIN), en);
  if (!p) return en;
  // A plain text has no translation of its own, so its terms are put in here.
  const vals = Object.fromEntries(Object.entries(p.vals).map(([k, v]) => [k, part(k, v)]));
  return p.key.replace(/\{(\w+)\}/g, (_, k) => (Object.hasOwn(vals, k) ? vals[k] : N(k)));
}
/** A text of the rules pages. */
export const rule = (text) => (lang() === 'en' ? t(text) : L.near(String(text)) ?? say(text));
export const low = (s) => (lang() === 'en' ? s.toLowerCase() : s); // German nouns keep their capital
