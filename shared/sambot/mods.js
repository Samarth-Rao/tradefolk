// Expansions and scenarios: what SamBot needs to know about the modules that
// are on, and how it hands decisions it doesn't make itself to each module's
// own bot hook (docs/MODULES.md, "Bot"). Reads only the view.
//
// The helpers passed to module bots (h.pickRes, h.bestEdge, ...) are the same
// simple heuristics Tradefolk's normal bot gives them (shared/bot.js); they are
// re-implemented here so SamBot doesn't import bot.js (which imports SamBot).

import { RES, TERRAIN_RES, pips } from '../constants.js';
import * as R from '../rules.js';
import { MODS } from '../mods/index.js';

/** Module plugins that are on in this game (Seafaring is core, not a plugin). */
export function activeMods(v) {
  const m = (v && v.config && v.config.modules) || {};
  return Object.keys(MODS).filter((id) => m[id] === true && !MODS[id].info.disabled).map((id) => MODS[id]);
}
export const hasMods = (v) => activeMods(v).length > 0;
export const seafaring = (v) => !!(v && v.config && v.config.modules && v.config.modules.seafarers);
export const modOn = (v, id) => !!(v && v.config && v.config.modules && v.config.modules[id] === true);

/** Longest Road / Biggest Army are on (some scenarios turn them off). */
export function awardsOn(v) {
  return !activeMods(v).some((m) => typeof m.disableAwards === 'function' && m.disableAwards());
}

/** A module forbids new roads until something is fixed (it then offers a *.repair action, e.g. an earthquake). */
export function roadsBlocked(v, me) {
  if (((v.ui && v.ui.actions) || []).some((d) => d.action && /\.repair$/.test(d.action.type || ''))) return true;
  // Events: a damaged road of mine (shown as a flag) blocks new roads, even when I can't pay the repair.
  return me != null && (v.pieces || []).some((pc) => pc.kind === 'flag' && pc.at && pc.at.e != null && v.roads[pc.at.e] === me);
}

// ---------------------------------------------------------------- helpers for module bots (as in shared/bot.js)
const sum = (o) => Object.values(o || {}).reduce((t, x) => t + (x || 0), 0);
export const missing = (hand, cost) => { const m = {}; for (const r in cost) if ((hand[r] || 0) < cost[r]) m[r] = cost[r] - (hand[r] || 0); return m; };
const hexRes = (h) => TERRAIN_RES[h.terrain];

function vertexScore(v, vert, extra = {}) {
  const have = new Set(extra.have || []);
  let s = 0;
  const types = new Set();
  for (const hid of vert.hexes) {
    const h = v.board.hexes[hid];
    if (!R.isLandHex(h) || h.terrain === 'desert') continue;
    const r = hexRes(h);
    s += pips(h.number) * (h.terrain === 'gold' ? 0.8 : r ? 1 : 0.3);
    if (r) types.add(r);
  }
  for (const r of types) s += have.has(r) ? 0.4 : 3.5;
  if (vert.harbor != null && v.board.harbors[vert.harbor]) {
    const t = v.board.harbors[vert.harbor].type;
    if (t === 'any') s += 1.5;
    else {
      s += 0.8;
      for (const hid of vert.hexes) { const h = v.board.hexes[hid]; if (hexRes(h) === t) s += pips(h.number) * 0.4; }
    }
  }
  return s;
}

function ownRes(v, p) {
  const out = new Set();
  for (const k in v.buildings) if (v.buildings[k].p === p) for (const hid of v.board.vertices[k].hexes) { const r = hexRes(v.board.hexes[hid]); if (r) out.add(r); }
  return out;
}

function validSpot(v, id) {
  const vert = v.board.vertices[id];
  return R.distanceOk(v, id) && !(v.vblocked && v.vblocked[id]) && vert.hexes.some((h) => R.isLandHex(v.board.hexes[h]));
}

function edgeValue(v, e, have, skipVertex) {
  let best = -99;
  const fogAt = (hs) => hs.some((h) => v.board.hexes[h].terrain === 'fog');
  if (fogAt(v.board.edges[e].hexes)) best = 2.5;
  for (const a of v.board.edges[e].v) {
    if (best < 1.5 && fogAt(v.board.vertices[a].hexes)) best = 1.5;
    if (a === skipVertex) continue;
    if (validSpot(v, a)) best = Math.max(best, vertexScore(v, v.board.vertices[a], { have }));
    for (const w of v.board.vertices[a].adj) if (validSpot(v, w)) best = Math.max(best, vertexScore(v, v.board.vertices[w], { have }) - 2);
  }
  return best;
}

export function bestEdge(v, p, roads, ships, skipVertex) {
  const have = [...ownRes(v, p)];
  let best = null, bs = -Infinity;
  for (const e of roads) { const s = edgeValue(v, e, have, skipVertex) + 0.3; if (s > bs) { bs = s; best = { type: 'road', e }; } }
  for (const e of ships) { const s = edgeValue(v, e, have, skipVertex); if (s > bs) { bs = s; best = { type: 'ship', e }; } }
  return best && { ...best, score: bs };
}

export function bestVertex(v, p, list) {
  const have = [...ownRes(v, p)];
  let best = null, bs = -Infinity;
  for (const id of list) { const s = vertexScore(v, v.board.vertices[id], { have }); if (s > bs) { bs = s; best = id; } }
  return best;
}

export function target(v, p) {
  const c = v.costs || {}, h = v.hand || {};
  const opts = [];
  if (R.legalCities(v, p).length) opts.push(['city', c.city]);
  if (R.legalSettlements(v, p).length) opts.push(['settlement', c.settlement]);
  if (v.devEnabled && v.deckCount > 0) opts.push(['devCard', c.devCard]);
  if (R.legalRoads(v, p).length) opts.push(['road', c.road]);
  if (!opts.length) return { kind: null, cost: {} };
  let best = null, bm = Infinity;
  opts.forEach(([k, cost], i) => { const m = sum(missing(h, cost || {})) + i * 0.4; if (m < bm) { bm = m; best = { kind: k, cost: cost || {} }; } });
  return best;
}

export function pickRes(v, p, k, preferCost, bankLimit, types = RES) {
  const out = {};
  const bank = { ...(bankLimit || v.bank) };
  const want = preferCost ? Object.keys(missing(v.hand || {}, preferCost)).filter((r) => types.includes(r)) : [];
  const order = [...want, ...types.filter((r) => !want.includes(r))];
  let left = k, guard = 0;
  while (left > 0 && guard++ < 40) {
    let took = false;
    for (const r of order) { if (left > 0 && bank[r] > 0) { out[r] = (out[r] || 0) + 1; bank[r]--; left--; took = true; if (!want.length || !want.includes(r)) break; } }
    if (!took) break;
  }
  return out;
}

const helpers = { R, pickRes, bestVertex, bestEdge, target, missing };

// Buttons a module offers that its own rules would refuse (module bugs reported to the website side):
// drop them so the module bot doesn't pick them and lose the rest of the turn to an illegal move.
function knightsImproveOk(v, p, d) {
  const m = v.mod && v.mod.knights;
  if (!m || !m.imp || !m.imp[p]) return true;
  const track = d.action.track;
  const nl = (m.imp[p][track] || 0) + 1;
  let owner = null;
  for (const k in v.buildings) if (v.buildings[k].metro === track) owner = v.buildings[k].p;
  const metro = (nl >= 4 && owner == null) || (nl === 5 && owner != null && owner !== p && (m.imp[owner][track] || 0) < 5);
  if (!metro) return true;
  return Object.keys(v.buildings).some((k) => v.buildings[k].p === p && v.buildings[k].kind === 'city' && !v.buildings[k].metro);
}
function sanitize(v, p) {
  const acts = (v.ui && v.ui.actions) || [];
  const ok = acts.filter((d) => !(d.action && d.action.type === 'knights.improve' && !knightsImproveOk(v, p, d)));
  return ok.length === acts.length ? v : { ...v, ui: { ...v.ui, actions: ok } };
}

/**
 * What the modules' own bots would do on p's main turn (or Extra Build slot):
 * an action, or null. Each module bot only proposes its own actions.
 */
export function modMain(view, p, windowOnly = false, skip = null) {
  view = sanitize(view, p);
  for (const m of activeMods(view)) {
    if (typeof m.bot !== 'function' || (skip && skip.has(m.id))) continue;
    let a = null;
    try { a = m.bot(view, p, { ...helpers, prompt: false, windowOnly }); } catch { a = null; }
    if (a) return a;
  }
  return null;
}
