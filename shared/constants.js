// Tradefolk, shared game definitions (server, engine, bots and client).
// Internal ids only. Every name a player sees comes from ./names.js.
import { N, t } from './names.js';
export { N, t };

export const RES = ['wood', 'brick', 'wool', 'grain', 'stone'];
export const COMMODITIES = ['paper', 'cloth', 'coin'];

// Terrain -> resource produced. gold = player's choice. desert/sea produce nothing.
export const TERRAIN_RES = { forest: 'wood', hills: 'brick', pasture: 'wool', fields: 'grain', mountains: 'stone' };

export const COSTS = {
  road: { wood: 1, brick: 1 },
  ship: { wood: 1, wool: 1 },
  settlement: { wood: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, stone: 3 },
  devCard: { wool: 1, grain: 1, stone: 1 },
};
export const BUILDING_VP = { settlement: 1, city: 2 };
export const PIECE_LIMITS = { road: 15, ship: 15, settlement: 5, city: 4 };

// The Development Card deck (names come from names.js).
export const DEV_CARDS = ['soldier', 'roadBuilding', 'yearOfPlenty', 'monopoly', 'victoryPoint'];
export const DEV_TEXT = {
  soldier: 'Move the {robber} and steal 1 card from someone next to it. Counts toward {largestArmy}.',
  roadBuilding: 'Build 2 {road+s} for free.',
  yearOfPlenty: 'Take any 2 resources from the {bank}.',
  monopoly: 'Name a resource. Every other player gives you all of theirs.',
  victoryPoint: '+1 {vp}. Stays hidden until it wins you the game.',
};

// Per-player-count scaling.
//  3-4: the classic box. 5-6: the official 5-6 player extension.
//  7-8: extrapolated the same way the 5-6 extension grows the 3-4 game.
export function scaleFor(n) {
  if (n <= 4) return { size: 'S', bank: 19, commodities: 12, deck: { soldier: 14, victoryPoint: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 }, harbors: 9 };
  if (n <= 6) return { size: 'M', bank: 24, commodities: 15, deck: { soldier: 20, victoryPoint: 5, roadBuilding: 3, yearOfPlenty: 3, monopoly: 3 }, harbors: 11 };
  return { size: 'L', bank: 29, commodities: 18, deck: { soldier: 26, victoryPoint: 5, roadBuilding: 4, yearOfPlenty: 4, monopoly: 4 }, harbors: 13 };
}

export const LONGEST_ROAD_MIN = 5;   // 2 VP
export const LARGEST_ARMY_MIN = 3;   // 2 VP
export const HARBORMASTER_MIN = 3;   // 2 VP (variant)
export const DISCARD_OVER = 7;       // hands above this discard half on a 7
export const OFFER_CAP = 8;          // trade offers per player per turn (stops offer spam)
export const OPEN_OFFER_CAP = 3;     // trade offers one player can have open at the same time
// 7-8 players is our own extension, not an official rule. Rounds there take longer, so the default
// win target drops by this much (measured: about the real time of an official 6-player game, no seat
// favored). Exploration is already short and keeps its normal target.
export const BIG_TABLE_VP_CUT = { 7: 1, 8: 2 };

export const VARIANTS = {
  friendlyRobber: { label: 'Friendly {robber}', text: 'The {robber} cannot be placed next to anyone with 2 or fewer visible {vp}. If no tile is left, it goes to the {desert}.' },
  harbormaster: { label: '{harbormaster}', text: '+2 {vp} for the most {harbor} points (min 3): {settlement} on {a:harbor} = 1, {city} = 2. Adds 1 to the {vp} target.' },
  specialBuild: { label: '{specialBuild} phase', text: 'After each turn, every other player in order may build (no trading, no playing cards). With 5 or more players it replaces paired turns, as in the older 5-6 rules.' },
};

export const PLAYER_COLORS = [
  { id: 'crimson', hex: '#c0392b' }, { id: 'cobalt', hex: '#2e5fb8' }, { id: 'amber', hex: '#e08e1b' },
  { id: 'ivory', hex: '#ece4d0' }, { id: 'jade', hex: '#2f9e6a' }, { id: 'plum', hex: '#7d3c98' },
  { id: 'teal', hex: '#1b9aaa' }, { id: 'rose', hex: '#e06c9f' },
];

export function emptyHand(types = RES) { return Object.fromEntries(types.map((r) => [r, 0])); }
export function handSize(h) { let n = 0; for (const r in h) n += h[r] || 0; return n; }
// Probability dots for a number token.
export function pips(n) { return n ? 6 - Math.abs(7 - n) : 0; }
