// ============================================================================
//  NAMES — the single place every in-game name comes from.
//
//  Change any value on the right and it changes everywhere: the board, buttons,
//  cards, the game log and the Rules tab. Restart the server (and reload the
//  page) after editing. Keep the keys on the left as they are — the code uses
//  them. Text elsewhere refers to these by key: "{road}", "{city+s}" (plural),
//  "{a:settlement}" ("a Settlement"), so nothing else needs changing.
//
//  A value can be a plain string ("Settlement"), or [singular, plural] when the
//  plural isn't just "+s" (["City", "Cities"]).
// ============================================================================

// Site text shown outside the game: link previews in chats, the tab title, the home page. "{game}" is the game's name.
export const SITE = {
  // What the game is, for people and search engines. Naming the board game it follows is fine (it says what
  // this is an alternative to); keep the disclaimer with it and never use that name as this game's own.
  tagline: 'A free online alternative to Settlers of Catan, with every expansion, for 2 to 8 players.',
  homeTitle: '{game}: free Catan alternative online, all expansions free',
  // Title and description of each page, as search results show them.
  homeDesc: 'Play a free alternative to Settlers of Catan online, with friends or bots. All expansions are free and the bot is open source. No download or account.',
  pages: {
    rules: ['Rules for the base game and every expansion', 'How to play {game}: setup, building costs, trading, the robber, tables of 5 to 8 players, and the rules of every expansion.'],
    practice: ['Practice against bots', 'Play a hex trading and building game against 1 to 7 bots, free in your browser. Choose their strength, the expansions and the house rules.'],
    'map-generator': ['Free map generator for Settlers of Catan boards', 'Generate a random, balanced hex board in one click, for 3 to 8 players. Change any tile, then print it, download the picture, share a link or play it online.'],
    leaderboard: ['Leaderboard', 'The best ranked players on {game}, for each kind of game.'],
    privacy: ['Privacy', 'What {game} stores about you, for how long, and how to delete it.'],
  },
  // Under the home page (English), for people and search engines that want to know what this is: heading, text, link.
  homeAbout: [
    ['A free Catan alternative with every expansion', '{game} is a hex board game of settling, harvesting and trading that you play in the browser. All expansions are free for everyone: there is nothing to buy or unlock. If you know Seafarers, Cities & Knights, Traders & Barbarians or Explorers & Pirates, you will know how they play here. Some can be combined.', ['Read the rules of every expansion', '/rules']],
    ['A strong, open-source bot', 'SamBot plans ahead, counts cards and makes trade offers like a person would. In a 400-game test it won 70% of four-player games against three AlphaBeta bots from Catanatron, a well-known open-source Catan project; an even share is 25%. Pick a level from beginner to expert, or read its code.', ['SamBot on GitHub', 'https://github.com/Samarth-Rao/sambot']],
    ['Play with friends online', 'Press "Play a game" and send the link to your friends. 2 to 8 people can play, on a computer or a phone, with no download and no account. Bots can fill the empty seats.', ['Or practice against bots', '/practice']],
    ['Make a board for your own table', 'The map generator makes balanced boards for 3 to 8 players that you can change, print or play online.', ['Open the map generator', '/map-generator']],
  ],
  // Under the map generator (English), for people who came for a map and not for the game.
  mapAbout: [
    ['A new board in one click', 'Press "Roll a new map" for a random board. Use it to set up the game on your own table: print it, download the picture, or send the link to your group. It is free and needs no account.'],
    ['What makes a board balanced', 'As the generator is set at first, 6 and 8 never touch, equal numbers never touch, each resource is spread over the board with about the same chance to be rolled, and no corner is far stronger than the others. "More options" turns each of these on or off.'],
    ['Boards for 3 to 8 players', 'Pick 3-4, 5-6 or 7-8 players. For ships there are maps with several islands. "Only tiles from the box" keeps to the tiles you own.'],
    ['Change it by hand', 'Click a tile to change its land or number, swap two tiles, or click a harbor to change its type. "Map stats" shows how much each resource pays and how fair the board is.'],
  ],
  disclaimer: '{game} is an unofficial fan project, not affiliated with or endorsed by CATAN GmbH or Catan Studio. CATAN and The Settlers of Catan are trademarks of CATAN GmbH.',
  invite: "You're invited to a game of {game}. Open the link to take a seat.",
  inviteTitle: 'Join room {room} on {game}',
};

export const NAMES = {
  game: 'Tradefolk',

  // ---- Resources ----------------------------------------------------------
  wood: ['Lumber', 'Lumber'],
  brick: ['Brick', 'Brick'],
  wool: ['Sheep', 'Sheep'],
  grain: ['Wheat', 'Wheat'],
  stone: ['Ore', 'Ore'],

  // ---- Terrain ------------------------------------------------------------
  forest: 'Forest',
  hills: 'Hills',
  pasture: 'Pasture',
  fields: 'Fields',
  mountains: 'Mountains',
  desert: 'Desert',
  gold: 'Gold Field',
  sea: 'Sea',
  fog: 'Fog',

  // ---- Base game ----------------------------------------------------------
  road: 'Road',
  settlement: 'Settlement',
  city: ['City', 'Cities'],
  robber: ['Robber', 'Robbers'],
  harbor: 'Port',
  bank: 'Bank',
  devCard: 'Development Card',
  devCardShort: 'Dev Card', // the build button, where the full name doesn't fit
  soldier: 'Soldier',
  roadBuilding: 'Road Building',
  yearOfPlenty: ['Year of Plenty', 'Years of Plenty'],
  monopoly: ['Monopoly', 'Monopolies'],
  victoryPoint: 'Victory Point',
  vp: 'VP',
  longestRoad: 'Longest Road',
  largestArmy: 'Largest Army',
  specialBuild: 'Extra Build',
  harbormaster: 'Port Master',

  // ---- Seafaring expansion ------------------------------------------------
  seafarers: 'Seafaring',
  ship: 'Ship',
  pirate: 'Pirate',
  islandBonus: 'Island Bonus',
  mapIslands: 'New Islands',
  mapFog: 'Fog Islands',

  // ---- Knights expansion --------------------------------------------------
  knights: ['Knights', 'Knights'],
  paper: ['Paper', 'Paper'],
  cloth: ['Cloth', 'Cloth'],
  coin: ['Coin', 'Coins'],
  knight: 'Knight',
  basicKnight: 'Basic Knight',
  strongKnight: 'Strong Knight',
  mightyKnight: 'Mighty Knight',
  wall: 'City Wall',
  metropolis: ['Metropolis', 'Metropolises'],
  barbarians: ['Barbarians', 'Barbarians'],
  defender: 'Defender',
  progressCard: 'Progress Card',
  commodity: ['Commodity', 'Commodities'],
  trade: ['Trade', 'Trade'],
  politics: ['Politics', 'Politics'],
  science: ['Science', 'Science'],
  tradingHouse: 'Trading House',
  fortress: ['Fortress', 'Fortresses'],
  aqueduct: 'Aqueduct',
  merchant: 'Merchant',
  // Progress cards — science
  alchemist: 'Alchemist',
  crane: 'Crane',
  engineer: 'Engineer',
  inventor: 'Inventor',
  irrigation: 'Irrigation',
  medicine: 'Medicine',
  mining: 'Mining',
  printer: 'Printing Press',
  pcRoadBuilding: 'Road Crew',
  smith: 'Blacksmith',
  // Progress cards — trade
  commercialHarbor: 'Port Deal',
  masterMerchant: 'Master Merchant',
  merchantCard: 'Merchant',
  merchantFleet: 'Merchant Fleet',
  resourceMonopoly: ['Resource Monopoly', 'Resource Monopolies'],
  tradeMonopoly: ['Trade Monopoly', 'Trade Monopolies'],
  // Progress cards — politics
  bishop: 'Bishop',
  constitution: 'Constitution',
  deserter: 'Deserter',
  diplomat: 'Diplomat',
  intrigue: 'Intrigue',
  saboteur: 'Saboteur',
  spy: ['Spy', 'Spies'],
  warlord: 'Warlord',
  wedding: 'Wedding',

  // ---- Bot strength (lobby) -------------------------------------------------
  botNormal: 'Normal',
  botMax: 'Max', // SamBot's strongest setting
  botEasy: 'Easy', // this and the next two: only with "Classic" in front
  botMedium: 'Medium',
  botHard: 'Hard',
  botLevel: 'Level', // "Level 7"
  botClassic: 'Classic', // the older bots: "Classic Hard"

  // ---- Trader scenarios ----------------------------------------------------
  // Values may use other names in {braces}, e.g. "{robber} Flees".
  fishing: 'Fishing',
  fish: ['Fish', 'Fish'],
  fishingGround: 'Fishing Ground',
  lake: 'Lake',
  oldBoot: 'Old Boot',
  rivers: 'Rivers',
  river: 'River',
  bridge: 'Bridge',
  swamp: 'Swamp',
  goldCoin: ['Gold', 'Gold'],
  richest: 'Richest Settler',
  poorest: 'Poorest Settler',
  caravans: 'Caravans',
  caravan: 'Caravan',
  oasis: ['Oasis', 'Oases'],
  camel: 'Camel',
  raids: 'Barbarian Raids',
  castle: 'Castle',
  barbarian: 'Barbarian',
  prisoner: 'Prisoner',
  raidKnight: 'Knight',
  knighthood: 'Knighthood',
  swiftKnight: 'Swift Knight',
  treason: 'Treason',
  capture: 'Capture',
  raidIntrigue: 'Intrigue',
  wagons: 'Merchant Wagons',
  wagon: 'Wagon',
  quarry: ['Quarry', 'Quarries'],
  glassworks: ['Glassworks', 'Glassworks'],
  tools: ['Tools', 'Tools'],
  sand: ['Sand', 'Sand'],
  marble: ['Marble', 'Marble'],
  glass: ['Glass', 'Glass'],
  delivery: ['Delivery', 'Deliveries'],
  baggage: 'Baggage Train',
  swiftJourney: 'Swift Journey',
  // Event cards (replace the dice)
  events: 'Event Cards',
  eventCard: 'Event Card',
  robberAttacks: '{robber} Attacks',
  epidemic: 'Epidemic',
  earthquake: 'Earthquake',
  goodNeighbors: 'Good Neighbors',
  tournament: 'Tournament',
  tradeAdvantage: 'Trade Advantage',
  calmSeas: ['Calm Seas', 'Calm Seas'],
  robberFlees: '{robber} Flees',
  neighborlyHelp: 'Helpful Neighbor',
  conflict: 'Conflict',
  plentifulYear: 'Plentiful Year',
  goodTimes: ['A Beautiful Day', 'A Beautiful Day'],
  newYear: 'New Year',

  // ---- Exploration expansion ----------------------------------------------
  explorers: 'Exploration',
  harborSettlement: 'Port {settlement}',
  settler: 'Settler',
  crew: 'Crew',
  spice: ['Spice', 'Spice'],
  fishHaul: 'Fish Haul',
  pirateLair: 'Pirate Lair',
  council: 'Port Council',
  spiceVillage: 'Spice Village',
  lairsMission: 'Pirate Hunter',
  fishMission: 'Best Fisher',
  spiceMission: 'Spice Trader',
  swiftVoyage: 'Swift Sailing',
  pirateBonus: 'Pirate Fighter',
  fastGold: 'Quick Gold',
  scLandHo: 'Land Ho!',
  scLairs: 'Pirate Lairs',
  scFish: '{fish} for the Council',
  scSpices: '{spice} for the Council',
  scFull: 'Full Voyage',
};

// ---------------------------------------------------------------------------
// Helpers (no need to edit below this line)
// ---------------------------------------------------------------------------

const expand = (v) => (v.includes('{') ? t(v) : v);

const known = new Map(); // key -> its forms: names never change while the game runs, and every line of the log asks for some
function forms(key) {
  let f = known.get(key);
  if (f) return f;
  if (!Object.hasOwn(NAMES, key) || NAMES[key] == null) return [key, key + 's']; // own keys only: players' names pass through here too, and are not kept
  known.set(key, f = formsOf(NAMES[key]));
  return f;
}
function formsOf(v) {
  if (Array.isArray(v)) return v.map(expand);
  v = expand(v);
  if (/[^aeiou]y$/i.test(v)) return [v, v.slice(0, -1) + 'ies'];
  if (/(s|x|z|ch|sh)$/i.test(v)) return [v, v + 'es'];
  return [v, v + 's'];
}

/** Display name for a key. N('city') -> "City", N('city', 2) -> "Cities". */
export function N(key, count = 1) {
  const [one, many] = forms(key);
  return count === 1 ? one : many;
}

/** Plural form. */
export const Np = (key) => forms(key)[1];

/**
 * Fill a template: "{robber}" -> name, "{city+s}" -> plural,
 * "{a:settlement}" -> "a Settlement" / "an Ore", "{A:devCard}" -> "A Development Card" (sentence start).
 * Write articles this way, never "a {name}", so they stay right when a name changes.
 */
const filled = new Map(); // template -> text, for the templates used so far
export function t(str) {
  let out = filled.get(str);
  if (out === undefined) { out = fill(str); if (filled.size < 2000) filled.set(str, out); }
  return out;
}
function fill(str) {
  return String(str).replace(/\{([aA]:)?([A-Za-z0-9]+)(\+s)?\}/g, (_, art, key, pl) => {
    const word = pl ? Np(key) : N(key);
    if (!art) return word;
    const a = /^[aeiou]/i.test(word) ? 'an ' : 'a ';
    return (art === 'A:' ? a[0].toUpperCase() + a.slice(1) : a) + word;
  });
}
