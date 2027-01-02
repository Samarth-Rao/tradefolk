// The settings the research added (catanai/research/REPORT.md), kept apart
// from index.js so that file only carries one-line hooks:
//
//   forecastPick   among my best few moves (by the turn search) choose by where
//                  the next two rounds lead as well (forecast.js). Measured
//                  +8.4 points of win share against three hard bots.
//   setupByFinal   opening spots judged by the draft they lead to, completed:
//                  the general model makes the shortlists and plays everyone's
//                  remaining picks, and the finished draft is scored half by
//                  the general model and half by the opening model
//                  (opening.js, fitted on 30,000 completed openings). +4.9
//                  points alone, +3.3 on top of the move choice.
//   devBias        buying an action card gets a small bonus in that choice
//                  (0.05 of win probability). The forecast bought cards but never
//                  played them, and the win model rates an unplayed card low;
//                  playouts with the real engine showed "end the turn" where
//                  "buy a card" was better as the commonest mistake. +4.9
//                  points on top of the two above. Since the forecast plays
//                  the cards (fk, base game) it is 0.025 there; 0.05 in modules.
//   fk             the forecast plays knights (robber, steals, Largest Army),
//                  year of plenty, monopoly and road building (forecast.js).
//   nextOptions    the options for all three and for the fast path (kernel.js),
//                  and opts.next, the one switch that turns them on where they
//                  were measured. Without it the bot plays exactly as before.

import * as R from '../rules.js';
import { LARGEST_ARMY_MIN, LONGEST_ROAD_MIN } from '../constants.js';
import { value, asSeat } from './brain.js';
import { build } from './sim.js';
import { settleFast, noteCheck } from './fast.js';
import { rollout, openRollout, runRollout, closeRollouts, pairedDiff, raceSe, raceStats, RACE_BLOCK, RACE_Z } from './forecast.js';
import { islandsOf } from './features.js';
import { openingFeatures, openingProbsOf } from './opening.js';
import { OPENING_MODEL } from './opening-weights.js';
import { OPENING_BOOK } from './opening-book.js';

/** What opts.next turns on: rounds of forecast for the move choice, weight of the opening model on completed drafts, the bonus for buying an action card. */
// fk: the forecast plays knights, moves the robber and Largest Army, and plays the other action cards
// (forecast.js fkModel; base game only). With it the card bonus was retuned: 0.025 beat 0.05 by +1.2 ±0.9
// and 0 lost 0.9 ±1.6 (4,000 paired boards each vs 3 hard bots). fk 2 + 0.025 vs fk off + 0.05: +4.4 ±1.5
// vs 3 hard bots, +5.3 ±1.9 in max mode; fk 2 alone +2.4 ±2.2 at a table of two SamBots and a hard bot.
// Round 8 (12/26): devbias, ROOT_MIX, ROOT_RESID and ROOT_CAP were tuned on wins together with the weights, and go with them in every game. Again on 29 December (below, ROOT_WINGAPS).
export const NEXT = { rootf: 2, openw: 0.5, devbias: 0.02897339377894049, fk: 2 };
// Module games keep the settings that go with their weights (weights.js MODEL_MODULES).
const MODULES = { rootm: 0.48769986625588596, devbias: 0.028821412816614277, resid: 0.9156861688405521, residcap: 0.039134235998236344 };
// Settings of the levels that keep the old model (opts.before, index.js makeBot).
const BEFORE = { rootm: 0.5, devbias: 0.025, devbiasNoFk: 0.05, resid: 1, residcap: 0.06, rootk: 4, robf: 0, robtot: false, offerrank: 0 };

/** Whether callers that say nothing get it. Set true to make the research settings the bot's own (then recalibrate the ranked anchors). */
const NEXT_DEFAULT = true;

const SECOND_SHORTLIST = 6; // second settlement: options followed to the end of the draft
const REPLY_SHORTLIST = 3; // first settlement: my second picks tried after each first pick

const PARTS = ['rootf', 'openw', 'devbias'];
const PARTS_ALL = PARTS;

/**
 * Module games where paired benchmarks (catanai/web/bench.mjs, SamBot with
 * and without) showed a part of opts.next helps: module id (seafarers by map,
 * 'seafarers:fog') -> the parts kept on there. A game with several modules
 * gets only the parts every one of them allows. Missing = all off.
 */
export const NEXT_MODULES = {
  // all three parts vs the plain level 10, head to head with two hard bots (600 games each, win share):
  events: PARTS_ALL, // 57.7% vs 17.2%
  fishing: PARTS_ALL, // 50.3% vs 30.8%
  rivers: PARTS_ALL, // 52.2% vs 25.3%
  caravans: PARTS_ALL, // 47.0% vs 23.0%
  wagons: PARTS_ALL, // 39.3% vs 27.5%
  knights: PARTS_ALL, // 30.8% vs 24.3%
  raids: PARTS_ALL, // 34.7% vs 30.0% (1,200 games)
  // the forecast move choice alone: all three were even (27.5% vs 27.2%); the opening model doesn't know its harbor openings
  explorers: ['rootf'], // 28.8% vs 24.0% (1,200 games)
  // islands map: the forecast choice alone 38.7% vs 26.3%; all three 33.3% vs 27.8%, and 32.0% vs 34.0% against the choice alone
  'seafarers:islands': ['rootf'],
  'seafarers:fog': PARTS_ALL, // 41.8% vs 22.0%; all three vs the forecast choice alone 42.3% vs 27.8%
};


/** The active modules of a game, seafarers by map. */
export function moduleIds(w) {
  const m = (w && w.config && w.config.modules) || {};
  const out = [];
  for (const k in m) if (m[k] === true) out.push(k === 'seafarers' ? `seafarers:${m.seaMap || 'islands'}` : k);
  return out;
}

/**
 * What opts.next turns on here: NEXT, a part of it, or null. Only where it was
 * measured: a level that plays its best move (temperature 0; the lower levels
 * are calibrated by their temperature and stay as they are), in the base game
 * (any rule variant), or in module games per NEXT_MODULES. opts.nextMods
 * (lab) overrides NEXT_MODULES: true for all parts, or a list of parts.
 */
export function nextParts(opts, w, temperature) {
  if (!(opts.next ?? NEXT_DEFAULT) || temperature > 0) return null;
  const ids = moduleIds(w);
  if (!ids.length && !(w && w.sea)) return opts.before ? { ...NEXT, devbias: BEFORE.devbias } : NEXT;
  let allow = PARTS;
  if (opts.nextMods !== undefined) allow = opts.nextMods === true ? PARTS : opts.nextMods || [];
  else for (const id of ids.length ? ids : ['seafarers:islands']) allow = allow.filter((k) => (NEXT_MODULES[id] || []).includes(k));
  if (!allow.length) return null;
  return Object.fromEntries(allow.map((k) => [k, k === 'devbias' ? (opts.before ? BEFORE.devbiasNoFk : MODULES.devbias) : NEXT[k]])); // module games: no fk, so the bonus measured without it
}

/** Whether any part of opts.next applies (see nextParts). */
export const nextOn = (opts, w, temperature) => !!nextParts(opts, w, temperature);

/**
 * Module games (where next.fk is off): which of the base game's offer and endgame pieces apply,
 * by what the view says the game has. ROOT_MODPORT = 0 (lab: opts.modport) turns them all off there.
 *   offers   default-mode offers (ROOT_SELFOFFER) and win offers (ROOT_WINOFFER): cards only, any module
 *   steal    a robber or knight steal valued by the chance it completes a winning line (ROOT_WINSTEAL)
 *   winTurn  the forced win (winturn.js): not in MODPORT_NO_WINTURN (see there)
 *   fk       the knight forecast: dev cards, an on-board robber and the awards as in the base game
 */
// Each piece on, against the bot without them, 800 paired boards vs 3 hard bots (so5wo7wt6ws2 = this switch):
// islands +11.0 ±3.9, fog +13.8 ±4.0, knights +11.6 ±3.9, explorers +6.6 ±3.6, events +15.3 ±4.0, fishing
// +11.4 ±3.8, caravans +13.8 ±4.1, raids +12.6 ±4.1, wagons +8.9 ±4.0 (offers alone, so5: islands +9.9, fog +11.6,
// knights +9.3, explorers +5.4, events +13.1).
export const ROOT_MODPORT = 1;
const MODPORT_NO_WINTURN = new Set(); // modules where the forced win may claim a win it cannot see
const FK_MODULES = new Set(['events', 'fishing', 'rivers', 'caravans']);
// The knight forecast (NEXT.fk) in those modules and their combos: fkx vs without, 800 paired boards each on two seeds
// vs 3 hard bots: events +3.0 ±3.3 / +0.9 ±3.1, rivers +4.1 ±3.2 / +3.6 ±3.4, caravans +2.4 ±3.4 / +0.9 ±3.2,
// fishing +0.3 ±2.5 / +1.5 ±2.6; all 6,400 together about +2.1 ±1.1. ROOT_FKMODS = 0 turns it off (lab: nofk).
export const ROOT_FKMODS = 1;
// Module consistency fixes on by default (forecast.js PH_*; a lab phN flag replaces these bits, phx clears them).
// PH_SHIP (256): seafarers forecast settles by ship and counts the island bonus. Paired vs 3 hard bots on the islands
// map: +4.1 ±3.2 (800 boards, offers on in both arms), +2.2 ±2.2 (1,600 fresh boards); fog +0.1 ±1.6 (800).
export const ROOT_PH = 256;
// The root corrections (ROOT_TERMS, resid) in knights games, where the forecast has no knights: paired vs 3 hard bots
// +4.9 ±3.4 (800 boards), +2.0 ±2.4 (1,600 fresh); vs SamBot + 2 hard +1.4 ±3.3 (800). Events +-1.3, fishing +1.5,
// rivers -1.5 (800 each, null): not there. Empty set = off (lab: rs0 / rs1).
const RESID_MODULES = new Set(['knights']);
// Consistency fixes per scenario, on top of ROOT_PH: explorers (the full map) gets no phantom action-card deck or
// card features (PH_DECK, PH_DEV), no road features without awards (PH_ROAD), its harbors and 2-ore cities (PH_EXH)
// and blocked spots and edges (PH_BLOCK). Paired vs 3 hard bots +4.3 ±4.1 (800), +4.5 ±2.9 (1,600 fresh); vs SamBot
// + 2 hard +0.8 ±4.4 (600). Lairs: vs 3 hard +14.6 ±4.2 (800), +11.5 ±5.8 (400 fresh); vs SamBot + 2 hard +9.8 ±6.1 (400).
// Land Ho: vs 3 hard +18.3 ±4.5 (600), +19.0 ±6.1 (300 fresh); vs SamBot + 2 hard +19.3 ±6.7 (300).
// Raids (no other module): the same without PH_EXH. Vs 3 hard +6.5 ±4.7 (600), +2.5 ±3.7 (1,000 fresh), pooled +4.0 ±2.9;
// vs SamBot + 2 hard +1.3 ±4.6 (600).
const PH_RAIDS = 2 | 4 | 8 | 32;
const PH_SCENARIO = { 'explorers:full': 2 | 4 | 8 | 16 | 32, 'explorers:lairs': 2 | 4 | 8 | 16 | 32, 'explorers:landHo': 2 | 4 | 8 | 16 | 32 };
function rootPh(w) {
  const m = (w && w.config && w.config.modules) || {};
  let ph = ROOT_PH;
  if (m.explorers === true) ph |= PH_SCENARIO[`explorers:${m.exScenario || 'full'}`] || 0;
  const ids = moduleIds(w);
  if (ids.length === 1 && ids[0] === 'raids') ph |= PH_RAIDS;
  return ph;
}
export function modCaps(w) {
  const ids = moduleIds(w);
  const winTurn = !ids.some((id) => MODPORT_NO_WINTURN.has(id.split(':')[0]));
  return { offers: true, steal: true, winTurn, fk: !!ROOT_FKMODS && fkModulesOk(w), resid: ids.length > 0 && ids.every((id) => RESID_MODULES.has(id)) };
}
/** Whether the knight forecast may run in this module game (lab: opts.fkMods). */
export function fkModulesOk(w) {
  const m = (w && w.config && w.config.modules) || {};
  if (w.sea || !w.devEnabled || w.noAwards) return false;
  for (const k in m) if (m[k] === true && !FK_MODULES.has(k)) return false;
  return true;
}

/** Seafaring or any other module: these games have their own win model (weights.js MODEL_MODULES) and settings. */
export const moduleGame = (w) => moduleIds(w).length > 0 || !!(w && w.sea);

/** Bot settings for the fast path and the research options (spread into index.js makeBot). */
export function nextOptions(opts, w, temperature) {
  const next = nextParts(opts, w, temperature) || {}, old = opts.before ? BEFORE : null;
  const plain = !moduleGame(w), own = plain ? { rootm: ROOT_MIX, devbias: NEXT.devbias, resid: ROOT_RESID, residcap: ROOT_CAP } : MODULES;
  const withPeople = w.players.some((p, q) => q !== w.you && p && p.isBot === false);
  // Levels 1 to 6 make one offer a turn, so there is nothing to pair. Against one at a time, 7 to 9 are as strong (12/30, 812 games).
  const pairs = withPeople && (!old || (opts.level || 0) >= 7);
  const isMax = opts.mode === 'max' || String(opts.style || '').split('+').includes('max');
  const r10 = !old && !isMax && !opts.b28; // round 10's parts: level 10 in its normal mode (max is measured apart; lab: b28 = level 10 without them)
  // Module games with any part of next on: the offer and endgame pieces by capability (modCaps).
  const port = !next.fk && next.rootf && (opts.modport ?? ROOT_MODPORT) ? modCaps(w) : null;
  const fkMods = opts.fkMods !== undefined ? !!opts.fkMods && fkModulesOk(w) : !!(port && port.fk);
  const seaPlan = w && w.sea && moduleIds(w).join() === 'seafarers:islands' ? opts.seaplan ?? (isMax && !old ? ROOT_SEAPLAN : 0) : 0;
  return {
    fast: opts.fast ?? true, // the typed-array kernel (kernel.js): same numbers, much faster; 'check' runs both and compares
    nodes: opts.nodes || 0, // with a node budget the turn search deepens step by step past `depth` (fast.js rootSearch)
    maxDepth: opts.maxDepth || 8,
    rootRounds: opts.rootf ?? next.rootf ?? 0, // rounds of forecast blended into the choice between my best moves (0 = off)
    rootMix: opts.rootm ?? (old ? old.rootm : own.rootm), // its weight against the search value
    rootDiv: opts.rootdiv ?? ROOT_DIV, // lab: which moves the forecast choice asks about, by kind (rootCands; lab: rdvN)
    robF: opts.robf ?? (old ? old.robf : ROOT_ROBF), // robber and victim chosen among the best N by the forecast as well (robberPick)
    onePly: opts.oneply ?? 0, // lab (round 7, advisers' 1c): weight x10 of the next seat's best road or settlement reply in forecastPick (onePlyAdj)
    roadGate: opts.roadgate ?? ROOT_ROADGATE, // lab (rgtN): 1 = roads ordered among themselves by the search alone in forecastPick (forecastPick roadGate)
    robTot: opts.robtot ?? (old ? old.robtot : ROOT_ROBTOT), // the hex the robber sits on counts in total production in the forecast's end positions, as in features.js
    rootK: opts.rootk || (old ? old.rootk : ROOT_K), // how many of my best moves it is asked about
    playBias: opts.playbias || 0,
    rootSamples: opts.roots || 120, // simulated futures per move
    race: opts.race ?? true, // forecasts that are compared stop early once one is behind beyond doubt (same dice; forecast.js)
    openModel: opts.openModel || OPENING_MODEL, // { weights } for opening.js
    openW: opts.openw ?? next.openw ?? (opts.openModel ? 1 : 0), // weight of the opening model on completed drafts (0 = off)
    openTemp: opts.opentemp || 0, // pick opening spots at random by score (softmax temperature): varied openings, as training data for the opening model
    book: opts.book === false ? null : opts.book || (next.openw !== undefined && bookHere(next, w) ? OPENING_BOOK : null), // opening book model: { first, second } of { top, terms } (setupByFinal); none = the recipe's own blend
    fkMods, // the knight forecast in module games that have the base game's cards, robber and awards (forecast.js fkModel; modCaps; lab: fkx)
    relFix: opts.relfix ?? ROOT_RELFIX, // 5-8 players' turn order in the features (features.js, kernel.js; lab: rfN)
    ph: opts.ph ?? (port ? rootPh(w) : 0), // module consistency fixes, a bit per fix (features.js, forecast.js PH_*): ROOT_PH in module games; lab phN replaces it
    fkRob: opts.fkRob ?? next.fkRob ?? 0, // who the forecast's robber treats as leader (forecast.js fkModel; lab: rblN)
    fkForecast: opts.fk === true ? 1 : opts.fk !== undefined ? Number(opts.fk) || 0 : next.fk || (fkMods ? NEXT.fk : 0), // 1: the forecast plays knights, moves the robber and Largest Army; 2: also the other action cards (forecast.js fkModel; lab: fk, fk2, nofk)
    devBias: opts.devbias ?? next.devbias ?? (next.rootf && !old ? own.devbias : 0), // added to buying an action card in the forecast move choice (win probability; 0 = off)
    resid: opts.resid ?? (old ? (next.fk || (port && port.resid) ? old.resid : 0) : next.rootf ? own.resid : 0), // scale of the root corrections (ROOT_TERMS); on wherever the forecast chooses
    residCap: opts.residcap ?? (old ? old.residcap : own.residcap), // the most they may move one move's score (win probability)
    winOffer: opts.winoffer ?? (next.fk || (port && port.offers) ? ROOT_WINOFFER : 0), // offers per turn of a player trade that completes a winning line this turn (index.js winOffer; 0 = off)
    selfOffer: opts.selfoffer ?? (next.fk || (port && port.offers) ? ROOT_SELFOFFER : 0), // default mode: offers a turn, screened ones first, then the best for me alone (index.js bestOffer; 0 = the persona's one screened offer)
    offerWork: opts.offerwork ?? 0, // lab (owN: N hundred): plain-search positions after which no further default-mode offer is searched in a decision (0 = no cap)
    humanOffers: opts.humanoffers ?? ROOT_HUMANOFFERS[isMax || opts.playouts ? 'max' : old ? 'low' : 'top'], // the cap on those offers when any other seat is a person (each holds the table up to ~13 s)
    humanSelfOnly: old ? 1 : ROOT_HUMANOFFERS.max, // how many of them may be offers a player like me would refuse
    pickAns: opts.pickans ?? (old ? 0 : ROOT_PICKANS), // default mode: how much more than its margin a trade must gain when I answer an offer
    offerRank: opts.offerrank ?? (old && !(plain && pairs) ? old.offerrank : ROOT_OFFERRANK), // default-mode offers ordered by the chance of a taker times my gain (index.js bestOffer, pTake; 0 = off)
    offerRepeat: opts.offerrepeat ?? 0, // 1: an offer may be made again the next turn
    learn: plain ? opts.learn ?? (r10 ? ROOT_LEARN : 0) : 0, // these four: the base game only (lab: lrn, oor, lct, dscN)
    offerOrder: plain ? opts.offerorder ?? (r10 ? ROOT_OFFERORDER : 0) : 0,
    learnCounter: plain ? opts.learncounter ?? (r10 ? ROOT_LEARNCOUNTER : 0) : 0,
    discards: plain ? opts.discards ?? (r10 ? ROOT_DISCARDS : 0) : 0,
    roadKeep: plain ? opts.roadkeep ?? (r10 && !!ROOT_ROADKEEP) : false,
    roadThin: (plain ? opts.roadthin ?? (r10 ? ROOT_ROADTHIN : null) : null) || null, // Longest Road by a thin lead counts less (brain.js roadThin)
    winGaps: (plain ? opts.wingaps ?? (r10 ? ROOT_WINGAPS : null) : null) || null, // what the linear win model misses (kernel.js gapSum)
    roadLayer: plain ? !!(opts.roadlayer ?? (r10 && ROOT_ROADLAYER)) : false, // the forecast's settlements and roads take spots away (forecast.js settled, layRoad)
    // Two offers at once, in the base game: level 10 always, levels 7 to 9 and the max bot when people are at the
    // table, who then wait once instead of twice (lab: atN, wtsN).
    atOnce: plain ? opts.atonce ?? (r10 || pairs ? ROOT_ATONCE : 0) : 0,
    waits: plain ? opts.waits ?? (r10 || pairs ? ROOT_WAITS : 0) : 0,
    pHold: opts.phold ?? ROOT_PHOLD, // lab: a partner may hold the cards I ask for at this chance, not only by expected counts (index.js mayHold; 0 = off; lab: hpN, N percent)
    shipTerm: opts.shipterm ?? (!!ROOT_SHIPTERM && !old), // Seafaring: building a ship gets the road's root corrections (rootTerm; lab: shp)
    seaPlan, // Seafaring, islands map: win chance a point for coming nearer to the next settlement spot, over any number of roads and ships (seaNear; lab: seaplan)
    shipBias: opts.shipbias ?? (old || seaPlan ? 0 : ROOT_SHIPBIAS), // Seafaring: added to building a ship in the forecast move choice, and my best ship is always compared (lab: shbN)
    winGet: opts.winget ?? ROOT_WINGET, // the most cards such an offer asks for
    winSteal: opts.winsteal ?? (next.fk || (port && port.steal) ? ROOT_WINSTEAL : 0), // a steal on my turn that may complete a winning line: bonus = its chance; a knight is played for one from this chance (0 = off)
    winTurn: opts.winturn ?? (next.fk || (port && port.winTurn) ? ROOT_WINTURN : 0), // a line of builds and bank trades that wins this turn is played when there is one (winturn.js); on where the corrections are
    playouts: opts.playouts && plain && !old && !isMax && next.fk && w && w.players.length >= 3 && w.players.length <= 4 ? opts.playouts : null, // close moves are played out (playout.js): { n1, n2, turns, mine, others, prior, always }; off by default, the base game at 3-4 seats only
    prior: opts.prior || null, adv: opts.adv || null, // the server's Max: what a strong network's opinion counts for, { k, open, road, answer }, and its opinion of a move (server/max)
    net: plain && opts.net > 0 && (opts.fast ?? true) === true && opts.gameId !== 'playout' && w && w.phase !== 'setup' ? Math.min(1, opts.net) : 0, // the server's Max: the second judge's share of every win chance (kernel.js useJudge)
    onMoves: opts.onMoves || null, // research tools: called with my scored moves [[value, action]] and my pick at each turn decision
  };
}

/**
 * Root corrections: small amounts added to the scores of my best few moves in the forecast move
 * choice, by kind of move and situation (win probability). The search-and-forecast score underrates
 * acting now against ending the turn, more with a larger hand, and misjudges some card purchases and
 * bank trades; these terms are what playouts with the real engine say about it. Fitted on
 * 8,966 recorded turn decisions of the bot with the knight forecast (catanai/research/mistakes:
 * gen.mjs records, rerank.py fits: a pairwise logistic fit on the pairs of moves the playouts tell
 * apart, the score itself frozen; ridge 300). rerank.py computes the same terms by the same
 * definitions (feats_both): keep the two in step. Everything used is public or my own hand, and
 * nothing depends on what another player offers or says.
 *   buy*    buying an action card: Army = the next knight takes Largest Army or keeps it from a rival
 *           one behind and I hold no unplayed card; Ahead = I hold it, rivals 2+ behind; Holding = I
 *           already hold an unplayed card; Far = 2+ knights short; Late = somebody has 7+ points
 *   road*   Poor = my hand is 4 or less, Rich = 8+, Two = two short of Longest Road, Hold = I hold it
 *   bank*   Poor/Rich/VeryRich = my hand 4-, 8+, 11+; Card = for wool, grain or stone; En* = the trade
 *           makes a city / settlement / card / road affordable that was not; None = nothing new;
 *           Breaks = it gives up something affordable; Under7 = it takes my hand from over 7 to 7 or less
 *   pass*   ending the turn with 8+ / 11+ cards       play*   Road Building, Year of Plenty, Monopoly
 */
export const ROOT_MIX = 0.5282888561978432; // the forecast's weight against the search in the move choice (0.5 before 12/26)
export const ROOT_K = 6; // how many of my best moves the forecast is asked about (4 before 12/26)
export const ROOT_RESID = 0.8875605898692964; // scale (0 = off; 1, and off in most module games, before 12/26)
export const ROOT_CAP = 0.03916446255745104; // no move's score moves by more than this (0.06 before 12/26)
export const ROOT_WINTURN = 6; // a forced win on my turn (winturn.js): the longest line looked for, in builds (0 = off)
export const ROOT_WINOFFER = 7; // when cards from a player complete a winning line this turn, offer that trade, up to this many offers a turn (index.js winOffer; 0 = off; 3 before 12/25 01:00)
export const ROOT_SELFOFFER = 5; // default mode (3 before 12/25 06:30): up to this many offers a turn: those a player like me would take first, else the best for me alone; none repeated the next turn (index.js bestOffer); 0 = off: one screened offer a turn
export const ROOT_HUMANOFFERS = { max: 5, top: 4, low: 3 }; // default-mode offers a turn when a person sits at the table (each takes them up to 10 s + 3 s grace), for the max bot, level 10 and levels 1 to 9: many offers tire people. 2 before 12/26; 5 against 2: +5.5 ±1.2 against varied bots
// Gold for cards as SamBot's own move (modsim.js): wagons, keeping ROOT_WGOLD_KEEP gold for tolls, and raids.
// Round 9 idea I, vs 3 hard bots, 4,000 boards each: wagons +22.4 ±1.7 (keep 2; keep 0 +9.2, keep 4 and 6 worse), raids +3.9 ±1.4. 1 = on at level 10.
export const ROOT_WGOLD = 1, ROOT_WGOLD_KEEP = 2, ROOT_RGOLD = 1;
// Modules where the module bot's turn actions wait until SamBot's own pick is to end the turn (index.js modLate).
// Round 9 idea I, vs 3 hard bots, 4,000 boards each: wagons +2.5 ±1.3 (on top of ROOT_WGOLD); raids -2.9 ±1.6, so not there. ['wagons'] = on at level 10.
export const ROOT_MODLATE = ['wagons'];
// Knights: commodities beyond the next improvement are discarded first (index.js spareCommodity). +1.2 ±1.0 (1,500 boards, round 8), +0.9 ±0.7 (4,000, round 9 idea I) vs 3 hard bots; 1 = on at level 10.
export const ROOT_DISCOM = 0;
// Seafaring: ships had no root correction while roads do (ROOT_TERMS road*). Round 9 idea I: +2.7 ±1.0 vs 3 hard bots on the islands map (4,000 boards); 1 = on at level 10.
export const ROOT_SHIPTERM = 1;
// Rivers: 2 coins for a card also inside the search (modsim.js riversInner); it was only a first action, so a build or a win one card away went unseen.
// Round 9 idea I: +2.2 ±1.4 vs 3 hard bots (4,000 boards). 1 = on at level 10.
export const ROOT_RVIN = 1;
// Seafaring: level 10 built 1.4 ships a game where winning hard bots built 4.2. A bonus for a ship in the forecast move choice, with the best ship always compared.
// Round 9 idea I: 0.020 on top of ROOT_SHIPTERM +2.7 ±1.2 vs 3 hard bots on the islands map (4,000 boards); 0.040 no better. Islands only: in the fog -2.1 ±1.0. 0.02 = on at level 10.
export const ROOT_SHIPBIAS = 0.02;
// Seafaring, the islands map without other modules, in max mode: in place of that bonus, a road or ship counts for what it brings me nearer to the next spot, a new
// island's three points included, however many pieces away (seaNear). 0.05, paired: three of today's Max +5.0 ±4.7 (400 fresh boards, 25.0 to
// 30.0%), three hard bots +6.5 ±3.7 (400 fresh, 68.3 to 74.8%); another island 60 against 51%. 0 = off; lab: seaplan.
export const ROOT_SEAPLAN = 0.05;
const SEA_FADE = 0.7; // what each piece still missing leaves of a spot's points
export const ROOT_WINGET = 3; // the most cards such an offer asks for (1 before 12/25 01:00)
export const ROOT_WINSTEAL = 0.2; // a steal that may complete a winning line this turn (index.js winAfter): play a knight for it from this chance; 0 = off
export const ROOT_PICKANS = 0; // the asker uses the cards at once, so an answer must gain this much more win chance than my margin (0 = off)
export const ROOT_OFFERRANK = 1; // 1: offers ordered by the chance that somebody takes them times my gain (index.js pTake; 0 = by my gain)
// Round 10, the base game only (no module, no Seafaring), at level 10 in its normal mode. All together, with ROOT_ROADKEEP, against level 10
// before them at 4 offers a turn: 3 hard +2.9 ±1.1, itself +1.8 ±1.3, varied +3.3 ±1.4 (6,000 each).
export const ROOT_LEARN = 1; // 1: who takes an offer by a chance per player, learned from the answers in this game (takes.js), in place of pTake
export const ROOT_OFFERORDER = 1; // 1: offers in the best order for all the offers left this turn, dearest first, not the best single one (index.js inOrder)
export const ROOT_LEARNCOUNTER = 1; // 1: my counteroffers use the learned chance too (needs ROOT_LEARN)
export const ROOT_ATONCE = 2; // 2: up to two offers go up together, before anybody answers, and are settled together (index.js bestOffer, settleOpen); 1: one at a time, counted in waits; 0 = off
export const ROOT_WAITS = 2; // N: at most N times a turn (waits) such offers go up; 0 = as many as ROOT_SELFOFFER. With people at the table: index.js HUMAN_WAITS
export const ROOT_DISCARDS = 8; // N: whole discards are compared, the best N by the forecast as well, not card by card (index.js discardWhole)
export const ROOT_ROBTOT = true; // base game only (forecast.js fkModel)
export const ROOT_PHOLD = 0; // default-mode and win offers (index.js mayHold): ask a partner whose tracked counts are fractional when P(they hold the cards) >= this (0 = off: expected counts >= the cards)
export const ROOT_RELFIX = 0; // 5-8 players (features.js): bit 1 = discard exposure for seats 4+ places from the roller (was the lowest), bit 2 = turn_rel3 for them too (0 = off)
// The opening book (opening-book.js) is used in the base game at these table sizes: fitted and gated at 4,
// measured in games at 3, 5 and 6 (catanai/research/REPORT.md, section 20). Elsewhere the opening recipe decides.
export const BOOK_SEATS = [3, 4, 5, 6];
const bookHere = (next, w) => !!next.fk && !!w && Array.isArray(w.players) && BOOK_SEATS.includes(w.players.length);
export const ROOT_TERMS = {
  buy: 0.007, buyArmy: 0.026, buyAhead: -0.001, buyHolding: -0.017, buyFar: 0.001, buyLate: -0.004,
  road: 0.008, roadPoor: -0.038, roadRich: 0.013, roadTwo: 0.012, roadHold: 0.004, roadLate: 0.004,
  bank: -0.018, bankPoor: -0.035, bankRich: 0.023, bankVeryRich: -0.014, bankCard: 0.005, bankArmy: 0.015,
  bankEnCity: 0.010, bankEnSettle: 0.001, bankEnDev: 0.027, bankEnRoad: 0.012, bankNone: -0.003, bankBreaks: 0.003, bankUnder7: -0.013,
  passRich: -0.010, passVeryRich: -0.024, knight: 0.024, knightArmy: 0.035, playRoads: 0.034, playPlenty: 0.034, playMonopoly: 0.013, playLate: 0.019,
  settlement: 0.030, city: 0.023, cityLate: -0.009,
};
const CARD_RES = { wool: 1, grain: 1, stone: 1 };
const ROOT_COSTS = { city: { grain: 2, stone: 3 }, settlement: { wood: 1, brick: 1, wool: 1, grain: 1 }, dev: { wool: 1, grain: 1, stone: 1 }, road: { wood: 1, brick: 1 } };
const affords = (h, c) => { for (const r in c) if (!((h[r] || 0) >= c[r])) return false; return true; };
function rootSituation(w) {
  const me = w.you, P = w.players, la = w.awards ? w.awards.largestArmy : null, lr = w.awards ? w.awards.longestRoad : null;
  const mine = P[me].soldiers || 0;
  let rival = 0, lead = 0, hand = 0, held = 0;
  for (let q = 0; q < P.length; q++) {
    if (q !== me && (P[q].soldiers || 0) > rival) rival = P[q].soldiers || 0;
    if (P[q].vp > lead) lead = P[q].vp;
  }
  for (const r in w.hand) hand += w.hand[r] || 0;
  for (const c of w.dev || []) if (c.type !== 'victoryPoint') held++;
  const short = la === me ? 0 : (la != null ? (P[la].soldiers || 0) + 1 : LARGEST_ARMY_MIN) - mine;
  const rshort = lr === me ? 0 : (lr != null ? (P[lr].roadLen || 0) + 1 : LONGEST_ROAD_MIN) - (P[me].roadLen || 0);
  return { hand, held, short, behind: mine - rival, takes: short === 1 || (short === 0 && mine - rival <= 1), late: lead >= 7, rshort, holdRoad: lr === me, cards: w.hand, noDev: !w.devEnabled };
}
/** The correction for one move (before the scale and the cap). */
export function rootTerm(T, S, act) {
  let x = 0;
  switch (act.type) {
    case 'buyDev':
      x = T.buy;
      if (S.held === 0 && S.takes) x += T.buyArmy;
      if (S.short === 0 && S.behind >= 2) x += T.buyAhead;
      if (S.held >= 1) x += T.buyHolding;
      if (S.short >= 2) x += T.buyFar;
      if (S.late) x += T.buyLate;
      break;
    case 'build':
      if (act.kind === 'road' || (S.shipTerm && act.kind === 'ship')) { // a ship is a road at sea (ROOT_SHIPTERM)
        x = T.road;
        if (S.hand <= 4) x += T.roadPoor;
        if (S.hand >= 8) x += T.roadRich;
        if (S.rshort === 2) x += T.roadTwo;
        if (S.holdRoad) x += T.roadHold;
        if (S.late) x += T.roadLate;
      } else if (act.kind === 'settlement') x = T.settlement;
      else if (act.kind === 'city') x = T.city + (S.late ? T.cityLate : 0);
      break;
    case 'bankTrade': {
      let card = false;
      for (const r in act.get) if (CARD_RES[r]) card = true;
      x = T.bank;
      if (S.hand <= 4) x += T.bankPoor;
      if (S.hand >= 8) x += T.bankRich;
      if (S.hand >= 11) x += T.bankVeryRich;
      if (card) x += T.bankCard;
      if (card && S.held === 0 && S.takes) x += T.bankArmy;
      if (T.bankNone !== undefined) { // what the trade makes affordable (by my cards alone)
        const after = { ...S.cards };
        for (const r in act.give) after[r] = (after[r] || 0) - act.give[r];
        for (const r in act.get) after[r] = (after[r] || 0) + act.get[r];
        let any = false, breaks = false, n = 0;
        for (const k in ROOT_COSTS) {
          if (k === 'dev' && S.noDev) continue; // module games without action cards (knights, explorers, raids, wagons)
          const b4 = affords(S.cards, ROOT_COSTS[k]), now = affords(after, ROOT_COSTS[k]);
          if (now && !b4) { any = true; x += k === 'city' ? T.bankEnCity : k === 'settlement' ? T.bankEnSettle : k === 'dev' ? T.bankEnDev : T.bankEnRoad; }
          if (b4 && !now) breaks = true;
        }
        for (const r in after) n += after[r] || 0;
        if (!any) x += T.bankNone;
        if (breaks) x += T.bankBreaks;
        if (S.hand > 7 && n <= 7) x += T.bankUnder7;
      }
      break;
    }
    case 'endTurn':
      if (S.hand >= 8) x += T.passRich;
      if (S.hand >= 11) x += T.passVeryRich;
      break;
    case 'playDev':
      if (act.card === 'soldier') x = T.knight + (S.takes ? T.knightArmy : 0);
      else if (T.playLate !== undefined) {
        x = act.card === 'roadBuilding' ? T.playRoads : act.card === 'yearOfPlenty' ? T.playPlenty : act.card === 'monopoly' ? T.playMonopoly : 0;
        if (S.late && (act.card === 'roadBuilding' || act.card === 'yearOfPlenty' || act.card === 'monopoly')) x += T.playLate;
      }
      break;
    default:
  }
  return x;
}
/** bias(act): what is added to a move's score at the root: the card bonus and, with bot.resid, the corrections. */
const PROGRESS = new Set(['roadBuilding', 'yearOfPlenty', 'monopoly']);
// Round 10 (idea L): no paid road with the wood or brick of a settlement I can place now. The forecast has no
// Longest Road, so road first looks like two points for ever and settlement first like none.
// Pairs on new boards: pool +0.5 ±0.3, 3 hard +0.4 ±0.2, itself +0.8 ±0.3, nobody trades +0.8 ±0.4. Base game.
export const ROOT_ROADKEEP = 1;
// Longest Road held by at most 1 road counts this much less in the win model, by 2 roads the second number, while its holder has fewer points
// than the third: in its own games the bot rated itself 6 points too high after taking it. Round 11, idea Q, on 50,000 boards each:
// +0.65 ±0.39 against varied players, +0.99 ±0.42 against itself.
export const ROOT_ROADTHIN = [-0.8553222453145947, -0.4406826590253729, 8];
// In the forecast a settlement blocks the corners next to it and a road takes its edge, for everybody (before: each seat built as if alone).
// Round 11, on top of ROOT_ROADTHIN, 30,000 boards each: +0.46 ±0.40 against varied players, +0.58 ±0.41 against itself.
export const ROOT_ROADLAYER = 1;
// The sizes of what the linear win model misses, found in the bot's own games (kernel.js gapSum): one road or knight short of an award is worth
// something, an award held early is not two safe points, no room to grow is bad, points from buildings last.
// Round 11, on top of the two above, 24,000 boards each: +2.3 ±0.7 against varied players, +2.1 ±0.7 against itself (the third number at 1: +2.0, +1.5).
// The last six, from a later scan (what is left after those five, checked by letting a coin pick the move in close calls): a good settlement to
// make a city of, the production curve again, the awards by lead again, open spots a rival reaches too, Monopoly in hand, the last spot.
// On top of the five, 48,000 boards each: +1.6 ±0.5 against varied players, +1.7 ±0.5 against itself. Twice the size: nothing.
// Tuned on wins with ROOT_ROADTHIN and all the weights (27 December), 80,000 new boards each: +0.81 ±0.37 against varied players, +1.01 ±0.39 against itself.
// Tuned again with the trade tables from bot games alone (29 December), 40,000 new boards each against the numbers before: +0.5 ±0.5 against varied
// players, +0.5 ±0.4 against 3 hard bots, -0.2 ±0.6 against itself: as strong. The start was the numbers of 27 December 09:27, tuned while tables from recorded human games were still in the bot.
export const ROOT_WINGAPS = [1.0089811959589874, 0.9961462527366421, 1.9615761633013575, 1.0176340666657855, 0.9198859624692525, 0.956704636025799, 0.9854706111093622, 1.0113219244850384, 0.9828782785855584, 1.01392495158514, 0.9689719004839232];
const isSettle = ([, m]) => m.act.type === 'build' && m.act.kind === 'settlement';
const roadBreaks = (bot, w, scored) => bot.roadKeep && scored.some(isSettle) && w.hand.wood > 0 && w.hand.brick > 0 && w.hand.wool > 0 && w.hand.grain > 0 && (w.hand.wood < 2 || w.hand.brick < 2);

/**
 * bot.prior { k } (the server's Max): the best 30 moves by half the search and half the forecast, plus what a strong network says of
 * each (bot.adv(act): its logit), k win chance a unit. With bot.playOut the closest ones are then played out.
 */
function priorPick(bot, w, scored, keep) {
  const top = scored.slice().sort((a, b) => b[0] - a[0]).slice(0, 30), bias = rootBias(bot, w, false), L = top.map(([, m]) => bot.adv(m.act)), most = Math.max(...L), all = [];
  L.forEach((x, i) => { if (x === -99) L[i] = most; }); // a move the network doesn't know (an expansion's own): no opinion
  let best = null, bv = -Infinity;
  top.forEach(([v, m], i) => {
    const end = m.act.type === 'endTurn'; let f = 0, p = 0;
    if (i < 8) for (const [x, q] of end ? [[w, 1]] : m.outs()) { f += q * rollout(bot, x, { rounds: 2, samples: 60, seed: w.turn, buildNow: !end }).value; p += q; }
    const s = 0.5 * v + 0.5 * (p ? f / p : v - 0.02) + bias(m.act) + bot.prior.k * Math.max(-12, L[i] - most) - (keep && m.act.type === 'build' && m.act.kind === 'road' && bot.prior.k < 0.5 ? 10 : 0);
    all.push({ m, prior: s });
    if (s > bv) { bv = s; best = m; }
  });
  if (!bot.playOut || all.length < 2) return best;
  return bot.playOut(all.sort((a, b) => b.prior - a.prior).slice(0, 6), best !== top[0][1] || L[top.findIndex(([, m]) => m === best)] < most);
}

function rootBias(bot, w, keep) {
  const devBias = bot.devBias, pb = bot.playBias || 0; // lab (opts.playbias): a bonus for playing a progress card (oracle: holding them is the largest card regret)
  const sb = isIslands(w) ? bot.shipBias || 0 : 0; // Seafaring, islands map: the win model undervalues ships (ROOT_SHIPBIAS)
  const base = (act) => (keep && act.type === 'build' && act.kind === 'road' ? -10 : 0) + (devBias && act.type === 'buyDev' ? devBias : 0) + (pb && act.type === 'playDev' && PROGRESS.has(act.card) ? pb : 0) + (sb && act.type === 'build' && act.kind === 'ship' ? sb : 0);
  if (!bot.resid || !w.awards) return base;
  const S = rootSituation(w), a = bot.resid, cap = bot.residCap;
  S.shipTerm = !!bot.shipTerm;
  return (act) => base(act) + Math.max(-cap, Math.min(cap, a * rootTerm(ROOT_TERMS, S, act)));
}

/**
 * Between my best few moves (by the search), choose by where the next rounds
 * lead as well: each is followed by the forecast (forecast.js: the rest of my
 * turn built greedily, then dice, production and everyone's building for
 * `rootRounds` rounds, the same dice for every move), and its score is the
 * search value blended with the forecast's, plus `devBias` for buying an
 * action card. Null when there is no choice.
 *
 * scored: [[value, { act, outs }]] as index.js myTurn builds it (ending the
 * turn is one of them and has no outs).
 */
const isShip = ([, m]) => m.act.type === 'build' && m.act.kind === 'ship';
const isIslands = (w) => !!w.sea && moduleIds(w).includes('seafarers:islands');
/**
 * How near I am to settling again, as points: the best free spot by what it scores (1, a new island 3) times SEA_FADE for every road or ship
 * still missing on the way. Unlike the win model (two steps) and the forecast (three) it looks as far as the map goes.
 * Ships go on from a building or a ship, roads from a building or a road, never the one from the other.
 */
export function seaNear(w) {
  const me = w.you, B = w.board, isl = islandsOf(B), ships = w.ships || {}, home = new Set(), own = []; let v = 0;
  for (const k in w.buildings) if (w.buildings[k].p === me) { own.push(Number(k)); home.add(isl[k]); }
  for (const sail of [false, true]) {
    const dist = new Map(); let layer = [];
    const start = (x) => { if (!dist.has(x)) { dist.set(x, 0); layer.push(x); } }, pieces = sail ? ships : w.roads;
    own.forEach(start); for (const e in pieces) if (sail ? pieces[e] && pieces[e].p === me : pieces[e] === me) B.edges[e].v.forEach(start);
    for (let d = 0; layer.length; d++) {
      const next = [];
      for (const x of layer) {
        const b = w.buildings[x]; if (b && b.p !== me) continue;
        if (!b && isl[x] >= 0 && R.distanceOk(w, x)) v = Math.max(v, (home.has(isl[x]) ? 1 : 3) * SEA_FADE ** d);
        for (const e of B.vertices[x].edges) {
          const [a, c] = B.edges[e].v, y = a === x ? c : a, hs = B.edges[e].hexes;
          if (dist.has(y) || w.roads[e] !== undefined || ships[e] || (w.eblocked && w.eblocked[e]) || !hs.some((h) => (sail ? R.isWaterHex : R.isLandHex)(B.hexes[h])) || (sail && w.pirate != null && hs.includes(w.pirate))) continue;
          dist.set(y, d + 1); next.push(y);
        }
      }
      layer = next;
    }
  }
  return v;
}
const isRoute = ([, m]) => (m.act.type === 'build' && (m.act.kind === 'ship' || m.act.kind === 'road')) || m.act.type === 'moveShip';
/** What my road and ship moves do for that: move -> the gain in points. */
function seaGains(w, scored) {
  const now = seaNear(w), gain = new Map();
  for (const x of scored) if (isRoute(x)) gain.set(x[1], seaNear(x[1].outs()[0][0]) - now);
  return gain;
}
export function forecastPick(bot, w, scored) {
  const sea = bot.seaPlan ? seaGains(w, scored) : null;
  const top = bot.rootDiv ? rootCands(bot, scored) : scored.slice().sort((a, b) => b[0] - a[0]).slice(0, bot.rootK);
  if (bot.shipBias > 0 && isIslands(w) && !bot.rootDiv && scored.length > bot.rootK && !top.some(isShip)) { // my best ship is compared too
    const e = scored.slice().sort((a, b) => b[0] - a[0]).slice(bot.rootK).find(isShip);
    if (e) top.push(e);
  }
  if (sea) { let e = null, g = 1e-9; for (const x of scored) if ((sea.get(x[1]) || 0) > g) { g = sea.get(x[1]); e = x; } if (e && !top.includes(e)) top.push(e); } // the move that brings me nearest is compared too
  const keep = roadBreaks(bot, w, scored);
  if (keep && !top.some(isSettle)) top.push(scored.slice().sort((a, b) => b[0] - a[0]).find(isSettle));
  if (top.length < 2) return null;
  if (bot.prior && bot.adv) return priorPick(bot, w, scored, keep);
  if (bot.roadGate || bot.onePly) return roadGatePick(bot, w, top);
  if (bot.race && bot.fast === true) { const m = racePick(bot, w, top, keep, sea); if (m !== undefined) return m; }
  let best = null, bv = -Infinity;
  const bias = rootBias(bot, w, keep);
  const compared = bot.playOut ? [] : null; // as racePick's scored
  let fTop = null, vTop = null, fv = -Infinity, vv = -Infinity;
  for (const [v, m] of top) {
    const end = m.act.type === 'endTurn';
    const outs = end ? [[w, 1]] : m.outs();
    let f = 0, tot = 0;
    for (const [x, p] of outs) { f += p * rollout(bot, x, { rounds: bot.rootRounds, samples: bot.rootSamples, seed: w.turn, buildNow: !end }).value; tot += p; }
    if (!(tot > 0)) continue;
    const blended = (1 - bot.rootMix) * v + bot.rootMix * (f / tot) + bias(m.act) + (sea ? bot.seaPlan * (sea.get(m) || 0) : 0);
    if (compared) { compared.push({ m, prior: blended }); if (f / tot > fv) { fv = f / tot; fTop = m; } if (v > vv) { vv = v; vTop = m; } }
    if (blended > bv) { bv = blended; best = m; }
  }
  if (compared && compared.length > 1) return bot.playOut(compared, fTop !== vTop);
  return best;
}

/**
 * Lab (bot.onePly; round 7, advisers' 1c): a one-ply reply. After my move (position x), the next seat
 * builds the road or settlement it likes best (by the win model from its seat, built free); the result
 * is what that reply does to my win probability. Roads toward a spot the next seat can take at once,
 * or along an edge it wants, lose by it; nothing else the forecast plays has a seat answer my move.
 */
function onePlyAdj(bot, x) {
  const n = x.players.length, q = (x.you + 1) % n;
  const xq = asSeat(x, q);
  const base = value(bot, x);
  let bestQ = -Infinity, mine = base;
  const tryOne = (kind, at) => {
    const y = build(x, q, kind, at, { free: true });
    const vq = value(bot, asSeat(y, q));
    if (vq > bestQ) { bestQ = vq; mine = value(bot, y); }
  };
  if ((x.players[q].piecesLeft || {}).settlement > 0) for (const at of R.legalSettlements(xq, q)) tryOne('settlement', at);
  if ((x.players[q].piecesLeft || {}).road > 0 && !x.noRoads) for (const at of R.legalRoads(xq, q)) tryOne('road', at);
  return bestQ === -Infinity ? 0 : mine - base;
}

/**
 * Lab (bot.robF, ROOT_ROBF; round 7): my robber placements (hex and victim), the best robF by the win
 * model right after the steal, are also forecast (the rest of my turn when it is my turn, then the
 * rounds after, the same dice for each) and chosen by the blend, as forecastPick does for turn moves.
 * cands: [{ hex, victim, v, outs }] from index.js bestRobber. Null when there is no choice.
 */
export const ROOT_ROBF = 4; // 0 = off
export function robberPick(bot, w, cands) {
  if (!(bot.rootRounds > 0) || cands.length < 2) return null;
  const top = cands.slice().sort((a, b) => b.v - a.v).slice(0, bot.robF);
  const mix = bot.rootMix, mine = w.current === w.you;
  let best = null, bv = -Infinity;
  for (const c of top) {
    let f = 0, tot = 0;
    for (const [x, p] of c.outs) { f += p * rollout(bot, x, { rounds: bot.rootRounds, samples: bot.rootSamples, seed: w.turn, buildNow: mine }).value; tot += p; }
    if (!(tot > 0)) continue;
    const s = (1 - mix) * c.v + mix * (f / tot);
    if (s > bv) { bv = s; best = c; }
  }
  return best;
}

/**
 * Lab (bot.roadGate, ROOT_ROADGATE; round 7): on oracle-clear road pairs the forecast orders roads worse
 * than the search (0.73 against 0.89 on live4), but kinds better. Gate 1: only the road the search likes
 * best is forecast; every other road gets its forecast plus the search's difference, so roads are
 * ordered among themselves by search value (and corrections) and against other kinds by the forecast.
 */
export const ROOT_ROADGATE = 0;
function roadGatePick(bot, w, top) {
  const bias = rootBias(bot, w), mix = bot.rootMix;
  const isRoad = (m) => m.act.type === 'build' && m.act.kind === 'road';
  let lead = null;
  for (const t of top) if (isRoad(t[1]) && (!lead || t[0] > lead[0])) lead = t;
  const fOf = (v, m) => {
    const end = m.act.type === 'endTurn';
    const outs = end ? [[w, 1]] : m.outs();
    let f = 0, tot = 0;
    for (const [x, p] of outs) { f += p * rollout(bot, x, { rounds: bot.rootRounds, samples: bot.rootSamples, seed: w.turn, buildNow: !end }).value; tot += p; }
    return tot > 0 ? f / tot : null;
  };
  const fLead = bot.roadGate && lead ? fOf(lead[0], lead[1]) : null;
  let best = null, bv = -Infinity;
  for (const [v, m] of top) {
    const f = bot.roadGate && isRoad(m) && lead && fLead != null ? fLead + (v - lead[0]) : fOf(v, m);
    if (f == null) continue;
    let s = (1 - mix) * v + mix * f + bias(m.act);
    if (bot.onePly) { const outs = m.act.type === 'endTurn' ? [[w, 1]] : m.outs(); let a = 0, t = 0; for (const [x, p] of outs) { a += p * onePlyAdj(bot, x); t += p; } if (t > 0) s += (bot.onePly / 10) * (a / t); }
    if (s > bv) { bv = s; best = m; }
  }
  return best;
}

/**
 * Lab (bot.rootDiv, ROOT_DIV): the moves forecastPick asks about, of different kinds. The forecast
 * orders roads worse than the search does but kinds better, so the search alone picks the road (a
 * second only within ROOT_DIV_GAP of the best), and the other slots go to other kinds.
 * 1: that and ending the turn always in; 2: the road limit only; 3: ending the turn always in only.
 * In order of search value, as the plain top K.
 */
export const ROOT_DIV = 0;
export const ROOT_DIV_GAP = 0.005;
function rootCands(bot, scored) {
  const sorted = scored.slice().sort((a, b) => b[0] - a[0]);
  const K = bot.rootK, mode = bot.rootDiv;
  const isRoad = (m) => m.act.type === 'build' && m.act.kind === 'road';
  const take = new Set();
  if (mode === 1 || mode === 3) { const e = sorted.find(([, m]) => m.act.type === 'endTurn'); if (e) take.add(e); }
  if (mode === 3) { for (const s of sorted) { if (take.size >= K) break; take.add(s); } return sorted.filter((s) => take.has(s)); }
  let roads = 0, roadTop = null;
  for (const s of sorted) {
    if (take.size >= K) break;
    if (isRoad(s[1])) {
      if (roadTop === null) roadTop = s[0];
      else if (roads >= 2 || roadTop - s[0] >= ROOT_DIV_GAP) continue;
      roads++;
    }
    take.add(s);
  }
  for (const s of sorted) { if (take.size >= K) break; take.add(s); } // fewer kinds than slots: the rest by value
  return sorted.filter((s) => take.has(s));
}

const PD = [0, 0];
const mixed = []; // per-sample values of a move with several outcomes, one array per candidate

/**
 * forecastPick with early stopping: the same choice, for about half the
 * simulation. The moves are run one after another, the likeliest winner first;
 * each later one is compared with the best so far sample by sample (the same
 * dice) every RACE_BLOCK samples and dropped once it is behind beyond doubt
 * (RACE_Z standard errors of the paired difference). A move that runs all its
 * samples gets exactly the score forecastPick gives it. undefined: a position
 * the kernel does not model (forecastPick then runs the plain way).
 */
function racePick(bot, w, top, keep, sea = null) {
  const S = bot.rootSamples, mix = bot.rootMix;
  const bias = rootBias(bot, w, keep);
  const cands = top.map(([v, m], i) => ({ v, m, i, bias: bias(m.act) + (sea ? bot.seaPlan * (sea.get(m) || 0) : 0) }));
  for (const c of cands) c.prior = (1 - mix) * c.v + c.bias; // the score without the forecast
  cands.sort((a, b) => b.prior - a.prior || a.i - b.i);
  let best = null, bestVals = null, bestScore = -Infinity, nMixed = 0;
  // Playouts (playout.js): every move with its score so far, and whether the search and the forecast like the same move best.
  const scored = bot.playOut ? [] : null;
  let fTop = null, vTop = null, fv = -Infinity, vv = -Infinity;
  try {
    for (const c of cands) {
      const end = c.m.act.type === 'endTurn';
      const outs = end ? [[w, 1]] : c.m.outs();
      let tot = 0;
      for (const [, p] of outs) tot += p;
      if (!(tot > 0)) continue;
      const ctxs = [];
      for (const [x] of outs) {
        const ctx = openRollout(bot, x, { rounds: bot.rootRounds, samples: S, seed: w.turn, buildNow: !end });
        if (!ctx) return undefined;
        ctxs.push(ctx);
      }
      // Per-sample values of the move: its outcomes weighted by their chances.
      let vals = ctxs[0].vals;
      if (ctxs.length > 1) { if (nMixed === mixed.length || mixed[nMixed].length < S) mixed[nMixed] = new Float64Array(S); vals = mixed[nMixed++]; }
      let dropped = false;
      for (let done = 0; done < S && !dropped;) {
        const upTo = best ? Math.min(S, done + RACE_BLOCK) : S;
        for (const ctx of ctxs) runRollout(ctx, upTo);
        if (ctxs.length > 1) for (let k = done; k < upTo; k++) { let f = 0; for (let j = 0; j < ctxs.length; j++) f += outs[j][1] * ctxs[j].vals[k]; vals[k] = f / tot; }
        done = upTo;
        if (best && done < S) {
          pairedDiff(vals, bestVals, done, PD);
          if (c.prior - best.prior + mix * (PD[0] + RACE_Z * raceSe(PD[1], done)) < 0) dropped = true;
        }
      }
      raceStats.runs += ctxs.length; raceStats.samples += S * ctxs.length;
      if (dropped) { raceStats.stopped += ctxs.length; raceStats.saved += (S - ctxs[0].done) * ctxs.length; }
      if (scored && c.v > vv) { vv = c.v; vTop = c; }
      if (dropped) { if (scored) { let f = 0; for (let k = 0; k < RACE_BLOCK; k++) f += vals[k]; scored.push({ m: c.m, prior: c.prior + mix * f / RACE_BLOCK }); } continue; }
      // The score as forecastPick computes it.
      let f = 0;
      for (let j = 0; j < ctxs.length; j++) { let sum = 0; const v = ctxs[j].vals; for (let k = 0; k < S; k++) sum += v[k]; f += outs[j][1] * (sum / S); }
      const score = (1 - mix) * c.v + mix * (f / tot) + c.bias;
      if (scored) { scored.push({ m: c.m, prior: score }); if (f / tot > fv) { fv = f / tot; fTop = c; } }
      if (score > bestScore || (score === bestScore && best && c.i < best.i)) { bestScore = score; best = c; bestVals = vals; }
    }
  } finally { closeRollouts(); }
  if (scored && scored.length > 1) return bot.playOut(scored, fTop !== vTop);
  return best ? best.m : null;
}

/** The seats in `order` each take the settlement spot they like best (by the general model from their own seat). */
function greedyPicks(bot, x, order) {
  for (const q of order) {
    const xq = asSeat(x, q);
    const spots = R.legalSettlements(xq, q);
    let pick = null, pv = -1;
    // Through the kernel where it models the position: one load per seat instead of one per spot.
    const quick = bot.fast === true ? settleFast(bot, xq, q, spots, false, false) : null;
    if (quick) {
      for (let i = 0; i < spots.length; i++) if (quick[i][0] > pv) { pv = quick[i][0]; pick = spots[i]; }
    } else {
      const vals = [];
      for (const at of spots) {
        const v = value(bot, build(xq, q, 'settlement', at, { free: true }), false);
        vals.push(v);
        if (v > pv) { pv = v; pick = at; }
      }
      if (bot.fast === 'check') { const k = settleFast(bot, xq, q, spots, false, false); if (k) noteCheck('greedy', vals, k.map((t) => t[0])); }
    }
    if (pick == null) break;
    x = build(x, q, 'settlement', pick, { free: true });
  }
  return x;
}

/**
 * A completed draft seen from seat `me`: { pg, po, feats, v }. pg and po are
 * P(me wins) by the general model and by the opening model, feats the opening
 * features of every seat, v the recipe's blend of pg and po.
 */
function finalParts(bot, x, me) {
  const feats = openingFeatures(x, { first: x.first ?? 0 });
  const po = openingProbsOf(bot.openModel, feats)[me];
  const pg = bot.openW >= 1 && !bot.book ? po : value(bot, x.you === me ? x : asSeat(x, me), false);
  return { pg, po, feats, v: bot.openW >= 1 ? po : (1 - bot.openW) * pg + bot.openW * po };
}

/**
 * Where the draft is expected to end after each of my candidate spots.
 * cands: [[quick value, action, position after]] (index.js settleOptions).
 * Returns [{ act, quick, x, pg, po, feats, v, reply }]: the completed draft x
 * and its values (finalParts). For a first settlement the seats after me
 * place, then I take my second spot (the best of a shortlist by the recipe's
 * value; `reply` is that vertex), then the seats before me place theirs.
 * Everyone else picks by the general model from their own seat.
 */
function completions(bot, w, cands, settleOptions) {
  const second = (w.pending && w.pending.round) >= 2, me = w.you, n = w.players.length;
  const tail = []; // the seats that place their second settlement after mine (the snake's tail)
  const from = w.first ?? 0, mine0 = (me - from + n) % n, seat = (k) => (from + k) % n; // my place in the draft, and who is at place k
  for (let k = mine0 - 1; k >= 0; k--) tail.push(seat(k));
  const order = []; // first pick: the seats after me place, then their second picks come before mine
  for (let k = mine0 + 1; k < n; k++) order.push(seat(k));
  for (let k = n - 1; k > mine0; k--) order.push(seat(k));
  const out = [];
  for (const [quick, act, x0] of cands) {
    if (second) { out.push({ act, quick, reply: null, x: null, ...finalParts(bot, greedyPicks(bot, x0, tail), me) }); continue; }
    const x = greedyPicks(bot, x0, order);
    const mine = settleOptions(bot, x, me, true, REPLY_SHORTLIST).sort((a, b) => b[0] - a[0]);
    let best = null;
    for (const [, a2, y0] of mine.slice(0, REPLY_SHORTLIST)) {
      const fp = finalParts(bot, greedyPicks(bot, y0, tail), me);
      if (!best || fp.v > best.v) best = { act, quick, reply: a2.vertex, x: null, ...fp };
    }
    out.push(best || { act, quick, reply: null, x: null, ...finalParts(bot, x, me) });
  }
  return out;
}

/**
 * A candidate's score by an opening book model (catanai/research/book): a
 * weighted sum of what the recipe sees. terms: { name: weight } with names
 *   q, pg, po        the quick value and the completed draft's two values
 *   me.<feature>     my opening features in the completed draft (opening.js)
 *   op.<feature>     the same, averaged over the other seats
 */
export function bookFeatures(d, me) {
  const f = { q: d.quick, pg: d.pg, po: d.po };
  const n = d.feats.length;
  for (const k in d.feats[me]) {
    f['me.' + k] = d.feats[me][k];
    let s = 0;
    for (let q = 0; q < n; q++) if (q !== me) s += d.feats[q][k];
    f['op.' + k] = n > 1 ? s / (n - 1) : 0;
  }
  return f;
}
function bookScore(terms, d, me) {
  const f = bookFeatures(d, me);
  let s = 0;
  for (const k in terms) s += terms[k] * (f[k] || 0);
  return s;
}

/**
 * My opening settlement, chosen by completed drafts. The opening model was
 * fitted on completed openings and is only trusted there: used on a
 * half-finished draft, or alone, it measured no better than the general model.
 *
 * With an opening book model (bot.book: { first, second }, each { top, terms })
 * the shortlist is `top` spots by the quick value and each is scored by the
 * model's terms: weights fitted on deep playout analysis of opening picks.
 *
 * settleOptions: index.js's own (bot, w, seat, second) -> [[value, action, view after]].
 */
export function setupByFinal(bot, w, settleOptions) {
  const second = (w.pending && w.pending.round) >= 2, me = w.you;
  const part = bot.book ? (second ? bot.book.second : bot.book.first) : null;
  const prior = bot.adv && bot.prior && bot.prior.open;
  const top = prior ? 14 : part && part.top > 0 ? part.top : second ? SECOND_SHORTLIST : Math.max(1, bot.lookahead);
  const first = settleOptions(bot, w, me, second, top).sort((a, b) => b[0] - a[0]); // positions for the shortlist only
  if (!first.length) return undefined;
  let best = first[0][1], bv = -Infinity, v2 = -Infinity;
  for (const d of completions(bot, w, first.slice(0, top), settleOptions)) {
    const v = (part ? bookScore(part.terms, d, me) : d.v) + (prior ? prior * Math.max(-12, bot.adv(d.act)) : 0);
    if (v > bv) { v2 = bv; bv = v; best = d.act; } else if (v > v2) v2 = v;
  }
  if (bot.onGap) bot.onGap(Number.isFinite(v2) ? bv - v2 : Infinity); // analysis only (ranked/engine-match.js)
  return best;
}

/**
 * For research tools (the opening book's fit): what the recipe sees for the
 * given spots of the pick at hand: [{ vertex, reply, v, f: bookFeatures }].
 */
export function openingDetail(bot, w, settleOptions, vertices) {
  const second = (w.pending && w.pending.round) >= 2, me = w.you;
  const want = new Set(vertices);
  const cands = settleOptions(bot, w, me, second).filter((c) => want.has(c[1].vertex));
  return completions(bot, w, cands, settleOptions).map((d) => ({ vertex: d.act.vertex, reply: d.reply, v: d.v, f: bookFeatures(d, me) }));
}
