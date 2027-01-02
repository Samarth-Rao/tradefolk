// SamBot for Tradefolk: a learned win-probability model with a short search
// over its own turn, human-like trading (offers, answers, persona quirks) and
// ten calibrated strength levels. Trained and rated in catanai/ (the bot lab);
// see shared/sambot/README.md.
//
//   samAction(view, seat, { level, style, persona, trade }) -> action | undefined
//
// undefined means "not mine to decide" (module prompts and phases, gold
// picks, the Extra Build slot): the caller falls back to another bot, which
// hands module decisions to each module's own bot hook. Every variant is
// supported this way; mods.js has what SamBot knows about modules.

import { RES, TERRAIN_RES, OFFER_CAP } from '../constants.js';
import { TRADE_ANSWER_MS, TRADE_GRACE_MS } from '../trade-clock.js';
import { timeLimit } from '../timers.js';
import * as R from '../rules.js';
import { LEVELS, SUGGESTED, MODEL, MODEL_MODULES } from './weights.js';
import { MODEL_BEFORE } from './weights-before.js';
import { exWagon, exPrepare, exHas, exKey, exRows, exSize } from './exnet.js';
import { trackHands, idleTurns, expectedHand, trackedMem, simMem, swapTracker, comHands, handNotes, readHands, keepHands, TRACK_COM, TRACK_MODS, TRACK_FIX } from './tracker.js';
import { tradeGain, tradeReasons, ensureHas } from './trade.js';
import { loadFor, K, searchFast, scoreMoves, settleFast, noteCheck, workBudget, fastStats } from './fast.js';
import { rollout } from './forecast.js';
import { takesFor, takesReset, takesAll, takeFacts, takeChance, noteOffer, noteAnswers, closeAsks, learnAsk, answerNotes, readAnswers, keepAnswers } from './takes.js';
import { nextOptions, moduleGame, forecastPick, setupByFinal, openingDetail, robberPick } from './next.js';
import { ROOT_RVIN } from './next.js';
import { riversInner } from './modsim.js';
import { ROOT_DISCOM } from './next.js';
import { ROOT_MODLATE } from './next.js';
import { ROOT_WGOLD, ROOT_WGOLD_KEEP, ROOT_RGOLD } from './next.js';
import { winLine, winTrades, WORK as WIN_WORK } from './winturn.js';
import { opponentSkill, skillOffsets, answerStyle, openingNotes, readOpenings, keepOpenings } from './opponents.js';
import { hasMods, roadsBlocked, modMain, seafaring, awardsOn } from './mods.js';
import { diceOdds, deckNotes, readDeck, keepDeck } from './dice.js';
import { modPrompt, handlesPrompt } from './modplay.js';
import { modPrepare, modBuilt, modMoves, modOwnFirst, modStrip, ownModules } from './modsim.js';
import { mxOptions, mxPrepare, mxMoves, mxStrip, mxOwnFirst, mxRoll, mxRefine, mxDefend } from './modown.js';
import { comOn, comPrepare, comOffers, comScore, comWins, hasCom, isCom, withCom } from './comtrade.js';
import { VARIANT_MODELS } from './weights-variants.js';
import { HV_CAL, modelTerms, hiddenVp, estimateHands, winProbs, value, tradeUtility, asSeat, vpOf, PERSONA } from './brain.js';
import {
  fork, build, bankTrade, playerTrade, buyDev, playSoldier, playYearOfPlenty, playMonopoly, moveShip, roadLen,
  playRoadBuilding, robberTo, victimsAt, discard, handOf, canPay, handSize, addCards,
} from './sim.js';
import { winNowGain, winNowChance, takesRoad, nearsArmy } from './winnow.js';
import { playoutJob } from './playout.js';
import { gameKey, resetGameKeys, recall, makeRoom, num, nums, bySeat } from './gamekey.js';

export { LEVELS as SAM_LEVELS, SUGGESTED as SAM_SUGGESTED };
export const SAM_MODEL_VERSION = MODEL.version;

const { robberValue } = K;
const TOP_K = 10;
const DEPTH = 3; // my moves searched ahead within the turn (Tradefolk games: depth 3 beat 2 by ~8 points of win share)
// The search is limited by work, not by the clock: so many positions per decision (fast.js WORK),
// whatever the machine and its load, so the bot plays the same under load. The clock is only a
// backstop for a machine far too slow for that (the work budget is about 0.15 s of a 2024 laptop core).
const BUDGET_MS = 1500;
const WAIT_MS = 6000; // how long an offer stays open for people to answer

// ---------------------------------------------------------------- setup
export function samSupports(view) {
  return !!(view && view.config && view.board);
}

/** Decisions SamBot leaves to the module bots: module prompts and module phases. */
const moduleDecision = (view) => !!(view.ui && view.ui.prompt) || String(view.phase || '').includes('.');

// A safety net like the one in shared/bot.js: a turn that runs too long (a
// module action that keeps succeeding without changing much) is ended.
let turnActs = new Map();
function overActive(view, p) {
  if (view.phase !== 'main' && view.phase !== 'window') return false;
  // Polls while an offer is open are waits, not moves: the server asks every 0.7 s, so counting them
  // would end the bot's turn right after a human took ~40 s to answer.
  if (view.trade) return false;
  const key = `${gameKey(view)}:${p}:${view.turn}:${view.paired ? 1 : 0}`;
  const n = (recall(turnActs, key) || 0) + 1;
  if (n === 1) makeRoom(turnActs, 500);
  turnActs.set(key, n);
  return n > 60;
}

// "max" plays for the win and nothing else: no leader grudges, no rules of
// thumb, every trade judged by its effect on my win probability, now and over
// the next rounds (forecast), with offers aimed at whoever is likeliest to take
// a deal that favours me.
const PURE = { leader_aversion: 0, refuse_at_vp: 99, suspicion: 1, need_weight: 0, discard_fear: 1, margin: 0.0005, max_offers: 4 };

/** Which per-variant win model applies (weights-variants.js), or null for the base model. */
export function variantKey(view) {
  const m = (view && view.config && view.config.modules) || {};
  if (m.seafarers === true) return m.seaMap === 'fog' ? 'fog' : 'sea';
  for (const id of ['knights', 'explorers', 'wagons', 'raids', 'caravans', 'rivers', 'fishing', 'events']) if (m[id] === true) return id;
  return null;
}
function variantModel(view) {
  const k = variantKey(view);
  const vm = k && VARIANT_MODELS[k];
  return vm ? { id: `variant:${k}:${vm.version}`, weights: vm.weights } : null;
}

function makeBot(opts, w) {
  const styles = String(opts.style || '').split('+').filter(Boolean);
  const level = Math.max(1, Math.min(LEVELS.length, Number(opts.level) || LEVELS.length));
  const L = LEVELS[level - 1];
  if (level < LEVELS.length && opts.before === undefined) opts = { ...opts, before: true }; // the lower levels stay as they were measured
  const temperature = opts.temperature ?? L.temperature;
  // Levels with `slip` play the full bot but, on that share of turn and opening decisions, pick by
  // score at random (softmax at slipT) instead, skipping the forecast choice: an occasional mistake.
  const slip = opts.slip ?? (opts.temperature == null ? L.slip || 0 : 0);
  const max = opts.mode === 'max' || styles.includes('max');
  const persona = max ? PURE : PERSONA(opts.persona || 'default');
  const trader = styles.includes('trader');
  return {
    ...nextOptions(opts, w, temperature), // the fast path, the forecast move choice and the opening model (next.js)
    max,
    onGap: opts.onGap || null, // analysis only (ranked/engine-match.js)
    maxOfferMode: opts.maxOfferMode ?? 1, // max mode: default-mode offers when the forecast offer finds none (+3.5 ±1.9 vs 3 hard, +0.3 ±2.3 at 2 SamBots + hard; 2 = default offers only, +0.5 ±2.2)
    forecast: opts.forecast ?? (max ? 2 : 0), // rounds simulated when judging a trade (0 = static model only)
    counter: opts.counter !== false, // make counteroffers when the engine takes them
    xnWag: opts.xnwag === true, // and in Wagons it decides on baggage and cards, not the module bot (exWagon)
    xnTidy: opts.xntidy === true, // in Knights: no payable city left lying, no offer that gives two cards more
    xnet: opts.xnet > 0 && variantKey(w) && w.phase !== 'setup' && exHas(exKey(w)) ? Math.min(1, opts.xnet) : 0, // the server's Max in an expansion: how much of a win chance its learned judge says (exnet.js)
    openFilter: opts.openFilter || null, // lab only: restrict my opening spots
    winNow: opts.winNow !== false, // refuse trades that let the player on turn win on the spot
    wnRobber: opts.wnRobber === true, // rob a player who could win next turn (lab: wr)
    pairedFix: opts.pairedFix === true, // paired turns: who rolls next, paired phases in the forecast (lab: pt)
    sbForecast: opts.sbForecast === true, // special build: the forecast lets seats build between turns (lab: sbf)
    // how much of an answer's worth comes from the next two rounds (foresee, answerOffer): +1.4 ±0.6 with 4 players (32,000 boards), +2.6 ±0.8 with 3 (20,000).
    // Measured in the base game at the top level, so only there; max mode has its own forecast, and playouts stay as they were.
    foresee: opts.foresee ?? (level === LEVELS.length && !max && opts.gameId !== SIM && !variantKey(w) ? 0.25 : 0),
    robDots: opts.robdots ?? (opts.gameId === SIM ? 0 : 1), // (not in playouts: those stay as the C++ plays them)
    // the robber goes to no hex that plainly blocks less than another (robberHexes); 0: off
    vainAsks: !!opts.vainasks, // lab: people are also asked for more than I give when it helps none of them (vain)
    longShots: !!opts.longshots, // lab: offers with hardly a chance also go to people (worthAsking)
    roadGuard: opts.roadguard ?? (opts.gameId === SIM ? 0 : 3), // this close to winning, no deal that lets the other take my Longest Road or Largest Army (awardGift); 0: off
    winNowV: opts.winNowV || 1, // 2: also card purchases and partners not on turn (lab: wn2)
    wgold: opts.wgold ?? (!!ROOT_WGOLD && !opts.before), // wagons: 2 gold for a card is my own move (modsim.js wagonsMoves; lab: wgd)
    wgoldKeep: opts.wgoldkeep ?? ROOT_WGOLD_KEEP, // gold it keeps back for tolls (lab: wgkN)
    rgold: opts.rgold ?? (!!ROOT_RGOLD && !opts.before), // raids: 2 gold for a card is my own move (modsim.js raidsMoves; lab: rgd)
    rvIn: opts.rvin ?? (!!ROOT_RVIN && !opts.before), // rivers: coin purchases inside the search (modsim.js riversInner; lab: rvi)
    discCom: opts.discom ?? (!!ROOT_DISCOM && !opts.before), // lab: in Knights, throw commodities beyond the next improvement first
    mx: mxOptions(opts, w, temperature), // module actions SamBot plays itself (modown.js)
    modActs: opts.modActs !== false, // module actions on my turn (module bots' suggestions); off = core moves only (lab)
    modLate: opts.modLate ?? (!opts.before && ROOT_MODLATE.some((id) => ((w && w.config && w.config.modules) || {})[id] === true)),
    windowOwn: !!opts.windowOwn, // lab: SamBot's own Extra Build search instead of the hard bot's
    skill: opts.skill ?? max, // read opponents' skill (opponents.js) and treat strong ones as bigger threats (on in max mode; paired re-check +1 to +2 points, within noise; the old +8 to +13 was a seat-order artifact)
    ratings: opts.ratings || null, // { seat: rating } when known (ranked play)
    mix: opts.mix ?? 0.5, // weight of the forecast against the static model
    terms: modelTerms(styles.filter((s) => s !== 'trader' && s !== 'noleader' && s !== 'max'), opts.model || variantModel(w) || (opts.before ? { id: 'before', weights: MODEL_BEFORE.weights } : moduleGame(w) ? { id: 'modules', weights: MODEL_MODULES.weights } : null)), // opts.model: {id, weights}, for testing candidates
    persona,
    noOffers: opts.noOffers === true, // playouts (playout.js): answers, and offers that win, but no others
    temperature,
    slip,
    slipT: opts.slipT ?? L.slipT ?? 0.02,
    trade: opts.trade !== false,
    maxOffers: trader ? 4 : persona.max_offers,
    tradeCapVp: styles.includes('noleader') ? 7 : (opts.tradecap ?? (w.players.some((p, q) => q !== w.you && p && p.isBot === false) ? 1 : 0)) ? (w.vpTarget || 10) - (opts.tradecap ?? 1) : null, // with people: no deal with somebody one point from winning. As strong as without (12/30, 9,099 games: 3,199 wins to 3,171), and what people expect
    me: w.you,
    lookahead: opts.lookahead ?? 3,
    depth: opts.depth ?? DEPTH,
    topK: opts.topK ?? TOP_K,
    deadline: Date.now() + (opts.budgetMs ?? BUDGET_MS),
    work: workBudget(opts), // positions the turn search may still look at in this decision (fast.js)
  };
}

function prepare(view, p, peek, opts = {}) {
  const w = { ...view, you: p, est: {}, hidden: {} };
  w.est = peek ? Object.fromEntries(Object.entries(peek).filter(([q]) => Number(q) !== p).map(([q, h]) => [q, { ...h }])) : trackHands(view, p, { com: opts.trackCom ?? !!TRACK_COM, mods: opts.trackMods ?? !!TRACK_MODS, fix: opts.trackFix ?? !!TRACK_FIX, grainLog: opts.trackGrainLog === true, fixWagon: opts.trackFixWagon === true, joint: opts.trackJoint === true, comKeys: opts.trackComKeys === true }); // lab: trackCom counts knights' commodities apart from resources; trackMods reads module purchases and gold trades
  w.hidden = hiddenVp(w, p, 1, idleTurns(view, p), opts.hvCal ? HV_CAL : null);
  w.hand = { ...(view.hand || {}) };
  w.rates0 = view.rates || null; // the engine's rates, module adjustments included
  w.hr0 = view.same ? view.rates : R.bankRates(view, p); // view.same: a playout's view (playout.js), what follows from the pieces alone and is kept while they stay
  w.pk = view.same ? view.same.pk(p, view.robber) : {}; // pieces token: features.js caches per-seat piece features on it (sim.js replaces it on every change)
  w.noRoads = roadsBlocked(view, p);
  w.paired = !!view.paired; // 5-6 players: the paired player may not trade with players
  // Paired turns (5-6 players): after a turn the player 3 seats on takes a second Action
  // phase; the next to roll is the one after the turn's owner, not after the paired player.
  w.pairedOn = opts.pairedFix === true && !!view.pairedOn;
  w.nextRoller = w.pairedOn && view.paired ? (view.paired.from + 1) % view.players.length : undefined;
  w.sea = seafaring(view);
  w.diceP = diceOdds(view, p); // null unless the event deck replaces the dice
  w.noBank = view.phase === 'window'; // Extra Build: building only
  modPrepare(w, view);
  w.onBuilt = w.rv || w.cv ? modBuilt : null;
  if (hasMods(view)) {
    w.noAwards = !awardsOn(view);
    // Module road bonuses (e.g. caravans): keep the part of each seat's length the board alone doesn't show.
    w.lenBonus = view.players.map((pl, q) => Math.max(0, (pl.roadLen || 0) - roadLen(view, q)));
  }
  return w;
}

/** My bank rates in a hypothetical: the engine's, improved by any harbor my new buildings reach. */
const ratesMemo = []; // the last ones by seat: they change with its buildings only (which are never changed in place)
function ratesOf(w, me) {
  if (!w.rates0) return R.bankRates(w, me);
  const k = ratesMemo[me];
  if (k && k.b === w.buildings && k.r0 === w.rates0 && k.h0 === w.hr0) return k.out;
  const now = R.bankRates(w, me), out = {};
  ratesMemo[me] = { b: w.buildings, r0: w.rates0, h0: w.hr0, out };
  for (const r of RES) out[r] = Math.min(w.rates0[r] ?? 4, now[r] < (w.hr0[r] ?? 4) ? now[r] : 99);
  return out;
}

// Analysis hook (ranked/engine-match.js): opts.onGap(gap) hears how far the best choice is ahead of the
// next best, in win probability, at each choice. Play is unchanged.
const noteGap = (bot, v1, v2) => { if (bot.onGap) bot.onGap(Number.isFinite(v2) ? v1 - v2 : Infinity); };

function choose(bot, scored) {
  let best = scored[0];
  for (const s of scored) if (s[0] > best[0]) best = s;
  if (bot.onGap) { let v2 = -Infinity; for (const s of scored) if (s !== best && s[0] > v2) v2 = s[0]; noteGap(bot, best[0], v2); }
  const T = bot.temperature;
  if (!(T > 0) || scored.length === 1) return best;
  const wts = scored.map(([v]) => Math.exp((v - best[0]) / T));
  let r = Math.random() * wts.reduce((a, b) => a + b, 0);
  for (let i = 0; i < scored.length; i++) { r -= wts[i]; if (r <= 0) return scored[i]; }
  return best;
}

/** This decision is a slip (levels with `slip`): pick by score at random, no forecast choice. */
const slips = (bot) => bot.slip > 0 && Math.random() < bot.slip;
const slipBot = (bot) => ({ temperature: bot.slipT });

// ---------------------------------------------------------------- moves and search
const expectOver = (bot, outs, f) => outs.reduce((t, [x, pr]) => t + pr * f(x), 0);

function pVpCard(w) {
  const mine = (w.dev || []).filter((c) => c.type === 'victoryPoint').length;
  let unseen = w.deckCount || 0;
  w.players.forEach((pl, i) => { if (i !== w.you) unseen += pl.devCount || 0; });
  return unseen > 0 ? Math.max(0, Math.min(1, (5 - mine) / unseen)) : 0;
}

const playableDev = (w, t) => w.devEnabled && !((w.turnFlags && w.turnFlags.devPlayed) >= 1) && (w.dev || []).some((c) => c.type === t && c.turn < w.turn);

// Robbing a player who could win on their next turn: the win model is smooth and
// misses "one card short of winning". With `wnRobber` (lab: wr) a steal from a
// player whose chance of winning next turn is above 2% earns ROB_THREAT x how much
// the steal lowers that chance (cards drawn at random from their estimated hand).
const ROB_THREAT = 0.5;
function threatBonus(bot, w, victim) {
  if (!bot.wnRobber || victim == null || victim === w.you) return 0;
  const h = w.est[victim];
  if (!h) return 0;
  const tot = handSize(h);
  if (tot <= 0) return 0;
  const base = winNowChance(w, victim, h, { buy: true });
  if (base < 0.02) return 0;
  let after = 0;
  for (const r in h) {
    if (!(h[r] > 0)) continue;
    after += (h[r] / tot) * winNowChance(w, victim, { ...h, [r]: h[r] - 1 }, { buy: true });
  }
  return ROB_THREAT * (base - after);
}

/**
 * The chance that a line of builds and bank trades wins this turn after the outcomes `outs` (winturn.js).
 * A steal on my own turn that may complete such a line gets this chance on top of its value
 * (next.js ROOT_WINSTEAL): the win model is smooth and does not see that one card ends the game.
 */
function winAfter(bot, outs) {
  let p = 0, tot = 0;
  const budget = { n: WIN_WORK };
  for (const [x, pr] of outs) {
    tot += pr;
    if ((x.vpTarget || 10) - (x.vpTotal || 0) > 5) continue;
    if ((x.vpTotal || 0) >= (x.vpTarget || 10) || winLine(x, ratesOf(x, x.you), bot.winTurn || 6, budget)) p += pr;
  }
  return tot > 0 ? p / tot : 0;
}

/** winAfter for a steal from each victim on one position: the card decides it, not the hex, so each kind is looked up once. */
function stealWins(bot, w) {
  if ((w.vpTarget || 10) - (w.vpTotal || 0) > 5) return () => 0;
  const rates = ratesOf(w, w.you), known = {};
  const line = (r, budget) => { // as winLine with this budget: the work it takes is the same every time, unless it runs out
    const k = known[r];
    if (k && budget.n > k.work) { budget.n -= k.work; return k.win; }
    const n0 = budget.n, win = (w.vpTotal || 0) >= (w.vpTarget || 10) || !!winLine(w, rates, bot.winTurn || 6, budget, null, r ? addCards(w.hand, { [r]: 1 }) : w.hand);
    if (budget.n > 0) known[r] = { win, work: n0 - budget.n };
    return win;
  };
  return (victim) => {
    const h = handOf(w, victim), all = handSize(h), budget = { n: WIN_WORK };
    if (all <= 0) return line('', budget) ? 1 : 0;
    let p = 0, tot = 0;
    for (const r of RES) { const n = h[r] || 0; if (n > 0) { tot += n / all; if (line(r, budget)) p += n / all; } }
    return tot > 0 ? p / tot : 0;
  };
}

/** Best robber placement and steal: { act, victim, v } scored by expected value. */
/**
 * The hexes worth a robber. The win model sees the card stolen well and the income blocked badly: one move in seven went to
 * a hex of one or two dots. Left out: a hex when another lets me rob the same players, costs no rival less and me no more, and
 * blocks more in all; and one of one or two dots when each player I could rob there can be robbed on a better number.
 */
function robberHexes(bot, w) {
  const me = w.you, legal = R.legalRobberHexes(w, me);
  if (!bot.robDots || legal.length < 2) return legal;
  const at = legal.map((id) => {
    const h = w.board.hexes[id], dots = h.number ? 6 - Math.abs(7 - h.number) : 0, on = w.players.map(() => 0);
    for (const v of h.corners) { const b = w.buildings[v]; if (b) on[b.p] += (b.kind === 'city' ? 2 : 1) * dots; }
    return { id, dots, on, vics: victimsAt(w, me, id), all: on.reduce((n, x, q) => (q === me ? n : n + x), 0) };
  });
  const worse = (a) => at.some((b) => b.all > a.all && b.on[me] <= a.on[me] && a.on.every((x, q) => q === me || b.on[q] >= x) && a.vics.every((q) => b.vics.includes(q)))
    || (a.dots <= 2 && a.vics.length > 0 && a.vics.every((q) => at.some((b) => b.dots > 2 && b.on[me] <= a.on[me] && b.vics.includes(q))))
    || (a.vics.length === 0 && a.all === 0 && at.some((b) => b.all > 0 && b.on[me] <= a.on[me]));
  const good = at.filter((a) => !worse(a)).map((a) => a.id);
  if (bot.xnet > 0) { const off = at.filter((a) => a.on[me] === 0 && a.vics.length && a.all > 0); if (off.length) { const k = off.filter((a) => good.includes(a.id)); return (k.length ? k : off).map((a) => a.id); } } // the expansions' judge: never my own hex while another one robs somebody
  return good.length ? good : legal;
}
function bestRobber(bot, w, all = null) {
  const me = w.you, hexes = robberHexes(bot, w);
  let best = null;
  // The kernel values a steal on one loaded position; positions are then built only where somebody asks for them.
  const quick = bot.fast === true && !bot.wnRobber && !w.sea && !w.onBuilt && loadFor(bot, w, bot.persona), wins = quick && bot.winSteal && w.current === me ? stealWins(bot, w) : null;
  const hexV = {}; // best value per robber hex (for onGap: the gap to the next best hex)
  for (const hex of hexes) {
    const vics = victimsAt(w, me, hex);
    for (const victim of vics.length ? vics : [null]) {
      if (quick) {
        let v = robberValue(hex, victim == null ? -1 : victim, true);
        if (wins && victim != null) v += wins(victim);
        if (!best || v > best.v) best = { hex, victim, v };
        if (all) all.push({ hex, victim, v, get outs() { return robberTo(w, me, hex, victim); } });
        if (bot.onGap && !(v <= (hexV[hex] ?? -Infinity))) hexV[hex] = v;
        continue;
      }
      const outs = robberTo(w, me, hex, victim);
      let v = expectOver(bot, outs, (x) => value(bot, x)) + threatBonus(bot, w, victim);
      if (bot.winSteal && victim != null && w.current === me) v += winAfter(bot, outs); // a steal that may win this turn
      if (!best || v > best.v) best = { hex, victim, v };
      if (all) all.push({ hex, victim, v, outs });
      if (bot.onGap && !(v <= (hexV[hex] ?? -Infinity))) hexV[hex] = v;
    }
  }
  if (bot.onGap && best) noteGap(bot, best.v, Math.max(-Infinity, ...Object.entries(hexV).filter(([h]) => String(h) !== String(best.hex)).map(([, v]) => v)));
  return best;
}

const once = (f) => { let r; return () => r || (r = f()); };
/** The position after my knight, and its best robber move (asked for more than once in a decision). */
function knight(bot, w) {
  const k = bot.knight;
  if (k && k.w === w) return k;
  const x = playSoldier(w, w.you);
  return (bot.knight = { w, x, b: bestRobber(bot, x) });
}

/** The legal places, kept with the pieces in playouts. */
function legal(w, kind) {
  const me = w.you, k = w.same;
  if (k && k.b === w.buildings && k.r === w.roads) return k[kind][me] || (k[kind][me] = R[kind](w, me));
  return R[kind](w, me);
}

/** My possible moves now: [{ act, outs: () => [[view, p]] }]. */
function moves(bot, w, { devs = true } = {}) {
  const me = w.you;
  const out = [];
  const pieces = w.players[me].piecesLeft || {};
  const costs = w.costs;
  if (pieces.city > 0 && canPay(w.hand, costs.city)) for (const at of legal(w, 'legalCities')) out.push({ act: { type: 'build', kind: 'city', at }, outs: () => [[build(w, me, 'city', at), 1]] });
  if (pieces.settlement > 0 && canPay(w.hand, costs.settlement)) for (const at of legal(w, 'legalSettlements')) out.push({ act: { type: 'build', kind: 'settlement', at }, outs: () => [[build(w, me, 'settlement', at), 1]] });
  if (pieces.road > 0 && !w.noRoads && canPay(w.hand, costs.road)) for (const at of legal(w, 'legalRoads')) out.push({ act: { type: 'build', kind: 'road', at }, outs: () => [[build(w, me, 'road', at), 1]] });
  if (w.sea && pieces.ship > 0 && canPay(w.hand, costs.ship)) for (const at of R.legalShips(w, me)) out.push({ act: { type: 'build', kind: 'ship', at }, outs: () => [[build(w, me, 'ship', at), 1]] });
  if (w.devEnabled && (w.deckCount || 0) > 0 && canPay(w.hand, costs.devCard)) out.push({ act: { type: 'buyDev' }, outs: () => buyDev(w, me, pVpCard(w)) });
  const rates = w.noBank ? {} : ratesOf(w, me);
  for (const g of RES) {
    const k = rates[g];
    if (!k || (w.hand[g] || 0) < k) continue;
    for (const r of RES) if (r !== g && (w.bank[r] || 0) > 0) out.push({ act: { type: 'bankTrade', give: { [g]: k }, get: { [r]: 1 } }, outs: () => [[bankTrade(w, me, { [g]: k }, { [r]: 1 }), 1]] });
  }
  if (bot.mx && (w.ex || w.kk)) out.push(...mxMoves(w, devs)); // module moves SamBot plays itself (modown.js)
  if (!devs && w.rvIn) out.push(...riversInner(w)); // rivers: coins for the last card a build lacks (modsim.js)
  if (!devs) return out;
  if (w.sea && !(w.turnFlags && w.turnFlags.shipMoved)) {
    for (const from of R.movableShips(w, me)) for (const to of R.shipTargets(w, me, from)) out.push({ act: { type: 'moveShip', from, to }, outs: () => [[moveShip(w, me, from, to), 1]] });
  }
  if (playableDev(w, 'soldier')) {
    out.push({ act: { type: 'playDev', card: 'soldier' }, outs: once(() => { const { x, b } = knight(bot, w); return b ? robberTo(x, me, b.hex, b.victim) : [[x, 1]]; }) });
  }
  if (playableDev(w, 'yearOfPlenty')) {
    for (let i = 0; i < RES.length; i++) for (let j = i; j < RES.length; j++) {
      const a = RES[i], b = RES[j];
      const cards = a === b ? { [a]: 2 } : { [a]: 1, [b]: 1 };
      if (!canPay(w.bank, cards)) continue;
      out.push({ act: { type: 'playDev', card: 'yearOfPlenty', cards }, outs: once(() => [[playYearOfPlenty(w, me, cards), 1]]) });
    }
  }
  if (playableDev(w, 'monopoly')) for (const res of RES) out.push({ act: { type: 'playDev', card: 'monopoly', res }, outs: once(() => [[playMonopoly(w, me, res), 1]]) });
  if (playableDev(w, 'roadBuilding') && pieces.road > 0 && !w.noRoads && R.legalRoads(w, me).length) { // with nowhere to build, the engine refuses the card
    out.push({ act: { type: 'playDev', card: 'roadBuilding' }, outs: once(() => [[freeRoads(bot, playRoadBuilding(w, me), 2), 1]]) });
  }
  return out;
}

function freeRoads(bot, w, n) {
  let x = w;
  for (let k = 0; k < n; k++) {
    const roads = R.legalRoads(x, x.you);
    if (!roads.length || !(x.players[x.you].piecesLeft.road > 0)) break;
    let best = null, bv = -1;
    for (const e of roads) { const y = build(x, x.you, 'road', e, { free: true }); const v = value(bot, y); if (v > bv) { bv = v; best = y; } }
    x = best;
  }
  return x;
}

/** Best value reachable this turn with up to `depth` more of my moves. */
function search(bot, w, depth) {
  if (bot.fast && !bot.checking) { const v = searchFast(bot, w, depth, search); if (v !== null) return v; } // the kernel (fast.js); null: a position it does not model
  let best = value(bot, w);
  fastStats.plain++;
  if (depth <= 0 || best >= 1 || ++bot.work.plain > bot.work.plainMax || Date.now() > bot.deadline) return best;
  for (const m of moves(bot, w, { devs: false })) best = Math.max(best, expectOver(bot, m.outs(), (x) => search(bot, x, depth - 1)));
  return best;
}

// ---------------------------------------------------------------- trading
let offerMemory = new Map(); // seat/turn -> offers made this turn
function boardKey(w) {
  return gameKey(w.view || w);
}
function memFor(w) {
  const key = `${boardKey(w)}:${w.you}:${w.turn}`;
  if (!recall(offerMemory, key)) {
    makeRoom(offerMemory, 500);
    offerMemory.set(key, { made: new Set(), opened: new Map() });
  }
  return offerMemory.get(key);
}

function candidateOffers(hand) {
  const out = [];
  for (const g of RES) {
    const have = hand[g] || 0;
    if (!have) continue;
    for (const r of RES) {
      if (r === g) continue;
      for (const [gn, rn] of [[1, 1], [2, 1], [1, 2]]) if (have >= gn) out.push({ give: { [g]: gn }, get: { [r]: rn } });
      if (have >= 2) for (const r2 of RES) if (r2 > r && r2 !== g) out.push({ give: { [g]: 2 }, get: { [r]: 1, [r2]: 1 } });
    }
  }
  return out;
}
const offerKey = (o) => JSON.stringify([o.give, o.get]);
const cardCount = (c) => Object.values(c || {}).reduce((a, b) => a + (b || 0), 0);
const cleanCards = (c) => Object.fromEntries(Object.entries(c).filter(([, n]) => n > 0));
/** Only base resources (the model gives module cards such as commodities no value, so it never trades them). */
const resOnly = (t) => !!t && [t.give, t.get].every((c) => Object.keys(c || {}).every((r) => RES.includes(r) || !(c[r] > 0)));
/** Cards I can judge: resources, and in Knights commodities where part kca or kct is on (comtrade.js). */
const canJudge = (w, t) => resOnly(t) || (!!w.ct && !!t && [t.give, t.get].every((c) => Object.keys(c || {}).every((r) => RES.includes(r) || isCom(r) || !(c[r] > 0))));
/** The position a trade is judged on: with the opponents' commodities when it has any. */
const judgeOn = (w, t) => (w.ct && hasCom(t) ? withCom(w) : w);
/** The engine takes counteroffers (view.trade.counters exists). */
const countersOn = (t) => !!t && t.counters !== undefined && t.counters !== null;

/**
 * Counteroffer candidates to an open offer, in my terms: { give: what I hand
 * over, get: what I receive }. Small changes to their offer, plus plain swaps
 * for something they offered (they hold it: the engine checked).
 */
function counterCandidates(w, t) {
  const KINDS = w.ct && ((w.ct.offers && !w.ct.narrow) || hasCom(t)) ? w.res || RES : RES; // Knights: commodities too
  const hand = w.hand, theirGive = t.give, theirGet = t.get;
  const out = [], seen = new Set();
  const push = (give, get) => {
    give = cleanCards(give); get = cleanCards(get);
    if (!cardCount(give) || !cardCount(get) || KINDS.some((r) => give[r] && get[r]) || !canPay(hand, give)) return;
    const k = offerKey({ give, get });
    if (!seen.has(k) && !(offerKey({ give: theirGet, get: theirGive }) === k)) { seen.add(k); out.push({ give, get }); }
  };
  for (const r in theirGet) {
    if (cardCount(theirGet) > 1) push({ ...theirGet, [r]: theirGet[r] - 1 }, theirGive); // I give one card fewer
    for (const x of KINDS) if (x !== r && (hand[x] || 0) > 0 && !theirGive[x]) push({ ...theirGet, [r]: theirGet[r] - 1, [x]: (theirGet[x] || 0) + 1 }, theirGive); // a different card
  }
  for (const r in theirGive) {
    push(theirGet, { ...theirGive, [r]: theirGive[r] + 1 }); // one more of what they offered
    for (const x of KINDS) {
      if (x === r || !(hand[x] > 0)) continue;
      push({ [x]: 1 }, { [r]: 1 });
      if (hand[x] >= 2) push({ [x]: 2 }, { [r]: 1 });
      if (theirGive[r] >= 2) push({ [x]: 1 }, { [r]: 2 });
    }
  }
  return out;
}

/**
 * The best counteroffer to an open offer, or null. gainOf(after, c) scores a
 * counter for me; the offerer's own judgement (from their seat) gives the
 * chance they take it.
 */
function bestCounter(bot, w, t, gainOf) {
  const me = w.you, from = t.from;
  const dflt = PERSONA('default');
  let w0 = ensureHas(w, from, t.give);
  let wq = asSeat(w0, from);
  const st = bot.skill ? answerStyle(w, me, from, bot.sk) : { scale: 0.006, grudge: 1 };
  const L = bot.learnCounter > 0 ? bot.takes : null; // the chance as learned from this player's answers (takes.js)
  let best = null, can = null;
  const plain = [w, w0, wq];
  let coms = null; // the same three with the opponents' commodities, for counters that have any
  for (const c of counterCandidates(w, t)) {
    if (w.ct && hasCom(c) && !coms) { const x = withCom(plain[0]), y = ensureHas(x, from, t.give); coms = [x, y, asSeat(y, from)]; }
    [w, w0, wq] = w.ct && hasCom(c) ? coms : plain;
    if (bankBeats(w, c.give, c.get)) continue;
    if (!canPay(w0.est[from], c.get)) continue; // they must be able to pay what I ask
    if (handsWin(bot, w0, from, c.get, c.give) || awardGift(bot, w0, from, c.get, c.give)) continue;
    const theirs = tradeUtility(bot, wq, me, playerTrade(wq, from, me, c.get, c.give), dflt);
    if (theirs == null) continue;
    let P;
    if (L) {
      can = can || openBuilds(w0, from);
      P = takeChance(L, from, takeFacts(w0, from, can, c.give, c.get, theirs, dflt.margin, expectedHand(bot.view, me, from)));
      if (P < (w.players[from].isBot === false && !bot.longShots ? LONG_SHOT : 0.05)) continue;
    } else {
      P = sigmoid((theirs - dflt.margin) / st.scale) * st.grudge;
      if (P < 0.25) continue;
    }
    const g = gainOf(playerTrade(w0, from, me, c.get, c.give), c, w);
    if (g == null || g <= bot.persona.margin + (bot.max ? 0 : bot.pickAns)) continue;
    if (!best || P * g > best.ev) best = { c, ev: P * g, P, g };
  }
  return best;
}

// Never hand the player whose turn it is the game: refuse a trade that
// raises their chance of winning on the spot by more than 1 point (winnow.js).
const WIN_NOW_EPS = 0.01;
// Version 2 (`winNowV: 2`) also counts action cards they could buy this turn (each
// may be a victory point, usable at once), and checks a partner who is not on
// turn: the cards I give them stay in their hand until their own turn, so refuse
// a trade that raises their chance of winning then by more than 2 points.
const WIN_NEXT_EPS = 0.02;
function handsWin(bot, w, from, theyGive, theyGet) {
  if (bot.winNow === false) return false;
  if (w.ct && hasCom({ give: theyGive, get: theyGet })) { const b = w.est[from] || {}; if (comWins(w, from, b, addCards(addCards(b, theyGive, -1), theyGet))) return true; }
  const v2 = bot.winNowV === 2;
  const onTurn = from === w.current;
  if (!onTurn && !v2) return false;
  const before = w.est[from] || {};
  const after = addCards(addCards(before, theyGive, -1), theyGet);
  const g = winNowGain(w, from, before, after, v2 ? { buy: true, offTurn: true } : {});
  if (globalThis.__hw) globalThis.__hw[w.you] = { from, gain: g };
  return g > (onTurn ? WIN_NOW_EPS : WIN_NEXT_EPS);
}

// Within bot.roadGuard points of winning and holding Longest Road or Largest Army: would these cards let them take it (for
// the army: buy a card when they are level in knights), where they could not before? The value model sees a road or two, not that my last points go with them (a bot at 9 points did this).
function awardGift(bot, w, q, theyGive, theyGet) {
  const road1 = !!w.awards && w.awards.longestRoad === w.you, army = !!w.awards && w.awards.largestArmy === w.you;
  if (!bot.roadGuard || !(road1 || army)) return false;
  if ((w.vpTarget || 10) - (w.vpTotal || 0) > bot.roadGuard) return false;
  const est = w.est[q] || {}, before = { ...est };
  for (const r in theyGet) if (theyGet[r] > 0) before[r] = 0; // who wants a card has none to spare, whatever I had counted
  const after = addCards(addCards(est, theyGive, -1), theyGet), left = (w.players[q].handCount || 0) - RES.reduce((n, r) => n + (theyGive[r] || 0), 0);
  // Who asks for a part of it has the other parts, if they keep enough cards and give none of those away: I am not sure what they hold.
  const likely = (cost = {}) => {
    const rest = RES.filter((r) => cost[r] > 0 && !(theyGet[r] > 0));
    if (!RES.some((r) => cost[r] > 0 && theyGet[r] > 0) || rest.some((r) => theyGive[r] > 0) || left < rest.reduce((n, r) => n + cost[r], 0)) return after;
    const h = { ...after }; for (const r of rest) h[r] = Math.max(h[r] || 0, cost[r]);
    return h;
  };
  const costs = w.costs || {};
  if (army && nearsArmy(w, q, likely(costs.devCard)) && !nearsArmy(w, q, before)) return true;
  return road1 && takesRoad(w, q, likely(costs.road)) && !takesRoad(w, q, before);
}

// Never give a player what the bank would take for the same cards: at the
// same price the bank is better, since a trade also helps the partner.
function bankBeats(w, give, get) {
  if (w.noBank) return false;
  const coms = !!w.ct && hasCom({ give, get }), KINDS = coms ? w.res || RES : RES;
  const rates = coms ? { ...w.ct.rates, ...ratesOf(w, w.you) } : ratesOf(w, w.you), left = { ...give };
  for (const r of KINDS) {
    for (let i = 0; i < ((get && get[r]) || 0); i++) {
      if ((w.bank && (w.bank[r] || 0)) < get[r]) return false;
      let src = null;
      for (const x of KINDS) if (x !== r && (left[x] || 0) >= (rates[x] || 4) && (!src || (rates[x] || 4) < (rates[src] || 4))) src = x;
      if (!src) return false;
      left[src] -= rates[src] || 4;
    }
  }
  return true;
}

// Lab (bot.pHold, next.js ROOT_PHOLD): the tracker's counts are expectations, fractional when it is
// unsure (steals between others). A partner at 0.8 grain fails canPay; with pHold, they may still
// hold the cards when P(holds them) >= pHold, each count ~ Poisson(expected), none past their hand size.
function pAtLeast(lam, k) {
  if (k <= 0) return 1;
  if (!(lam > 0)) return 0;
  let t = Math.exp(-lam), c = t;
  for (let i = 1; i < k; i++) { t *= lam / i; c += t; }
  return Math.max(0, 1 - c);
}
function mayHold(bot, w, q, get) {
  const h = w.est[q] || {};
  if (canPay(h, get)) return true;
  if (!bot.pHold) return false;
  let need = 0, p = 1;
  for (const r in get) { need += get[r]; p *= pAtLeast(h[r] || 0, get[r]); }
  return need <= (w.players[q].handCount || 0) && p >= bot.pHold;
}

/**
 * The chance that somebody takes an offer, seen from each other seat: the cards I know or expect there, what the
 * deal does for that seat, and how players in such a spot answer (takes.js).
 */
function anyTaker(bot, w, o) {
  const me = w.you, like = PERSONA('default');
  let no = 1;
  for (let q = 0; q < w.players.length; q++) {
    if (q === me || refuses(bot, w, q) || !mayHold(bot, w, q, o.get)) continue;
    const wq = asSeat(w, q), theirs = tradeUtility(bot, wq, me, playerTrade(wq, me, q, o.give, o.get), like);
    no *= 1 - takeChance(bot.takes || NO_TAKES, q, takeFacts(w, q, openBuilds(w, q), o.give, o.get, theirs, like.margin, expectedHand(bot.view, me, q)));
  }
  return 1 - no;
}
const NO_TAKES = { seats: {} }; // nothing learned yet: how people answer on average
const LONG_SHOT = 0.1; // with people at the table, no offer that has less of a chance than this: it only costs them time
const LAST_SHOT = 0.05; // the same for an offer that would win me the game
/** Whether an offer is worth people's time (bots among themselves: always). P: its chance, where it is known already. */
const worthAsking = (bot, w, o, least = LONG_SHOT, P = null) => bot.longShots || !peopleAt(w) || ((P ?? anyTaker(bot, w, o)) >= least && (least < LONG_SHOT || !vain(bot, w, o)));
/** An offer that asks for more cards than it gives and brings nobody who could take it nearer to a settlement, a city or anything else but a road:
 *  4% of such are taken, whether they have what I give or not (9% when it brings them nearer, 20% when they can build at once; 33,000 answers on OpenHex).
 *  Not for one that would win me the game. */
function vain(bot, w, o) {
  if (bot.vainAsks || COUNT(o.get) <= COUNT(o.give)) return false;
  const miss = (h, c, d) => { let k = 0; for (const r in c) k += Math.max(0, c[r] - (h[r] || 0) - (d ? (o.give[r] || 0) - (o.get[r] || 0) : 0)); return k; };
  for (let q = 0; q < w.players.length; q++) {
    if (q === w.you || refuses(bot, w, q) || !mayHold(bot, w, q, o.get)) continue;
    const h = w.est[q] || {};
    for (const b in w.costs) if (b !== 'road' && miss(h, w.costs[b], true) < miss(h, w.costs[b], false) - 0.5) return false;
    if (!w.devEnabled && miss(h, KNIGHT, true) < miss(h, KNIGHT, false) - 0.5) return false; // Knights: no development cards, but knights
  }
  return true;
}
const KNIGHT = { wool: 1, stone: 1 };
const COUNT = (x) => { let k = 0; for (const r in x) k += x[r]; return k; };

const refuses = (bot, w, q) => bot.tradeCapVp != null && (w.players[q].vp || 0) >= bot.tradeCapVp;

/** Persona terms of a trade beyond raw win probability (null = refuse). */
function personaAdjust(bot, w, partner, after) {
  const u = tradeUtility(bot, w, partner, after);
  if (u == null) return null;
  return u - (value(bot, after, false) - value(bot, w, false));
}

// People at the table: each offer holds them up to TRADE_ANSWER_MS + TRADE_GRACE_MS (now about 13 s),
// and the bot's builds come after its offers, so a long offer run can meet the turn clock. With a person
// present: at most HUMAN_TURN_OFFERS offers a turn of any kind, and no more than fit in OFFER_TIME_SHARE
// of the main-phase timer (fast preset, 60 s: 2 offers; else 3).
const HUMAN_TURN_OFFERS = 3; // 5 is a little stronger (next.js, ROOT_HUMANOFFERS), but people find it a nuisance; bots among themselves keep the trained limit
const OFFER_TIME_SHARE = 0.55;
const SLOW_ANSWERS = 6000;
const OFFER_MS = TRADE_ANSWER_MS + TRADE_GRACE_MS;
// With bot.atOnce the table waits once for two offers, so the clock limits the waits, not the offers.
const HUMAN_WAITS = { max: 3, top: 2 };
const humanMost = () => HUMAN_TURN_OFFERS;
function humanTurnOffers(w, bot) { // offers a turn; waits with bot.atOnce
  const top = bot.max || bot.playouts || bot.prior, most = bot.atOnce > 1 ? HUMAN_WAITS[top ? 'max' : 'top'] : humanMost(bot), share = top ? OFFER_TIME_SHARE : 0.5;
  const lim = w.phase === 'main' ? timeLimit(w, (w.config && w.config.timer) || 'normal') : null;
  return lim ? Math.max(1, Math.min(most, Math.floor(share * lim / OFFER_MS))) : most;
}
const peopleAt = (w) => w.players.some((p, q) => q !== w.you && p && p.isBot === false);
const offersThisTurn = (w) => (w.turnFlags && w.turnFlags.offers) || 0;
// Waits this turn: from memory, and at least what the engine's count of offers implies (after a restart).
const waitsThisTurn = (w, bot) => Math.max(memFor(w).waits || 0, Math.ceil(offersThisTurn(w) / bot.atOnce));
function paceFull(w, bot, win = false) {
  const n = offersThisTurn(w);
  if (n >= OFFER_CAP) return true;
  if (!peopleAt(w)) return false;
  // A second round of offers only when the first was answered soon: otherwise the whole table waits twice for slow answers.
  const opened = [...memFor(w).opened.values()];
  if (!win && n && opened.length && Date.now() - Math.min(...opened) > SLOW_ANSWERS) return true;
  return bot.atOnce > 1 ? n >= humanMost(bot) || waitsThisTurn(w, bot) >= humanTurnOffers(w, bot) : n >= humanTurnOffers(w, bot);
}

// Offers I made in my last turn with offers (bot.selfOffer): not made again the next turn.
let offerHist = new Map(); // game and seat -> { turn, now: Set, before: Set } of offer keys
function histFor(w) {
  const key = `${boardKey(w)}:${w.you}`;
  let h = recall(offerHist, key);
  if (!h) {
    makeRoom(offerHist, 500);
    offerHist.set(key, h = { turn: w.turn, now: new Set(), before: new Set() });
  }
  if (h.turn !== w.turn) { h.before = h.now; h.now = new Set(); h.turn = w.turn; }
  return h;
}

// The chance that seat q takes `give` for `get` (my terms), from what q needs: how close its cards, as
// the tracker knows them, are to the builds open to it, after the trade against before. The
// constants were set by hand after measuring what hard bots accept (round8-A.md).
const NEED_COSTS = [['city', 1], ['settlement', 1], ['devCard', 0.5], ['road', 0.3]]; // builds and their worth
const NEED_CLOSE = [1, 0.55, 0.3, 0.15, 0.08]; // by cards still missing
const RANK_TRIES = 6; // offers searched per decision
const COM_NEED = 1.5; // a commodity's worth (logits) on the scale of needOf
const TAKE_MAX = 0.6, TAKE_MID = 0.04, TAKE_WIDTH = 0.03, TAKE_CARD = 0.02, TAKE_OK = 0.5;
function openBuilds(w, q) {
  const left = w.players[q].piecesLeft || {};
  return [left.city > 0 && R.legalCities(w, q).length > 0, left.settlement > 0 && R.legalSettlements(w, q).length > 0, !!w.devEnabled && (w.deckCount || 0) > 0, left.road > 0 && !w.noRoads];
}
function needOf(w, h, can) { // the best build in reach, and a quarter of the second
  let a = 0, b = 0;
  for (let i = 0; i < 4; i++) {
    if (!can[i]) continue;
    const cost = w.costs[NEED_COSTS[i][0]];
    let miss = 0;
    for (const r in cost) miss += Math.max(0, cost[r] - (h[r] || 0));
    const x = NEED_COSTS[i][1] * NEED_CLOSE[Math.min(4, Math.ceil(miss - 1e-9))];
    if (x > a) { b = a; a = x; } else if (x > b) b = x;
  }
  return a + 0.25 * b;
}
function pTake(w, q, can, give, get) {
  const h = w.est[q] || {}, d = cardCount(give) - cardCount(get);
  const after = addCards(addCards(h, give), get, -1);
  let x = needOf(w, after, can) - needOf(w, h, can) + TAKE_CARD * (handSize(h) + d > 7 ? -d : d);
  if (w.ct && hasCom({ give, get })) x += COM_NEED * (comScore(w.ct, q, after) - comScore(w.ct, q, h));
  return TAKE_MAX / (1 + Math.exp(-(x - TAKE_MID) / TAKE_WIDTH));
}
/**
 * Every offer that pays for me with somebody who can pay it, best first: { u: my gain, after, q, ok, o, P: the
 * chance that somebody takes it }. skip(key): offers left out.
 */
function screenOffers(bot, w, { self, rank, skip, comOnly = false }) {
  const me = w.you, L = self ? bot.takes : null;
  const defaultPersona = PERSONA('default');
  const screened = [], open = [];
  let seats = [];
  const w1 = w, seats1 = seats, wc = w.ct && w.ct.offers ? withCom(w) : null, seatsC = [];
  const offers = comOnly ? [] : candidateOffers(w.hand);
  if (wc) offers.push(...comOffers(w));
  for (const o of offers) {
    const com = !!wc && hasCom(o);
    w = com ? wc : w1; seats = com ? seatsC : seats1;
    if (bankBeats(w, o.give, o.get)) continue;
    if (skip && skip(offerKey(o))) continue;
    let best = null, no = 1, bp = -1; // no: the chance that nobody takes it; bp: the best partner's chance times my gain
    for (let q = 0; q < w.players.length; q++) {
      if (q === me || refuses(bot, w, q) || !mayHold(bot, w, q, o.get)) continue;
      // Would they take it? Ask a default-persona judge sitting in their seat.
      const wq = seats[q] || (seats[q] = asSeat(w, q)); // one copy per seat for all offers (its probabilities are kept on it: brain.js)
      const theirs = tradeUtility(bot, wq, me, playerTrade(wq, me, q, o.give, o.get), defaultPersona);
      const ok = theirs != null && theirs > defaultPersona.margin; // a player like me would take it
      if (!self && !ok) continue;
      const after = playerTrade(w, me, q, o.give, o.get);
      const u = tradeUtility(bot, w, q, after);
      if (u == null || !(u > bot.persona.margin)) continue;
      if (rank || L) {
        const can = open[q] || (open[q] = rank ? openBuilds(w, q) : []);
        if (L) { // the chance learned from this player's answers (takes.js)
          const p = takeChance(L, q, takeFacts(w, q, can, o.give, o.get, theirs, defaultPersona.margin, expectedHand(bot.view, me, q)));
          no *= 1 - p;
          if (p * u > bp) { bp = p * u; best = { u, after, q, ok }; }
          continue;
        }
        no *= 1 - Math.max(ok ? TAKE_OK : 0, pTake(w, q, can, o.give, o.get));
      }
      if (!best || (ok && !best.ok) || (ok === best.ok && u > best.u)) best = { u, after, q, ok };
    }
    if (best) screened.push({ ...best, o, P: 1 - no });
  }
  return screened.sort(rank ? (a, b) => b.P * b.u - a.P * a.u : (a, b) => b.u - a.u);
}

// What an offer's screening depends on in my turn: after a refusal nothing of it has changed, and the offers
// screened then are used again (index.js screenedOnce). The board changes only with my pieces and cards.
const positionKey = (w) => JSON.stringify([w.turn, w.robber, w.deckCount, w.awards, w.turnFlags && w.turnFlags.devPlayed, w.vpTotal, w.bank, w.hand, w.est, w.hidden,
  (w.dev || []).map((c) => [c.type, c.turn < w.turn]), w.players.map((p) => [p.handCount, p.vp, p.roadLen, p.soldiers, p.devCount, p.piecesLeft])]);
/** screenOffers for bot.learn and bot.offerOrder: once per position, so its chances are those of before the first refusal there. */
function screenedOnce(bot, w, how) {
  const T = bot.offers, key = positionKey(w);
  if (!T.memo || T.memo.key !== key) T.memo = { key, list: screenOffers(bot, w, how) };
  return T.memo.list;
}

/**
 * bot.offerOrder: which offer first, when a refusal still leaves the others of this turn. A better deal loses
 * nothing by being asked first, so the offers go dearest first; which of them are worth one of the `left`
 * offers comes from the last to the first: f[i][j] is the best win chance with offers i and on and j left.
 * With bot.atOnce the two dearest of that set go up together: with the best of what is accepted taken, two at
 * once are worth what the same two in turn are. Returns [first, second or undefined], or null.
 */
function inOrder(bot, w, list, left, bestWithout) {
  const l = [];
  for (const s of list) {
    if (s.v === undefined) s.v = search(bot, s.after, bot.depth - 1) + (personaAdjust(bot, w, s.q, s.after) || 0);
    if (s.v > bestWithout + bot.persona.margin) l.push({ s, p: Math.min(0.98, s.P * (bot.offerOrder || 1)), v: s.v });
  }
  if (!l.length) return null;
  l.sort((a, b) => b.v - a.v);
  let next = new Array(left + 1).fill(bestWithout);
  const take = [];
  for (let i = l.length - 1; i >= 0; i--) {
    const f = [bestWithout];
    take[i] = [false];
    for (let j = 1; j <= left; j++) {
      const a = next[j], b = l[i].p * l[i].v + (1 - l[i].p) * next[j - 1];
      f[j] = Math.max(a, b); take[i][j] = b > a;
    }
    next = f;
  }
  const i = take.findIndex((t) => t[left]);
  if (i < 0) return null;
  const k = bot.atOnce > 1 && left > 1 ? take.findIndex((t, j) => j > i && t[left - 1]) : -1;
  return [l[i].s, k < 0 ? undefined : l[k].s];
}

function bestOffer(bot, w, bestWithout, comOnly = false) {
  const mem = memFor(w);
  // bot.selfOffer (next.js ROOT_SELFOFFER): up to that many offers a turn; those a player like me
  // would take first, then, when none of them pays, the best for me alone; none made again the next turn.
  // At a table with people, each offer holds them up to about 13 s (10 s to answer, 3 s grace): a cap there too.
  const people = peopleAt(w);
  const self = Math.min(bot.selfOffer || 0, people ? Math.min(bot.humanOffers ?? 2, HUMAN_TURN_OFFERS) : Infinity), hist = self ? histFor(w) : null;
  // bot.atOnce: the limit is on waits (bot.waits), each for up to that many offers; with people, paceFull's.
  const waits = !(self && bot.atOnce) ? 0 : people && bot.atOnce > 1 ? humanTurnOffers(w, bot) : bot.waits || self;
  if (waits && !(people && bot.atOnce > 1) ? (mem.rounds || 0) >= waits : mem.made.size >= (self || bot.maxOffers)) return null;
  if (paceFull(w, bot)) return null; // the engine takes no more this turn (win offers count too), or people have waited enough
  const rank = !!self && bot.offerRank > 0; // by the chance of a taker times my gain
  const skip = (key) => mem.made.has(key) || (mem.winMade && mem.winMade.has(key)) || (hist && !(bot.offerRepeat && !people) && hist.before.has(key));
  const once = self && bot.offers; // bot.learn, bot.offerOrder
  const screened = (once ? screenedOnce(bot, w, { self, rank }).filter((s) => !skip(offerKey(s.o))) : screenOffers(bot, w, { self, rank, skip, comOnly }))
    .filter((s) => worthAsking(bot, w, s.o, LONG_SHOT, self && bot.takes ? s.P : null) && !((bot.xnWag || bot.xnTidy) && gives2(s.o)));
  let pick = null, pick2 = null, pv = bestWithout + bot.persona.margin;
  // With bot.selfOffer, offers a player like me would take come first; the others only when none of those pays.
  const selfOnly = people && (mem.selfOnly || 0) >= bot.humanSelfOnly ? [] : screened.filter((x) => !x.ok); // with people: a cap on offers that only I would take
  // In the plain search (module games) each offer's search values about a thousand positions: with
  // bot.offerWork, no further offer is searched once they have used that many (the kernel's games: no effect).
  const p0 = fastStats.plain;
  if (rank && (bot.offerOrder > 0 || bot.atOnce > 1)) {
    const list = screened.filter((s) => s.ok || !people || (mem.selfOnly || 0) < bot.humanSelfOnly).slice(0, RANK_TRIES);
    const left = !waits ? Math.min(self - mem.made.size, (people ? Math.min(OFFER_CAP, humanTurnOffers(w, bot)) : OFFER_CAP) - offersThisTurn(w))
      : people && bot.atOnce > 1 ? Math.min(bot.atOnce * (waits - waitsThisTurn(w, bot)), humanMost(bot) - offersThisTurn(w), self - mem.made.size)
        : Math.min(bot.atOnce * (waits - (mem.rounds || 0)), OFFER_CAP - offersThisTurn(w));
    const s = inOrder(bot, w, list, left, bestWithout);
    if (s) { pick = s[0].o; if (s[1]) pick2 = s[1].o; }
  } else if (rank) {
    let be = 0, k = 0;
    for (const s of screened) {
      if (!s.ok && people && (mem.selfOnly || 0) >= bot.humanSelfOnly) continue; // with people: as below
      if (k++ >= RANK_TRIES || (bot.offerWork > 0 && fastStats.plain - p0 > bot.offerWork)) break;
      const v = search(bot, s.after, bot.depth - 1) + (personaAdjust(bot, judgeOn(w, s.o), s.q, s.after) || 0);
      const e = s.P * (v - bestWithout);
      if (v > pv && e > be) { pick = s.o; be = e; }
    }
  } else search: for (const g of self ? [screened.filter((x) => x.ok), selfOnly] : [screened]) {
    for (const s of g.slice(0, 3)) {
      if (bot.offerWork > 0 && fastStats.plain - p0 > bot.offerWork) break search;
      const v = search(bot, s.after, bot.depth - 1) + (personaAdjust(bot, w, s.q, s.after) || 0);
      if (v > pv) { pick = s.o; pv = v; }
    }
    if (pick) break;
  }
  if (!pick) return null;
  mem.made.add(offerKey(pick));
  if (hist) hist.now.add(offerKey(pick));
  const alone = (o) => (self && !screened.some((x) => x.o === o && x.ok) ? 1 : 0); // only I would take it
  mem.selfOnly = (mem.selfOnly || 0) + alone(pick);
  if (waits) {
    startWait(w, mem);
    mem.rounds = (mem.rounds || 0) + 1;
    if (pick2) {
      mem.made.add(offerKey(pick2));
      if (hist) hist.now.add(offerKey(pick2));
      mem.selfOnly += alone(pick2);
      mem.next = { first: pick, give: pick2.give, get: pick2.get, alone: alone(pick2) };
    }
  }
  return { type: 'offerTrade', give: pick.give, get: pick.get };
}

// ---------------------------------------------------------------- two offers open at once (bot.atOnce)
/** Offers go up and the table starts to wait: one wait, however many they are. */
function startWait(w, mem) {
  mem.waits = (mem.waits || 0) + 1;
  mem.sent = { ...w.hand }; // to see later whether a deal was made since
  mem.next = null;
}
const ownOpen = (w) => (Array.isArray(w.trades) ? w.trades : w.trade ? [w.trade] : []).filter((t) => t.from === w.you);
const sameCards = (a, b) => RES.every((r) => ((a && a[r]) || 0) === ((b && b[r]) || 0));
const samePair = (a, b) => sameCards(a.give, b.give) && sameCards(a.get, b.get);

/**
 * How a deal with q is judged: { base: what it must beat, worth(from, q, give, get): { v, adj, after } or null }.
 * adj: what of v a second deal after this one keeps on top of its own value.
 */
function dealJudge(bot, w) {
  const me = w.you;
  const barred = (from, q, give, get) => refuses(bot, from, q) || !canPay(from.hand, give) || bankBeats(from, give, get)
    || (bot.winNowV === 2 && handsWin(bot, ensureHas(from, q, get), q, get, give)) || awardGift(bot, ensureHas(from, q, get), q, get, give);
  if (bot.max) { // by the gain now and over the next rounds, as maxSettle
    const follow = (x) => search(bot, x, bot.depth - 1);
    return { base: bot.persona.margin, worth(from, q, give, get) {
      if (barred(from, q, give, get)) return null;
      const g = tradeGain(bot, from, me, q, give, get, { rounds: bot.forecast, mix: bot.mix, follow, seed: w.turn });
      return { v: g.gain, adj: g.gain, after: g.after };
    } };
  }
  return { base: search(bot, w, bot.depth - 1) + bot.persona.margin, worth(from, q, give, get) { // as settleOffer
    if (barred(from, q, give, get)) return null;
    const after = playerTrade(ensureHas(from, q, get), me, q, give, get), adj = personaAdjust(bot, from, q, after);
    return adj == null ? null : { v: search(bot, after, bot.depth - 1) + adj, adj, after };
  } };
}

/**
 * The second offer of a pair, chosen with the first: up it goes, before the first is settled. The caller may ask
 * me only after somebody has answered the first; then it goes up unless the first is taken or it pays no more.
 */
function secondOffer(bot, w) {
  const mem = memFor(w), n = mem.next, open = ownOpen(w);
  if (!n) return null;
  mem.next = null;
  const t = open[0], said = t ? Object.values(t.responses || {}) : [];
  let go = bot.atOnce > 1 && open.length === 1 && samePair(t, n.first) && canPay(w.hand, n.give) && offersThisTurn(w) < OFFER_CAP && !said.includes('accept');
  if (go && said.length) {
    const J = dealJudge(bot, w);
    go = w.players.some((_, q) => { if (q === w.you || !mayHold(bot, w, q, n.get)) return false; const d = J.worth(w, q, n.give, n.get); return !!d && d.v > J.base; });
  }
  if (go) {
    if (n.parts) noteParts(accFor(w), n.parts);
    return { type: 'offerTrade', give: n.give, get: n.get };
  }
  const key = offerKey(n); // never made: it may still be
  mem.made.delete(key);
  if (bot.selfOffer) histFor(w).now.delete(key);
  mem.selfOnly = (mem.selfOnly || 0) - n.alone;
  return null;
}
/** Lab (web/play.mjs): seat p has just made an offer, and its second one is to go up before anybody answers. */
export function samSecond(view, p) {
  const mem = offerMemory.get(`${boardKey(view)}:${p}:${view.turn}`);
  return !!(mem && mem.next);
}

/**
 * bot.atOnce: up to two offers of mine are open. The best deal on the table is taken once its offer is answered
 * and nothing still open could beat it, counting what a second deal adds after it. The other offer is then
 * judged again from the new hand: kept open, taken, or withdrawn. People have one clock for both offers.
 */
function settleOpen(bot, w) {
  const me = w.you, mem = memFor(w), os = ownOpen(w), now = Date.now();
  const since = Math.min(now, ...os.map((t) => mem.opened.get(t.id) ?? now)); // the pair's clock: that of the first offer
  for (const t of os) if (!mem.opened.has(t.id)) mem.opened.set(t.id, since);
  const waited = now - since, deals = [];
  os.forEach((t, i) => {
    for (let q = 0; q < w.players.length; q++) {
      const a = q === me ? null : t.responses[q];
      if (a !== 'accept' && !(a === 'counter' && t.counters && resOnly(t.counters[q]))) continue;
      const terms = a === 'counter' ? t.counters[q] : t; // a counter is stored in my terms
      if (canPay(w.hand, terms.give)) deals.push({ i, q, give: terms.give, get: terms.get });
    }
  });
  const take = (d) => { if (bot.takes) closeAsks(bot.takes); return { type: 'confirmTrade', with: d.q, id: os[d.i].id }; };
  if (bot.winOffer && deals.length) { // it wins: take it now
    const rates = ratesOf(w, me), budget = { n: WIN_WORK };
    for (const d of deals) if (winLine({ ...w, hand: addCards(addCards(w.hand, d.give, -1), d.get) }, rates, bot.winTurn, budget)) return take(d);
  }
  // Bots answer on the next tick; people get a few seconds (less once someone has said yes), as in settleOffer.
  const patience = deals.length ? WAIT_MS / 2 : WAIT_MS;
  const owing = os.map((t) => w.players.map((_, q) => q).filter((q) => q !== me && (!t.to || t.to.includes(q)) && !t.responses[q]));
  const open = owing.map((l) => (l.some((q) => w.players[q].isBot) ? waited < 4 * WAIT_MS : l.length > 0 && waited < patience));
  const dealt = !!mem.sent && !sameCards(w.hand, mem.sent); // since these offers went up
  if (!deals.length && !dealt && open.includes(true)) return { type: 'wait' };
  const J = dealJudge(bot, w);
  let top = null;
  for (const d of deals) {
    const x = J.worth(w, d.q, d.give, d.get);
    if (!x || !(x.v > J.base)) continue;
    d.best = x.v;
    for (const e of deals) { // both deals, one after the other
      if (e.i === d.i) continue;
      const y = J.worth(x.after, e.q, e.give, e.get);
      if (y) d.best = Math.max(d.best, y.v + x.adj);
    }
    if (!top || d.best > top.best) top = d;
  }
  const could = (i, seats) => seats.reduce((m, q) => { const x = J.worth(w, q, os[i].give, os[i].get); return x ? Math.max(m, x.v) : m; }, -Infinity); // the best that offer i may still bring
  // now: a deal was made and the offer no longer helps, so there is no answer to wait for (the caller holds other withdrawals while people may change theirs)
  const withdraw = (i, useless) => (useless && peopleAt(w) ? { type: 'cancelTrade', id: os[i].id, now: true } : { type: 'cancelTrade', id: os[i].id });
  let wait = false;
  for (let i = 0; i < os.length; i++) {
    if (!open[i]) continue;
    if (top ? top.i === i : !dealt) { wait = true; continue; }
    if (could(i, owing[i]) > (top ? top.best : J.base)) wait = true;
    else if (!top) return withdraw(i, true);
  }
  if (wait) return { type: 'wait' };
  if (top) return take(top);
  return withdraw(0, dealt && peopleAt(w) && !(could(0, w.players.map((_, q) => q).filter((q) => q !== me)) > J.base));
}

/** bot.learn: my offer as each player who can pay it will weigh it, kept until the answers are in (takes.js). */
function noteAsked(bot, w, o, second = false) {
  const me = w.you, d = PERSONA('default');
  noteOffer(bot.takes, w.turn, offerKey(o), w.players.map((_, q) => {
    if (q === me || !canPay(w.est[q] || {}, o.get)) return null;
    const wq = asSeat(w, q), can = openBuilds(w, q);
    return takeFacts(w, q, can, o.give, o.get, tradeUtility(bot, wq, me, playerTrade(wq, me, q, o.give, o.get), d), d.margin, expectedHand(bot.view, me, q));
  }), undefined, second);
}

// When one card from another player completes a winning line this turn (winturn.js winTrades), offer
// that trade to the table, and confirm any taker whose deal completes a line (next.js ROOT_WINOFFER).
// The usual offer logic misses it: it asks whether a player like me would take the offer, and that
// player refuses a leader at 8 points, so near the end it offers nothing. Nobody taking costs nothing.
function winOffer(bot, w) {
  const mem = memFor(w);
  if ((mem.win || 0) >= bot.winOffer) return null; // bot.winOffer: such offers per turn
  if (paceFull(w, bot, true)) return null; // the engine takes no more this turn, or people have waited enough
  const rates = ratesOf(w, w.you);
  for (const o of winTrades(w, rates, bot.winTurn, { n: 2 * WIN_WORK }, bot.winGet)) {
    const key = offerKey(o);
    if (mem.made.has(key) || (mem.winMade && mem.winMade.has(key))) continue;
    if (!w.players.some((_, q) => q !== w.you && mayHold(bot, w, q, o.get))) continue; // somebody may hold the card
    if (!worthAsking(bot, w, o, LAST_SHOT)) continue; // and might part with it
    mem.win = (mem.win || 0) + 1;
    (mem.winMade = mem.winMade || new Set()).add(key);
    if (bot.atOnce) startWait(w, mem);
    return { type: 'offerTrade', give: o.give, get: o.get };
  }
  return null;
}
/** A taker of my open offer whose deal completes a winning line this turn, or null. */
function winTaker(bot, w, t, takers) {
  const rates = ratesOf(w, w.you), budget = { n: WIN_WORK };
  for (const q of takers) {
    const terms = t.responses[q] === 'counter' ? t.counters[q] : t;
    if (!canPay(w.hand, terms.give)) continue;
    const hand = addCards(addCards(w.hand, terms.give, -1), terms.get);
    if (winLine({ ...w, hand }, rates, bot.winTurn, budget)) return q;
  }
  return null;
}

/** My offer is open: confirm the best taker, keep waiting, or withdraw. */
function settleOffer(bot, w) {
  const t = w.trade, me = w.you;
  const mem = memFor(w);
  if (!mem.opened.has(t.id)) mem.opened.set(t.id, Date.now());
  const waited = Date.now() - mem.opened.get(t.id);
  const eligible = w.players.map((_, q) => q).filter((q) => q !== me && (!t.to || t.to.includes(q)));
  const pending = eligible.filter((q) => !t.responses[q]);
  const takers = eligible.filter((q) => t.responses[q] === 'accept' || (t.responses[q] === 'counter' && t.counters && canJudge(w, t.counters[q])));
  if (bot.winOffer && takers.length) { const q = winTaker(bot, w, t, takers); if (q != null) return { type: 'confirmTrade', with: q }; } // it wins: take it now
  // Bots answer on the next tick; people get a few seconds (less once someone has said yes).
  const patience = takers.length ? WAIT_MS / 2 : WAIT_MS;
  if (waited < 4 * WAIT_MS && (pending.some((q) => w.players[q].isBot) || (pending.length && waited < patience))) return { type: 'wait' };
  let best = { type: 'cancelTrade' };
  let bv = search(bot, w, bot.depth - 1) + bot.persona.margin;
  for (const q of takers) {
    if (refuses(bot, w, q)) continue;
    const terms = t.responses[q] === 'counter' ? t.counters[q] : t; // a counter is stored in my terms
    const wj = ensureHas(judgeOn(w, terms), q, terms.get);
    if (!canPay(w.hand, terms.give) || bankBeats(w, terms.give, terms.get)) continue;
    if (bot.winNowV === 2 && handsWin(bot, wj, q, terms.get, terms.give)) continue;
    if (awardGift(bot, wj, q, terms.get, terms.give)) continue;
    const after = playerTrade(wj, me, q, terms.give, terms.get);
    const adj = personaAdjust(bot, hasCom(terms) ? wj : w, q, after);
    if (adj == null) continue;
    const v = search(bot, after, bot.depth - 1) + adj;
    if (v > bv) { bv = v; best = { type: 'confirmTrade', with: q }; }
  }
  return best;
}

/**
 * What a deal offered to me is worth: u as the win model sees it now, and for bot.foresee of it the next two rounds
 * played out with and without the deal (trade.js tradeGain, until now only in max mode).
 */
function foresee(bot, w, from, give, get, u) {
  if (!(bot.foresee > 0)) return u;
  const g = tradeGain({ ...bot, race: null }, w, from, w.you, give, get, { rounds: bot.rootRounds || 2, samples: bot.rootSamples || 120, mix: 1, seed: w.turn });
  return (1 - bot.foresee) * u + bot.foresee * g.forecastGain;
}

function answerOffer(bot, w) {
  const t = w.trade, me = w.you;
  if (refuses(bot, w, t.from)) return { type: 'respondTrade', accept: false };
  if (canPay(w.hand, t.get) && !bankBeats(w, t.get, t.give) && !handsWin(bot, ensureHas(w, t.from, t.give), t.from, t.give, t.get) && !awardGift(bot, ensureHas(w, t.from, t.give), t.from, t.give, t.get)) {
    const u = tradeUtility(bot, w, t.from, playerTrade(w, t.from, me, t.give, t.get));
    const said = bot.adv && bot.prior && bot.prior.answer ? bot.prior.answer * Math.max(-8, Math.min(8, bot.adv({ type: 'respondTrade' }))) : 0;
    if (u != null && said + foresee(bot, w, t.from, t.give, t.get, u) > bot.persona.margin + bot.pickAns) return { type: 'respondTrade', accept: true };
  }
  if (bot.counter && countersOn(t)) {
    const c = bestCounter(bot, w, t, (after, c, wj) => tradeUtility(bot, wj, t.from, after));
    if (c && (!(bot.foresee > 0) || foresee(bot, ensureHas(w, t.from, t.give), t.from, c.c.get, c.c.give, c.g) > bot.persona.margin + bot.pickAns)) return { type: 'counterTrade', give: c.c.give, get: c.c.get };
  }
  return { type: 'respondTrade', accept: false };
}

// ---------------------------------------------------------------- max-mode trading
const accMemory = new Map(); // game/seat -> { [partner]: { pred, took } }: how often they take my offers vs predicted
function accFor(w) {
  const key = `${boardKey(w)}:${w.you}`;
  if (!recall(accMemory, key)) { makeRoom(accMemory, 500); accMemory.set(key, { seen: new Set() }); }
  return accMemory.get(key);
}
/** Partner's observed willingness relative to what I predicted (1 = as predicted). */
function willingness(acc, q) {
  const a = acc[q];
  return a ? Math.max(0.2, Math.min(1.5, (a.took + 1) / (a.pred + 1))) : 1;
}
const sigmoid = (x) => 1 / (1 + Math.exp(-x));

function maxCandidates(hand) {
  const out = candidateOffers(hand);
  for (const g of RES) if ((hand[g] || 0) >= 3) for (const r of RES) if (r !== g) out.push({ give: { [g]: 3 }, get: { [r]: 1 } });
  return out;
}

/** An offer of mine that gives two cards more than it asks (not with the judge of Wagons or Knights). */
const gives2 = (o) => { let k = 0; for (const r in o.give) k += o.give[r]; for (const r in o.get) k -= o.get[r]; return k >= 2; };
function maxOffer(bot, w) {
  const mem = memFor(w);
  if (mem.made.size >= bot.maxOffers) return null;
  if (paceFull(w, bot)) return null; // the engine takes no more this turn, or people have waited enough
  const me = w.you;
  const acc = accFor(w);
  const v0 = value(bot, w, false);
  const dflt = PERSONA('default');
  const cands = [];
  for (const o of maxCandidates(w.hand)) {
    if (bankBeats(w, o.give, o.get) || ((bot.xnWag || bot.xnTidy) && gives2(o))) continue;
    const key = offerKey(o);
    if (mem.made.has(key) || (mem.winMade && mem.winMade.has(key))) continue;
    // Offers go to the whole table: anyone may take it, and I confirm only the taker I like best.
    const parts = [];
    for (let q = 0; q < w.players.length; q++) {
      if (q === me || !canPay(w.est[q], o.get)) continue;
      const wq = asSeat(w, q);
      const theirs = tradeUtility(bot, wq, me, playerTrade(wq, me, q, o.give, o.get), dflt);
      if (theirs == null) continue;
      const st = bot.skill ? answerStyle(w, me, q, bot.sk) : { scale: 0.006, grudge: 1 };
      const P = sigmoid((theirs - dflt.margin) / st.scale) * st.grudge * willingness(acc, q);
      if (P < 0.05) continue;
      const quick = value(bot, playerTrade(w, me, q, o.give, o.get), false) - v0;
      if (quick > 0) parts.push({ q, P, quick });
    }
    if (!parts.length) continue;
    cands.push({ o, key, parts, ev: expectedBest(parts, (x) => x.quick) });
  }
  cands.sort((a, b) => b.ev - a.ev);
  const follow = (x) => search(bot, x, bot.depth - 1);
  let pick = null, pev = bot.persona.margin, pick2 = null, pev2 = pev; // bot.atOnce: the second best goes up with it
  for (const c of (peopleAt(w) ? cands.filter((x) => worthAsking(bot, w, x.o)) : cands).slice(0, 4)) {
    const top = [...c.parts].sort((a, b) => b.P * b.quick - a.P * a.quick).slice(0, 2);
    for (const x of top) x.gain = tradeGain(bot, w, me, x.q, c.o.give, c.o.get, { rounds: bot.forecast, mix: bot.mix, follow, seed: w.turn }).gain;
    const ev = expectedBest(top.filter((x) => x.gain > 0), (x) => x.gain);
    if (ev > pev) { pick2 = pick; pev2 = pev; pev = ev; pick = c; } else if (ev > pev2) { pev2 = ev; pick2 = c; }
  }
  if (!pick) return null;
  mem.made.add(pick.key);
  noteParts(acc, pick.parts);
  if (bot.atOnce) {
    startWait(w, mem);
    mem.rounds = (mem.rounds || 0) + 1;
    const left = Math.min(bot.maxOffers - mem.made.size, (peopleAt(w) ? humanMost(bot) : OFFER_CAP) - offersThisTurn(w) - 1);
    if (bot.atOnce > 1 && pick2 && left > 0) {
      mem.made.add(pick2.key);
      mem.next = { first: pick.o, give: pick2.o.give, get: pick2.o.get, alone: 0, parts: pick2.parts };
    }
  }
  return { type: 'offerTrade', give: pick.o.give, get: pick.o.get };
}

/** An offer goes up: how often I expect each partner to take it. */
function noteParts(acc, parts) { for (const x of parts) { acc[x.q] = acc[x.q] || { pred: 0, took: 0 }; acc[x.q].pred += x.P; } }

/** Expected gain from the best taker, takers answering independently with chance P. */
function expectedBest(parts, gainOf) {
  let ev = 0, none = 1;
  for (const x of [...parts].sort((a, b) => gainOf(b) - gainOf(a))) { ev += none * x.P * gainOf(x); none *= 1 - x.P; }
  return ev;
}

function noteTook(w, t) { // who took this offer of mine, each answer once
  const acc = accFor(w);
  for (const q in t.responses) {
    const k = `${t.id}:${q}`;
    if (acc.seen.has(k)) continue;
    acc.seen.add(k);
    acc[q] = acc[q] || { pred: 0, took: 0 };
    if (t.responses[q] === 'accept') acc[q].took++;
  }
}

function maxSettle(bot, w) {
  const t = w.trade, me = w.you;
  noteTook(w, t);
  const mem = memFor(w);
  if (!mem.opened.has(t.id)) mem.opened.set(t.id, Date.now());
  const waited = Date.now() - mem.opened.get(t.id);
  const eligible = w.players.map((_, q) => q).filter((q) => q !== me && (!t.to || t.to.includes(q)));
  const pending = eligible.filter((q) => !t.responses[q]);
  const takers = eligible.filter((q) => t.responses[q] === 'accept' || (t.responses[q] === 'counter' && t.counters && resOnly(t.counters[q])));
  if (bot.winOffer && takers.length) { const q = winTaker(bot, w, t, takers); if (q != null) return { type: 'confirmTrade', with: q }; } // it wins: take it now
  const patience = takers.length ? WAIT_MS / 2 : WAIT_MS;
  if (waited < 4 * WAIT_MS && (pending.some((q) => w.players[q].isBot) || (pending.length && waited < patience))) return { type: 'wait' };
  const follow = (x) => search(bot, x, bot.depth - 1);
  let best = { type: 'cancelTrade' }, bg = bot.persona.margin;
  for (const q of takers) {
    if (refuses(bot, w, q)) continue;
    const terms = t.responses[q] === 'counter' ? t.counters[q] : t; // counters are stored in my terms
    if (!canPay(w.hand, terms.give) || bankBeats(w, terms.give, terms.get)) continue;
    if (bot.winNowV === 2 && handsWin(bot, ensureHas(w, q, terms.get), q, terms.get, terms.give)) continue;
    if (awardGift(bot, ensureHas(w, q, terms.get), q, terms.get, terms.give)) continue;
    const g = tradeGain(bot, w, me, q, terms.give, terms.get, { rounds: bot.forecast, mix: bot.mix, follow, seed: w.turn });
    if (g.gain > bg) { bg = g.gain; best = { type: 'confirmTrade', with: q }; }
  }
  return best;
}

function maxAnswer(bot, w) {
  const t = w.trade, me = w.you;
  if (refuses(bot, w, t.from)) return { type: 'respondTrade', accept: false };
  if (canPay(w.hand, t.get) && !bankBeats(w, t.get, t.give) && !handsWin(bot, ensureHas(w, t.from, t.give), t.from, t.give, t.get) && !awardGift(bot, ensureHas(w, t.from, t.give), t.from, t.give, t.get)) {
    const g = tradeGain(bot, w, t.from, me, t.give, t.get, { rounds: bot.forecast, mix: bot.mix, seed: w.turn });
    if (g.gain > bot.persona.margin) return { type: 'respondTrade', accept: true };
  }
  if (bot.counter && countersOn(t)) {
    // Screen counters with the quick model, then check the best few with the forecast.
    const v0 = value(bot, w, false);
    const c = bestCounter(bot, w, t, (after) => value(bot, after, false) - v0);
    if (c) {
      const g = tradeGain(bot, w, t.from, me, c.c.get, c.c.give, { rounds: bot.forecast, mix: bot.mix, seed: w.turn });
      if (g.gain > bot.persona.margin) return { type: 'counterTrade', give: c.c.give, get: c.c.get };
    }
  }
  return { type: 'respondTrade', accept: false };
}

/**
 * Pros and cons of a trade for `seat`, looking `rounds` ahead. trade: { from,
 * to, give, get } where `from` gives `give` and gets `get`, and `seat` is
 * `from` or `to`. Returns { accept, counter, gain, staticGain, forecastGain, pros,
 * cons, forecast: { you, them } } (gain in win probability; forecast: build odds
 * by round; counter: a suggested counteroffer { give, get, chance } in the seat's
 * own terms, when the seat is answering and the trade isn't worth taking).
 */
export function evaluateTrade(view, seat, trade, opts = {}) {
  const w = prepare(view, seat, opts.peekHands, opts);
  const bot = makeBot({ ...opts, mode: 'max' }, w);
  const a = trade.from, b = trade.to;
  const myPart = seat === a ? trade.give : trade.get;
  if (!canPay(w.hand, myPart)) return { accept: false, gain: null, staticGain: null, forecastGain: null, pros: [], cons: ["you don't have those cards"], forecast: null };
  const g = tradeGain(bot, w, a, b, trade.give, trade.get, { rounds: opts.rounds ?? 2, samples: opts.samples ?? 200, mix: bot.mix, seed: view.turn || 1, details: true });
  const { pros, cons } = tradeReasons(g.w0, a, b, trade.give, trade.get, g);
  const other = a === seat ? b : a;
  // As the one answering, suggest a counteroffer when the trade isn't worth taking as it stands.
  let counter = null;
  if (seat === b && !(g.gain > PURE.margin) && opts.suggestCounter !== false) {
    const v0 = value(bot, w, false);
    const c = bestCounter(bot, w, { from: a, give: trade.give, get: trade.get }, (after) => value(bot, after, false) - v0);
    if (c) counter = { give: c.c.give, get: c.c.get, chance: c.P }; // my terms: give = what I hand over
  }
  return {
    accept: g.gain > PURE.margin,
    counter,
    gain: g.gain,
    staticGain: g.staticGain,
    forecastGain: g.forecastGain,
    pros,
    cons,
    forecast: g.afterF ? { you: { before: g.before.seats[seat], after: g.afterF.seats[seat] }, them: { before: g.before.seats[other], after: g.afterF.seats[other] } } : null,
  };
}

// ---------------------------------------------------------------- phases
function setupSettlement(bot, w) {
  if (slips(bot)) { const sc = settleOptions(bot, w, w.you, (w.pending && w.pending.round) >= 2, 0); return sc.length ? choose(slipBot(bot), sc.map(([v, a]) => [v, a]))[1] : undefined; }
  if (bot.openW > 0 && !(bot.temperature > 0) && !(bot.openTemp > 0)) return setupByFinal(bot, w, settleOptions); // judged by completed drafts (next.js)
  const round2 = (w.pending && w.pending.round) >= 2;
  // Positions are read only by the first pick's draft below (its `lookahead` best spots).
  const scored = settleOptions(bot, w, w.you, round2, bot.openTemp > 0 || bot.temperature > 0 || bot.lookahead <= 0 || round2 ? 0 : bot.lookahead);
  if (!scored.length) return undefined;
  if (bot.openTemp > 0) return choose({ temperature: bot.openTemp }, scored.map(([v, a]) => [v, a]))[1]; // varied openings (training data)
  if (bot.temperature > 0 || bot.lookahead <= 0 || (w.pending && w.pending.round) >= 2) return choose(bot, scored.map(([v, a]) => [v, a]))[1];
  // First pick: play the snake draft out to my second pick, opponents choosing
  // by the same model from their seats, and keep the spot that ends best.
  scored.sort((a, b) => b[0] - a[0]);
  const n = w.players.length;
  const order = [];
  const from = w.first ?? 0, at0 = (w.you - from + n) % n;
  for (let k = at0 + 1; k < n; k++) order.push((from + k) % n);
  for (let k = n - 1; k > at0; k--) order.push((from + k) % n);
  let best = scored[0][1], bv = -1;
  for (const [, act, x0] of scored.slice(0, bot.lookahead)) {
    let x = x0;
    for (const q of order) {
      const xq = asSeat(x, q);
      let pick = null, pv = -1;
      for (const at of R.legalSettlements(xq, q)) {
        const y = build(xq, q, 'settlement', at, { free: true });
        const v = value(bot, y, false);
        if (v > pv) { pv = v; pick = at; }
      }
      if (pick == null) break;
      x = build(x, q, 'settlement', pick, { free: true });
    }
    const mine = settleOptions(bot, x, w.you, true, 0);
    const v = mine.length ? Math.max(...mine.map((t) => t[0])) : value(bot, x, false);
    if (v > bv) { bv = v; best = act; }
  }
  return best;
}

/** [value, action, view after] for each opening spot, with its best road. */
function settleOptions(bot, w, me, second, keep = Infinity) {
  const scored = [];
  // Some modules skip the opening road (explorers). (Valuing the knights/raids/wagons second
  // opening as the city it is measured no better than as a settlement: same spot ranking.)
  const noRoad = !!(w.pending && w.pending.noRoad);
  let spots = R.legalSettlements(w, me);
  // Lab only: bot.openFilter(w, me, at, second) restricts my own opening spots
  // (catanai/web/openings.mjs forces strategies); falls back to all spots if none pass.
  if (bot.openFilter) { const ok = spots.filter((at) => bot.openFilter(w, me, at, second)); if (ok.length) spots = ok; }
  // The position right after my settlement on a spot (second: holding its starting cards).
  const settled = (at) => {
    const x = build(w, me, 'settlement', at, { free: true });
    if (second) {
      const got = {};
      for (const hid of w.board.vertices[at].hexes) {
        const h = w.board.hexes[hid];
        const r = h && h.number ? TERRAIN_RES[h.terrain] : null;
        if (r) got[r] = (got[r] || 0) + 1;
      }
      x.hand = { ...x.hand };
      for (const r in got) x.hand[r] = (x.hand[r] || 0) + got[r];
    }
    return x;
  };
  // Through the kernel where it models the position (fast.js settleFast): the same values without a
  // position built and loaded per spot and per road. The positions themselves are then made only
  // for the `keep` best spots, which is all a caller with a shortlist reads (the rest: null).
  const quick = bot.fast === true ? settleFast(bot, w, me, spots, second, !noRoad) : null;
  if (quick) {
    for (let i = 0; i < spots.length; i++) scored.push([quick[i][0], { type: 'placeSettlement', vertex: spots[i] }, null]);
    const best = spots.map((_, i) => i).sort((a, b) => quick[b][0] - quick[a][0] || a - b);
    for (const i of best.slice(0, keep)) {
      const x = settled(spots[i]);
      scored[i][2] = quick[i][1] >= 0 ? build(x, me, 'road', quick[i][1], { free: true }) : x;
    }
    return scored;
  }
  const edgeOf = []; // check mode: the road behind each spot's value
  for (const at of spots) {
    const x = settled(at);
    let bv = value(bot, x, false), bx = x, be = -1;
    for (const e of noRoad ? [] : w.board.vertices[at].edges) {
      if (w.roads[e] !== undefined || (w.ships && w.ships[e])) continue;
      const land = w.board.edges[e].hexes.some((h) => R.isLandHex(w.board.hexes[h]));
      // Seafaring: the opening may come with a ship instead of a road.
      const kinds = land ? ['road'] : [];
      if (w.sea && w.board.edges[e].hexes.some((h) => R.isWaterHex(w.board.hexes[h])) && !(w.pirate != null && w.board.edges[e].hexes.includes(w.pirate))) kinds.push('ship');
      for (const kind of kinds) {
        const y = build(x, me, kind, e, { free: true });
        const v = value(bot, y, false);
        if (v > bv) { bv = v; bx = y; be = e; }
      }
    }
    scored.push([bv, { type: 'placeSettlement', vertex: at }, bx]);
    edgeOf.push(be);
  }
  if (bot.fast === 'check') {
    const q = settleFast(bot, w, me, spots, second, !noRoad);
    if (q) noteCheck('settle', scored.flatMap((t, i) => [t[0], edgeOf[i]]), q.flat());
  }
  return scored;
}

function setupRoad(bot, w) {
  const scored = R.legalRoads(w, w.you).map((e) => [value(bot, build(w, w.you, 'road', e, { free: true }), false) + (bot.adv && bot.prior && bot.prior.road ? bot.prior.road * Math.max(-12, bot.adv({ type: 'build', kind: 'road', at: e })) : 0), { type: 'placeRoad', edge: e }]);
  if (w.sea) for (const e of R.legalShips(w, w.you)) scored.push([value(bot, build(w, w.you, 'ship', e, { free: true }), false), { type: 'placeShip', edge: e }]);
  return scored.length ? choose(bot, scored)[1] : undefined;
}

function myTurn(bot, w) {
  const now = value(bot, w);
  const cands = moves(bot, w);
  if (bot.mods && bot.modActs) cands.push(...modMoves(w, bot.view, w.you, bot)); // module actions SamBot scores itself
  if (bot.winTurn && (w.vpTarget || 10) - (w.vpTotal || 0) <= 5) {
    // A win this turn, by builds and bank trades alone or after one of my cards: take it (winturn.js).
    const budget = { n: WIN_WORK }; // one budget for the whole decision
    let act = winLine(w, ratesOf(w, w.you), bot.winTurn, budget);
    if (!act) {
      for (const m of cands) {
        if (budget.n <= 0) break;
        if (m.act.type !== 'playDev' || !m.outs) continue;
        const outs = m.outs();
        if (outs.length && outs.every(([x]) => (x.vpTotal || 0) >= (x.vpTarget || 10) || winLine(x, ratesOf(x, x.you), bot.winTurn, budget))) { act = m.act; break; }
      }
    }
    if (act) { if (bot.onMoves) bot.onMoves([[1, act]], act); return act; } // research tap: the pick, valued as a win
    if (bot.winSteal && playableDev(w, 'soldier')) { // a knight whose steal may complete a winning line
      const { x, b } = knight(bot, w);
      if (b && b.victim != null && winAfter(bot, robberTo(x, w.you, b.hex, b.victim)) >= bot.winSteal) return { type: 'playDev', card: 'soldier' };
    }
    if (bot.winOffer && bot.trade && !w.paired) { const o = winOffer(bot, w); if (o) return o; } // cards from a player win: ask for them
  }
  if (bot.mx && bot.mods && bot.modActs) { const d = mxDefend(bot.view, w, bot.mx); if (d) return d; } // knights: never the weakest at the landing (modown.js, part kdf)
  // Each move by its value right after it, the best topK also by the search (fast.js: one kernel load for all).
  const scored = [[now, { act: { type: 'endTurn' } }], ...scoreMoves(bot, w, cands, (m) => m.act.type !== 'playDev',
    (m) => expectOver(bot, m.outs(), (x) => value(bot, x)), (m) => expectOver(bot, m.outs(), (x) => search(bot, x, bot.depth - 1)))];
  const slip = slips(bot);
  let [bv, pick] = choose(slip ? slipBot(bot) : bot, scored);
  if (bot.xnet > 0 && bot.xnWag && w.wgd && bot.mods && bot.modActs) { // wagons: baggage and cards by the judge, not by the module bot
    const own = pick.act.type === 'build' && (pick.act.kind === 'settlement' || pick.act.kind === 'city'), a = own ? null : exWagon(w, bot.view, (x) => value(bot, x), fork, Math.max(now, bv), ['settlement', 'city'].filter((k) => cands.some((m) => m.act.type === 'build' && m.act.kind === k)).map((k) => w.costs[k]));
    if (a) return a;
    const v = bot.view; if (v.ui && v.ui.actions) bot.view = { ...v, ui: { ...v.ui, actions: v.ui.actions.filter((d) => !d.action || (d.action.type !== 'wagons.upgrade' && d.action.type !== 'wagons.buy')) } };
  }
  if (bot.playouts && bot.trade && !w.paired) { const offer = bestOffer(bot, w, bv); if (offer) return offer; } // before the forecast and the playouts, which an offer makes moot
  const offers = bot.trade && !w.paired && !bot.playouts && !bot.noOffers;
  const offerNow = () => {
    // bot.maxOfferMode: 1 = in max mode, default-mode offers (bestOffer) when the forecast finds none; 2 = default-mode offers only; 0 = forecast offers only.
    const mom = bot.maxOfferMode || 0;
    return bot.max && mom === 3 ? bestOffer(bot, w, bv) || maxOffer(bot, w) : bot.max && mom !== 2 ? maxOffer(bot, w) || (mom === 1 ? bestOffer(bot, w, bv) : null) : bestOffer(bot, w, bv); // 3 (lab): default offers first
  };
  // Module actions (bridges, knights, wagons, ...) come from the module's own bot.
  const modAct = () => { const v1 = mxStrip(modStrip(bot.view, bot), bot.mx), v0 = bot.mx && bot.mx.has('rkp') ? { ...v1, raidPlan: true } : v1; return mxRefine(modMain(v0, w.you, false, ownModules), w, v0, bot.mx, (x) => value(bot, x), (v) => modMain(v, w.you, false, ownModules)); };
  const mods = bot.mods && bot.modActs, forecast = !slip && bot.rootRounds > 0 && !(bot.temperature > 0);
  // The forecast is the slow part, and only a module action waits for its answer: with none, an offer comes first and saves it.
  const early = forecast && !bot.onMoves;
  let ma = early && mods ? modAct() : undefined;
  if (early && !ma && offers) { const offer = offerNow(); if (offer) return offer; }
  // Knights: a commodity the module bot would buy at the bank is asked of the players first.
  if (ma && offers && w.ct && w.ct.offers && ma.type === 'bankTrade') { const offer = bestOffer(bot, w, bv, true); if (offer) return offer; }
  if (forecast) pick = forecastPick(bot, w, scored) || pick; // where the next rounds lead (next.js)
  if (bot.xnet > 0 && pick.act.type === 'endTurn') { const b = scored.filter(([, m]) => m.act.type === 'build' && m.act.kind === 'settlement').sort((x, y) => y[0] - x[0])[0]; if (b) pick = b[1]; } // a settlement that can be paid is never left lying: the judge undervalues poor corners
  if (bot.xnet > 0 && bot.xnTidy && !ma && pick.act.type === 'endTurn' && !(w.xn && w.xn.kn && w.xn.kn.barb >= 5)) { const b = scored.filter(([, m]) => m.act.type === 'build' && m.act.kind === 'city').sort((x, y) => y[0] - x[0])[0]; if (b) pick = b[1]; } // nor a city, unless a module action wants the cards or the barbarians are about to land
  if (bot.onMoves) bot.onMoves(scored.map(([v, m]) => [v, m.act]), pick.act); // research tap
  if (mods && (ma || !early)) {
    // After any building that scores points, as Tradefolk's hard bot does.
    const vpMove = (pick.act.type === 'build' && (pick.act.kind === 'city' || pick.act.kind === 'settlement')) || mxOwnFirst(pick.act, bot.mx) || modOwnFirst(pick.act);
    const late = bot.modLate && pick.act.type !== 'endTurn'; // lab: module actions only once my own moves are done
    if (!vpMove && !late) { if (!early) ma = modAct(); if (ma) return ma; }
  }
  if (offers && (ma || !early)) { const offer = offerNow(); if (offer) return offer; }
  return pick.act;
}

/** My Extra Build slot (variant / 5-6 players): build or buy, no trades or cards. Lab only (opts.windowOwn). */
function windowTurn(bot, w) {
  const scored = [[value(bot, w), { act: { type: 'windowDone' }, outs: () => [[w, 1]] }]];
  const first = moves(bot, w, { devs: false }).map((m) => [expectOver(bot, m.outs(), (x) => value(bot, x)), m]);
  first.sort((a, b) => b[0] - a[0]);
  first.forEach(([v, m], i) => {
    if (i < bot.topK && bot.depth > 1) v = Math.max(v, expectOver(bot, m.outs(), (x) => search(bot, x, bot.depth - 1)));
    scored.push([v, m]);
  });
  const slip = slips(bot);
  let [, pick] = choose(slip ? slipBot(bot) : bot, scored);
  if (!slip && bot.rootRounds > 0 && !(bot.temperature > 0)) pick = forecastPick(bot, w, scored) || pick; // where the next rounds lead (next.js)
  if (bot.mods && !(pick.act.type === 'build' && (pick.act.kind === 'city' || pick.act.kind === 'settlement'))) {
    const ma = modMain(bot.view, w.you, true, ownModules);
    if (ma) return ma;
  }
  return pick.act;
}

// Knights commodities that buy nothing soon: more than the next level of their improvement costs, or no city to improve.
const KN_TRACKS = { paper: 'science', cloth: 'trade', coin: 'politics' };
function spareCommodity(bot, w, x) {
  const m = bot.view.mod && bot.view.mod.knights, imp = m && m.imp && m.imp[w.you];
  if (!imp) return null;
  const city = Object.values(w.buildings).some((b) => b.p === w.you && b.kind === 'city');
  let best = null, most = 0;
  for (const c in KN_TRACKS) { const lvl = imp[KN_TRACKS[c]] || 0, spare = (x.hand[c] || 0) - (city && lvl < 5 ? lvl + 1 : 0); if (spare > most) { most = spare; best = c; } }
  return best;
}
/**
 * bot.discards: every whole discard of n cards by the win model, the best few by the forecast as well (as
 * next.js robberPick), where discardCards gives up one card at a time.
 */
function discardWhole(bot, w, n) {
  const me = w.you, all = [], pickFrom = (i, left, cards) => {
    const have = w.hand[RES[i]] || 0;
    if (i === RES.length - 1) {
      if (left > have) return;
      const c = left ? { ...cards, [RES[i]]: left } : cards, x = discard(w, me, c);
      all.push({ c, x, v: value(bot, x) });
      return;
    }
    for (let k = 0; k <= Math.min(have, left); k++) pickFrom(i + 1, left - k, k ? { ...cards, [RES[i]]: k } : cards);
  };
  pickFrom(0, n, {});
  const mix = bot.rootMix;
  let best = null, bv = -Infinity, v2 = -Infinity;
  for (const d of all.sort((a, b) => b.v - a.v).slice(0, bot.discards)) {
    const v = (1 - mix) * d.v + mix * rollout(bot, d.x, { rounds: bot.rootRounds, samples: bot.rootSamples, seed: w.turn, buildNow: w.current === me }).value;
    if (v > bv) { v2 = bv; bv = v; best = d.c; } else if (v > v2) v2 = v;
  }
  if (best) noteGap(bot, bv, v2);
  return best && { type: 'discard', cards: best };
}
function discardCards(bot, w, n) {
  if (bot.discards > 0 && bot.rootRounds > 0) { const a = discardWhole(bot, w, n); if (a) return a; }
  let x = w;
  const out = {};
  for (let k = 0; k < n; k++) {
    const sc = bot.discCom ? spareCommodity(bot, w, x) : null;
    if (sc) { out[sc] = (out[sc] || 0) + 1; x = { ...x, hand: { ...x.hand, [sc]: x.hand[sc] - 1 } }; continue; }
    let br = null, bv = -1, bx = null;
    let v2 = -Infinity;
    for (const r of RES) {
      if (!(x.hand[r] > 0)) continue;
      const y = discard(x, x.you, { [r]: 1 });
      const v = value(bot, y);
      if (v > bv) { v2 = bv; bv = v; br = r; bx = y; } else if (v > v2) v2 = v;
    }
    if (br) noteGap(bot, bv, v2 === -1 ? -Infinity : v2);
    if (!br) {
      // Only module cards (e.g. commodities) left: give up the kind I hold most of.
      const r = (w.res || []).filter((t) => !RES.includes(t) && (x.hand[t] || 0) > 0).sort((a, b) => x.hand[b] - x.hand[a])[0];
      if (!r) break;
      out[r] = (out[r] || 0) + 1;
      x = { ...x, hand: { ...x.hand, [r]: x.hand[r] - 1 } };
      continue;
    }
    out[br] = (out[br] || 0) + 1;
    x = bx;
  }
  return { type: 'discard', cards: out };
}

/**
 * Forget every game in this module's own memory (the turn guard, offers made,
 * partners' acceptance records, what was learned of who takes offers). These are keyed by the board's first
 * hexes, the seat and the turn, not by the game, so tools that replay one
 * board many times in one process call this between games.
 */
export function samReset() { turnActs.clear(); offerMemory.clear(); offerHist.clear(); accMemory.clear(); takesReset(); resetGameKeys(); }

// ---------------------------------------------------------------- notes for a bot in another process
// Two processes can take turns at a seat (server/bots.js: the server and a helper). At the end of its turn a bot writes down what it
// remembers of the game and nobody can see in a view: the cards it has counted, the openings, how its offers were answered. A few KB,
// plain JSON, no names. The other bot reads it with the view it was written at (then), and catches up from the log as after any pause.
// What is kept for one turn only (offers made in it) is left out.
/** What seat p remembers of the view's game, or null. */
export function samNotes(view, p, gameId) {
  const v = { ...view, gameId }, hands = handNotes(v, p); if (!hands) return null;
  const k = `${gameKey(v)}:${p}`, h = offerHist.get(k), acc = accMemory.get(k), keys = (s) => [...s].slice(-20).map((x) => JSON.parse(x));
  return JSON.parse(JSON.stringify({ hands, deck: deckNotes(v, p), openings: openingNotes(v), answers: answerNotes(k), offers: h && { turn: h.turn, now: keys(h.now), before: keys(h.before) }, acc: acc && Object.fromEntries(Object.entries(acc).filter(([q]) => q !== 'seen')) }));
}
/** Takes the notes over as seat p's memory. then: { turn, log, bank, buildings, roads, hand, players } of the view they were written at. False, and nothing changes, when anything is wrong with them. */
export function samRecall(then, p, n, gameId) {
  try {
    const v = { gameId }, k = `${gameKey(v)}:${p}`, seats = then.players.length;
    const cards = (c) => { const e = Object.entries(c); if (e.length > 8 || e.some(([r, x]) => !(RES.includes(r) || isCom(r)) || num(x, 20) < 0)) throw new Error('bad notes'); return Object.fromEntries(e); };
    const keys = (l) => { if (!Array.isArray(l) || l.length > 20) throw new Error('bad notes'); return new Set(l.map(([give, get]) => offerKey({ give: cards(give), get: cards(get) }))); };
    const hands = readHands(then, p, n.hands), deck = n.deck && readDeck(then, n.deck), openings = n.openings && readOpenings(then, n.openings), answers = n.answers && readAnswers(n.answers, seats);
    const hist = n.offers && { turn: num(n.offers.turn, then.turn), now: keys(n.offers.now), before: keys(n.offers.before) }, acc = bySeat(n.acc, seats, (x) => nums(x, ['pred', 'took'], 1e4));
    keepHands(v, p, hands);
    if (deck) keepDeck(v, p, deck);
    if (openings) keepOpenings(v, openings);
    if (answers) keepAnswers(k, answers);
    if (hist) { offerHist.delete(k); makeRoom(offerHist, 500); offerHist.set(k, hist); }
    if (acc) { accMemory.delete(k); makeRoom(accMemory, 500); accMemory.set(k, { ...acc, seen: new Set() }); }
    return true;
  } catch { return false; }
}

/** Opening spots for seat p, best first: [[score, vertex]] by the general model. For research tools. */
export function samOpeningScores(view, p, opts = {}) {
  const w = prepare(view, p, opts.peekHands, opts);
  const bot = makeBot(opts, w);
  return settleOptions(bot, w, p, (w.pending && w.pending.round) >= 2).map(([v, a]) => [v, a.vertex]).sort((a, b) => b[0] - a[0]);
}

/** What the opening recipe sees for the given spots of seat p's pick (next.js openingDetail). For research tools. */
export function samOpeningDetail(view, p, opts = {}, vertices = []) {
  const w = prepare(view, p, opts.peekHands, opts);
  return openingDetail(makeBot(opts, w), w, settleOptions, vertices);
}

/** P(seat p wins) by the learned model, from p's view. For research tools. */
export function samWinProb(view, p, opts = {}) {
  const w = prepare(view, p, opts.peekHands, opts);
  return value(makeBot(opts, w), w, false);
}

/** What the expansions' judge sees from seat p (exnet.js), and the linear model's chances: { rows, size, p }. For research tools. */
export function samRows(view, p, opts = {}, ended = false) {
  const w = prepare(view, p, opts.peekHands, opts), bot = makeBot(opts, w), n = view.players.length;
  if (bot.mx) mxPrepare(w, view, bot.mx);
  exPrepare(w, view);
  const cur = ended ? (view.current + 1) % n : view.current;
  if (ended) { w.current = cur; w.phase = 'roll'; }
  const size = exSize(w.xn), rows = exRows(w, cur, ended || view.phase === 'roll' ? 0 : 1, new Float64Array(n * size));
  return { rows, size, p: winProbs({ ...bot, xnet: 0 }, w, { asIfEnded: false }) };
}

export function samAction(view, p, opts = {}) {
  if (!samSupports(view) || view.phase === 'over' || p == null) return undefined;
  if (opts.gameId != null && view.gameId == null) view.gameId = opts.gameId;
  const modDecision = moduleDecision(view);
  if (modDecision && !handlesPrompt(view)) return undefined; // the module's own bot answers (via the caller)
  if (overActive(view, p)) {
    if (view.phase === 'window') return { type: 'windowDone' };
    if (view.current === p && !view.trade) return { type: 'endTurn' };
  }
  const w = prepare(view, p, opts.peekHands, opts); // peekHands: test-only, true opponent hands
  if (opts.network) opts = opts.network.see(view, p, opts, (trackedMem(view, p) || {}).played); // the server's Max: a strong network's opinion of my moves (server/max)
  const bot = makeBot(opts, w);
  bot.view = view;
  if (bot.relFix) w.relFix = bot.relFix; // 5-8 players' turn order in the features (next.js ROOT_RELFIX)
  if (bot.rvIn && w.rv) w.rvIn = true; // rivers: coin purchases inside the search (next.js ROOT_RVIN)
  if (bot.ph) w.ph = bot.ph; // lab: module consistency fixes (features.js, forecast.js PH_*)
  if (bot.ph & 1 && view.mod) { const m = view.mod, g = (m.wagons || m.rivers || m.explorers || {}).gold; w.goldPub = Array.isArray(g) ? g.slice() : m.raids ? view.players.map((_, q) => (q === p ? m.raids.gold || 0 : 0)) : null; } // lab ph0: public gold (features.js)
  if (bot.mx) mxPrepare(w, view, bot.mx);
  // In max mode only to answer an offer with a commodity in it: its own trades are judged by the forecast, which knows none.
  if (comOn(bot.mx) && view.phase === 'main' && (!bot.max || (view.trade && view.trade.from !== p && hasCom(view.trade)))) w.ct = comPrepare(view, bot.mx, comHands(view, p)) || undefined; // Knights: commodities in trades with players (comtrade.js)
  if (bot.xnet > 0) exPrepare(w, view);
  bot.mods = hasMods(view);
  if (modDecision) return modPrompt({ bot, w, value: (x) => value(bot, x), expect: (outs) => expectOver(bot, outs, (x) => value(bot, x)) }, view);
  if (bot.persona.suspicion !== 1) w.hidden = hiddenVp(w, p, bot.persona.suspicion, idleTurns(view, p), opts.hvCal ? HV_CAL : null);
  if (bot.skill && view.phase !== 'setup') {
    bot.sk = opponentSkill(view, p, { ratings: bot.ratings });
    w.skillOff = skillOffsets(view, p, { ratings: bot.ratings });
  }
  if (bot.playouts) bot.playOut = (cands, differ) => playOut(bot, w, cands, differ, opts); // next.js racePick
  const mine = view.current === p;
  switch (view.phase) {
    case 'setup':
      if (!mine || !view.pending) return undefined;
      return view.pending.step === 'settlement' ? setupSettlement(bot, w) : setupRoad(bot, w);
    case 'roll': {
      if (!mine) return undefined;
      if (playableDev(w, 'soldier')) {
        const { b } = knight(bot, w);
        if (b && b.v > value(bot, w) + 1e-4) return { type: 'playDev', card: 'soldier' };
      }
      if (bot.mx) { const ma = mxRoll(w, view, bot.mx, (x) => value(bot, x, false)); if (ma) return ma; } // modown.js
      return { type: 'roll' };
    }
    case 'robber': {
      if (!mine) return undefined;
      if (bot.robF) { // lab (robfN): my robber and victim among the best few by the forecast as well (next.js robberPick)
        const all = [], b0 = bestRobber(bot, w, all);
        const b = b0 && (robberPick(bot, w, all) || b0);
        return b ? { type: 'moveRobber', hex: b.hex } : undefined;
      }
      const b = bestRobber(bot, w);
      return b ? { type: 'moveRobber', hex: b.hex } : undefined;
    }
    case 'steal': {
      if (!mine) return undefined;
      const hex = view.robber;
      const vics = (view.pending.victims || []).filter((o) => (view.players[o].handCount || 0) > 0);
      if (!vics.length) return undefined;
      const scored = vics.map((o) => { const outs = robberTo(w, p, hex, o); return [expectOver(bot, outs, (x) => value(bot, x)) + threatBonus(bot, w, o) + (bot.winSteal && w.current === p ? winAfter(bot, outs) : 0), { type: 'steal', victim: o }, outs]; });
      if (bot.robF) { const b = robberPick(bot, w, scored.map(([v, a, outs]) => ({ hex, victim: a.victim, v, outs }))); if (b) return { type: 'steal', victim: b.victim }; } // lab (robfN): as at the robber move
      return choose(bot, scored)[1];
    }
    case 'discard': {
      const n = view.pending && view.pending.need && view.pending.need[p];
      return n ? discardCards(bot, w, n) : undefined;
    }
    case 'roadBuilding': {
      if (!mine) return undefined;
      const roads = w.noRoads ? [] : R.legalRoads(w, p);
      if (!roads.length || !(w.players[p].piecesLeft.road > 0)) return R.legalShips(w, p).length ? undefined : { type: 'skip' }; // ships: the other bot places them
      const scored = roads.map((e) => {
        const x = build(w, p, 'road', e, { free: true });
        const left = (view.pending && view.pending.left) || 1;
        return [left > 1 ? value(bot, freeRoads(bot, x, 1)) : value(bot, x), { type: 'build', kind: 'road', at: e }];
      });
      return choose(bot, scored)[1];
    }
    case 'window':
      // Extra Build goes to the hard bot: SamBot's own build search here (windowTurn) measured
      // worse at 6 players (30% vs 37% against five hard bots, 600 games) and no better at 3-5.
      if (!bot.windowOwn || !view.pending || view.pending.order[view.pending.idx] !== p) return undefined;
      return windowTurn(bot, w);
    case 'main': {
      const t = view.trade, own = mine && !!t && t.from === p;
      if (bot.selfOffer > 0 && (bot.learn > 0 || bot.offerOrder > 0 || bot.atOnce > 1)) { // what is remembered of my offers in this game (takes.js)
        bot.offers = takesFor(`${boardKey(w)}:${p}`);
        if (!mine) bot.offers.memo = null;
        if (bot.learn > 0) {
          bot.takes = bot.offers;
          if (own) for (const x of ownOpen(w)) noteAnswers(bot.takes, w, x, offerKey(x)); else learnAsk(bot.takes);
        }
      }
      if (!mine) {
        if (!t || t.from === p || (t.to && !t.to.includes(p)) || t.responses[p]) return undefined;
        if (!bot.trade) return { type: 'respondTrade', accept: false };
        // Cards the model doesn't value (module commodities): never trade them.
        if (!canJudge(w, t)) return { type: 'respondTrade', accept: false };
        return bot.max && !(w.ct && hasCom(t)) ? maxAnswer(bot, w) : answerOffer(bot, judgeOn(w, t));
      }
      if (bot.atOnce > 1) {
        const o = secondOffer(bot, w); // chosen with the first one: it goes up before anything is settled
        if (o) { if (bot.takes) noteAsked(bot, w, o, true); return o; }
        if (own) { if (bot.max) for (const x of ownOpen(w)) noteTook(w, x); return settleOpen(bot, w); }
      }
      if (own) return bot.max ? maxSettle(bot, w) : settleOffer(bot, w);
      if (view.pending) return undefined;
      const a = myTurn(bot, w);
      if (bot.takes && a && a.type === 'offerTrade') noteAsked(bot, w, a);
      return a;
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------- playouts of close moves (playout.js)
/**
 * Seat p's decision in slices: { act, done, step(n) }. act is the best move so far, legal at any time; step(n)
 * runs n more playouts and returns whether the decision is made. A decision without playouts is done at once.
 * The view must not change until it is done; what goes on in other games in between does not matter.
 */
export function samStart(view, p, opts = {}) {
  const later = {}, act = samAction(view, p, { ...opts, later });
  return later.job || { act, done: true, step: () => true };
}

/** Everything remembered of the games being played, for tests: a decision's playouts must leave it as it is. */
export function samMemories() { const games = swapTracker(null); swapTracker(games); return { games, turnActs, offerMemory, offerHist, accMemory, takes: takesAll() }; }

/** What a simulated game knows of `me` when it starts: this turn's moves and offers, as they are now. */
function ownNotes(w) {
  const me = w.you, k = boardKey(w), o = offerMemory.get(`${k}:${me}:${w.turn}`), h = offerHist.get(`${k}:${me}`);
  return { acts: turnActs.get(`${k}:${me}:${w.turn}:0`) || 0, offers: o && { made: new Set(o.made), winMade: new Set(o.winMade), win: o.win || 0, rounds: o.rounds || 0 }, hist: h && { turn: h.turn, now: new Set(h.now), before: new Set(h.before) } };
}
/** Run f with these memories in place of the real ones: sim = { games, acts, offers, hist }. */
function withMemories(sim, f) {
  const was = [swapTracker(sim.games), turnActs, offerMemory, offerHist];
  turnActs = sim.acts; offerMemory = sim.offers; offerHist = sim.hist;
  try { return f(); } finally { swapTracker(was[0]); [, turnActs, offerMemory, offerHist] = was; }
}

function playOut(bot, w, cands, differ, opts) {
  const me = w.you, notes = ownNotes(w), mem = trackedMem(bot.view, me);
  const { later, peekHands, onGap, onMoves, ratings, playouts, prior, adv, ...plain } = opts;
  // The seats of a playout: this bot with a shorter search and no forecast (its offers: only those that win).
  const light = { ...plain, gameId: SIM, skill: false, depth: 2, rootf: 0, robf: 0, selfoffer: 0, noOffers: true, pickans: 0, learn: 0, learncounter: 0, offerorder: 0 };
  // In place of it, my own seat with (nearly) all it has: playouts.full = { samples: dice runs of its forecast (0 = as many as always), turns: only for so many turns, light after that }. No offers but those that win.
  const f = bot.playouts.full, full = f && { ...plain, gameId: SIM, skill: false, noOffers: true, selfoffer: 0, ...(f.samples ? { roots: f.samples } : {}), pickans: 0, learn: 0, learncounter: 0, offerorder: 0 };
  const job = playoutJob({
    view: bot.view, me, est: w.est, mem, cands, close: !differ, cfg: bot.playouts,
    act: (v, p, all) => samAction(v, p, all ? full : light),
    /** A new simulated game: hands are the true ones there. */
    begin(hands, others) {
      const key = `g:${SIM}`, sim = { games: new Map(), acts: new Map(), offers: new Map(), hist: new Map() };
      for (let q = 0; q < hands.length; q++) if (q === me || others) sim.games.set(`${key}|${q}`, q === me ? simMem(mem.hands, mem.devs, mem) : simMem(hands, mem.devs));
      if (notes.acts) sim.acts.set(`${key}:${me}:${w.turn}:0`, notes.acts);
      if (notes.offers) sim.offers.set(`${key}:${me}:${w.turn}`, { ...notes.offers, made: new Set(notes.offers.made), winMade: new Set(notes.offers.winMade), opened: new Map() });
      if (notes.hist) sim.hist.set(`${key}:${me}`, { turn: notes.hist.turn, now: new Set(notes.hist.now), before: new Set(notes.hist.before) });
      return sim;
    },
    run: withMemories,
    /** My win chance in the position a playout ends in, all hands known. */
    worth(v, hands) {
      const x = prepare(v, me, hands, opts);
      if (bot.relFix) x.relFix = bot.relFix;
      if (bot.persona.suspicion !== 1) x.hidden = hiddenVp(x, me, bot.persona.suspicion, idleTurns(v, me), opts.hvCal ? HV_CAL : null);
      return value(bot.net ? { ...bot, net: 0 } : bot, x); // the win model alone, as in the playout
    },
  });
  if (later && !job.done) later.job = job; else while (!job.step(1));
  return job.move;
}
const SIM = 'playout'; // the simulated games' id
/** The chance that anyone at the table takes this offer (tools). */
export function samTakeChance(view, p, offer) {
  const w = prepare(view, p, undefined, {}), bot = makeBot({ level: 10 }, w);
  bot.view = view;
  return anyTaker(bot, w, offer);
}
/** Whether an offer asks for more than it gives and helps nobody who could take it (vain): for tests. */
export function samVain(view, p, offer) {
  const w = prepare(view, p, undefined, {}), bot = makeBot({ level: 10 }, w);
  bot.view = view;
  return vain(bot, w, offer);
}
