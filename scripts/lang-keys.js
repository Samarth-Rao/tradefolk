// Every piece of English text that public/lang/*.json must translate, found in the code, with notes for translators.
// `node scripts/lang-keys.js` prints them as JSON: { "English": "note" }.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SITE, N, t } from '../shared/names.js';
import { VARIANTS, PLAYER_COLORS } from '../shared/constants.js';
import { MODULE_LIST } from '../shared/mods/index.js';
import { NAME_REFUSED } from '../server/name-filter.js';

const src = (f) => fs.readFileSync(new URL('../public/js/' + f, import.meta.url), 'utf8');
const str = (lit) => Function(`return ${lit}`)();
const LIT = String.raw`'(?:[^'\\\n]|\\.)*'`;

const NOTES = {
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
};

export function langKeys() {
  const keys = new Set([SITE.tagline, SITE.disclaimer, NAME_REFUSED]);
  for (const f of ['app.js', 'account.js', 'i18n.js']) {
    const s = src(f);
    for (const m of s.matchAll(new RegExp(String.raw`\bL\(\s*(${LIT})`, 'g'))) keys.add(str(m[1]));
    for (const m of s.matchAll(new RegExp(String.raw`\b(?:toast)\([^\n]*?(${LIT})\)`, 'g'))) keys.add(str(m[1])); // toast() translates its message
    for (const m of s.matchAll(new RegExp(String.raw`error \|\| (${LIT})`, 'g'))) keys.add(str(m[1]));
  }
  const app = src('app.js');
  const table = (name) => { const m = new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n?\\});`).exec(app); return Object.values(str(`(${m[1]})`)); };
  for (const x of [...table('MOD_BLURB'), ...table('VARIANT_BLURB'), ...table('PAGE_TITLES'), 'Player']) keys.add(x);
  for (const m of MODULE_LIST) { keys.add(N(m.id)); for (const o of Object.values(m.options || {})) { keys.add(o.label); Object.values(o.choices).forEach((c) => keys.add(c)); } }
  for (const v of Object.values(VARIANTS)) keys.add(v.label);
  for (const c of PLAYER_COLORS) keys.add(c.id[0].toUpperCase() + c.id.slice(1));
  for (const w of ['Easy', 'Medium', 'Hard', 'Expert', 'Max', 'Classic Easy', 'Classic Medium', 'Classic Hard', 'Off', 'Relaxed', 'Normal', 'Fast', 'Wrong password', 'This table needs a password']) keys.add(w);
  keys.delete('Google'); keys.delete('Discord');
  return Object.fromEntries([...keys].map((k) => [k, NOTES[k] || (/\{[a-zA-Z]{4,}/.test(k) && !/\{(name|code|game|land|islands|players|service)\}/.test(k) ? `means: ${t(k)}` : '')]));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) console.log(JSON.stringify(langKeys(), null, 1));
