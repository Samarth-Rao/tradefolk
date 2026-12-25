// Pure legality helpers. Work on a full engine state OR a client view (same field names).
import { PIECE_LIMITS, RES, handSize } from './constants.js';

export const isLandHex = (h) => !!h && h.terrain !== 'sea' && h.terrain !== 'fog';
export const isWaterHex = (h) => !!h && (h.terrain === 'sea' || h.terrain === 'fog');
const mods = (s) => (s.config && s.config.modules) || {};
export const handTypes = (s) => s.res || RES;

export function canAfford(hand, cost) {
  if (!hand || !cost) return false;
  for (const r in cost) if ((hand[r] || 0) < cost[r]) return false;
  return true;
}
export function handCountOf(s, p) {
  const pl = s.players[p];
  if (pl.hand) return handSize(pl.hand);
  if (s.you === p && s.hand) return handSize(s.hand);
  return pl.handCount || 0;
}
export function countPieces(s, p) {
  const c = { road: 0, ship: 0, settlement: 0, city: 0 };
  for (const e in s.roads) if (s.roads[e] === p) c.road++;
  for (const e in s.ships) if (s.ships[e].p === p) c.ship++;
  for (const v in s.buildings) { const b = s.buildings[v]; if (b.p === p && c[b.kind] !== undefined) c[b.kind]++; }
  return c;
}
export function piecesLeft(s, p) {
  const c = countPieces(s, p);
  return Object.fromEntries(Object.keys(PIECE_LIMITS).map((k) => [k, PIECE_LIMITS[k] - c[k]]));
}

// Module pieces that sit on intersections (e.g. knights): s.vpieces[v] = { p, kind }.
const vpiece = (s, v) => (s.vpieces ? s.vpieces[v] : undefined);
export const vertexOccupied = (s, v) => !!s.buildings[v] || !!vpiece(s, v);
// Does vertex v cut player p's road/ship line (an opponent's building or piece)?
export function vertexBlocks(s, v, p) {
  const b = s.buildings[v];
  if (b && b.p !== p) return true;
  const k = vpiece(s, v);
  return !!(k && k.p !== p);
}

const vertexIsLand = (s, v) => s.board.vertices[v].hexes.some((h) => isLandHex(s.board.hexes[h]));
const edgeIsLand = (s, e) => s.board.edges[e].hexes.some((h) => isLandHex(s.board.hexes[h]));
const edgeIsWater = (s, e) => s.board.edges[e].hexes.some((h) => isWaterHex(s.board.hexes[h]));
const edgeFree = (s, e) => s.roads[e] === undefined && s.ships[e] === undefined && !(s.eblocked && s.eblocked[e]);
const roadOf = (s, e) => s.roads[e];
const shipOf = (s, e) => (s.ships[e] ? s.ships[e].p : undefined);

export function distanceOk(s, v) {
  if (vertexOccupied(s, v)) return false;
  return !s.board.vertices[v].adj.some((a) => s.buildings[a]);
}

// Can player p extend a network of `type` ('road'|'ship') from vertex v?
function anchor(s, p, v, type, skipEdge) {
  const b = s.buildings[v];
  if (b) return b.p === p;
  if (vertexBlocks(s, v, p)) return false;
  return s.board.vertices[v].edges.some((e) => e !== skipEdge && (type === 'road' ? roadOf(s, e) === p : shipOf(s, e) === p));
}

// Seafaring: opening placements only on the home island (hexes flagged `home`).
const onHome = (s, v) => !mods(s).seafarers || s.board.vertices[v].hexes.some((h) => s.board.hexes[h].home);
const noSettle = (s, v) => s.vblocked && s.vblocked[v];

// Outside setup, legal spots always touch the player's own pieces, so the generators below only test the
// edges/vertices next to them (ascending id, the same answer as a scan of the whole board).
const sortedIds = (set) => [...set].sort((a, b) => a - b);
// Ends of player p's roads (type 'road') or ships ('ship').
function lineEnds(s, p, type, into) {
  const lines = type === 'road' ? s.roads : s.ships;
  for (const k in lines) {
    if ((type === 'road' ? lines[k] : lines[k] && lines[k].p) !== p) continue;
    const ed = s.board.edges[k];
    if (ed) for (const v of ed.v) into.add(v);
  }
  return into;
}
// Edges a route of `type` could grow along: next to p's buildings or the ends of p's routes of that type.
function routeCandidates(s, p, type) {
  const vs = lineEnds(s, p, type, new Set());
  for (const k in s.buildings) if (s.buildings[k].p === p) vs.add(+k);
  const out = new Set();
  for (const v of vs) { const vert = s.board.vertices[v]; if (vert) for (const e of vert.edges) out.add(e); }
  return sortedIds(out);
}

export function legalSettlements(s, p) {
  const out = [];
  if (s.phase === 'setup') {
    for (const v of s.board.vertices) {
      if (!vertexIsLand(s, v.id) || !distanceOk(s, v.id) || noSettle(s, v.id)) continue;
      // An opening spot needs somewhere to put the road (or ship) that comes with it.
      const roadable = (s.pending && s.pending.noRoad) || v.edges.some((e) => (edgeFree(s, e) && edgeIsLand(s, e)) || (mods(s).seafarers && shipEdgeOk(s, e)));
      if (onHome(s, v.id) && roadable) out.push(v.id);
    }
    return out;
  }
  if (piecesLeft(s, p).settlement <= 0) return out;
  for (const id of sortedIds(lineEnds(s, p, 'ship', lineEnds(s, p, 'road', new Set())))) {
    const v = s.board.vertices[id];
    if (!vertexIsLand(s, v.id) || !distanceOk(s, v.id) || noSettle(s, v.id)) continue;
    if (v.edges.some((e) => roadOf(s, e) === p || shipOf(s, e) === p)) out.push(v.id);
  }
  return out;
}

export function legalRoads(s, p) {
  const out = [];
  if (s.phase === 'setup') {
    const v = s.pending && s.pending.vertex;
    if (v == null) return out;
    for (const e of s.board.vertices[v].edges) if (edgeFree(s, e) && edgeIsLand(s, e)) out.push(e);
    return out;
  }
  if (piecesLeft(s, p).road <= 0) return out;
  if (s.noRoads && s.noRoads[p]) return out;   // a module forbids roads for now (Event Cards: a damaged road)
  for (const id of routeCandidates(s, p, 'road')) {
    const e = s.board.edges[id];
    if (!edgeFree(s, e.id) || !edgeIsLand(s, e.id)) continue;
    if (e.v.some((v) => anchor(s, p, v, 'road'))) out.push(e.id);
  }
  return out;
}

function shipEdgeOk(s, e) {
  if (!edgeFree(s, e) || !edgeIsWater(s, e)) return false;
  if (s.pirate != null && s.board.edges[e].hexes.includes(s.pirate)) return false;
  return true;
}

export function legalShips(s, p, skipEdge) {
  const out = [];
  if (!mods(s).seafarers) return out;
  if (s.phase === 'setup') {
    const v = s.pending && s.pending.vertex;
    if (v == null) return out;
    for (const e of s.board.vertices[v].edges) if (shipEdgeOk(s, e)) out.push(e);
    return out;
  }
  if (skipEdge == null && piecesLeft(s, p).ship <= 0) return out;
  for (const id of routeCandidates(s, p, 'ship')) {
    const e = s.board.edges[id];
    if (e.id === skipEdge || !shipEdgeOk(s, e.id)) continue;
    if (e.v.some((v) => anchor(s, p, v, 'ship', skipEdge))) out.push(e.id);
  }
  return out;
}

export function legalCities(s, p) {
  if (piecesLeft(s, p).city <= 0) return [];
  return Object.keys(s.buildings).map(Number).filter((v) => s.buildings[v].p === p && s.buildings[v].kind === 'settlement');
}

// A ship can move if it was not placed this turn, is not next to the pirate, and one of its ends is open
// (no own building and no other own ship there).
// A line of own ships joining two of the player's buildings is locked, even if an opponent's piece cuts it.
function linksTwoBuildings(s, p, e0) {
  const seen = new Set([e0]), stack = [e0], ends = new Set();
  while (stack.length) {
    const e = stack.pop();
    for (const v of s.board.edges[e].v) {
      const b = s.buildings[v];
      if (b && b.p === p) { ends.add(v); continue; }
      for (const f of s.board.vertices[v].edges) if (!seen.has(f) && shipOf(s, f) === p) { seen.add(f); stack.push(f); }
    }
  }
  return ends.size >= 2;
}

export function movableShips(s, p) {
  if (!mods(s).seafarers || s.phase !== 'main' || s.current !== p || (s.turnFlags && s.turnFlags.shipMoved)) return [];
  const out = [];
  for (const k in s.ships) {
    const e = Number(k), sh = s.ships[k];
    if (sh.p !== p || sh.turn === s.turn) continue;
    if (s.pirate != null && s.board.edges[e].hexes.includes(s.pirate)) continue;
    const open = s.board.edges[e].v.some((v) => {
      const b = s.buildings[v];
      if (b && b.p === p) return false;
      return !s.board.vertices[v].edges.some((f) => f !== e && shipOf(s, f) === p);
    });
    if (open && !linksTwoBuildings(s, p, e)) out.push(e);
  }
  return out;
}

export function shipTargets(s, p, from) {
  const saved = s.ships[from];
  if (!saved) return [];
  delete s.ships[from];
  try { return legalShips(s, p, from).filter((e) => e !== from); } finally { s.ships[from] = saved; }
}

const publicVp = (s, p) => s.players[p].vp || 0;

// Hexes the robber (or, on water, the pirate) may move to.
export function legalRobberHexes(s, p) {
  const out = [];
  const pd = s.pending || {};
  const allowSea = !!pd.allowSea, landOk = pd.allowLand !== false;
  const friendly = s.config && s.config.variants && s.config.variants.friendlyRobber;
  const protectedBy = (owners) => friendly && owners.some((o) => o !== p && publicVp(s, o) <= 2);
  for (const h of s.board.hexes) {
    if (isLandHex(h)) {
      if (!landOk || h.id === s.robber || h.noRobber) continue;
      const owners = h.corners.map((v) => s.buildings[v] && s.buildings[v].p).filter((o) => o != null);
      if (protectedBy(owners)) continue;
      out.push(h.id);
    } else if (allowSea && h.terrain === 'sea' && h.id !== s.pirate) {
      const owners = h.sides.map((e) => shipOf(s, e)).filter((o) => o != null);
      if (protectedBy(owners)) continue;
      out.push(h.id);
    }
  }
  // Friendly robber with nowhere to go: back to the desert (and nobody with 2 VP or less is robbed).
  if (!out.length && friendly) {
    const d = s.board.hexes.find((h) => h.terrain === 'desert' && h.id !== s.robber);
    if (d) out.push(d.id);
    else for (const h of s.board.hexes) if (landOk && isLandHex(h) && h.id !== s.robber && !h.noRobber) out.push(h.id);
  }
  return out;
}

export function stealVictims(s, p, hexId) {
  const h = s.board.hexes[hexId];
  const set = new Set();
  if (isLandHex(h)) for (const v of h.corners) { const b = s.buildings[v]; if (b && b.p !== p) set.add(b.p); }
  else for (const e of h.sides) { const o = shipOf(s, e); if (o != null && o !== p) set.add(o); }
  const friendly = s.config && s.config.variants && s.config.variants.friendlyRobber;
  return [...set].filter((o) => handCountOf(s, o) > 0 && !(friendly && publicVp(s, o) <= 2)).sort((a, b) => a - b);
}

// Harbor-based bank rates. Generic (3:1) harbors also cover module goods (e.g. commodities);
// 2:1 harbors only their resource. The engine adds module adjustments and sends the result as view.rates.
export function bankRates(s, p) {
  const types = handTypes(s);
  const rates = Object.fromEntries(types.map((r) => [r, 4]));
  const set = (r, k) => { if (rates[r] !== undefined) rates[r] = Math.min(rates[r], k); };
  for (const v in s.buildings) {
    if (s.buildings[v].p !== p) continue;
    const hb = s.board.vertices[v].harbor;
    if (hb == null) continue;
    const t = s.board.harbors[hb].type;
    if (t === 'any') types.forEach((r) => set(r, 3)); else set(t, 2);
  }
  return rates;
}
