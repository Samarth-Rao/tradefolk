// Tradefolk rules engine. Authoritative on the server; state is plain JSON.
// Core = base game (3-8 players, 5-6 player Extra Build phase) + the Seafaring expansion.
// Every other expansion/scenario is a plugin in ./mods (contract: docs/MODULES.md).
import {
  RES, COSTS, BUILDING_VP, DEV_CARDS, scaleFor, LONGEST_ROAD_MIN, LARGEST_ARMY_MIN, HARBORMASTER_MIN,
  DISCARD_OVER, OFFER_CAP, OPEN_OFFER_CAP, BIG_TABLE_VP_CUT, TERRAIN_RES, emptyHand, handSize, pips, N, t,
} from './constants.js';
import { TIMER_NAMES } from './timers.js';
import { buildBoard, hexKey } from './hex.js';
import { generateBoard } from './boards.js';
import { decodeMap, layoutToGen, needsShips } from './mapgen.js';
import * as R from './rules.js';
import { MODS, MOD_ORDER, MODULE_LIST } from './mods/index.js';

const LOG_CAP = 200;
const shuffle = (a, rng = Math.random) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// Deep copy with JSON round-trip semantics (undefined and functions dropped, NaN becomes null, toJSON honored),
// about 3x faster than JSON.parse(JSON.stringify(o)).
const OMIT = Symbol('omit');
function copyJson(x) {
  switch (typeof x) {
    case 'string': case 'boolean': return x;
    case 'number': return Number.isFinite(x) ? x || 0 : null;
    case 'bigint': throw new TypeError('Do not know how to serialize a BigInt');
    case 'object': {
      if (x === null) return null;
      if (typeof x.toJSON === 'function') { const j = JSON.stringify(x); return j === undefined ? OMIT : JSON.parse(j); }
      if (Array.isArray(x)) {
        const n = x.length, a = new Array(n);
        for (let i = 0; i < n; i++) { const c = copyJson(x[i]); a[i] = c === OMIT ? null : c; }
        return a;
      }
      const o = {};
      for (const k of Object.keys(x)) {
        const c = copyJson(x[k]);
        if (c === OMIT) continue;
        if (k === '__proto__') Object.defineProperty(o, k, { value: c, enumerable: true, writable: true, configurable: true });
        else o[k] = c;
      }
      return o;
    }
    default: return OMIT; // undefined, function, symbol
  }
}
const clone = (o) => { const c = copyJson(o); return c === OMIT ? undefined : c; };
const err = (m) => ({ error: m });
const OK = { ok: true };
const d6 = () => 1 + Math.floor(Math.random() * 6);
const NB = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];

// ---------------------------------------------------------------- plugin plumbing
// s.memo: set only by playouts of the base game (sambot/playout.js), which replace s.buildings and s.roads whenever
// they change: what follows from the pieces alone is then worked out once. { b, r, len, pts }.
const NONE = [];
const ON_OFFER = MOD_ORDER.filter((id) => MODS[id] && !MODS[id].info.disabled);
function active(s) { // asked for dozens of times a move: a game without modules makes no list
  if (s.memo) return NONE;
  let out = NONE;
  for (const id of ON_OFFER) if (s.config.modules[id]) { if (out === NONE) out = []; out.push(MODS[id]); }
  return out;
}
function hook(s, name, ...args) {
  const mods = active(s);
  if (mods === NONE) return NONE;
  const out = [];
  for (const m of mods) if (typeof m[name] === 'function') out.push(m[name](s, ctx, ...args));
  return out;
}
const hookAny = (s, name, ...args) => hook(s, name, ...args).some(Boolean);
function hookSum(s, name, ...args) { let t = 0; for (const x of hook(s, name, ...args)) t += Number(x) || 0; return t; }
function hookFirst(s, name, ...args) {
  for (const m of active(s)) if (typeof m[name] === 'function') { const r = m[name](s, ctx, ...args); if (r != null && r !== false) return r; }
  return null;
}
const modOf = (s, phaseOrType) => { const id = String(phaseOrType).split('.')[0]; const m = MODS[id]; return m && s.config.modules[id] ? m : null; };

// ---------------------------------------------------------------- creation
export function normalizeConfig(config = {}) {
  const timer = TIMER_NAMES.includes(config.timer) ? config.timer : 'normal';
  const m = config.modules || {}, v = config.variants || {};
  const modules = {};
  for (const info of MODULE_LIST) {
    modules[info.id] = !!m[info.id] && !info.disabled;
    for (const [k, o] of Object.entries(info.options || {})) {
      const keys = Object.keys(o.choices);
      modules[k] = keys.includes(m[k]) ? m[k] : keys[0];
    }
  }
  const kept = [];
  for (const info of MODULE_LIST) {
    if (!modules[info.id]) continue;
    const clash = kept.some((k) => (info.excludes || []).includes(k.id) || (k.excludes || []).includes(info.id));
    const missing = (info.requires || []).some((r) => !modules[r]);
    if (clash || missing) modules[info.id] = false; else kept.push(info);
  }
  const variants = { friendlyRobber: !!v.friendlyRobber, harbormaster: !!v.harbormaster && !modules.explorers, // no harbors on the Explorers boards
    specialBuild: !!v.specialBuild };
  const vp = Number(config.vpTarget);
  let map = null;
  if (typeof config.map === 'string' && config.map.length <= 1500) {
    let L = null;
    try { L = decodeMap(config.map); } catch { L = null; }
    if (L) {
      map = config.map;
      if (!modules.explorers && needsShips(L)) {
        modules.seafarers = true; modules.seaMap = 'islands';
        for (const info of MODULE_LIST) if (modules[info.id] && info.id !== 'seafarers' && (info.excludes || []).includes('seafarers')) modules[info.id] = false;
      }
    }
  }
  return { modules, variants, vpTarget: vp >= 3 && vp <= 30 ? Math.floor(vp) : null, timer, ...(map ? { map } : {}) };
}

export function defaultVpTarget(cfg, players = 4) {
  const m = cfg.modules;
  let vp = 10, set = null;
  for (const info of MODULE_LIST) {
    if (!m[info.id]) continue;
    if (info.vpSet) set = Math.max(set || 0, typeof info.vpSet === 'function' ? info.vpSet(m) : info.vpSet);
    if (info.vp) vp += typeof info.vp === 'function' ? info.vp(m) : info.vp;
  }
  if (set != null) vp = set + (vp - 10);
  if (cfg.variants && cfg.variants.harbormaster) vp += 1;
  if (!m.explorers) vp -= BIG_TABLE_VP_CUT[players] || 0;
  return vp;
}

/** first: the seat that places and rolls first. The caller draws it (drawFirst); the others follow around the table. */
export const drawFirst = (n, rng = Math.random) => Math.floor(rng() * n);
export function createGame(config, players, rng = Math.random, { first = 0 } = {}) {
  const n = players.length;
  if (n < 2 || n > 8) throw new Error('2-8 players');
  const cfg = normalizeConfig(config);
  const sc = scaleFor(n), around = Array.from({ length: n }, (_, i) => (first + i) % n);
  const pre = { config: cfg };
  let gen = null;
  if (cfg.map && !cfg.modules.explorers) { try { gen = layoutToGen(decodeMap(cfg.map)); } catch { gen = null; } }
  if (!gen) gen = generateBoard(cfg, n, rng);
  for (const m of active(pre)) if (typeof m.board === 'function') gen = m.board(gen, { cfg, n, rng, scale: sc }) || gen;
  // Keep only open sea within 1 hex of land/fog/kept tiles: tighter boards read better.
  const solid = new Set(gen.tiles.filter((t) => t.terrain !== 'sea' || t.keep).map((t) => hexKey(t.q, t.r)));
  const nearSolid = (t) => solid.has(hexKey(t.q, t.r)) || NB.some(([dq, dr]) => solid.has(hexKey(t.q + dq, t.r + dr)));
  const board = buildBoard(gen.tiles.filter(nearSolid), gen.harbors || []);
  const hidden = {};
  for (const h of board.hexes) if (h.hidden) { hidden[h.id] = h.hidden; delete h.hidden; }
  // Islands: connected land components using true terrain (fog included). Server-only.
  const trueLand = (h) => { const t = hidden[h.id] ? hidden[h.id].terrain : h.terrain; return t !== 'sea' && t !== 'fog'; };
  const islands = {};
  let isl = 0;
  const byKey = new Map(board.hexes.map((h) => [hexKey(h.q, h.r), h]));
  for (const h of board.hexes) {
    if (!trueLand(h) || islands[h.id] !== undefined) continue;
    const stack = [h]; islands[h.id] = isl;
    while (stack.length) {
      const c = stack.pop();
      for (const [dq, dr] of NB) {
        const nb = byKey.get(hexKey(c.q + dq, c.r + dr));
        if (nb && trueLand(nb) && islands[nb.id] === undefined) { islands[nb.id] = isl; stack.push(nb); }
      }
    }
    isl++;
  }
  const res = [...RES];
  const bank = Object.fromEntries(RES.map((r) => [r, sc.bank]));
  for (const m of active(pre)) for (const r of m.resTypes || []) {
    if (!res.includes(r)) res.push(r);
    bank[r] = typeof m.bankStock === 'function' ? m.bankStock(sc, n) : sc.commodities;
  }
  const devDeck = [];
  for (const [k, c] of Object.entries(sc.deck)) for (let i = 0; i < c; i++) devDeck.push(k);
  shuffle(devDeck, rng);
  const desert = board.hexes.find((h) => h.terrain === 'desert');
  const s = {
    v: 0, boardV: 0, config: cfg, vpTarget: cfg.vpTarget || defaultVpTarget(cfg, n), board, hidden, islands, res,
    players: players.map((p) => ({
      name: String(p.name || 'Player').slice(0, 24), color: p.color, isBot: !!p.isBot,
      hand: emptyHand(res), dev: [], soldiers: 0, vp: 0, roadLen: 0, islandVp: 0, bonusIslands: [], homeIslands: [],
    })),
    buildings: {}, roads: {}, ships: {}, vpieces: {}, eblocked: {}, vblocked: {}, noRoads: {},
    robber: desert ? desert.id : null, pirate: null,
    phase: 'setup', pending: null, stack: [], current: 0, turn: 0, dice: null,
    setupOrder: [...around, ...around.slice().reverse()], setupIdx: 0,
    bank, devDeck, trades: [], trade: null, tradeSeq: 0,
    awards: { longestRoad: null, largestArmy: null, harbormaster: null },
    turnFlags: freshFlags(), pairedFrom: null, log: [], winner: null, mod: {},
  };
  hook(s, 'init', rng);
  // Starting supply, so the client can show roughly how full each bank pile is.
  s.bankMax = { ...s.bank }; s.deckMax = s.devDeck.length;
  s.current = s.setupOrder[0];
  s.pending = { step: 'settlement', round: 1, vertex: null, kind: setupKind(s, 1), noRoad: hookAny(s, 'setupSkipRoad', 1) };
  // A custom map may be too small for this table.
  if (cfg.map) {
    let spots = 0;
    for (let v; (v = R.legalSettlements(s, s.current)[0]) !== undefined; spots++) s.buildings[v] = { p: s.current, kind: 'settlement' };
    s.buildings = {};
    if (spots < 2 * n) throw new Error(`This map is too small for ${n} players`);
  }
  log(s, null, t(`A new game of {game} for ${n} players. First to ${s.vpTarget} {vp} wins.`));
  return s;
}

function freshFlags() { return { devPlayed: 0, shipMoved: false, offers: 0 }; }
function log(s, p, text) { s.log.push({ turn: s.turn, p, text }); if (s.log.length > LOG_CAP) s.log.splice(0, s.log.length - LOG_CAP); }
/** The line of a played card, put before what the card did: after `last`, the newest line from before it was played. */
function logPlayed(s, p, last, text) {
  s.log.splice(last ? s.log.indexOf(last) + 1 : 0, 0, { turn: s.turn, p, text }); // -1 (dropped at the cap): it goes first
  if (s.log.length > LOG_CAP) s.log.splice(0, s.log.length - LOG_CAP);
}
const nm = (s, p) => s.players[p].name;
function fmt(h) { let out = ''; for (const r in h) if (h[r]) out += `${out ? ', ' : ''}${h[r]} ${N(r, h[r])}`; return out || 'nothing'; }

// ---------------------------------------------------------------- helpers
function pay(s, p, cost) { for (const r in cost) { s.players[p].hand[r] -= cost[r]; s.bank[r] = (s.bank[r] || 0) + cost[r]; } }
function give(s, p, r, k) { const g = Math.max(0, Math.min(k, s.bank[r] || 0)); s.bank[r] -= g; s.players[p].hand[r] = (s.players[p].hand[r] || 0) + g; return g; }
function validCards(s, h) { return !!h && typeof h === 'object' && Object.keys(h).every((r) => s.res.includes(r) && Number.isInteger(h[r]) && h[r] >= 0); }
function hasCards(hand, h) { for (const r in h) if (!((hand[r] || 0) >= (h[r] || 0))) return false; return true; }
function transfer(s, from, to, cards) { for (const r in cards) { s.players[from].hand[r] -= cards[r]; s.players[to].hand[r] = (s.players[to].hand[r] || 0) + cards[r]; } }
export function costOf(s, p, kind) { return hookFirst(s, 'cost', p, kind) || COSTS[kind]; }
function handLimit(s, p) { return DISCARD_OVER + hookSum(s, 'handLimit', p); }
function devEnabled(s) { return !hook(s, 'devCards').some((x) => x === false); }
function awardsEnabled(s) { return !hookAny(s, 'disableAwards'); }
function setupKind(s, round) { return hookFirst(s, 'setupKind', round) || 'settlement'; }
const KIND = { settlement: { vp: BUILDING_VP.settlement, prod: 1 }, city: { vp: BUILDING_VP.city, prod: 2 } };
function kindInfo(s, kind) {
  if (KIND[kind]) return KIND[kind];
  for (const m of active(s)) if (m.kinds && m.kinds[kind]) return m.kinds[kind];
  return { vp: 0, prod: 1 };
}
function pushPhase(s, phase, pending) { s.stack.push({ phase: s.phase, pending: s.pending }); s.phase = phase; s.pending = pending; }
function popPhase(s) {
  const prev = s.stack.pop();
  if (!prev) { s.phase = 'main'; s.pending = null; return; }
  s.phase = prev.phase; s.pending = prev.pending;
}
// Base resources left in the bank (what gold and Year of Plenty can take).
const bankRes = (s) => RES.reduce((t, r) => t + s.bank[r], 0);
// A valid pick of exactly k base resources the bank holds.
const bankPickOk = (s, cards, k) => validCards(s, cards) && handSize(cards) === k && hasCards(s.bank, cards) && !Object.keys(cards).some((r) => cards[r] && !RES.includes(r));
// Can p place at least one more road or ship?
const canRoute = (s, p) => R.legalRoads(s, p).length > 0 || R.legalShips(s, p).length > 0;
function drawDev(s, p) { if (!s.devDeck.length) return null; const c = s.devDeck.pop(); s.players[p].dev.push({ type: c, turn: s.turn }); return c; }
// 5+ players: paired turns (2025 5-6 rules). The Extra Build variant swaps in the older special build phase instead.
function pairedOn(s) { return s.players.length >= 5 && !s.config.variants.specialBuild; }
function specialBuildOn(s) { return !!s.config.variants.specialBuild; }

// ---------------------------------------------------------------- scoring
// Every player's roads and ships as [edge, kind], from one pass over the pieces on the board.
function routePieces(s) {
  const by = s.players.map(() => []);
  const add = (q, e, kind) => { if (Number.isInteger(q) && by[q]) by[q].push([Number(e), kind]); };
  for (const e in s.roads) add(s.roads[e], e, 'road');
  for (const e in s.ships) add(s.ships[e].p, e, 'ship');
  return by;
}
let line = new Uint8Array(256); // longestRoad's scratch: 1 a road, 2 a ship, 3 and 4 the same in use; all 0 between calls
// mine: p's roads and ships from routePieces (modules add theirs through the roadPieces hook).
function longestRoad(s, p, mine) {
  for (const [e, k] of hook(s, 'roadPieces', p).flat()) mine.push([Number(e), k || 'road']);
  if (!mine.length) return 0;
  const { edges, vertices } = s.board;
  if (line.length < edges.length) line = new Uint8Array(edges.length);
  let all = 0; // no trail is longer than every piece: stop searching once one uses them all
  for (const [e, k] of mine) { if (!line[e]) all++; line[e] = k === 'ship' ? 2 : 1; } // a later entry for the same edge wins
  const own = (v) => s.buildings[v] && s.buildings[v].p === p;
  let best = 0;
  // Longest trail on from vertex atV, having arrived over a ship (kind 2) or road (1). Roads and ships join only at own buildings.
  const dfs = (kind, atV, len) => {
    if (len > best) best = len;
    if (best === all || R.vertexBlocks(s, atV, p)) return;
    const es = vertices[atV].edges;
    for (let i = 0; i < es.length; i++) {
      const f = es[i], k = line[f];
      if (!k || k > 2 || (k !== kind && !own(atV))) continue;
      line[f] = k + 2; // in use
      const ev = edges[f].v;
      dfs(k, ev[0] === atV ? ev[1] : ev[0], len + 1);
      line[f] = k;
    }
  };
  for (const [e] of mine) {
    const k = line[e], ev = edges[e].v;
    line[e] = k + 2;
    if (best !== all) dfs(k, ev[1], 1);
    if (best !== all) dfs(k, ev[0], 1);
    line[e] = k;
  }
  for (const [e] of mine) line[e] = 0;
  return best + hookSum(s, 'roadBonus', p);
}

function updateAward(s, key, scores, min) {
  const holder = s.awards[key];
  let max = -Infinity, next = null, n = 0; // n: how many share the most
  for (let i = 0; i < scores.length; i++) { const v = scores[i]; if (v > max) { max = v; next = i; n = 1; } else if (v === max) n++; }
  if (holder != null && scores[holder] >= min && scores[holder] === max) return;
  if (n !== 1 || !(max >= min)) next = null;
  if (next !== holder) {
    s.awards[key] = next;
    if (holder != null) log(s, holder, `${nm(s, holder)} loses ${N(key)}.`);
    if (next != null) log(s, next, `${nm(s, next)} takes ${N(key)}.`);
    else if (holder != null) log(s, null, `${N(key)} is unclaimed.`);
  }
}

function recompute(s) {
  const n = s.players.length;
  const mo = s.memo;
  if (mo && mo.b === s.buildings && mo.r === s.roads) s.players.forEach((pl, i) => { pl.roadLen = mo.len[i]; });
  else {
    const routes = routePieces(s);
    s.players.forEach((pl, i) => { pl.roadLen = longestRoad(s, i, routes[i]); });
    if (mo) { mo.b = null; mo.pts = s.players.map((_, i) => piecePoints(s, i)); mo.len = s.players.map((pl) => pl.roadLen); mo.b = s.buildings; mo.r = s.roads; }
  }
  if (awardsEnabled(s)) {
    updateAward(s, 'longestRoad', s.players.map((pl) => pl.roadLen), LONGEST_ROAD_MIN);
    if (devEnabled(s)) updateAward(s, 'largestArmy', s.players.map((pl) => pl.soldiers), LARGEST_ARMY_MIN);
  }
  if (s.config.variants.harbormaster) {
    const hp = Array(n).fill(0);
    for (const v in s.buildings) if (s.board.vertices[v].harbor != null) hp[s.buildings[v].p] += s.buildings[v].kind === 'settlement' ? 1 : 2;
    updateAward(s, 'harbormaster', hp, HARBORMASTER_MIN);
  }
  hook(s, 'recompute');
  s.players.forEach((pl, i) => { pl.vp = publicVp(s, i); });
}

function piecePoints(s, p) {
  if (s.memo && s.memo.b === s.buildings) return s.memo.pts[p];
  let vp = 0;
  for (const v in s.buildings) if (s.buildings[v].p === p) vp += kindInfo(s, s.buildings[v].kind).vp;
  return vp;
}
function publicVp(s, p) {
  let vp = piecePoints(s, p);
  for (const k in s.awards) if (s.awards[k] === p) vp += 2;
  return vp + s.players[p].islandVp + hookSum(s, 'vp', p);
}
/**
 * Where p's points come from: [{ k: name, n: how many, vp }]. hidden: with the cards that only p knows of.
 * An expansion may list its own sources (vpDetail: [[name, how many, points]]); what it does not list goes under its name.
 */
function vpParts(s, p, hidden = true) {
  const out = [], kinds = {}, add = (k, n, vp) => { if (vp) out.push({ k, n, vp }); };
  for (const v in s.buildings) if (s.buildings[v].p === p) kinds[s.buildings[v].kind] = (kinds[s.buildings[v].kind] || 0) + 1;
  for (const k in kinds) add(kindInfo(s, k).name || k, kinds[k], kinds[k] * kindInfo(s, k).vp);
  for (const k in s.awards) if (s.awards[k] === p) add(k, 1, 2);
  const cards = hidden ? s.players[p].dev.filter((c) => c.type === 'victoryPoint').length + hookSum(s, 'hiddenVp', p) : 0;
  add('victoryPoint', cards, cards);
  add('islandBonus', 1, s.players[p].islandVp);
  for (const m of active(s)) {
    if (typeof m.vp !== 'function') continue;
    let left = Number(m.vp(s, ctx, p)) || 0;
    for (const [k, n, vp] of m.vpDetail?.(s, ctx, p) || []) { add(k, n, vp); left -= vp; }
    add(m.id, 1, left);
  }
  return out;
}
export function totalVp(s, p) { return publicVp(s, p) + s.players[p].dev.filter((c) => c.type === 'victoryPoint').length + hookSum(s, 'hiddenVp', p); }

function checkWin(s) {
  if (s.winner != null || s.phase === 'setup' || s.phase === 'over') return;
  const p = s.current;
  if (totalVp(s, p) >= s.vpTarget) {
    s.winner = p; s.phase = 'over'; s.pending = {}; s.stack = []; setTrades(s, []);
    log(s, p, `🏆 ${nm(s, p)} wins with ${totalVp(s, p)} ${N('vp')}!`);
  }
}

// ---------------------------------------------------------------- fog / islands (Seafaring)
function revealAround(s, p, hexIds, reward) {
  for (const hid of hexIds) {
    const hd = s.hidden[hid];
    if (!hd) continue;
    const h = s.board.hexes[hid];
    h.terrain = hd.terrain; h.number = hd.number || null;
    delete s.hidden[hid];
    s.boardV++;
    if (h.terrain === 'sea') { log(s, p, `${nm(s, p)} finds open ${N('sea')}.`); continue; }
    log(s, p, `${nm(s, p)} discovers ${N(h.terrain)}!`);
    if (!reward) continue;
    if (h.terrain === 'gold') goldPhase(s, { [p]: 1 });
    else if (TERRAIN_RES[h.terrain] && give(s, p, TERRAIN_RES[h.terrain], 1)) log(s, p, `${nm(s, p)} gets 1 ${N(TERRAIN_RES[h.terrain])} for the discovery.`);
  }
  hook(s, 'revealed', p, hexIds);
}
function goldPhase(s, need) {
  const bankTotal = bankRes(s);
  const n2 = {};
  for (const p in need) { const k = Math.min(need[p], bankTotal); if (k > 0) n2[p] = k; }
  if (!Object.keys(n2).length) return;
  if (s.phase === 'gold') { for (const p in n2) s.pending.need[p] = (s.pending.need[p] || 0) + n2[p]; return; }
  pushPhase(s, 'gold', { need: n2 });
}
function islandOfVertex(s, v) {
  for (const h of s.board.vertices[v].hexes) if (s.islands[h] !== undefined && R.isLandHex(s.board.hexes[h])) return s.islands[h];
  return null;
}

// ---------------------------------------------------------------- placement
function placeSettlement(s, p, v, setup, kind = 'settlement') {
  s.buildings[v] = { p, kind };
  const vert = s.board.vertices[v];
  const pl = s.players[p];
  if (s.config.modules.seafarers) {
    const isl = islandOfVertex(s, v);
    if (setup) { if (isl != null && !pl.homeIslands.includes(isl)) pl.homeIslands.push(isl); }
    else if (s.config.modules.seaMap === 'islands' && isl != null && !pl.homeIslands.includes(isl) && !pl.bonusIslands.includes(isl)) {
      pl.bonusIslands.push(isl); pl.islandVp += 2;
      log(s, p, `${nm(s, p)} settles a new island: ${N('islandBonus')} +2 ${N('vp')}.`);
    }
  }
  hook(s, 'built', p, kind, v, setup);
}
// Every hex touching either end of an edge (a new route reveals fog at both intersections).
function edgeHexes(s, e) { const out = new Set(); for (const v of s.board.edges[e].v) for (const h of s.board.vertices[v].hexes) out.add(h); return [...out]; }
function placeEdge(s, p, e, kind, setup) {
  if (kind === 'road') s.roads[e] = p; else s.ships[e] = { p, turn: s.turn };
  if (s.config.modules.seafarers) revealAround(s, p, edgeHexes(s, e), true);
  hook(s, 'built', p, kind, e, setup);
}

// ---------------------------------------------------------------- dice & production
function produce(s, sum) {
  const want = s.players.map(() => ({}));
  const gold = {};
  for (const h of s.board.hexes) {
    if (h.number !== sum || h.id === s.robber || h.noProduce) continue;
    const res = TERRAIN_RES[h.terrain];
    for (const v of h.corners) {
      const b = s.buildings[v];
      if (!b) continue;
      const y = hookFirst(s, 'yieldFor', h, b, v);
      if (y) { for (const r in y) { if (r === 'gold') gold[b.p] = (gold[b.p] || 0) + y[r]; else want[b.p][r] = (want[b.p][r] || 0) + y[r]; } continue; }
      if (!res && h.terrain !== 'gold') continue;
      const k = kindInfo(s, b.kind).prod;
      if (res) want[b.p][res] = (want[b.p][res] || 0) + k; else gold[b.p] = (gold[b.p] || 0) + k;
    }
  }
  const got = s.players.map(() => ({}));
  for (const r of s.res) {
    let total = 0, takers = 0;
    for (const w of want) if (w[r]) { total += w[r]; if (w[r] > 0) takers++; }
    if (!total) continue;
    if (total > (s.bank[r] || 0) && takers > 1) { log(s, null, `The ${N('bank')} is short of ${N(r)}; nobody receives it.`); continue; }
    want.forEach((w, i) => { if (w[r]) got[i][r] = give(s, i, r, w[r]); });
  }
  hook(s, 'produceExtra', sum, got);
  got.forEach((g, i) => { if (handSize(g)) log(s, i, `${nm(s, i)} gets ${fmt(g)}.`); });
  goldPhase(s, gold);
  hook(s, 'afterProduce', sum, got, gold);
}

function seven(s, p) {
  if (hookAny(s, 'onSeven', p)) return;
  if (!hookAny(s, 'robberLocked')) startRobber(s, { reason: 'seven' });
  const need = {};
  s.players.forEach((pl, i) => { const k = handSize(pl.hand); if (k > handLimit(s, i)) need[i] = Math.floor(k / 2); });
  if (Object.keys(need).length) pushPhase(s, 'discard', { need });
}
function startRobber(s, opts = {}) {
  pushPhase(s, 'robber', { allowSea: !!s.config.modules.seafarers, allowLand: true, ...opts });
}

function doRoll(s, p, a) {
  const d = hookFirst(s, 'rollDice', p, a) || s.nextDice || [d6(), d6()];
  delete s.nextDice; // only the sandbox sets it (public/js/local.js)
  s.dice = d;
  if (s.stolen) s.stolen = s.stolen.filter((x) => x.victim !== p);
  (s.rolls ||= []).push([p, d[0] + d[1]]); // every roll of the game: the log drops its oldest lines
  const sum = d[0] + d[1];
  log(s, p, `${nm(s, p)} rolls ${sum}.`);
  s.phase = 'main'; s.pending = null; s.stack = [];
  hook(s, 'beforeProduce', p, d);
  if (s.phase === 'over') return;
  // A choice the event asks for comes first: s.due holds the roll until it is answered (applyAction).
  if (s.phase !== 'main') s.due = d;
  else resolveRoll(s, p, d);
}
function resolveRoll(s, p, d) {
  const sum = d[0] + d[1];
  if (sum === 7) seven(s, p);
  else if (!hookAny(s, 'skipProduce', sum)) produce(s, sum);
  hook(s, 'afterRoll', p, d);
}

// ---------------------------------------------------------------- turn flow
function nextTurn(s) {
  if (!s.memo) { // how the points grew, turn by turn: shown when the game is over, as it counts hidden cards too
    s.lastParts = s.players.map((_, i) => vpParts(s, i));
    (s.vpTurns ||= []).push([s.turn, ...s.lastParts.map((l) => l.reduce((a, x) => a + x.vp, 0))]);
  }
  setTrades(s, []);
  s.current = (s.current + 1) % s.players.length;
  s.turn++;
  s.turnFlags = freshFlags();
  s.dice = null;
  s.phase = 'roll'; s.pending = null; s.stack = [];
  hook(s, 'turnStart');
  recompute(s);
  checkWin(s);
}

function canBuildAnything(s, p) {
  const h = s.players[p].hand;
  const can = (k) => R.canAfford(h, costOf(s, p, k));
  if (can('road') && R.legalRoads(s, p).length) return true;
  if (can('settlement') && R.legalSettlements(s, p).length) return true;
  if (can('city') && R.legalCities(s, p).length) return true;
  if (devEnabled(s) && can('devCard') && s.devDeck.length) return true;
  if (s.config.modules.seafarers && can('ship') && R.legalShips(s, p).length) return true;
  return hookAny(s, 'canBuildAny', p);
}
function finishTurn(s) {
  setTrades(s, []);
  if (s.pairedFrom != null) { const from = s.pairedFrom; s.pairedFrom = null; s.current = from; nextTurn(s); return; }
  if (pairedOn(s)) {
    // Paired players (5-6 rulebooks): the player 3 seats to the left takes a second Action phase.
    s.pairedFrom = s.current; s.current = (s.current + 3) % s.players.length;
    s.phase = 'main'; s.pending = null; s.stack = []; s.turnFlags = freshFlags();
    log(s, s.current, `${nm(s, s.current)} takes the paired Action phase.`);
    return;
  }
  if (specialBuildOn(s)) {
    const n = s.players.length;
    const order = Array.from({ length: n - 1 }, (_, i) => (s.current + 1 + i) % n);
    s.phase = 'window'; s.pending = { order, idx: 0 }; s.stack = [];
    refreshWindow(s, false);
  } else nextTurn(s);
}
function refreshWindow(s, advance) {
  if (s.phase !== 'window' || s.stack.length) return;
  const pd = s.pending;
  if (advance) pd.idx++;
  while (pd.idx < pd.order.length && !canBuildAnything(s, pd.order[pd.idx])) pd.idx++;
  if (pd.idx >= pd.order.length) nextTurn(s);
}
function canBuildNow(s, p) {
  if (s.phase === 'main') return s.current === p;
  if (s.phase === 'window') return s.pending.order[s.pending.idx] === p;
  return false;
}

function finishSetupStep(s) {
  s.setupIdx++;
  if (s.setupIdx >= s.setupOrder.length) {
    s.phase = 'roll'; s.pending = null; s.current = s.setupOrder[0]; s.turn = 1; s.turnFlags = freshFlags();
    log(s, null, 'Setup done. First roll.');
    hook(s, 'afterSetup');
  } else {
    s.current = s.setupOrder[s.setupIdx];
    const round = s.setupIdx >= s.players.length ? 2 : 1;
    s.pending = { step: 'settlement', round, vertex: null, kind: setupKind(s, round), noRoad: hookAny(s, 'setupSkipRoad', round) };
    if (!R.legalSettlements(s, s.current).length) finishSetupStep(s); // no room left: this placement is lost
  }
}

// ---------------------------------------------------------------- actions
const MAIN_ONLY = new Set(['bankTrade', 'offerTrade', 'cancelTrade', 'confirmTrade', 'endTurn', 'moveShip']);

// ---------------------------------------------------------------- trade offers
// s.trades holds every open offer; only the player on turn makes offers, so they all come from them.
// s.trade mirrors the first one for older readers (bots and tests that look at a single offer). It is
// rebuilt from s.trades, except that an offer found only in s.trade (an old save) is taken in.
export function tradesOf(s) {
  if (!Array.isArray(s.trades)) s.trades = [];
  if (s.trade && !s.trades.some((x) => x.id === s.trade.id)) s.trades.push(s.trade);
  s.trade = s.trades[0] || null;
  return s.trades;
}
function setTrades(s, list) { s.trades = list; s.trade = list[0] || null; }
/** True when player p still owes an answer to offer x. */
export const owesAnswer = (x, p) => x.from !== p && (!x.to || x.to.includes(p)) && !x.responses[p];
/** The offer a player deals with next: the oldest one they owe an answer, else the oldest of their own. */
export function focusTrade(s, p) {
  const list = tradesOf(s);
  return list.find((x) => owesAnswer(x, p)) || list.find((x) => x.from === p) || list[0] || null;
}
const pickTrade = (s, p, id) => (id != null ? tradesOf(s).find((x) => x.id === id) || null : focusTrade(s, p));
const sameCards = (s, a, b) => s.res.every((r) => (a[r] || 0) === (b[r] || 0));
// After any move, offers that can no longer happen are dropped (the offerer lacks the cards), and yes
// answers from players who can no longer pay turn into no. A counter the offerer can't pay stays up: turning
// it into a no would tell the table what the offerer doesn't hold. Only the offerer's own view shows it as a
// no (tradesFor).
function settleTrades(s) {
  if (s.phase !== 'main') { setTrades(s, []); return; }
  const keep = [];
  for (const x of tradesOf(s)) {
    if (!hasCards(s.players[x.from].hand, x.give)) continue;
    for (const q of Object.keys(x.responses)) {
      const c = x.counters && x.counters[q];
      if (x.responses[q] === 'accept' && !hasCards(s.players[q].hand, x.get)) x.responses[q] = 'decline';
      else if (x.responses[q] === 'counter' && (!c || !hasCards(s.players[q].hand, c.get))) {
        x.responses[q] = 'decline'; if (x.counters) delete x.counters[q];
      }
    }
    keep.push(x);
  }
  setTrades(s, keep);
}

// The open offers as seat p sees them. To the player who made an offer, a counter they can't pay reads as a no.
function tradesFor(s, p) {
  const list = tradesOf(s);
  const short = (x, q) => x.responses[q] === 'counter' && x.counters && x.counters[q] && !hasCards(s.players[x.from].hand, x.counters[q].give);
  return list.map((x) => {
    if (x.from !== p) return x;
    const no = Object.keys(x.responses).filter((q) => short(x, q));
    if (!no.length) return x;
    const y = { ...x, responses: { ...x.responses }, counters: { ...x.counters } };
    for (const q of no) { y.responses[q] = 'decline'; delete y.counters[q]; }
    return y;
  });
}

// ---------------------------------------------------------------- taking moves back
// A person can take back what they placed or did with the bank, one move at a time, until something happens that can't
// be: a roll, a card drawn, a discovery, a trade with a player, any move of someone else. Kept beside the game, not in
// it: it is not saved or sent, so after a restart of the server there is nothing to take back.
const UNDOABLE = new Set(['placeSettlement', 'placeRoad', 'placeShip', 'build', 'moveShip', 'bankTrade', 'knights.recruit', 'knights.activate', 'knights.promote', 'knights.wall', 'knights.improve',
  'rivers.bridge', 'rivers.exchange', 'explorers.buildShip', 'explorers.buildSettler', 'explorers.buildCrew', 'explorers.harbor', 'explorers.buy', 'explorers.sell']);
const undoable = (a) => UNDOABLE.has(a.type) || (a.type === 'playDev' && (a.card === 'yearOfPlenty' || a.card === 'roadBuilding'));
const UNDO_DEEP = 12, UNDO_MOST = 12; // moves remembered; times a turn (in setup: a placement), so nobody can hold up the table with it
const history = new WeakMap(); // game -> [{ p, v: the game's version after the move, was: the position before it, boardV, last: its newest log line }]
const undoTurn = (s) => `${s.turn}|${s.current}|${s.pairedFrom ?? ''}|${s.phase === 'window' ? 'w' : ''}`;
const undoTop = (s, p) => { const h = history.get(s), e = h && h[h.length - 1]; return e && e.p === p && e.v === s.v && s.phase !== 'over' ? e : null; };
/** Can player p take back the last move? */
export const canUndo = (s, p) => !!undoTop(s, p) && !(s.undos && s.undos.p === p && s.undos.turn === undoTurn(s) && s.undos.n >= UNDO_MOST);
function undoMove(s, p) {
  const e = undoTop(s, p);
  if (!e) return err('There is nothing to take back');
  if (!canUndo(s, p)) return err('You have taken back enough moves this turn');
  const h = history.get(s), { board, log: lines, undos, v } = s, n = e.last ? lines.length - 1 - lines.indexOf(e.last) : lines.length;
  for (const k of Object.keys(s)) delete s[k];
  Object.assign(s, JSON.parse(e.was), { board, log: lines });
  const turn = undoTurn(s);
  s.undos = { p, turn, n: undos && undos.p === p && undos.turn === turn ? undos.n + 1 : 1 };
  log(s, p, `${nm(s, p)} takes back the last move.`);
  s.log[s.log.length - 1].undo = n; // how many lines it takes back (the bots' card counter reads it)
  s.v = v + 1;
  h.pop();
  if (h.length) h[h.length - 1].v = s.v;
  return OK;
}

export function applyAction(s, p, a) {
  if (!a || typeof a.type !== 'string') return err('Bad action');
  if (!Number.isInteger(p) || p < 0 || p >= s.players.length) return err('Not a player');
  if (s.phase === 'over') return err('The game is over');
  if (a.type === 'undo') return undoMove(s, p);
  if (s.players[p].isBot || !undoable(a)) { const r = play(s, p, a); if (!r.error) history.delete(s); return r; }
  const { board, log: lines, ...rest } = s, e = { p, was: JSON.stringify(rest), boardV: s.boardV, last: lines[lines.length - 1] || null };
  const real = Math.random; let drew = false, r;
  Math.random = () => { drew = true; return real(); };
  try { r = play(s, p, a); } finally { Math.random = real; }
  if (r.error) return r;
  if (drew || s.boardV !== e.boardV || s.phase === 'over') { history.delete(s); return r; } // chance or a discovery: it stands
  e.v = s.v;
  const h = history.get(s) || [], top = h[h.length - 1];
  history.set(s, top && (top.p !== p || top.v !== s.v - 1) ? [e] : [...h, e].slice(-UNDO_DEEP));
  return r;
}

function play(s, p, a) {
  let res;
  try { res = dispatch(s, p, a); } catch (e) { console.error('rule error', a.type, e); return err('Rule error: ' + e.message); }
  if (res && res.error) return res;
  s.v++;
  if (s.due && s.phase === 'main') { const d = s.due; delete s.due; resolveRoll(s, s.current, d); }
  if (s.trades && s.trades.length) settleTrades(s);
  if (s.phase === 'window') refreshWindow(s, false);
  recompute(s);
  checkWin(s);
  return OK;
}

function dispatch(s, p, a) {
  const pl = s.players[p];
  const isCur = s.current === p;
  if (a.type.includes('.')) {
    const m = modOf(s, a.type);
    const fn = m && m.actions && m.actions[a.type];
    if (!fn) return err('Unknown action ' + a.type);
    return fn(s, ctx, p, a) || OK;
  }
  if (MAIN_ONLY.has(a.type) && !(isCur && s.phase === 'main')) return err('You can only do that on your turn after rolling');

  switch (a.type) {
    // ---------------- setup
    case 'placeSettlement': {
      if (s.phase !== 'setup' || !isCur || s.pending.step !== 'settlement') return err('Not time to place that');
      if (!R.legalSettlements(s, p).includes(a.vertex)) return err('Illegal spot');
      const kind = s.pending.kind || 'settlement';
      placeSettlement(s, p, a.vertex, true, kind);
      const resRound = hookFirst(s, 'setupResourceRound') || 2;
      if (s.pending.round === resRound) {
        const got = {}; let gold = 0;
        for (const h of s.board.vertices[a.vertex].hexes) {
          const hx = s.board.hexes[h];
          if (hx.terrain === 'gold') gold++;
          else if (TERRAIN_RES[hx.terrain]) { const r = TERRAIN_RES[hx.terrain]; got[r] = (got[r] || 0) + give(s, p, r, 1); }
        }
        log(s, p, `${nm(s, p)} places ${t('{a:' + kind + '}')} and collects ${fmt(got)}.`);
        s.pending.gold = gold;
      } else log(s, p, `${nm(s, p)} places ${t('{a:' + kind + '}')}.`);
      s.pending.vertex = a.vertex;
      if (s.pending.noRoad || !canRoute(s, p)) { const g = s.pending.gold || 0; finishSetupStep(s); if (g) goldPhase(s, { [p]: g }); return OK; }
      s.pending.step = 'road';
      return OK;
    }
    case 'placeRoad': case 'placeShip': {
      if (s.phase !== 'setup' || !isCur || s.pending.step !== 'road') return err(t('Not time to place {a:road}'));
      const kind = a.type === 'placeRoad' ? 'road' : 'ship';
      const legal = kind === 'road' ? R.legalRoads(s, p) : R.legalShips(s, p);
      if (!legal.includes(a.edge)) return err(`Illegal ${N(kind)} spot`);
      const gold = s.pending.gold || 0, depth = s.stack.length;
      placeEdge(s, p, a.edge, kind, true);
      // A setup route can uncover a Gold Field in fog. Finish the setup step first, then pick the gold.
      let need = {};
      if (s.phase === 'gold' && s.stack.length > depth) { need = { ...s.pending.need }; popPhase(s); }
      if (gold) need[p] = (need[p] || 0) + gold;
      finishSetupStep(s);
      if (Object.keys(need).length) goldPhase(s, need);
      return OK;
    }
    // ---------------- dice
    case 'roll': {
      if (s.phase !== 'roll' || !isCur) return err('Not time to roll');
      doRoll(s, p, a);
      return OK;
    }
    case 'discard': {
      if (s.phase !== 'discard') return err('No discard needed');
      const need = s.pending.need[p];
      if (!need) return err('You do not need to discard');
      if (!validCards(s, a.cards) || handSize(a.cards) !== need || !hasCards(pl.hand, a.cards)) return err(`Discard exactly ${need} cards you hold`);
      pay(s, p, a.cards);
      log(s, p, `${nm(s, p)} discards ${need}.`);
      delete s.pending.need[p];
      if (!Object.keys(s.pending.need).length) popPhase(s);
      return OK;
    }
    case 'moveRobber': {
      if (s.phase !== 'robber' || !isCur) return err(t('Not time to move the {robber}'));
      if (!R.legalRobberHexes(s, p).includes(a.hex)) return err('Cannot move there');
      const hx = s.board.hexes[a.hex];
      const pd = s.pending;
      if (R.isLandHex(hx)) { s.robber = a.hex; log(s, p, `${nm(s, p)} moves the ${N('robber')} to ${N(hx.terrain)}${hx.number ? ' ' + hx.number : ''}.`); }
      else { s.pirate = a.hex; log(s, p, `${nm(s, p)} moves the ${N('pirate')}.`); }
      const victims = R.stealVictims(s, p, a.hex);
      if (pd.noSteal || victims.length === 0) popPhase(s);
      else if (pd.stealAll) { victims.forEach((v) => stealFrom(s, p, v)); popPhase(s); }
      else if (victims.length === 1) { stealFrom(s, p, victims[0]); popPhase(s); }
      else { s.phase = 'steal'; s.pending = { victims }; }
      hook(s, 'robberMoved', p, a.hex);
      return OK;
    }
    case 'steal': {
      if (s.phase !== 'steal' || !isCur || !s.pending.victims.includes(a.victim)) return err('Cannot steal from them');
      stealFrom(s, p, a.victim);
      popPhase(s);
      return OK;
    }
    case 'chooseGold': {
      if (s.phase !== 'gold' || !s.pending.need[p]) return err('Nothing to choose');
      const k = Math.min(s.pending.need[p], bankRes(s));
      if (!bankPickOk(s, a.cards, k)) return err(`Choose ${k} resources the ${N('bank')} has`);
      for (const r of RES) if (a.cards[r]) give(s, p, r, a.cards[r]);
      log(s, p, `${nm(s, p)} takes ${fmt(a.cards)} (${N('gold')}).`);
      delete s.pending.need[p];
      if (!Object.keys(s.pending.need).length) popPhase(s);
      return OK;
    }
    // ---------------- building
    case 'build': return doBuild(s, p, a);
    case 'moveShip': {
      if (!R.movableShips(s, p).includes(a.from)) return err(t('That {ship} cannot move'));
      if (!R.shipTargets(s, p, a.from).includes(a.to)) return err(t('Cannot move the {ship} there'));
      const sh = s.ships[a.from];
      delete s.ships[a.from];
      s.ships[a.to] = sh;
      s.turnFlags.shipMoved = true;
      log(s, p, `${nm(s, p)} moves a ${N('ship')}.`);
      revealAround(s, p, edgeHexes(s, a.to), true);
      return OK;
    }
    case 'buyDev': {
      if (!devEnabled(s)) return err('Not in this game');
      if (!canBuildNow(s, p)) return err('Not now');
      const cost = costOf(s, p, 'devCard');
      if (!s.devDeck.length) return err(t('No {devCard+s} left'));
      if (!R.canAfford(pl.hand, cost)) return err('Not enough resources');
      pay(s, p, cost);
      drawDev(s, p);
      log(s, p, `${nm(s, p)} buys ${t('{a:devCard}')}.`);
      return OK;
    }
    case 'playDev': return playDev(s, p, a);
    case 'skip': {
      if (s.phase !== 'roadBuilding' || !isCur) return err('Nothing to skip');
      popPhase(s);
      return OK;
    }
    // ---------------- trade
    case 'bankTrade': {
      const { give: g, get } = a;
      if (!validCards(s, g) || !validCards(s, get) || !handSize(g) || !handSize(get)) return err('Bad trade');
      if (!hasCards(pl.hand, g)) return err('You do not have those');
      if (s.res.some((r) => g[r] && get[r])) return err('Cannot trade a card for itself');
      const rates = fullRates(s, p);
      let credit = 0;
      for (const r of s.res) if (g[r]) { if (g[r] % rates[r]) return err(`${N(r)} trades at ${rates[r]}:1`); credit += g[r] / rates[r]; }
      if (credit !== handSize(get)) return err('Trade does not balance');
      if (!hasCards(s.bank, get)) return err(t('The {bank} lacks that'));
      pay(s, p, g);
      for (const r of s.res) if (get[r]) give(s, p, r, get[r]);
      log(s, p, `${nm(s, p)} trades ${fmt(g)} to the ${N('bank')} for ${fmt(get)}.`);
      hook(s, 'bankTraded', p, g, get);
      return OK;
    }
    case 'offerTrade': {
      if (s.pairedFrom != null) return err('The paired player cannot trade with players');
      const { give: g, get } = a;
      if (!validCards(s, g) || !validCards(s, get) || !handSize(g) || !handSize(get)) return err('Offer must give and get something');
      if (s.res.some((r) => g[r] && get[r])) return err('Cannot trade a card for itself');
      if (!hasCards(pl.hand, g)) return err('You do not have those');
      const open = tradesOf(s);
      if (open.length >= OPEN_OFFER_CAP) return err(`At most ${OPEN_OFFER_CAP} offers at once`);
      if (open.some((x) => sameCards(s, x.give, g) && sameCards(s, x.get, get))) return err('You already offered that');
      if ((s.turnFlags.offers || 0) >= OFFER_CAP) return err('No more offers this turn');
      s.turnFlags.offers = (s.turnFlags.offers || 0) + 1;
      // Every offer goes to the whole table (a.to is ignored; the field stays for older clients and bots).
      setTrades(s, [...open, { id: ++s.tradeSeq, from: p, give: { ...g }, get: { ...get }, to: null, responses: {}, counters: {} }]);
      log(s, p, `${nm(s, p)} offers ${fmt(g)} for ${fmt(get)}.`);
      return OK;
    }
    case 'respondTrade': { // a.id names the offer; without it, the oldest one this player owes an answer
      const tr = pickTrade(s, p, a.id);
      if (!tr || tr.from === p || (tr.to && !tr.to.includes(p))) return err('No offer for you');
      if (s.phase !== 'main') return err('Trading is closed');
      if (a.accept && !hasCards(pl.hand, tr.get)) return err('You do not have what they want');
      tr.responses[p] = a.accept ? 'accept' : 'decline'; // answers can change while the offer is up
      if (tr.counters) delete tr.counters[p];
      if (tr.holds) delete tr.holds[p];
      return OK;
    }
    case 'holdTrade': { // writing a counteroffer: the clock (trade-clock.js) gives this player longer; a.off: given up
      const tr = pickTrade(s, p, a.id);
      if (!tr || tr.from === p || s.phase !== 'main') return err('No offer to answer');
      if (a.off) { if (tr.holds) delete tr.holds[p]; return OK; }
      if (tr.responses[p] === 'decline') delete tr.responses[p];
      if (!tr.responses[p]) (tr.holds ||= {})[p] = true;
      return OK;
    }
    case 'counterTrade': { // a.give / a.get in the counterer's own terms; a.id as for respondTrade
      const tr = pickTrade(s, p, a.id);
      if (!tr || tr.from === p || s.phase !== 'main') return err('No offer to answer');
      const { give: g, get } = a;
      if (!validCards(s, g) || !validCards(s, get) || !handSize(g) || !handSize(get)) return err('A counter must give and get something');
      if (s.res.some((r) => g[r] && get[r])) return err('Cannot trade a card for itself');
      if (!hasCards(pl.hand, g)) return err('You do not have those');
      (tr.counters ||= {})[p] = { give: { ...get }, get: { ...g } }; // stored in the offerer's terms, like tr.give / tr.get
      tr.responses[p] = 'counter';
      if (tr.holds) delete tr.holds[p];
      return OK;
    }
    case 'confirmTrade': { // a.id names the offer; without it, the offerer's oldest
      const tr = pickTrade(s, p, a.id);
      if (!tr || tr.from !== p) return err('No offer to confirm');
      const o = a.with;
      const deal = tr.responses[o] === 'counter' && tr.counters && tr.counters[o] ? tr.counters[o] : tr.responses[o] === 'accept' ? tr : null;
      if (!deal) return err('They have not accepted');
      // a.give / a.get: the cards the player saw when they clicked. A yes may have become a counteroffer since.
      if (a.give && a.get && !(sameCards(s, a.give, deal.give) && sameCards(s, a.get, deal.get))) return err('Their answer has just changed. Look again.');
      if (!hasCards(pl.hand, deal.give)) return err('You do not have those');
      if (!s.players[o] || !hasCards(s.players[o].hand, deal.get)) {
        tr.responses[o] = 'decline'; if (tr.counters) delete tr.counters[o];
        return err('Someone no longer has the cards');
      }
      transfer(s, p, o, deal.give); transfer(s, o, p, deal.get);
      log(s, p, `${nm(s, p)} trades ${fmt(deal.give)} with ${nm(s, o)} for ${fmt(deal.get)}.`);
      setTrades(s, tradesOf(s).filter((x) => x !== tr)); // the other open offers stay (settleTrades drops any that no longer work)
      return OK;
    }
    case 'cancelTrade': { // a.id names the offer, a.all withdraws every one; otherwise the oldest
      if (a.all) { if (!tradesOf(s).some((x) => x.from === p)) return err('No offer to cancel'); setTrades(s, tradesOf(s).filter((x) => x.from !== p)); return OK; }
      const tr = pickTrade(s, p, a.id);
      if (!tr || tr.from !== p) return err('No offer to cancel');
      setTrades(s, tradesOf(s).filter((x) => x !== tr));
      return OK;
    }
    case 'endTurn': {
      setTrades(s, []);
      if (hookAny(s, 'beforeEndTurn', p)) return OK;
      recompute(s); checkWin(s); // points from the end-of-turn step (Raids prisoners) win at once
      if (s.phase === 'over') return OK;
      finishTurn(s);
      return OK;
    }
    case 'windowDone': {
      if (s.phase !== 'window' || s.pending.order[s.pending.idx] !== p) return err('Not waiting on you');
      refreshWindow(s, true);
      return OK;
    }
  }
  return err('Unknown action ' + a.type);
}

function stealFrom(s, p, victim) {
  const vh = s.players[victim].hand;
  const pool = Object.keys(vh).flatMap((r) => Array(vh[r]).fill(r));
  if (!pool.length) return null;
  const r = pool[Math.floor(Math.random() * pool.length)];
  vh[r]--; s.players[p].hand[r] = (s.players[p].hand[r] || 0) + 1;
  log(s, p, `${nm(s, p)} steals a card from ${nm(s, victim)}.`);
  noteTaken(s, p, victim, r);
  return r;
}
// Told to the victim alone (viewFor), until they roll again. by: the card that took them, when it was not a plain steal.
function noteTaken(s, p, victim, r, n = 1, by) {
  if (n > 0) (s.stolen ||= []).push({ p, victim, r, turn: s.turn, ...(n > 1 ? { n } : {}), ...(by ? { by } : {}) });
}

function fullRates(s, p) {
  const rates = R.bankRates(s, p);
  hook(s, 'bankRates', p, rates);
  return rates;
}

function doBuild(s, p, a) {
  const pl = s.players[p];
  const kind = a.kind;
  const free = s.phase === 'roadBuilding' && s.current === p;
  if (free) {
    if (kind !== 'road' && kind !== 'ship') return err(t('Place {a:road} or {ship}'));
  } else if (!canBuildNow(s, p)) return err('Not now');
  const legal = { __proto__: null, road: () => R.legalRoads(s, p), ship: () => R.legalShips(s, p), settlement: () => R.legalSettlements(s, p), city: () => R.legalCities(s, p) }[kind];
  if (typeof kind !== 'string' || typeof legal !== 'function') return err('Unknown building');
  if (kind === 'ship' && !s.config.modules.seafarers) return err(t('{ship+s} need {seafarers}'));
  if (!legal().includes(a.at)) return err(`You cannot build ${t('{a:' + kind + '}')} there`);
  const veto = hookFirst(s, 'canBuild', p, kind, a.at);
  if (veto) return err(veto);
  const cost = costOf(s, p, kind);
  if (!free) {
    if (!R.canAfford(pl.hand, cost)) return err('Not enough resources');
    pay(s, p, cost);
  }
  if (kind === 'road' || kind === 'ship') placeEdge(s, p, a.at, kind, false);
  else if (kind === 'settlement') placeSettlement(s, p, a.at, false);
  else if (kind === 'city') { s.buildings[a.at].kind = 'city'; hook(s, 'built', p, 'city', a.at, false); }
  log(s, p, `${nm(s, p)} builds ${t('{a:' + kind + '}')}${free ? ' (free)' : ''}.`);
  if (free) {
    // A discovery may have pushed a phase on top; find the roadBuilding frame.
    const fr = s.phase === 'roadBuilding' ? s.pending : (s.stack.find((f) => f.phase === 'roadBuilding') || {}).pending;
    if (fr) {
      fr.left--;
      if (fr.left <= 0 || !canRoute(s, p)) {
        if (s.phase === 'roadBuilding') popPhase(s); else s.stack = s.stack.filter((f) => f.pending !== fr);
      }
    }
  }
  return OK;
}

function playDev(s, p, a) {
  const pl = s.players[p];
  if (!devEnabled(s)) return err('Not in this game');
  if (s.current !== p || (s.phase !== 'main' && s.phase !== 'roll')) return err('Play cards on your own turn');
  if (!DEV_CARDS.includes(a.card) || a.card === 'victoryPoint') return err('That card cannot be played');
  if (s.turnFlags.devPlayed >= 1) return err(t('Only one {devCard} per turn'));
  const idx = pl.dev.findIndex((c) => c.type === a.card && c.turn < s.turn);
  if (idx < 0) return err('You have no playable card of that kind (new cards wait a turn)');
  const last = s.log.at(-1);
  switch (a.card) {
    case 'soldier':
      pl.soldiers++;
      startRobber(s, { reason: 'soldier' });
      break;
    case 'roadBuilding':
      if (!canRoute(s, p)) return err('Nowhere to build');
      pushPhase(s, 'roadBuilding', { left: 2 });
      break;
    case 'yearOfPlenty': {
      const k = Math.min(2, bankRes(s));
      if (!bankPickOk(s, a.cards, k)) return err(`Pick ${k} resources the ${N('bank')} has`);
      for (const r of RES) if (a.cards[r]) give(s, p, r, a.cards[r]);
      log(s, p, `${nm(s, p)} takes ${fmt(a.cards)}.`);
      break;
    }
    case 'monopoly': {
      if (!RES.includes(a.res)) return err('Name a resource');
      let total = 0;
      s.players.forEach((o, i) => { if (i === p) return; const k = o.hand[a.res] || 0; o.hand[a.res] -= k; pl.hand[a.res] += k; total += k; noteTaken(s, p, i, a.res, k, 'monopoly'); });
      log(s, p, `${nm(s, p)} collects ${total} ${N(a.res, total)}.`);
      break;
    }
  }
  pl.dev.splice(idx, 1);
  s.turnFlags.devPlayed++;
  logPlayed(s, p, last, `${nm(s, p)} plays ${N(a.card)}.`);
  return OK;
}

// ---------------------------------------------------------------- context handed to plugins
const ctx = {
  OK, err, N, t, R, shuffle, d6, clone,
  log, nm, fmt, pay, give, transfer, validCards, hasCards, handSize: (s, p) => handSize(s.players[p].hand),
  pushPhase, popPhase, startRobber, goldPhase, stealFrom, noteTaken, drawDev, recompute, produce,
  built: (s, p, kind, at) => hook(s, 'built', p, kind, at, false), // for modules that upgrade a building themselves
  canBuildNow, finishTurn, nextTurn, placeSettlement, placeEdge, revealAround, kindInfo, costOf,
  logPlayed, handLimit, publicVp, totalVp, fullRates, islandOfVertex, devEnabled, pips,
  freeRoads: (s, p, n) => { if (canRoute(s, p)) pushPhase(s, 'roadBuilding', { left: n }); },
  discardPhase: (s, need) => { if (Object.keys(need).length) pushPhase(s, 'discard', { need }); },
  mod: (s, id) => s.mod[id],
};

// ---------------------------------------------------------------- views
export function whoMustAct(s) {
  const m = modOf(s, s.phase);
  if (m && m.phases && m.phases[s.phase]) return m.phases[s.phase].who(s, ctx) || [];
  switch (s.phase) {
    case 'discard': case 'gold': return Object.keys(s.pending.need).map(Number);
    case 'window': return [s.pending.order[s.pending.idx]];
    case 'over': return [];
    case 'main': {
      const out = [s.current];
      const list = tradesOf(s);
      if (list.length) s.players.forEach((_, i) => { if (list.some((x) => owesAnswer(x, i))) out.push(i); });
      return out;
    }
    default: return [s.current];
  }
}

// opts (optional, for the server): raw: true skips the deep copy, so the view shares objects with the state and
// must be serialized at once and never changed; board: false leaves out the board (clients cache it by boardV).
export function viewFor(s, p, opts) {
  const me = p != null && s.players[p] ? p : null;
  const trades = tradesFor(s, me), focus = focusTrade(s, me);
  const v = {
    v: s.v, boardV: s.boardV, rolls: s.rolls || [], robbed: (s.stolen || []).filter((x) => x.victim === me).map(({ victim, ...x }) => x), config: s.config, vpTarget: s.vpTarget, board: opts && opts.board === false ? undefined : s.board, you: me, res: s.res,
    buildings: s.buildings, roads: s.roads, ships: s.ships, vpieces: s.vpieces, eblocked: s.eblocked, vblocked: s.vblocked, noRoads: s.noRoads,
    robber: s.robber, pirate: s.pirate, phase: s.phase, first: s.setupOrder?.[0] ?? 0, pending: s.pending, current: s.current, turn: s.turn, dice: s.dice,
    bank: s.bank, bankMax: s.bankMax, deckCount: s.devDeck.length, deckMax: s.deckMax, devEnabled: devEnabled(s), trade: focus && trades.find((x) => x.id === focus.id), trades, awards: s.awards,
    turnFlags: s.turnFlags, log: s.log.slice(-80), winner: s.winner, specialBuild: specialBuildOn(s), pairedOn: pairedOn(s), paired: s.pairedFrom != null ? { from: s.pairedFrom, to: s.current } : null,
    players: s.players.map((pl, i) => ({
      name: pl.name, color: pl.color, isBot: pl.isBot, handCount: handSize(pl.hand), handLimit: handLimit(s, i), devCount: pl.dev.length,
      soldiers: pl.soldiers, vp: pl.vp, piecesLeft: R.piecesLeft(s, i), roadLen: pl.roadLen, islandVp: pl.islandVp,
      tags: hook(s, 'playerTags', i).flat().filter(Boolean),
      vpTotal: s.phase === 'over' ? totalVp(s, i) : undefined, vpParts: vpParts(s, i, i === me || s.phase === 'over'), // the others' hidden cards stay hidden until the end
    })),
    ending: s.phase === 'over' ? { turns: s.vpTurns || [], before: s.lastParts || null } : undefined,
    mod: {}, pieces: hook(s, 'pieces').flat().filter(Boolean), panels: hook(s, 'panels', me).flat().filter(Boolean),
    ui: { actions: [], prompt: null, off: [] },
  };
  for (const m of active(s)) {
    if (typeof m.view === 'function') v.mod[m.id] = m.view(s, ctx, me);
    if (me != null && typeof m.ui === 'function') {
      const u = m.ui(s, ctx, me) || {};
      for (const d of u.actions || []) { // a grey button says what is missing
        if (d.enabled === false && !d.hint && d.cost) {
          const short = Object.entries(d.cost).filter(([r, k]) => (s.players[me].hand[r] || 0) < k).map(([r, k]) => `${k - (s.players[me].hand[r] || 0)} ${ctx.N(r, k - (s.players[me].hand[r] || 0))}`);
          if (short.length) d.hint = 'Needs ' + short.join(' + ');
        }
        v.ui.actions.push(d);
      }
      if (u.off) v.ui.off.push(...u.off);
      if (u.prompt && !v.ui.prompt) v.ui.prompt = u.prompt;
    }
  }
  if (me != null) {
    v.hand = s.players[me].hand;
    v.dev = s.players[me].dev;
    v.vpTotal = totalVp(s, me);
    v.costs = Object.fromEntries(Object.keys(COSTS).map((k) => [k, costOf(s, me, k)]));
    v.handLimit = handLimit(s, me);
    v.rates = fullRates(s, me);
    v.canUndo = canUndo(s, me);
  }
  return opts && opts.raw ? v : clone(v);
}

// An always-legal, simple action for player p in the current phase (safety net for bots / AFK seats).
export function fallbackAction(s, p) {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const takeFrom = (src, k, types) => { const c = {}; const pool = types.flatMap((r) => Array(src[r] || 0).fill(r)); shuffle(pool); for (const r of pool.slice(0, k)) c[r] = (c[r] || 0) + 1; return c; };
  const m = modOf(s, s.phase);
  if (m && m.phases && m.phases[s.phase]) return m.phases[s.phase].fallback(s, ctx, p);
  switch (s.phase) {
    case 'setup':
      if (s.current !== p) return null;
      if (s.pending.step === 'settlement') return { type: 'placeSettlement', vertex: pick(R.legalSettlements(s, p)) };
      { const r = R.legalRoads(s, p); return r.length ? { type: 'placeRoad', edge: pick(r) } : { type: 'placeShip', edge: pick(R.legalShips(s, p)) }; }
    case 'roll': return s.current === p ? { type: 'roll' } : null;
    case 'discard': return s.pending.need[p] ? { type: 'discard', cards: takeFrom(s.players[p].hand, s.pending.need[p], s.res) } : null;
    case 'gold': {
      if (!s.pending.need[p]) return null;
      const k = Math.min(s.pending.need[p], bankRes(s));
      return { type: 'chooseGold', cards: takeFrom(s.bank, k, RES) };
    }
    case 'robber': return s.current === p ? { type: 'moveRobber', hex: pick(R.legalRobberHexes(s, p)) } : null;
    case 'steal': return s.current === p ? { type: 'steal', victim: pick(s.pending.victims) } : null;
    case 'roadBuilding': return s.current === p ? { type: 'skip' } : null;
    case 'window': return s.pending.order[s.pending.idx] === p ? { type: 'windowDone' } : null;
    case 'main':
      { const due = tradesOf(s).find((x) => owesAnswer(x, p)); if (due) return { type: 'respondTrade', accept: false, id: due.id }; }
      if (s.current === p) { const mine = tradesOf(s).find((x) => x.from === p); return mine ? { type: 'cancelTrade', id: mine.id } : hookFirst(s, 'beforeEndFallback', p) || { type: 'endTurn' }; }
      return null;
  }
  return null;
}
