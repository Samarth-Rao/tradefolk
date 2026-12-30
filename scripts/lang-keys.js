// Every piece of English text that public/lang/*.json must translate, found in the code, with notes for translators.
// `node scripts/lang-keys.js` prints them as JSON: { "English": "note" }.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';
import { SITE, NAMES, N, t } from '../shared/names.js';
import { VARIANTS, PLAYER_COLORS, DEV_TEXT } from '../shared/constants.js';
import { MODULE_LIST, MODS } from '../shared/mods/index.js';
import { MAP_OPTIONS } from '../shared/mapgen.js';
import { NAME_REFUSED } from '../server/name-filter.js';

// Browser files import '/shared/...', which is this repo's shared folder.
registerHooks({ resolve: (s, c, next) => next(s.startsWith('/shared/') ? new URL('..' + s, import.meta.url).href : s, c) });
const { LOG, REFUSALS, TEXTS } = await import('../public/js/say.js');
const { ruleTexts } = await import('./rule-texts.js');
const { TEXT: PRIVACY } = await import('../public/js/privacy.js');

// Values filled in later; every other {brace} is a game term.
export const FILLED = ['n', 'n2', 'a', 'b', 'name', 'code', 'game', 'land', 'islands', 'players', 'service', 'who', 'other', 'names', 'what', 'cards', 'cards2', 'terrain', 'res', 'card', 'piece', 'n3', 'what2', 'goods', 'list', 'nums', 'text'];
const src = (f) => fs.readFileSync(new URL('../public/js/' + f, import.meta.url), 'utf8');
const str = (lit) => Function(`return ${lit}`)();
const LIT = String.raw`'(?:[^'\\\n]|\\.)*'`;

const NOTES = {
  // Expansions
  '{eventCard}: {what}. {text}': 'log: {what} is the name of an event card, {text} a whole sentence saying what it does', '{who} plays {card}.': '{card} is the name of a card', '{who} takes {n} {what}.': '{what} is Gold or Prisoner(s): "{who} takes {what}: {n}" is fine if the plural changes', '{who} gains a {what}.': '{what} is a level of knight: Basic Knight, Strong Knight or Mighty Knight',
  '{who} promotes a {knight} to {what}.': '{what} is Strong Knight or Mighty Knight', '{who} draws a {progressCard} ({what}).': '{what} is Science, Trade or Politics', '{who} improves {what} to level {n}.': '{what} is Science, Trade or Politics: tracks for improving cities', '{who} takes over the {metropolis} of {what}.': '{what} is Science, Trade or Politics', '{who} founds the {metropolis} of {what}.': '{what} is Science, Trade or Politics',
  '{who} claims a {spiceVillage} ({what}).': '{what} is the advantage it gives, a name', '{who} delivers {what} to the {council}.': '{what} is Spice or Fish Haul', '{who} loads {what} at the {terrain} (deliver it to the {what2}).': '{what} is Marble, Glass, Sand or Tools; {terrain} and {what2} are Castle, Quarry or Glassworks', '{who} delivers {what} to the {terrain}: +1 {vp}, +{n} {goldCoin}.': '{what} is Marble, Glass, Sand or Tools; {terrain} is Castle, Quarry or Glassworks',
  'Event die shows {what}: cards for levels {n}+ in {what2}.': '{what} and {what2} are the same word: Science, Trade or Politics', '{barbarians} {ship} {n}/{n2}: lands at {n3}.': 'the barbarians\u2019 ship is on step {n} of {n2}; at step {n3} it lands and attacks', 'The {barbarians} attack! Their {city} count {n} vs your {knight} {n2}: safe.': 'the barbarians are as strong as the number of cities, the players as strong as their knights', 'The {barbarians} attack! Their {city} count {n} vs your {knight} {n2}: at risk.': 'the barbarians are as strong as the number of cities, the players as strong as their knights',
  'Your {knight} {n} vs their {city} {n2}': 'short: strength of all knights against the number of cities', '{barbarians} are beaten; tied defenders each draw a {progressCard}.': 'players who share first place in the defence', '{who} loses a {knight} to desertion.': 'the knight deserts (runs away)', '{who} pulls up the {oldBoot}! (needs +1 {vp})': 'while fishing; the player now needs one point more to win', '{who} swaps a {n} {fish} token.': 'exchanges a token that shows {n} fish for another',
  '{who} bids {cards}.': 'bids cards in a vote', '{who} is the hero.': 'gave most to the victory over the pirates', '{who} takes {n} {goldCoin} (no production).': 'a small consolation when the dice gave the player nothing', '{who} moves their {wagon} (paid {n} {goldCoin} in tolls).': 'tolls: fees for using roads of other players', '{A:barbarian} lands on the {n} hex ({n2}).': '{n} is the number printed on a hex, {n2} how many barbarians are there now', 'The {barbarian+s} conquer the {n} hex': '{n} is the number printed on the hex, not an amount; no period', 'The {n} hex is free again.': '{n} is the number printed on the hex', 'The {barbarian+s} are defeated at the {n} hex!': '{n} is the number printed on the hex',
  '{n} hex': 'the hex with the number {n} printed on it', '{who} places {a:harbor}.': 'here: a Port Settlement (a settlement with a port)', '{who} places {a:harbor} and collects {cards}.': 'here: a Port Settlement (a settlement with a port)', 'Needs {goods}': 'what is still missing: {goods} becomes a list such as "Wool \u00d72, Ore \u00d71"', 'Gives {list}': '{list} is a list of goods', 'Improve {what} ({n} to {n2})': '{what} is Science, Trade or Politics; from level {n} to {n2}', 'Improve {what} ({n} to {n2}) + {card}': 'the same, helped by a card called {card}',
  '{what} (inactive)': '{what} is a level of knight', '{what}: cards for low dice': '{what} is Science, Trade or Politics; players with a low die number get cards', '{what}: give 1 resource to {who}': '{what} is the name of an event card', '{what}: take 1 resource': '{what} is the name of an event card', '{what}: steal 1 random card': '{what} is the name of an event card', '{what}: give 1 resource to a player with fewer {vp}': '{what} is the name of an event card', '{what}: pick one of your {road+s} to damage': '{what} is the name of an event card',
  'Until {newYear}': 'New Year is the event card that ends the deck; cards left until then', 'Roll {nums}': 'you need one of these numbers with the die, such as "4, 5, 6"', '{n} movement, {n2} {goldCoin} per delivery': 'wagon: steps per turn, pay per delivery', 'Sail {ship} {n} ({n2}) [{list}]': 'button: move ship number {n}, which has {n2} steps left and carries {list}; keep the brackets', 'Turn {ship} {n}': 'button: point ship number {n} the other way', '{settler+s} / {crew+s} in port': 'waiting in port', 'Play {card}': 'button: play the card called {card}',
  Take: 'button (verb): take cards', Give: 'button (verb): give cards', Draw: 'button (verb): draw a card from a deck', Remove: 'button (verb): take the piece off the board', Move: 'button (verb): move the piece', To: 'where the knight goes: destination', From: 'which player to take it from', Target: 'the knight to push away', Safe: 'the island can hold off the barbarians', 'At risk': 'the island cannot hold off the barbarians', Free: 'the robber may be moved (not the price)', 'Stays put': 'the robber may not be moved yet', none: 'value in a small table: no card, no tokens', running: 'small note: caravans that exist now', 'left in the supply': 'small note', 'In supply': 'gold left for everyone', Deck: 'cards left in the deck',
  Damage: 'button (verb): damage the chosen road', Damaged: 'label on a damaged road', Steal: 'button (verb, game move): take a card', Vote: 'button (verb): cast your vote', Delivered: 'number of goods delivered', 'Bad cargo': 'refusal: these goods are not possible', 'Bad edge': 'refusal: this side of a hex is not possible', 'Bad end': 'refusal: this end of the route is not possible', Unknown: 'refusal: unknown move', 'No catch here': 'no fish to load', 'You already took a sack here': 'a sack of spice', 'The hold is full': 'the ship\u2019s cargo space', 'Open {road}': 'a road with a free end', 'Pick an open {road}': 'a road with a free end', 'Sideways building': 'a settlement or city beside conquered land gives no points and lies on its side', 'Sideways: 0 {vp}': 'a building that lies on its side', 'Trade 2:1': 'which cards to trade at two for one', 'Which trade hex?': 'castle, quarry or glassworks', 'Pick a track': 'Science, Trade or Politics', 'Extra points': 'extra movement points for a ship', 'Pay 1 {goldCoin} tribute to the {pirate}': 'refusal: you must be able to pay', '{lairsMission} track': 'score track of this mission', '{fishMission} track': 'score track of this mission', '{spiceMission} track': 'score track of this mission', 'Mission card, furthest along': 'point for the player furthest along the track',
  for: 'between two groups of cards: these cards FOR those cards (in exchange for)', turn: 'small tag beside the player whose turn it is', Offer: 'button (verb): send this trade offer to everyone', Trade: 'button and heading: trade cards', Log: 'tab: what happened in the game',
  Menu: 'button', Points: 'how victory points are earned', Accept: 'button: accept the trade', Decline: 'button: refuse the trade', 'Counter-offer': 'a different offer in answer to an offer; button and heading', Skip: 'button', Done: 'button: I have finished building', Improve: 'button: improve your city', Upgrade: 'button: get a better wagon', 'Drive off': 'button: chase a barbarian away', Repair: 'button: repair a damaged road',
  'take {n}': 'after the name of a card or field and a colon: take {n} cards', 'name a resource': 'after the name of a card and a colon: choose one kind of resource', '{n} left': 'small number on a button: so many remain', '{n} {what}': '{n} is a number, {what} a game term in singular or plural. If your language needs more forms, write "{what}: {n}"',
  'not now': 'why a button is off', 'missing resources': 'why a button is off', 'no legal spot': 'why a button is off: no place on the board where the rules allow it', 'no cards left': 'why a button is off', 'not your turn': 'why a button is off', 'none left': 'the bank has no more of this card',
  'Time left': 'for this turn', 'Event die': 'a third die with pictures', 'Give seat back': 'button for the host: the person plays again instead of the bot', 'Bot takes over': 'button for the host: a bot plays for this person', Corner: 'a corner between hexes, where settlements go', Hex: 'one six-sided tile of the board', 'Edge {n}': 'the side of a hex, where roads go; {n} is its number',
  'Paired turn: {who}': 'with 5 or 6 players a second player also builds in each turn (the paired player)', 'Paired turn (with {who})': 'with 5 or 6 players a second player also builds in each turn (the paired player)', '{who} takes the paired Action phase.': 'log: with 5 or 6 players a second player also builds and trades with the bank in each turn', 'Discarding: {names}': 'these players must discard cards now',
  'Illegal {piece} spot': '{piece} is Road, Ship, Settlement or City: the rules do not allow it there', '{res} trades at {n}:1': '{res} is a resource, {n} the number of cards for one', 'Not waiting on you': 'refusal: it is not you the game is waiting for', 'Bad action': 'refusal: not a valid move', 'Bad trade': 'refusal: not a valid trade', 'A counter must give and get something': 'counter = counter-offer',
  'The {bank} is short of {res}; nobody receives it.': '{res} is a resource name', '{who} discards {n}.': '{n} is a number of cards', '{who} rolls {n}.': 'the dice', '{who} offers': 'heading over the cards they offer', '{who} takes {cards} ({gold}).': '{cards} is a list of cards',
  '#coin': 'game term: Coin (goods made from ore)', '#coin+': 'game term: Coins', '#goldCoin': 'game term: Gold (money)', '#gold': 'game term: Gold Field (a terrain)', '#vp': 'game term: VP, the short form of Victory Points', '#grain': 'game term: Wheat', '#wood': 'game term: Lumber (wood)', '#wool': 'game term: Sheep (the resource; the picture is a sheep)', '#stone': 'game term: Ore', '#devCardShort': 'game term: Dev Card, short for a small button',
  '#spice': 'game term: Spice (the goods)', '#crew': 'game term: Crew (sailors on a ship)', '#council': 'game term: Port Council (the town council)', '#goodTimes': 'event card: A Beautiful Day', '#smith': 'card: Blacksmith', '#mining': 'card: Mining', '#treason': 'card: Treason', '#wall': 'game term: City Wall', '#fishHaul': 'game term: Fish Haul (a catch of fish, cargo)',
  Lock: 'button (verb): lock the room with a password', Unlock: 'button (verb)', Join: 'button (verb): join a game', Create: 'button (verb): create a room', Use: 'button (verb): use the pasted map code',
  Clear: 'button (verb): remove the chosen map', Edit: 'button (verb): edit the map', Send: 'button (verb): send a chat message', Map: 'the game board map', More: 'label of a small group of links', Rules: 'the rules of the game',
  Away: 'the player is not connected now', Host: 'the player who made the room', You: 'marks your own row in the player list', Bots: 'computer players', Strength: 'how well the bots play', Easy: 'bot strength', Medium: 'bot strength', Hard: 'bot strength, meaning difficult (not solid)',
  Expert: 'bot strength', Max: 'the strongest bot', 'Classic Easy': 'an older kind of bot, easy', 'Classic Medium': 'an older kind of bot, medium', 'Classic Hard': 'an older kind of bot, difficult', Off: 'timer: no time limit', Relaxed: 'timer: slow', Normal: 'timer', Fast: 'timer',
  Provisional: 'a rating that is not certain yet, after few games', Rating: "a player's skill number", Ranked: 'games that count for the leaderboard', Timer: 'turn time limit', Scenario: 'which version of the expansion to play', Player: 'page title: one player\'s profile', Practice: 'page title: playing against bots',
  '{n} s': 'seconds, short', '{n} min': 'minutes, short', '{a}': '', 'You against {n}. Plays in this browser, no connection needed.': '{n} is a number of bots, from 1 to 7: phrase it so that it is right for any number', '+{n} points to win': 'this expansion adds {n} victory points to the target',
  'Not with {name}': '{name} is another expansion that cannot be combined', 'Needs {name}': '{name} is another expansion that must be on', 'Exact level': 'a menu with every bot level', 'Quick picks': 'heading of the most used choices', 'Every level': 'heading of the full list',
  'Join {name}\u2019s table': '{name} is a person of unknown gender', 'Strength of {name}': '{name} is a bot', 'House rules': 'optional rule changes', 'Got a code?': 'a room code from a friend', 'Points to win': 'victory points needed', 'Base game': 'no expansions',
  Crimson: 'player colour', Cobalt: 'player colour', Amber: 'player colour', Ivory: 'player colour', Jade: 'player colour', Plum: 'player colour', Teal: 'player colour', Rose: 'player colour (pink)',
  Knights: 'expansion name', Fishing: 'expansion name', Rivers: 'expansion name', Caravans: 'expansion name', Seafaring: 'expansion name', Exploration: 'expansion name', 'Event Cards': 'expansion name', 'Merchant Wagons': 'expansion name', 'Barbarian Raids': 'expansion name: raids by barbarians',
  '{scLandHo}': 'scenario name "Land Ho!" (the sailor\'s call on seeing land)', '{scLairs}': 'scenario name "Pirate Lairs"', '{scFish}': 'scenario name "Fish for the Council"', '{scSpices}': 'scenario name "Spice for the Council"', '{scFull}': 'scenario name "Full Voyage"',
  '{mapIslands}': 'map name "New Islands"', '{mapFog}': 'map name "Fog Islands"', '{harbormaster}': 'house rule "Port Master": points for the most ports', '{specialBuild} phase': 'house rule "Extra Build phase"', 'Friendly {robber}': 'house rule "Friendly Robber": the robber leaves weak players alone',
  // Map maker, leaderboard, player page
  Auto: 'map option: the computer chooses', Fewer: 'button "-": one less', More: 'label of a small group of links; also button "+": one more', Even: 'tile mix: the same number of each kind', Official: 'as in the official game', Custom: 'you choose the numbers yourself', None: 'no ports', Balanced: 'number tokens spread fairly', Random: 'by chance', 'Official spiral': 'number tokens laid in a spiral, as in the official rules', Seed: 'map number: the same number gives the same map again', 'Map number': 'the same number gives the same map again', 'Tile mix': 'how many tiles of each kind', Pieces: 'which boxes of the board game are needed to build this map', 'No limit': 'any number of pieces', 'Base box': 'the pieces of the base game box', 'Base + 5-6': 'base game box and its 5-6 player box', Shape: 'of the map', Classic: 'map shape', Continent: 'map shape', Ring: 'map shape', Archipelago: 'map shape: many islands', Small: 'map size', Large: 'map size', Center: 'middle of the map', Coast: 'edge of the land', North: 'part of the map', South: 'part of the map', East: 'part of the map', West: 'part of the map', Anywhere: 'any place on the map',
  '{n} dots': 'dots (pips) under the number tokens, which show how likely the numbers are; {n} is any number', 'Dots per resource': 'dots (pips) under the number tokens, added up', 'Strongest corner': 'corner between tiles with the most dots (pips)', 'Fairness (even start)': 'how equal the starting places are', 'Best spot limit (pips)': 'most dots allowed on one corner', 'or click a tile to change it.': 'follows a button "Roll a new map"', Print: 'button (verb)', Save: 'button (verb)', Delete: 'button (verb)', Name: 'column heading and question: the name of a map or player', Back: 'link to the page before', Options: 'heading: settings of the map',
  'Before you chat': 'title of a card shown before the first chat message', 'Chat rules': 'title and button: how to behave in the chat', 'I understand': 'button that accepts the chat rules and sends the message',
  Rank: 'place in the leaderboard', Games: 'number of games played', 'Recent change': 'how much the rating rose or fell', reference: 'tag at a bot whose rating is fixed, for comparison', Trend: 'whether the rating goes up or down', Best: 'highest rating so far', 'Plays like': 'followed by a bot level: this player is as strong as that bot', Wins: 'share of games won', 'Avg place': 'average place, short', 'Avg points': 'average points, short', 'to {n} {vp}': 'game type: played until {n} points', 'Players: {a}': '{a} is a number or range', '{vp} cards': 'points from victory point cards', '{name} bot': '{name} is a bot level, such as Hard', Failed: 'message: it did not work', 'Denied.': 'message: no permission', 'Copied.': 'message', 'Saved.': 'message', 'Not found.': 'message',
  'Last updated {what}.': 'privacy page; {what} is a date', 'Questions or requests: {what}.': 'privacy page; {what} is an email address or link',
};

// Fixed texts of the expansions: buttons, questions, panels, refusals and the lines of the points list. The rules pages (info.help) are not included.
function modTexts() {
  const out = new Set();
  const C = { n: 4, N, t: (x) => x, vpTarget: 10, cfg: { modules: {} }, costs: {} };
  for (const info of MODULE_LIST) {
    out.add(info.text);
    for (const r of info.points?.(C) || []) if (r.label.includes(' ')) out.add(r.label);
    if (!MODS[info.id]) continue;
    let s = fs.readFileSync(new URL(`../shared/mods/${info.id}.js`, import.meta.url), 'utf8');
    for (const f of [info.help, info.points]) if (f) s = s.replace(f.toString(), '');
    s = s.replace(/^function help\w*\([\s\S]*?^}/m, '');
    s = s.replace(/^\s*(\/\/|import ).*$/gm, '').replace(/^.*ctx\.log\(.*$/gm, (l) => l.replace(/ctx\.log\(.*?\);/g, ''));
    for (const m of s.matchAll(new RegExp(String.raw`(?:\b(?:err|t|t_)\(|\b(?:label|hint|value|title|text): |\breturn |\? null : |\? |[^?]: |\|\| |, )\s*(${LIT})`, 'g'))) {
      const x = str(m[1]);
      if (/^[A-Z{+][^=]*[a-z}]/.test(x) && !/\s$|^\+?\d* ?\{\w+(\+s)?\}$/.test(x) && !['Sail', 'Turn', 'Load', 'Unload'].includes(x)) out.add(x);
    }
  }
  return out;
}

export function langKeys() {
  const keys = new Set([SITE.tagline, SITE.disclaimer, NAME_REFUSED]);
  for (const f of ['app.js', 'account.js', 'i18n.js', 'game.js', 'board.js', 'panels.js', 'modals.js', 'maps.js', 'ranked.js', 'privacy.js', 'chat-rules.js', 'sandbox.js', 'winscreen.js']) {
    const s = src(f);
    for (const m of s.matchAll(new RegExp(String.raw`\bL\(\s*(${LIT})`, 'g'))) keys.add(str(m[1]));
    for (const m of s.matchAll(new RegExp(String.raw`\b(?:toast)\([^\n]*?(${LIT})\)`, 'g'))) keys.add(str(m[1])); // toast() translates its message
    for (const m of s.matchAll(new RegExp(String.raw`error \|\| (${LIT})`, 'g'))) keys.add(str(m[1]));
  }
  for (const o of MAP_OPTIONS) { keys.add(o.label); Object.values(o.choices || {}).forEach((c) => keys.add(c)); }
  for (const [, x] of PRIVACY) if (x) keys.add(x);
  const where = ruleTexts();
  for (const x in where) keys.add(x);
  const app = src('app.js');
  const table = (name) => { const m = new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n?\\});`).exec(app); return Object.values(str(`(${m[1]})`)); };
  for (const x of [...table('MOD_BLURB'), ...table('VARIANT_BLURB'), ...table('PAGE_TITLES'), 'Player']) keys.add(x);
  for (const m of MODULE_LIST) { keys.add(N(m.id)); for (const o of Object.values(m.options || {})) { keys.add(o.label); Object.values(o.choices).forEach((c) => keys.add(c)); } }
  for (const v of Object.values(VARIANTS)) keys.add(v.label);
  for (const c of PLAYER_COLORS) keys.add(c.id[0].toUpperCase() + c.id.slice(1));
  for (const w of ['Easy', 'Medium', 'Hard', 'Expert', 'Max', 'Classic Easy', 'Classic Medium', 'Classic Hard', 'Off', 'Relaxed', 'Normal', 'Fast', 'Wrong password', 'This table needs a password']) keys.add(w);
  for (const k of [...LOG, ...REFUSALS, ...TEXTS, ...Object.values(DEV_TEXT), ...modTexts()]) keys.add(k);
  // Refusals from the rules. The ones with a number or a term are in REFUSALS.
  for (const m of fs.readFileSync(new URL('../shared/engine.js', import.meta.url), 'utf8').matchAll(new RegExp(String.raw`\berr\((${LIT})\)`, 'g'))) keys.add(str(m[1]));
  // Game terms: '#road', and '#road+' for more than one. Listed by English name elsewhere: expansions, scenarios, bot levels.
  const listed = new Set(['game', ...MODULE_LIST.map((m) => m.id)]);
  for (const k in NAMES) if (!listed.has(k) && !/^(bot|sc|map)[A-Z]/.test(k)) { keys.add('#' + k); if (N(k, 2) !== N(k)) keys.add(`#${k}+`); }
  keys.delete('Google'); keys.delete('Discord');
  return Object.fromEntries([...keys].map((k) => [k, NOTES[k] || where[k] || (k[0] === '#' ? `game term: ${N(k.slice(1).replace('+', ''), k.endsWith('+') ? 2 : 1)}` : (k.match(/\{[^}]+\}/g) || []).some((x) => !FILLED.includes(x.slice(1, -1))) ? `means: ${t(k)}` : '')]));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(langKeys(), null, 1));
