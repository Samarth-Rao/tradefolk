// Expansion / scenario registry. Seafaring lives in the core engine; every other module is a plugin file here.
// See docs/MODULES.md for the plugin contract.
import knights from './knights.js';
import fishing from './fishing.js';
import rivers from './rivers.js';
import caravans from './caravans.js';
import raids from './raids.js';
import wagons from './wagons.js';
import events from './events.js';
import explorers from './explorers.js';
import { PIECE_LIMITS, LONGEST_ROAD_MIN } from '../constants.js';

export const MODS = { knights, fishing, rivers, caravans, raids, wagons, events, explorers };
export const MOD_ORDER = Object.keys(MODS);

const SEAFARERS = {
  id: 'seafarers', group: 'expansion',
  text: '{ship+s}, islands, the {pirate} and {gold+s}. {mapIslands}: +2 {vp} for your first {settlement} on each new island. {mapFog}: explore the {fog} for free resources.',
  vp: (m) => (m.seaMap === 'fog' ? 2 : 4),
  options: { seaMap: { label: 'Map', choices: { islands: '{mapIslands}', fog: '{mapFog}' } } },
  excludes: ['explorers'],
  help(ctx) {
    const { cfg, costs } = ctx;
    const fog = cfg && cfg.modules && cfg.modules.seaMap === 'fog';
    const islandVp = 2;
    const range = (f) => (ns) => { const a = ns.map(f); const lo = Math.min(...a), hi = Math.max(...a); return lo === hi ? String(lo) : `${lo}-${hi}`; };
    const tiers = [[2, 3, 4], [5, 6], [7, 8]];
    const row = (g, label, f) => ({ g, label, v: tiers.map(range(f)) });
    const pages = [
      { title: 'What changes', g: 'piece:ship', intro: 'The board is islands in open {sea}. You build {ship+s} to cross it.', changes: [
        ['tile:sea', 'Board', 'One island', fog ? 'Home island, then unknown {fog}' : 'Home island and small islands'],
        ['piece:ship', 'Crossing water', 'Not possible', '{ship+s} on {sea} edges'],
        ['road', 'Longest route', `{road+s} only, ${LONGEST_ROAD_MIN} to claim`, `{road+s} and {ship+s}, ${LONGEST_ROAD_MIN} to claim`],
        ['piece:pirate', 'Rolling a 7', '{robber} only', '{robber} or {pirate}'],
        ['ui:trophy', 'Win at', '10 {vp}', `${ctx.vpTarget} {vp}`],
        ['tile:gold', 'Resources', '5 kinds from tiles', '{gold} tiles pay any 1 you choose'],
        ['piece:settlement', 'Start', 'Anywhere', 'Home island only'],
        ['card:action', '{roadBuilding}', '2 free {road+s}', '2 free {road+s} or {ship+s}'],
      ] },
      { title: 'Reaching another island', g: 'piece:ship', pic: 'crossing', intro: '{ship+s} never sail. They are {road+s} on water: you build a line of them.', items: [
        { g: 'piece:settlement', name: '1. Start at the coast', text: 'Your first {ship} must touch your {settlement} or {city} on the shore. {A:road} there is not enough.' },
        { g: 'piece:ship', name: '2. Build a line', cost: costs.ship, text: 'Add {ship+s} end to end along the edges of {sea} tiles until the line touches a corner of the other island.' },
        { g: 'piece:settlement', name: '3. Settle there', cost: costs.settlement, ...(fog ? {} : { tag: '{islandBonus}: +2 {vp}' }), text: 'Build {a:settlement} on that corner.' },
      ] },
      { title: '{ship+s}', g: 'piece:ship', items: [
        { g: 'piece:ship', name: '{ship}', cost: costs.ship, tag: `${PIECE_LIMITS.ship} each`, text: ['Place it on an edge that touches {sea}.', 'It must join your own {ship}, {settlement} or {city}, never {a:road} directly.', 'One piece per edge.'] },
        { g: 'piece:ship', name: 'Moving', text: ['You do not need this to travel. Once per turn you may pick up {a:ship} at the open end of a line and place it on another legal edge.', 'It must be {a:ship} you did not build this turn.', 'Only {a:ship} with an open end can move. An end is closed if you own a building or another {ship} there. A line of {ship+s} joining two of your buildings is locked, even if an opponent builds in the middle.', '{A:ship} next to the {pirate} cannot move.'] },
        { g: ['piece:ship', 'road'], name: 'Longest route', tag: '2 {vp}', text: `A chain of ${LONGEST_ROAD_MIN} {road+s} and {ship+s} counts. They join only at your own {settlement} or {city}.` },
        { g: 'piece:pirate', name: 'Blocked edges', text: 'No {ship} may be placed or moved to an edge next to the {pirate}.' },
      ] },
      { title: '{sea} and {gold+s}', g: 'tile:sea', items: [
        { g: 'tile:sea', name: '{sea}', text: 'Gives nothing. {ship+s} sail here. The {pirate} sits here.' },
        { g: ['tile:gold', 'piece:settlement'], name: '{gold}', text: 'When its number rolls, {a:settlement} next to it takes 1 card of any resource you choose.' },
        { g: ['tile:gold', 'piece:city'], name: '{gold} with {a:city}', text: '{A:city} takes 2 cards of any resource you choose. They may be the same.' },
        { g: 'ui:bank', name: 'Short {bank}', text: 'If the {bank} is short, you take fewer cards.' },
      ] },
      { title: '{pirate}', g: 'piece:pirate', items: [
        { g: 'piece:pirate', name: 'Moving', text: 'On a 7 or {a:soldier}, move the {robber} or the {pirate}. The {pirate} goes to {a:sea} tile, a different one each time.' },
        { g: 'card:back', name: 'Stealing', text: 'Take 1 random card from a player with {a:ship} next to the {pirate}. {A:settlement} or {city} alone does not count.' },
        { g: 'piece:ship', name: 'Blocking', text: 'The {pirate} stops {ship+s} next to it. It does not stop {road+s} or buildings, and it does not stop {gold} or other tiles from paying.' },
        { g: 'piece:pirate', name: 'Start', text: 'The {pirate} is off the board until first moved.' },
      ] },
    ];
    if (fog) {
      pages.push({ title: '{mapFog}', g: 'tile:fog', intro: 'Only your home island is shown. The rest is {fog}.', items: [
        { g: 'tile:fog', name: '{fog}', text: '{a:fog} tile is hidden. It turns over when you place or move {a:ship} or {road} next to a corner it touches.' },
        { g: ['tile:fog', 'tile:sea'], name: 'Open {sea}', text: 'Some {fog} tiles are {sea}. You find nothing.' },
        { g: ['tile:fog', 'res:wood'], name: 'Land found', text: 'When you reveal land, you get 1 card of its resource.' },
        { g: ['tile:fog', 'tile:gold'], name: '{gold} found', text: 'Revealing {gold} lets you take 1 card of any resource.' },
        { g: 'piece:settlement', name: 'No island bonus', text: 'This map has no {islandBonus}.' },
      ] });
    } else {
      pages.push({ title: '{mapIslands}', g: 'tile:sea', intro: 'A home island plus small islands you reach by {ship}. All tiles are shown.', items: [
        { g: 'piece:settlement', name: 'Home island', text: 'Starting {settlement+s} must go here. The {desert} is here.' },
        { g: 'tile:gold', name: 'Small islands', text: 'They hold the {gold} tiles.' },
        { g: ['piece:settlement', 'ui:trophy'], name: '{islandBonus}', tag: `${islandVp} {vp}`, text: `Your first {settlement} on each island other than your home island gives +${islandVp} {vp}. {A:city} upgrade does not.` },
      ] });
    }
    pages.push({ title: '{harbor+s}', g: 'harbor:any:3', items: [
      { g: 'harbor:any:3', name: '3:1 {harbor}', text: 'Placed on the coast of the home island. {settlement} or {city} on its corners trades 3 of one resource for 1 of any other.' },
      { g: 'harbor:wool:2', name: '2:1 {harbor}', text: 'Same, but 2 of the resource shown.' },
      { g: 'harbor:any:3', name: 'Count', text: '{seafarers} has {harbor+s} for each player plus 3. Some are 3:1, the rest are 2:1 for one resource each.' },
    ] });
    pages.push({ title: 'More players', g: 'ui:robot', table: { byCount: true, title: '{seafarers} map', rows: [
      row('tile:desert', '{desert+s}', (k) => Math.ceil(k / 4)),
      row('tile:gold', '{gold+s}', (k) => Math.ceil(k / 3)),
      row('tile:forest', 'Home island tiles', (k) => Math.round(3.5 * k + (fog ? 2 : 3))),
      fog ? row('tile:fog', '{fog} tiles (at least)', (k) => Math.ceil(4.5 * k)) : row('tile:mountains', 'Tiles on small islands', (k) => { let r = Math.round(2.5 * k), t = 0; while (r >= 2) { let s = Math.min(r, 4); if (r - s === 1) s = s < 4 ? s + 1 : s - 1; t += s; r -= s; } return t; }),
      row('harbor:any:3', '{harbor+s}', (k) => k + 3),
    ] }, note: fog ? 'About half the {fog} tiles hide land.' : 'Small islands have 2 to 4 tiles each.' });
    return pages;
  },
  points(ctx) {
    const out = [{ g: 'road', label: '{longestRoad} ({road+s} and {ship+s})', vp: '+2' }];
    if (!(ctx.cfg && ctx.cfg.modules && ctx.cfg.modules.seaMap === 'fog')) out.unshift({ g: 'piece:settlement', label: '{islandBonus}: first {settlement} on a new island', vp: '+2' });
    return out;
  },
};

// Lobby order. Each entry: { id, group, text, vp?, vpSet?, options?, excludes?, requires? }
export const MODULE_LIST = [SEAFARERS, ...MOD_ORDER.map((id) => ({ ...MODS[id].info, id }))];
