// Card counting from the game log: what a careful player at the table would
// know about each opponent's hand. Reads only public information (the log
// every player sees, card counts, the board). Steals and discards are not
// shown, so those cards are spread by what the player was likely holding.
//
// trackHands(view, me) -> { seat: { resource: count } } for every opponent,
// whole numbers that add up to each player's visible card count.
//
// Memory lives here, per game and seat, and is fed by every call. A missed
// stretch of log (more than the view's 80 lines) falls back to an estimate
// from production, then counting resumes.

import { RES, TERRAIN_RES, pips, COMMODITIES } from '../constants.js';
import { gameKey, recall, makeRoom, num, nums, bySeat } from './gamekey.js';
import { N, t } from '../names.js';
import * as R from '../rules.js';

const RES_NAME = new Map();
for (const r of RES) for (const k of [1, 2]) RES_NAME.set(N(r, k).toLowerCase(), r);
const COM_NAME = new Map(); // knights' commodities (lab: opts.trackCom)
for (const r of COMMODITIES) for (const k of [1, 2]) COM_NAME.set(N(r, k).toLowerCase(), r);
let COM = false; // the call in progress tracks commodities (trackHands opts.com)
// Knights: commodities counted apart from resources, and the module's paid actions and card moves read from the log.
// Misplaced cards per opponent hand 1.4-1.9 -> 0.2-0.4 (base 0.1-0.2); paired vs 3 hard bots +1.5 ±2.7 (1,600
// boards; -0.1 ±4.0 on 800 others). A correctness fix: base and other modules are unchanged. 0 = off (lab: notcom).
export const TRACK_COM = 1;
// Module purchases and payments (settlers, crews, port settlements, baggage upgrades, bids, raid knights, gold trades):
// misplaced cards per hand explorers 0.60 -> 0.06, rivers 0.40 -> 0.17, raids 0.21 -> 0.09, fog 0.32 -> 0.20.
// Paired vs 3 hard bots, 1,600 fresh boards: explorers +1.8 ±2.3, rivers +1.2 ±2.3. 0 = off (lab: notmod).
export const TRACK_MODS = 1;
// The audit's fixes (catanai/research/modport/trackaudit.mjs): events' card gifts ("gives 1 card to") and road
// repairs, rivers' bridges, knights' Trade Monopoly and the commodity share of Wedding / Master Merchant.
// Error per opponent hand: events 0.71 -> 0.56, rivers 0.41 -> 0.35, knights 0.91 -> 0.82; other variants unchanged.
// Paired vs 3 hard bots (800 boards): events +0.3 ±2.8, rivers -0.4 ±1.9, knights +1.1 ±2.3. 0 = off (lab: notfix).
export const TRACK_FIX = 1;
let MODS = false; // the call in progress reads module purchases and gold trades (trackHands opts.mods)
let COMKEYS = false; // lab (tcomk): knights: the estimate carries commodity keys (paper, cloth, coin), split by city production, so it sums to the hand count
let JOINT = false; // lab (tjoint): knights: commodities fitted jointly with the resources (reconcileJoint)
let FIXW = false; // lab (twg): wagons' unlogged grain for extra movement, charged from the hand count
let GIFTW = false; // lab (tgift): a chosen card (a gift or a Master Merchant pick) is weighted by how many of it the hand holds, squared, not in proportion
let GRAINLOG = false; // lab (tgr): wagons' logged grain for extra moves ("moves their Wagon (paid 1 Wheat for extra moves ...)")
let FIX = false; // lab (tfix): the audit's fixes (catanai/research/modport/trackaudit.mjs): events' card gifts and road repairs, bridges, trade monopoly, commodity share of gifts
const FIX_BUY = [
  [new RegExp(`^repairs ${t('{a:road}')}$`), { wood: 1, brick: 1 }], // events
  [new RegExp(`^builds ${t('{a:bridge}')}$`), { brick: 2, wood: 1 }], // rivers
];
const GOLD_NAME = new Set([N('goldCoin', 1), N('goldCoin', 2)].map((x) => x.toLowerCase()));
const isGold = (str) => { const m = /^(\d+) (.+)$/.exec(String(str).trim()); return !!m && GOLD_NAME.has(m[2].toLowerCase()); };
// Module purchases logged without their price (mods/explorers.js, wagons.js, raids.js, caravans.js).
const MOD_BUY = [
  [new RegExp(`^gets ${t('{a:settler}')}$`), { wood: 1, brick: 1, wool: 1, grain: 1 }],
  [new RegExp(`^gets ${t('{a:crew}')}$`), { stone: 1, wool: 1 }],
  [new RegExp(`^builds ${t('{a:harborSettlement}')}$`), { grain: 2, stone: 2 }],
];
const WAGON_UP = [null, null, { wood: 1, wool: 1, stone: 1 }, { wood: 1, wool: 1, stone: 1 }, { wood: 2, wool: 1, stone: 1 }, { wood: 2, wool: 1, stone: 1 }]; // to card N

const COST = {
  settlement: { wood: 1, brick: 1, wool: 1, grain: 1 },
  city: { grain: 2, stone: 3 },
  road: { wood: 1, brick: 1 },
  ship: { wood: 1, wool: 1 },
  devCard: { wool: 1, grain: 1, stone: 1 },
};
const KIND_TEXT = Object.keys(COST).map((k) => [t(`{a:${k}}`), k]).sort((a, b) => b[0].length - a[0].length);
// Knights (opts.com): what recruiting, activating, promoting and walls cost (mods/knights.js COST).
const KN_COST = { recruit: { wool: 1, stone: 1 }, promote: { wool: 1, stone: 1 }, activate: { grain: 1 }, wall: { brick: 2 } };
const WALL_TEXT = t('{a:wall}');

/** "1 Wood, 2 Stone" -> {wood: 1, stone: 2}, or null if it isn't a card list. With commodities on, "1 Paper" counts too (as paper). */
export function parseCards(str) {
  const out = {};
  for (const part of String(str).split(', ')) {
    const m = /^(\d+) (.+)$/.exec(part.trim());
    if (!m) return null;
    const r = RES_NAME.get(m[2].toLowerCase()) || (COM ? COM_NAME.get(m[2].toLowerCase()) : undefined);
    if (!r) return null;
    out[r] = (out[r] || 0) + Number(m[1]);
  }
  return out;
}

// Which action cards have been played (playout.js: what is left among the cards nobody has seen).
const CARD_OF = new Map(['soldier', 'roadBuilding', 'yearOfPlenty', 'monopoly'].map((k) => [N(k), k]));

// Written out, not looped over RES: every view SamBot sees comes through here, in playouts many thousand times a move.
const total = (h) => 0 + (h.wood || 0) + (h.brick || 0) + (h.wool || 0) + (h.grain || 0) + (h.stone || 0);
const five = (h) => ({ wood: h.wood || 0, brick: h.brick || 0, wool: h.wool || 0, grain: h.grain || 0, stone: h.stone || 0 });
const none = () => ({ wood: 0, brick: 0, wool: 0, grain: 0, stone: 0 });
const H0 = (mem, q) => (mem.hands[q] = mem.hands[q] || none());

function mixOf(view, q) {
  const mix = { wood: 0.02, brick: 0.02, wool: 0.02, grain: 0.02, stone: 0.02 };
  for (const k in view.buildings) {
    const b = view.buildings[k];
    if (b.p !== q) continue;
    for (const hid of view.board.vertices[k].hexes) {
      const h = view.board.hexes[hid];
      const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
      if (r && mix[r] !== undefined) mix[r] += (pips(h.number) / 36) * (b.kind === 'city' ? 2 : 1);
    }
  }
  const z = total(mix);
  for (const r of RES) mix[r] /= z;
  return mix;
}

/** n cards chosen from h: a giver parts with what they hold most of (count squared); a taker (Master Merchant) does the same, for lack of better. */
function takeChosen(h, n, fallbackMix, giving) {
  const tot = total(h);
  if (tot <= 1e-9) return takeProportional(h, n, fallbackMix);
  const wt = Object.fromEntries(RES.map((r) => [r, (h[r] || 0) ** 2])), tw = RES.reduce((t, r) => t + wt[r], 0), out = {};
  const k = Math.min(n, tot);
  for (const r of RES) out[r] = Math.min(h[r] || 0, (k * wt[r]) / tw);
  return out;
}
function takeProportional(h, n, fallbackMix) {
  const tot = total(h);
  const out = {};
  if (tot <= 1e-9) { for (const r of RES) out[r] = n * fallbackMix[r]; }
  else { const k = Math.min(1, n / tot); for (const r of RES) out[r] = (h[r] || 0) * k; }
  return out;
}

function add(h, c, sign = 1) {
  for (const r in c) if (RES.includes(r)) h[r] = (h[r] || 0) + sign * c[r];
}
/** Commodities: a count per seat (which kind does not matter here), kept only to know how many of a hand's cards are resources. */
function addCom(mem, q, c, sign = 1, known = true) {
  if (!COM) return;
  if (known) addKind(mem, q, c, sign);
  let n = 0;
  for (const r in c) if (COMMODITIES.includes(r)) n += c[r];
  if (n) { mem.coms = mem.coms || {}; mem.coms[q] = Math.max(0, (mem.coms[q] || 0) + sign * n); }
}

/** Knights: each seat's commodities by kind, as the log tells them (comHands), beside the plain count above. */
function addKind(mem, q, c, sign = 1) {
  if (!COM) return;
  const h = ((mem.kinds = mem.kinds || {})[q] = mem.kinds[q] || { paper: 0, cloth: 0, coin: 0 });
  for (const r in h) if (c[r]) h[r] = Math.max(0, h[r] + sign * c[r]);
}
/** n commodities of unknown kind leave seat q (for seat `to`): in the proportions it holds. */
function dropKinds(mem, q, n, to = null) {
  const h = mem.kinds && mem.kinds[q], t = h ? h.paper + h.cloth + h.coin : 0;
  if (!(t > 0)) return;
  const k = Math.min(1, n / t), c = { paper: h.paper * k, cloth: h.cloth * k, coin: h.coin * k };
  addKind(mem, q, c, -1);
  if (to != null) addKind(mem, to, c);
}
const KIND_OF = new Map([['science', 'paper'], ['trade', 'cloth'], ['politics', 'coin']].map(([t, c]) => [N(t).toLowerCase(), c]));
/**
 * What seat `me` can know of each opponent's paper, cloth and coin (call trackHands first): { seat: { kind: whole cards } }.
 * Rows meet the counted commodities of each hand, columns what the bank's piles say the opponents hold.
 */
export function comHands(view, me) {
  const mem = games.get(keyOf(view, me)), out = {}, opps = view.players.map((_, q) => q).filter((q) => q !== me);
  if (!mem || !view.bank || !view.bankMax) return out;
  const e = {}, col = {};
  for (const c of COMMODITIES) col[c] = Math.max(0, (view.bankMax[c] || 0) - (view.bank[c] || 0) - ((view.hand && view.hand[c]) || 0));
  for (const q of opps) { const h = (mem.kinds && mem.kinds[q]) || {}; e[q] = {}; for (const c of COMMODITIES) e[q][c] = (h[c] || 0) + 0.01; }
  for (let it = 0; it < 20; it++) {
    for (const q of opps) { const t = COMMODITIES.reduce((n, c) => n + e[q][c], 0), want = (mem.coms && mem.coms[q]) || 0; for (const c of COMMODITIES) e[q][c] *= want / t || 0; }
    for (const c of COMMODITIES) { const t = opps.reduce((n, q) => n + e[q][c], 0); for (const q of opps) e[q][c] = t > 1e-9 ? (e[q][c] * col[c]) / t : 0; }
  }
  for (const q of opps) out[q] = {};
  for (const c of COMMODITIES) { // whole cards, the bank's total kept
    let left = Math.round(col[c]);
    for (const q of opps) { out[q][c] = Math.floor(e[q][c] + 1e-6); left -= out[q][c]; }
    for (const q of opps.slice().sort((a, b) => (e[b][c] - out[b][c]) - (e[a][c] - out[a][c]))) if (left > 0) { out[q][c]++; left--; }
  }
  for (const q of opps) { mem.kinds = mem.kinds || {}; mem.kinds[q] = { ...e[q] }; }
  return out;
}

/** A payment proves the player held these cards: move guessed mass onto them, then pay. */
function pay(h, cost) {
  for (const r in cost) {
    if (!RES.includes(r)) continue;
    const short = cost[r] - (h[r] || 0);
    if (short <= 1e-9) continue;
    const spare = RES.filter((x) => x !== r).map((x) => [x, Math.max(0, (h[x] || 0) - (cost[x] || 0))]);
    const pool = spare.reduce((t, [, v]) => t + v, 0);
    if (pool <= 1e-9) continue;
    const take = Math.min(short, pool);
    for (const [x, v] of spare) h[x] -= (take * v) / pool;
    h[r] = (h[r] || 0) + take;
  }
  add(h, cost, -1);
}

/** The player provably holds these cards right now (the engine checked an offer or counter): move guessed mass onto them. */
function held(h, cards) {
  const need = {};
  for (const r in cards) if (RES.includes(r) && cards[r] > 0) need[r] = cards[r];
  pay(h, need);
  add(h, need);
}

/** Cards moving between a hand and the bank (positive: into the bank). */
function bankFlow(mem, cards, sign) {
  for (const r in cards) if (RES.includes(r) || (COM && COMMODITIES.includes(r))) mem.flow[r] = (mem.flow[r] || 0) + sign * cards[r];
}

let games = new Map();
function keyOf(view, me) {
  return `${gameKey(view)}|${me}`;
}

function entryKey(e) {
  return `${e.turn}|${e.p}|${e.text}`;
}

function newEntries(prev, cur) {
  if (!prev) return null;
  for (let k = Math.min(prev.length, cur.length); k > 0; k--) {
    let ok = true;
    for (let i = 0; i < k; i++) if (prev[prev.length - k + i] !== cur[i]) { ok = false; break; }
    if (ok) return k; // the first k lines of cur were seen last time
  }
  return -1;
}

/** The same as apply, and a move taken back (a line with undo: how many lines) puts the hands and the bank back as they were. */
function applyLine(mem, view, me, e) {
  const back = (mem.back = mem.back || []);
  if (e.undo) {
    const gone = back.splice(Math.max(0, back.length - e.undo));
    if (gone.length < e.undo) return; // from before I watched: the hand sizes and the bank correct it
    mem.hands = gone[0].hands;
    if (gone[0].devs) mem.devs = gone[0].devs;
    for (const g of gone) for (const r in g.flow) mem.flow[r] = (mem.flow[r] || 0) - g.flow[r];
    return;
  }
  const pl = view.players[e.p];
  if (pl && pl.isBot) { back.length = 0; return apply(mem, view, me, e); } // bots take nothing back
  const keep = { hands: structuredClone(mem.hands), devs: mem.devs && structuredClone(mem.devs), flow: {} }, was = { ...mem.flow };
  apply(mem, view, me, e);
  for (const r in mem.flow) if (mem.flow[r] !== (was[r] || 0)) keep.flow[r] = mem.flow[r] - (was[r] || 0);
  back.push(keep);
  if (back.length > 40) back.shift();
}

/** Apply one log line to the tracked hands. */
function apply(mem, view, me, e) {
  const q = e.p;
  if (q == null || !view.players[q]) return;
  const name = view.players[q].name;
  if (!e.text.startsWith(name + ' ')) return;
  const rest = e.text.slice(name.length + 1).replace(/\.$/, '');
  const H = (s) => (mem.hands[s] = mem.hands[s] || none());
  const nameToSeat = (nm) => view.players.findIndex((p) => p.name === nm);
  let m;
  if (GRAINLOG && (m = /^moves their .+\(paid (\d+) (.+?) for extra moves/.exec(rest)) && RES_NAME.get(m[2].toLowerCase())) {
    const c = { [RES_NAME.get(m[2].toLowerCase())]: Number(m[1]) };
    pay(H(q), c); bankFlow(mem, c, 1);
  }
  if (FIX) {
    if (FIXW && /^moves their /.test(rest) && q !== me) { mem.wagonMoves = mem.wagonMoves || {}; mem.wagonMoves[q] = (mem.wagonMoves[q] || 0) + 1; }
    for (const [re, cost] of FIX_BUY) if (re.test(rest)) { pay(H(q), cost); bankFlow(mem, cost, 1); return; }
    if ((m = /^(gives|takes) (\d+) cards? (to|from) (.+)$/.exec(rest))) { // a card or cards of the giver's choice (events' gifts, knights' Wedding and Master Merchant)
      const o = nameToSeat(m[4]);
      if (o < 0 || o === q) return;
      const [from, to] = m[1] === 'gives' ? [q, o] : [o, q], k = Number(m[2]);
      if (from === me || to === me) { for (let i = 0; i < k; i++) mem.mySteals.push({ thief: to, victim: from }); return; }
      const cs = COM && mem.coms ? mem.coms[from] || 0 : 0, rs = total(H(from)), kc = cs > 0 ? Math.min(cs, (k * cs) / (cs + rs)) : 0;
      if (kc > 0) { mem.coms[from] = cs - kc; mem.coms[to] = (mem.coms[to] || 0) + kc; }
      const card = GIFTW ? takeChosen(H(from), k - kc, mixOf(view, from), m[1] === 'gives') : takeProportional(H(from), k - kc, mixOf(view, from));
      add(H(from), card, -1); add(H(to), card);
      return;
    }
    if (COM && (m = /^collects (\d+) (.+)$/.exec(rest)) && COM_NAME.get(m[2].toLowerCase())) { // trade monopoly: at most 1 commodity from each
      const n = Number(m[1]), ws = view.players.map((_, o) => (o === q ? 0 : Math.min(1, (mem.coms && mem.coms[o]) || 0))), tw = ws.reduce((a, b) => a + b, 0);
      mem.coms = mem.coms || {};
      if (tw > 0) ws.forEach((w, o) => { if (w) mem.coms[o] = Math.max(0, (mem.coms[o] || 0) - (n * w) / tw); });
      if (q !== me) mem.coms[q] = (mem.coms[q] || 0) + n;
      return;
    }
  }
  if (MODS) {
    for (const [re, cost] of MOD_BUY) if (re.test(rest)) { pay(H(q), cost); bankFlow(mem, cost, 1); return; }
    if ((m = /^upgrades their .+ to card (\d)/.exec(rest)) && WAGON_UP[Number(m[1])]) { const c = WAGON_UP[Number(m[1])]; pay(H(q), c); bankFlow(mem, c, 1); return; }
    if ((m = /^bids (.+)$/.exec(rest))) { const c = parseCards(m[1]); if (c) { pay(H(q), c); bankFlow(mem, c, 1); } return; }
    if ((m = /^moves a .+ \((\d+ .+)\)$/.exec(rest))) { const c = parseCards(m[1]); if (c) { pay(H(q), c); bankFlow(mem, c, 1); } return; }
    if ((m = /^(?:trades|pays) (.+) for (.+)$/.exec(rest)) && isGold(m[1]) && !/ with | to /.test(m[1])) { const c = parseCards(m[2]); if (c) { add(H(q), c); bankFlow(mem, c, -1); } return; }
    if ((m = /^spends (.+) for ([^,]+)$/.exec(rest)) && isGold(m[1])) { const c = parseCards(/^\d/.test(m[2]) ? m[2] : `1 ${m[2]}`); if (c) { add(H(q), c); bankFlow(mem, c, -1); } return; } // wagons: a card bought with gold
    if ((m = /^trades (.+) to the .+ for (.+)$/.exec(rest)) && isGold(m[2])) { const c = parseCards(m[1]); if (c) { pay(H(q), c); bankFlow(mem, c, 1); } return; }
    if ((m = /^gets (.+?) for .+$/.exec(rest))) { const c = parseCards(m[1]); if (c) { add(H(q), c); bankFlow(mem, c, -1); return; } }
  }
  if ((m = /^gets (.+)$/.exec(rest)) || (m = /^takes (.+?)(?: \(.+\))?$/.exec(rest)) || (m = /^places .+ and collects (.+)$/.exec(rest))) {
    const c = parseCards(m[1]);
    if (c) { add(H(q), c); bankFlow(mem, c, -1); addCom(mem, q, c); }
    return;
  }
  if (COM) { // knights: paid actions and progress cards that move cards between players
    const kc = /^recruits /.test(rest) ? KN_COST.recruit : /^activates a /.test(rest) ? KN_COST.activate : /^promotes a /.test(rest) ? KN_COST.promote : rest === `builds ${WALL_TEXT}` ? KN_COST.wall : null;
    if (kc) { pay(H(q), kc); bankFlow(mem, kc, 1); return; }
    if ((m = /^(gives|takes) (\d+) cards (to|from) (.+)$/.exec(rest))) {
      const o = nameToSeat(m[4]);
      if (o < 0 || o === q) return;
      const [from, to] = m[1] === 'gives' ? [q, o] : [o, q];
      if (from === me || to === me) { for (let i = 0; i < Number(m[2]); i++) mem.mySteals.push({ thief: to, victim: from }); return; }
      const card = takeProportional(H(from), Number(m[2]), mixOf(view, from));
      add(H(from), card, -1); add(H(to), card);
      return;
    }
    if ((m = /^improves (.+) to level (\d+)$/.exec(rest))) { const k = KIND_OF.get(m[1].toLowerCase()); addCom(mem, q, { paper: Number(m[2]) }, -1, false); if (k) addKind(mem, q, { [k]: Number(m[2]) }, -1); return; } // level N costs N commodities
    if (rest === 'plays Irrigation' || rest === 'plays Mining') { // 2 grain / ore per fields / mountains hex next to their buildings
      const terr = rest === 'plays Irrigation' ? 'fields' : 'mountains', r = terr === 'fields' ? 'grain' : 'stone', hx = new Set();
      for (const k in view.buildings) if (view.buildings[k].p === q) for (const h of view.board.vertices[k].hexes) if (view.board.hexes[h] && view.board.hexes[h].terrain === terr) hx.add(h);
      const c = { [r]: 2 * hx.size };
      if (q !== me) add(H(q), c);
      bankFlow(mem, c, -1);
      return;
    }
    if (rest === 'plays Medicine') { pay(H(q), { grain: 1, stone: 2 }); bankFlow(mem, { grain: 1, stone: 2 }, 1); return; }
    if ((m = /^collects (\d+) (.+)$/.exec(rest)) && RES_NAME.get(m[2].toLowerCase())) { // resource monopoly: at most 2 from each
      const r = RES_NAME.get(m[2].toLowerCase()), tot = Number(m[1]);
      const can = view.players.map((_, o) => (o === q || o === me ? 0 : Math.min(2, Math.max(0, H(o)[r] || 0))));
      const z = can.reduce((x, y) => x + y, 0);
      if (z > 1e-9) view.players.forEach((_, o) => { if (can[o] > 0) H(o)[r] -= (can[o] * Math.min(tot, z)) / z; });
      H(q)[r] = (H(q)[r] || 0) + tot;
      return;
    }
    if ((m = /^trades (.+) to (.+) for (.+)$/.exec(rest)) && nameToSeat(m[2]) >= 0) {
      const give = parseCards(m[1]), get = parseCards(m[3]), o = nameToSeat(m[2]);
      if (give && get) { pay(H(q), give); add(H(q), get); add(H(o), give); pay(H(o), get); addCom(mem, q, give, -1); addCom(mem, q, get); addCom(mem, o, give); addCom(mem, o, get, -1); }
      return;
    }
  }
  if ((m = /^builds (.+?)( \(free\))?$/.exec(rest))) {
    if (m[2] || mem.gap) return; // in a gap, the board diff pays for builds
    const kind = KIND_TEXT.find(([txt]) => txt === m[1]);
    if (kind) { pay(H(q), COST[kind[1]]); bankFlow(mem, COST[kind[1]], 1); }
    return;
  }
  if (/^buys /.test(rest)) { if (!mem.gap) { pay(H(q), COST.devCard); bankFlow(mem, COST.devCard, 1); } devs(mem, q).held++; return; }
  if (/^plays /.test(rest)) { const d = devs(mem, q), k = CARD_OF.get(rest.slice(6)); if (k) { mem.played = mem.played || {}; mem.played[k] = (mem.played[k] || 0) + 1; } d.held = Math.max(0, d.held - 1); d.playedTurn = e.turn; d.idle = 0; return; }
  if (/^rolls /.test(rest)) { closeTurn(mem, e.turn); mem.turnOwner = { turn: e.turn, p: q }; return; }
  if ((m = /^trades (.+) with (.+) for (.+)$/.exec(rest))) {
    const give = parseCards(m[1]);
    const get = parseCards(m[3]);
    const o = nameToSeat(m[2]);
    if (give && get && o >= 0) {
      pay(H(q), give); add(H(q), get); add(H(o), give); pay(H(o), get);
      addCom(mem, q, give, -1); addCom(mem, q, get); addCom(mem, o, give); addCom(mem, o, get, -1);
      // Completed trades only (offers cost nothing, so they can't be used to fake a profile).
      const a = sig(mem, q), b = sig(mem, o);
      a.trades++; b.trades++;
      a.tradeNet += total(get) - total(give);
      b.tradeNet += total(give) - total(get);
    }
    return;
  }
  if ((m = /^trades (.+) to the .+ for (.+)$/.exec(rest))) {
    const give = parseCards(m[1]);
    const get = parseCards(m[2]);
    if (give && get) {
      pay(H(q), give); add(H(q), get); bankFlow(mem, give, 1); bankFlow(mem, get, -1);
      addCom(mem, q, give, -1); addCom(mem, q, get);
      // Paying more than their best rate (e.g. 4:1 while owning a 2:1 harbor) is a tell.
      const rates = R.bankRates(view, q);
      const got = total(get);
      const paid = total(give);
      const best = Object.keys(give).reduce((t, r) => t + (rates[r] || 4) * (give[r] / paid) * got, 0);
      const sg = sig(mem, q);
      sg.bankTrades++;
      sg.bankWaste += Math.max(0, paid - best);
    }
    return;
  }
  if ((m = /^steals a card from (.+)$/.exec(rest))) {
    const o = nameToSeat(m[1]);
    if (o < 0) return;
    const vs = sig(mem, o);
    vs.robbedBy[q] = (vs.robbedBy[q] || 0) + 1;
    if (q === me || o === me) { mem.mySteals.push({ thief: q, victim: o }); return; } // my hand shows the card
    // Commodities (opts.com): the card is one with the chance they make up of the victim's hand.
    const cn = COM && mem.coms ? Math.min(1, (mem.coms[o] || 0) / Math.max(1, view.players[o].handCount || 1)) : 0;
    const card = takeProportional(H(o), 1 - cn, mixOf(view, o));
    add(H(o), card, -1);
    add(H(q), card);
    if (cn > 0) dropKinds(mem, o, cn, q);
    if (cn > 0) { mem.coms[o] = Math.max(0, mem.coms[o] - cn); mem.coms[q] = (mem.coms[q] || 0) + cn; }
    return;
  }
  if ((m = /^discards (\d+)$/.exec(rest))) {
    mem.discards.push({ q, n: Number(m[1]) }); // which cards: read from the bank afterwards
    sig(mem, q).discarded += Number(m[1]);
    return;
  }
  if ((m = /^collects (\d+) (.+)$/.exec(rest))) {
    const r = RES_NAME.get(m[2].toLowerCase());
    if (!r) return;
    view.players.forEach((_, o) => { if (o !== q) H(o)[r] = 0; });
    H(q)[r] = (H(q)[r] || 0) + Number(m[1]);
  }
}

/**
 * apply for a playout's game (playout.js): the base game's lines only, each parsed once for all seats that read it.
 * Its effect is that of apply; the tells of skill are not gathered.
 */
function applySim(mem, view, me, e) {
  const a = e.op || (e.op = parseSim(view, e)), q = e.p;
  if (a.k === '') return;
  const H = (s) => H0(mem, s);
  switch (a.k) {
    case 'gets': add(H(q), a.c); bankFlow(mem, a.c, -1); return;
    case 'pays': pay(H(q), a.c); bankFlow(mem, a.c, 1); if (a.dev) devs(mem, q).held++; return;
    case 'plays': { const d = devs(mem, q); d.held = Math.max(0, d.held - 1); d.playedTurn = e.turn; d.idle = 0; return; }
    case 'rolls': closeTurn(mem, e.turn); mem.turnOwner = { turn: e.turn, p: q }; return;
    case 'trade': pay(H(q), a.give); add(H(q), a.get); add(H(a.o), a.give); pay(H(a.o), a.get); return;
    case 'bank': pay(H(q), a.give); add(H(q), a.get); bankFlow(mem, a.give, 1); bankFlow(mem, a.get, -1); return;
    case 'steals': {
      if (q === me || a.o === me) { mem.mySteals.push({ thief: q, victim: a.o }); return; }
      const card = takeProportional(H(a.o), 1, mixOf(view, a.o));
      add(H(a.o), card, -1); add(H(q), card);
      return;
    }
    case 'discards': mem.discards.push({ q, n: a.n }); return;
    case 'collects': view.players.forEach((_, o) => { if (o !== q) H(o)[a.r] = 0; }); H(q)[a.r] = (H(q)[a.r] || 0) + a.n;
  }
}
const NOTHING = { k: '' };
function parseSim(view, e) {
  if (e.p == null) return NOTHING;
  const name = view.players[e.p].name, rest = e.text.slice(name.length + 1).replace(/\.$/, ''), sp = rest.indexOf(' ');
  const seat = (nm) => view.players.findIndex((p) => p.name === nm);
  let m, c;
  switch (sp < 0 ? rest : rest.slice(0, sp)) {
    case 'gets': case 'takes': c = parseCards(rest.slice(sp + 1)); return c ? { k: 'gets', c } : NOTHING;
    case 'builds': m = KIND_TEXT.find(([txt]) => txt === rest.slice(7)); return m ? { k: 'pays', c: COST[m[1]] } : NOTHING; // a free road ends in (free)
    case 'buys': return { k: 'pays', c: COST.devCard, dev: true };
    case 'plays': return { k: 'plays' };
    case 'rolls': return { k: 'rolls' };
    case 'steals': return { k: 'steals', o: seat(rest.slice('steals a card from '.length)) };
    case 'discards': return { k: 'discards', n: Number(rest.slice(9)) };
    case 'collects': m = /^collects (\d+) (.+)$/.exec(rest); return { k: 'collects', n: Number(m[1]), r: RES_NAME.get(m[2].toLowerCase()) };
    case 'trades':
      if ((m = /^trades (.+) with (.+) for (.+)$/.exec(rest))) return { k: 'trade', give: parseCards(m[1]), get: parseCards(m[3]), o: seat(m[2]) };
      m = /^trades (.+) to the .+ for (.+)$/.exec(rest); return { k: 'bank', give: parseCards(m[1]), get: parseCards(m[2]) };
    default: return NOTHING;
  }
}

/** Per-player tells of skill, gathered from the log (see opponents.js). */
function sig(mem, q) {
  mem.signals = mem.signals || {};
  return (mem.signals[q] = mem.signals[q] || { bankTrades: 0, bankWaste: 0, discarded: 0, trades: 0, tradeNet: 0, robbedBy: {} });
}
export function logSignals(view, me) {
  const mem = games.get(keyOf(view, me));
  return (mem && mem.signals) || {};
}

const MAX_IDLE = 6;
function devs(mem, q) {
  mem.devs = mem.devs || {};
  return (mem.devs[q] = mem.devs[q] || { held: 0, idle: 0, playedTurn: -1 });
}
/** A turn ended: its owner kept action cards without playing one. */
function closeTurn(mem, nextTurn) {
  const o = mem.turnOwner;
  if (!o || o.turn === nextTurn) return;
  const d = devs(mem, o.p);
  if (d.held > 0 && d.playedTurn !== o.turn) d.idle = Math.min(MAX_IDLE, d.idle + 1);
}

/** Steals I was part of: the change in my own hand names the card. */
function settleMySteals(mem, view, me, mine) {
  const steals = mem.mySteals || [];
  if (!steals.length) return;
  const diff = Object.fromEntries(RES.map((r) => [r, mine[r] - (mem.hands[me][r] || 0)]));
  for (const st of steals) {
    const other = st.thief === me ? st.victim : st.thief;
    const sign = st.thief === me ? 1 : -1; // +1: I gained the card, -1: I lost it
    const known = steals.length === 1 ? RES.filter((r) => Math.sign(diff[r]) === sign) : [];
    const H = (mem.hands[other] = mem.hands[other] || none());
    if (known.length === 1) {
      H[known[0]] = (H[known[0]] || 0) - sign;
    } else {
      // Can't tell: spread it by what the victim likely held.
      const from = st.thief === me ? H : mine;
      const card = takeProportional(from, 1, mixOf(view, st.thief === me ? other : me));
      add(H, card, -sign);
    }
  }
}

/**
 * Discards are logged as a count only, but the bank shows what came in: the
 * bank's change minus every logged flow is exactly the discarded cards.
 */
function settleDiscards(mem, view, me, mine) {
  const ds = mem.discards;
  if (!ds.length) return;
  const H = (q) => (mem.hands[q] = mem.hands[q] || none());
  let residual = null;
  if (mem.prevBank && view.bank) {
    residual = {};
    for (const r of RES) residual[r] = (view.bank[r] || 0) - (mem.prevBank[r] || 0) - (mem.flow[r] || 0);
    // My own discard: my hand shows it.
    const mineOut = ds.filter((d) => d.q === me).reduce((t, d) => t + d.n, 0);
    if (mineOut) {
      const gone = {};
      for (const r of RES) gone[r] = Math.max(0, (mem.hands[me][r] || 0) - mine[r]);
      const z = total(gone);
      for (const r of RES) residual[r] -= z > 0 ? (gone[r] * mineOut) / z : 0;
    }
    if (RES.some((r) => residual[r] < -0.5)) residual = null; // inconsistent: fall back
  }
  const opp = ds.filter((d) => d.q !== me);
  const oppN = opp.reduce((t, d) => t + d.n, 0);
  // Commodities (opts.com): a discard may hold some; the bank's resource change says how many were resources.
  const resN = COM && residual && total(residual) < oppN + 0.5 ? total(residual) : oppN;
  for (const d0 of opp) {
    const d = resN === oppN ? d0 : { q: d0.q, n: (d0.n * resN) / Math.max(1e-9, oppN) };
    if (d !== d0) { addCom(mem, d.q, { paper: d0.n - d.n }, -1, false); dropKinds(mem, d.q, d0.n - d.n); }
    let lost;
    if (residual && Math.abs(total(residual) - resN) < 0.5) {
      // Split what the bank received among the discarders by what each held.
      lost = {};
      for (const r of RES) {
        const held = opp.reduce((t, o) => t + Math.max(0, H(o.q)[r] || 0), 0);
        lost[r] = held > 0 ? (residual[r] * Math.max(0, H(d.q)[r] || 0)) / held : (residual[r] * d.n) / oppN;
      }
      const z = total(lost);
      if (z > 0) for (const r of RES) lost[r] *= d.n / z;
    } else {
      lost = takeProportional(H(d.q), d.n, mixOf(view, d.q));
    }
    add(H(d.q), lost, -1);
  }
}

/** The public state the gap recovery diffs against. */
function snapState(view) {
  const b = {};
  for (const k in view.buildings) b[k] = view.buildings[k].kind;
  return { b, roads: new Set(Object.keys(view.roads || {})), dev: view.players.map((pl) => (pl.devCount || 0) + (pl.soldiers || 0)) };
}

/** What each seat produces on roll n with the robber where it is now. */
function production(view, n) {
  const out = {};
  for (const k in view.buildings) {
    const b = view.buildings[k];
    for (const hid of view.board.vertices[k].hexes) {
      const h = view.board.hexes[hid];
      if (!h || h.number !== n || hid === view.robber) continue;
      const r = TERRAIN_RES[h.terrain];
      if (!RES.includes(r)) continue;
      out[b.p] = out[b.p] || {};
      out[b.p][r] = (out[b.p][r] || 0) + (b.kind === 'city' ? 2 : 1);
    }
  }
  return out;
}

/**
 * More happened than the log window shows (someone flooded it). Recover what
 * the public state still proves: purchases from what appeared on the board,
 * and a missed dice roll from how the bank changed.
 */
function recoverGap(mem, view, me) {
  const prev = mem.snap;
  if (!prev) return;
  const H = (q) => (mem.hands[q] = mem.hands[q] || none());
  const charge = (q, cost) => { if (q !== me) pay(H(q), cost); bankFlow(mem, cost, 1); };
  for (const k in view.buildings) {
    const b = view.buildings[k], was = prev.b[k];
    if (!was) { charge(b.p, COST.settlement); if (b.kind === 'city') charge(b.p, COST.city); }
    else if (was === 'settlement' && b.kind === 'city') charge(b.p, COST.city);
  }
  for (const e in view.roads || {}) if (!prev.roads.has(e)) charge(view.roads[e], COST.road);
  view.players.forEach((pl, q) => {
    const d = (pl.devCount || 0) + (pl.soldiers || 0) - (prev.dev[q] || 0);
    for (let i = 0; i < d; i++) charge(q, COST.devCard);
  });
  if (!mem.prevBank || !view.bank) return;
  // What the bank paid out that no visible line explains: try each dice roll.
  const missing = {};
  for (const r of RES) missing[r] = (mem.prevBank[r] || 0) + (mem.flow[r] || 0) - (view.bank[r] || 0);
  if (total(missing) < 0.5) return;
  const fits = [];
  for (let n = 2; n <= 12; n++) {
    if (n === 7) continue;
    const pr = production(view, n);
    const tot = {};
    for (const q in pr) for (const r in pr[q]) tot[r] = (tot[r] || 0) + pr[q][r];
    if (RES.every((r) => Math.abs((tot[r] || 0) - missing[r]) < 0.5)) fits.push(pr);
  }
  if (fits.length !== 1) return;
  for (const q in fits[0]) { if (Number(q) !== me) add(H(Number(q)), fits[0][q]); bankFlow(mem, fits[0][q], -1); }
}

const FIT = new Float64Array(64 * 5);
/**
 * Fit the tracked hands to what is public: each player's card count (rows)
 * and, from the bank, how many of each resource the opponents hold in all
 * (columns). Iterative proportional fitting keeps the counted detail.
 */
function reconcile(mem, view, me) {
  if (JOINT && COM && view.bank && view.bankMax && COMMODITIES.some((c) => view.bankMax[c] > 0) && reconcileJoint(mem, view, me)) return;
  const opps = view.players.map((_, q) => q).filter((q) => q !== me);
  // How many of each opponent's cards are resources: all of them, or (opts.com) their count less their commodities,
  // the commodities fitted to what the bank's commodity piles say the opponents hold.
  const cnt = {};
  for (const q of opps) cnt[q] = view.players[q].handCount || 0;
  if (COM && view.bank && view.bankMax && COMMODITIES.some((c) => view.bankMax[c] > 0)) {
    let col = 0, have = 0;
    for (const c of COMMODITIES) col += Math.max(0, (view.bankMax[c] || 0) - (view.bank[c] || 0) - ((view.hand && view.hand[c]) || 0));
    mem.coms = mem.coms || {};
    for (const q of opps) have += Math.min(cnt[q], mem.coms[q] || 0);
    for (const q of opps) {
      const c = have > 1e-9 ? (Math.min(cnt[q], mem.coms[q] || 0) * col) / have : 0;
      mem.coms[q] = Math.min(cnt[q], c);
      cnt[q] = Math.max(0, cnt[q] - Math.round(mem.coms[q]));
    }
  }
  mem.cnt = cnt;
  let cards = 0, rows = true; // what the opponents hold in all; rows: whole cards that meet each count
  for (const q of opps) {
    const h = H0(mem, q);
    for (const r of RES) h[r] = Math.max(0, h[r] || 0);
    // A hand with cards we have no trace of: spread them by production.
    const want = cnt[q];
    if (total(h) < 1e-6 && want > 0) { const mix = mixOf(view, q); for (const r of RES) h[r] = want * mix[r]; }
    cards += want;
  }
  const held = (r) => { let t = 0; for (let i = 0; i < opps.length; i++) t += mem.hands[opps[i]][r]; return t; };
  const mine = mem.hands[me] || {};
  const max = view.bankMax || {};
  const col = view.bank ? none() : null;
  if (col) {
    // The bank says someone holds a resource we credited to nobody: open it up a little.
    for (const r of RES) {
      col[r] = Math.max(0, (max[r] ?? 19) - (view.bank[r] || 0) - (mine[r] || 0));
      if (col[r] > 0 && held(r) < 1e-6) {
        for (const q of opps) mem.hands[q][r] += 0.05 * mixOf(view, q)[r] + 1e-3;
      }
    }
  }
  const off = col ? Math.abs(total(col) - cards) : 0;
  if (off > 0.5) mem.colBad = (mem.colBad || 0) + 1;
  const useCol = col && off < 0.5;
  // Whole cards that already meet every count: the fit below would leave them as they are (every factor is 1).
  if (useCol) for (const q of opps) { const h = mem.hands[q]; if (total(h) !== cnt[q] || !Number.isInteger(h.wood) || !Number.isInteger(h.brick) || !Number.isInteger(h.wool) || !Number.isInteger(h.grain) || !Number.isInteger(h.stone)) { rows = false; break; } }
  mem.exact = !!useCol && rows && RES.every((r) => held(r) === col[r]);
  if (mem.exact) { mem.col = col; return; }
  const m = opps.length; // the fit, on one row of numbers: five for each opponent
  for (let i = 0; i < m; i++) { const h = mem.hands[opps[i]]; for (let j = 0; j < 5; j++) FIT[i * 5 + j] = h[RES[j]]; }
  for (let it = 0; it < 40; it++) {
    for (let i = 0, a = 0; i < m; i++, a += 5) {
      const have = FIT[a] + FIT[a + 1] + FIT[a + 2] + FIT[a + 3] + FIT[a + 4];
      if (have > 1e-9) { const f = cnt[opps[i]] / have; for (let j = 0; j < 5; j++) FIT[a + j] *= f; }
    }
    if (!useCol) break;
    for (let j = 0; j < 5; j++) {
      let have = 0;
      for (let i = 0; i < m; i++) have += FIT[i * 5 + j];
      if (have > 1e-9) { const f = col[RES[j]] / have; for (let i = 0; i < m; i++) FIT[i * 5 + j] *= f; }
    }
    if (it > 3) { // every row meets its count
      let ok = true;
      for (let i = 0, a = 0; ok && i < m; i++, a += 5) ok = Math.abs(FIT[a] + FIT[a + 1] + FIT[a + 2] + FIT[a + 3] + FIT[a + 4] - cnt[opps[i]]) < 1e-6;
      if (ok) break;
    }
  }
  for (let i = 0; i < m; i++) { const h = mem.hands[opps[i]]; for (let j = 0; j < 5; j++) h[RES[j]] = FIT[i * 5 + j]; }
  mem.col = useCol ? col : null;
}

/**
 * Knights (lab: tjoint): one fit over each opponent's 5 resources and their commodity total together, rows to
 * the hand counts and columns to what the bank says the opponents hold of each resource and of commodities. The
 * plain fit settles commodities first and the resources after, so a resource column could not move a commodity
 * guess. False (and the plain fit runs) when the columns and rows disagree.
 */
function reconcileJoint(mem, view, me) {
  const opps = view.players.map((_, q) => q).filter((q) => q !== me);
  const mine = mem.hands[me] || {}, max = view.bankMax, K = [...RES, 'com'];
  const col = Object.fromEntries(RES.map((r) => [r, Math.max(0, (max[r] ?? 19) - (view.bank[r] || 0) - (mine[r] || 0))]));
  col.com = 0;
  for (const c of COMMODITIES) col.com += Math.max(0, (max[c] || 0) - (view.bank[c] || 0) - ((view.hand && view.hand[c]) || 0));
  const rows = {};
  for (const q of opps) rows[q] = view.players[q].handCount || 0;
  const sumRows = opps.reduce((t, q) => t + rows[q], 0), sumCols = K.reduce((t, k) => t + col[k], 0);
  if (Math.abs(sumRows - sumCols) > 0.5) return false;
  mem.coms = mem.coms || {};
  const e = {};
  for (const q of opps) {
    const h = (mem.hands[q] = mem.hands[q] || none());
    e[q] = Object.fromEntries(RES.map((r) => [r, Math.max(0, h[r] || 0)]));
    e[q].com = Math.max(0, mem.coms[q] || 0);
    const tot = K.reduce((t, k) => t + e[q][k], 0);
    if (tot < 1e-6 && rows[q] > 0) { const mix = mixOf(view, q); for (const r of RES) e[q][r] = rows[q] * mix[r] * 0.8; e[q].com = rows[q] * 0.2; }
  }
  for (const k of K) if (col[k] > 0 && opps.reduce((t, q) => t + e[q][k], 0) < 1e-6) for (const q of opps) e[q][k] += 0.05 * (k === 'com' ? 0.2 : mixOf(view, q)[k]) + 1e-3;
  for (let it = 0; it < 60; it++) {
    for (const q of opps) { const have = K.reduce((t, k) => t + e[q][k], 0); if (have > 1e-9) for (const k of K) e[q][k] *= rows[q] / have; }
    for (const k of K) { const have = opps.reduce((t, q) => t + e[q][k], 0); if (have > 1e-9) for (const q of opps) e[q][k] *= col[k] / have; }
    if (it > 3 && opps.every((q) => Math.abs(K.reduce((t, k) => t + e[q][k], 0) - rows[q]) < 1e-6)) break;
  }
  const cnt = {};
  for (const q of opps) {
    mem.coms[q] = Math.min(rows[q], e[q].com);
    cnt[q] = Math.max(0, rows[q] - Math.round(mem.coms[q]));
    const h = mem.hands[q], t = total(e[q]);
    for (const r of RES) h[r] = t > 1e-9 ? (e[q][r] * cnt[q]) / t : 0;
  }
  mem.cnt = cnt;
  const rc = Object.fromEntries(RES.map((r) => [r, col[r]]));
  mem.col = Math.abs(total(rc) - opps.reduce((t, q) => t + cnt[q], 0)) < 0.5 ? rc : null; // whole numbers that meet the columns, when the rounded split allows
  return true;
}

const COM_TERRAIN = { forest: 'paper', pasture: 'cloth', mountains: 'coin' };
/** Whole commodities per opponent by type: their fitted total (mem.coms) split by what their cities' hexes make. */
function comKeys(view, me, out) {
  const mem = games.get(keyOf(view, me));
  if (!mem || !mem.coms) return;
  for (const q in out) {
    const n = Math.round(mem.coms[q] || 0);
    if (n <= 0) continue;
    const mix = { paper: 0.01, cloth: 0.01, coin: 0.01 };
    for (const k in view.buildings) {
      const b = view.buildings[k];
      if (b.p !== Number(q) || b.kind !== 'city') continue;
      for (const hid of view.board.vertices[k].hexes) { const h = view.board.hexes[hid], c = h && h.number ? COM_TERRAIN[h.terrain] : null; if (c) mix[c] += pips(h.number); }
    }
    const t = mix.paper + mix.cloth + mix.coin, ks = ['paper', 'cloth', 'coin'];
    const fl = ks.map((c) => Math.floor((n * mix[c]) / t));
    let left = n - fl.reduce((a, b) => a + b, 0);
    const order = ks.map((c, i) => [(n * mix[c]) / t - fl[i], i]).sort((a, b) => b[0] - a[0]);
    for (let j = 0; j < order.length && left > 0; j++, left--) fl[order[j][1]]++;
    ks.forEach((c, i) => { if (fl[i]) out[q][c] = fl[i]; });
  }
}

/** h in n whole cards: rounded down, the cards left over where the most was cut off (the first of equals). */
function whole(h, n) {
  const out = none(), cut = none();
  let left = n;
  for (const r of RES) { const x = h[r] || 0; out[r] = Math.floor(x); cut[r] = x - out[r]; left -= out[r]; }
  for (let k = 0; k < RES.length && left > 0; k++, left--) {
    let best = null;
    for (const r of RES) if (cut[r] >= 0 && (best === null || cut[r] > cut[best])) best = r;
    out[best]++; cut[best] = -1;
  }
  for (; left < 0; left++) { // the fit stopped a little early and left a card too many: the one it was least sure of goes
    let least = null;
    for (const r of RES) if (out[r] > 0 && (least === null || cut[r] < cut[least])) least = r;
    if (least === null) break;
    out[least]--; cut[least]++;
  }
  for (const r of RES) out[r] = Math.max(0, out[r]);
  return out;
}

/** Whole cards per opponent: rows match card counts; columns match the bank where possible. */
function wholeAll(mem, view, me) {
  const out = {};
  const opps = view.players.map((_, q) => q).filter((q) => q !== me);
  if (mem.exact) { for (const q of opps) { const h = mem.hands[q]; out[q] = { wood: h.wood, brick: h.brick, wool: h.wool, grain: h.grain, stone: h.stone }; } return out; }
  for (const q of opps) out[q] = whole(mem.hands[q], mem.cnt ? mem.cnt[q] : view.players[q].handCount || 0);
  const col = mem.col;
  if (!col) return out;
  for (let guard = 0; guard < 60; guard++) {
    let over = null, under = null, hi = 0.5, lo = -0.5;
    for (const r of RES) {
      let d = 0;
      for (const q of opps) d += out[q][r];
      d -= col[r];
      if (d > hi) { hi = d; over = r; }
      if (d < lo) { lo = d; under = r; }
    }
    if (!over || !under) break;
    // Move one card in the hand where the fit wants it most.
    let best = null, bs = -Infinity;
    for (const q of opps) {
      if (out[q][over] <= 0) continue;
      const sc = (mem.hands[q][under] - out[q][under]) + (out[q][over] - mem.hands[q][over]);
      if (sc > bs) { bs = sc; best = q; }
    }
    if (best == null) break;
    out[best][over]--; out[best][under]++;
  }
  return out;
}

export function trackHands(view, me, opts = {}) {
  COM = !!opts.com && !!(view.config && view.config.modules && view.config.modules.knights); // knights only
  MODS = !!opts.mods;
  FIX = !!opts.fix;
  GIFTW = !!opts.gift;
  GRAINLOG = !!opts.grainLog;
  FIXW = !!opts.fixWagon;
  JOINT = !!opts.joint;
  COMKEYS = !!opts.comKeys;
  try { const out = trackRun(view, me); if (COM && COMKEYS) comKeys(view, me, out); return out; } finally { COM = false; MODS = false; FIX = false; FIXW = false; JOINT = false; COMKEYS = false; GIFTW = false; GRAINLOG = false; }
}
function trackRun(view, me) {
  const key = keyOf(view, me);
  let mem = recall(games, key);
  const sim = !!mem && mem.seen !== undefined; // a playout's game (playout.js): view.lines are all its lines, counted, not matched
  const lines = sim ? view.lines : view.log || [], cur = sim ? null : lines.map(entryKey);
  const fresh = !mem;
  if (!mem) {
    makeRoom(games, 400);
    mem = { hands: {}, prev: null, mySteals: [], discards: [], flow: {}, prevBank: null };
    games.set(key, mem);
  }
  const start = sim ? Math.max(mem.seen, lines.length - 80) : fresh ? (view.turn <= 1 || (view.phase === 'setup') ? 0 : -1) : newEntries(mem.prev, cur);
  const mine = five(view.hand || {});
  if (start === -1 && fresh) {
    mem.hands = { [me]: mine }; // joined mid-game: estimate from production, count from here
    reconcile(mem, view, me);
  } else {
    // start === -1 later means more lines arrived than the log window holds (e.g. someone
    // flooding offers): keep what was counted, read every line still visible, and let the
    // hand sizes and the bank correct the rest.
    const from = start === -1 ? 0 : start;
    mem.gap = start === -1;
    if (!mem.hands[me]) mem.hands[me] = fresh ? none() : { ...mine };
    mem.mySteals = [];
    mem.wagonMoves = null;
    mem.discards = [];
    mem.flow = {};
    for (let i = from; i < lines.length; i++) if (sim) applySim(mem, view, me, lines[i]); else applyLine(mem, view, me, lines[i]);
    if (mem.gap) recoverGap(mem, view, me);
    if (FIX && mem.wagonMoves) for (const q in mem.wagonMoves) { // wagons: extra movement costs 1 grain and is not logged; charge what the hand count says went missing
      const pl = view.players[q], ex = pl ? total(H0(mem, q)) - (pl.handCount || 0) : 0, k = Math.min(mem.wagonMoves[q], Math.round(ex));
      if (k >= 1) { pay(H0(mem, q), { grain: k }); bankFlow(mem, { grain: k }, 1); }
    }
    mem.gap = false;
    settleDiscards(mem, view, me, mine);
    settleMySteals(mem, view, me, mine);
  }
  mem.hands[me] = mine;
  mem.prevBank = view.bank ? { ...view.bank } : null;
  if (sim) mem.seen = lines.length; else { mem.prev = cur; mem.snap = snapState(view); }
  // An open offer proves its maker holds what they offer; a counter proves the counterer holds their side.
  const tr = view.trade;
  if (tr) {
    const H = (q) => (mem.hands[q] = mem.hands[q] || none());
    if (tr.from !== me && tr.give) held(H(tr.from), tr.give);
    for (const q in tr.counters || {}) if (Number(q) !== me && tr.counters[q]) held(H(Number(q)), tr.counters[q].get);
  }
  reconcile(mem, view, me);
  return wholeAll(mem, view, me);
}

/** The cards seat `me` expects player q to hold, in fractions, before trackHands rounds them to whole cards (call trackHands first). */
export function expectedHand(view, me, q) {
  const mem = games.get(keyOf(view, me));
  return (mem && mem.hands[q]) || {};
}

/** {seat: turns ended holding action cards without playing one} (call trackHands first). */
export function idleTurns(view, me) {
  const mem = games.get(keyOf(view, me));
  const out = {};
  view.players.forEach((pl, q) => {
    const d = mem && mem.devs && mem.devs[q];
    out[q] = d && (pl.devCount || 0) > 0 ? d.idle : 0;
  });
  return out;
}

// ---------------------------------------------------------------- for playouts (playout.js)
/** What seat `me` has counted in this game; null before trackHands. Not to be changed. */
export const trackedMem = (view, me) => games.get(keyOf(view, me)) || null;
/** A simulated game's memory for a seat: hands and card notes as given, its log not yet read. */
export function simMem(hands, devs, from = null) {
  const h = {}, d = {};
  for (const q in hands) h[q] = { ...hands[q] };
  for (const q in devs) d[q] = { ...devs[q] };
  return { hands: h, devs: d, seen: 0, mySteals: [], discards: [], flow: {}, prevBank: from && from.prevBank ? { ...from.prevBank } : null, turnOwner: from && from.turnOwner ? { ...from.turnOwner } : undefined };
}
/** Use another set of games; returns the one used until now. */
export function swapTracker(m) { const was = games; games = m; return was; }

// ---------------------------------------------------------------- for a bot in another process (index.js samNotes)
const SIGNALS = ['bankTrades', 'bankWaste', 'discarded', 'trades'], COMS = ['paper', 'cloth', 'coin'];
/** What seat `me` has counted that the view does not show. Lines of the log and my own hand are left out: whoever has the view has those. */
export function handNotes(view, me) {
  const mem = games.get(keyOf(view, me)); if (!mem || !mem.prev) return null;
  const tidy = (o) => o && Object.fromEntries(Object.entries(o).map(([k, x]) => [k, typeof x === 'number' ? Math.max(0, x) : tidy(x)]));
  const hands = tidy(mem.hands); delete hands[me];
  return { hands, devs: mem.devs, signals: mem.signals, played: mem.played, coms: tidy(mem.coms), kinds: tidy(mem.kinds), owner: mem.turnOwner };
}
/** The notes, checked, as the memory of a bot that saw `then` last (samRecall). */
export function readHands(then, me, n) {
  const N = then.players.length, seat = (f) => (o) => bySeat(o, N, f);
  const mem = {
    hands: seat((h, q) => { const c = nums(h, RES, 100); if (total(c) > then.players[q].handCount + 1) throw new Error('bad notes'); return c; })(n.hands),
    devs: seat((d) => ({ held: num(d?.held, 50), idle: num(d?.idle, MAX_IDLE), playedTurn: num(d?.playedTurn, then.turn, -1) }))(n.devs),
    signals: seat((x) => ({ ...nums(x, SIGNALS, 1e4), tradeNet: num(x.tradeNet, 1e4, -1e4), robbedBy: bySeat(x.robbedBy || {}, N, (k) => num(k, 1e3)) }))(n.signals),
    played: n.played && Object.fromEntries(Object.entries(n.played).filter(([k]) => [...CARD_OF.values()].includes(k)).map(([k, x]) => [k, num(x, 50)])),
    coms: seat((x) => num(x, 100))(n.coms), kinds: seat((x) => nums(x, COMS, 100))(n.kinds),
    turnOwner: n.owner && { turn: num(n.owner.turn, then.turn), p: num(n.owner.p, N - 1) },
    mySteals: [], discards: [], flow: {}, prev: then.log.map(entryKey), prevBank: then.bank ? { ...then.bank } : null, snap: snapState(then),
  };
  if (!mem.hands) throw new Error('bad notes');
  mem.hands[me] = Object.fromEntries(RES.map((r) => [r, then.hand?.[r] || 0]));
  for (const k of Object.keys(mem)) if (mem[k] === undefined) delete mem[k];
  return mem;
}
export function keepHands(view, me, mem) { const k = keyOf(view, me); games.delete(k); makeRoom(games, 400); games.set(k, mem); }

export function trackerStats() {
  return { games: games.size };
}
