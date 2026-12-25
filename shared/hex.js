// Hex geometry + board graph. Pointy-top hexes, axial coords (q, r), hex size = 1.
// Corner order: 0=N 1=NE 2=SE 3=S 4=SW 5=NW. Side i joins corner i and corner i+1.
// Side i faces neighbour DIRS[i].
export const DIRS = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
export const CORNER_OFF = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]]; // lattice units
const SQ3_2 = Math.sqrt(3) / 2;

export const hexKey = (q, r) => q + ',' + r;
export const hexDist = (a, b) => (Math.abs(a.q - b.q) + Math.abs(a.r - b.r) + Math.abs(a.q + a.r - b.q - b.r)) / 2;
export const neighbors = (q, r) => DIRS.map(([dq, dr]) => [q + dq, r + dr]);
export function hexCenter(q, r) { return { x: +(SQ3_2 * (2 * q + r)).toFixed(4), y: +(1.5 * r).toFixed(4) }; }
// All hexes within radius R of (0,0).
export function hexesInRadius(R) {
  const out = [];
  for (let q = -R; q <= R; q++) for (let r = Math.max(-R, -q - R); r <= Math.min(R, -q + R); r++) out.push([q, r]);
  return out;
}

/**
 * Build the static board graph.
 * tiles:   [{ q, r, terrain, number?, ...extra }]   (sea tiles included)
 * harbors: [{ q, r, side, type }]  type = 'any' | resource; (q,r) is the LAND hex, side faces the sea.
 * Returns { hexes, vertices, edges, harbors } with integer ids = array index.
 *   hex:    { id, q, r, x, y, terrain, number, corners:[6 vid], sides:[6 eid], ...extra }
 *   vertex: { id, x, y, hexes:[hid], adj:[vid], edges:[eid], harbor: harborId|null }
 *   edge:   { id, v:[vid,vid], hexes:[hid], x, y, angle }   (x,y = midpoint, angle in degrees)
 *   harbor: { id, type, ratio, edge, vertices:[vid,vid], x, y }  (x,y = marker spot out at sea)
 */
export function buildBoard(tiles, harborSpecs = []) {
  const hexes = [], vertices = [], edges = [];
  const vIndex = new Map(), eIndex = new Map(), hIndex = new Map();
  const vid = (X, Y) => {
    const k = X + ',' + Y;
    if (!vIndex.has(k)) {
      vIndex.set(k, vertices.length);
      vertices.push({ id: vertices.length, x: +(X * SQ3_2).toFixed(4), y: +(Y / 2).toFixed(4), hexes: [], adj: [], edges: [], harbor: null });
    }
    return vIndex.get(k);
  };
  const eid = (a, b) => {
    const k = a < b ? a + '|' + b : b + '|' + a;
    if (!eIndex.has(k)) {
      const A = vertices[a], B = vertices[b];
      eIndex.set(k, edges.length);
      edges.push({ id: edges.length, v: [Math.min(a, b), Math.max(a, b)], hexes: [],
        x: +((A.x + B.x) / 2).toFixed(4), y: +((A.y + B.y) / 2).toFixed(4),
        angle: Math.round(Math.atan2(B.y - A.y, B.x - A.x) * 180 / Math.PI) });
      A.adj.push(b); B.adj.push(a);
      A.edges.push(edges.length - 1); B.edges.push(edges.length - 1);
    }
    return eIndex.get(k);
  };
  for (const t of tiles) {
    const { x, y } = hexCenter(t.q, t.r);
    const h = { ...t, id: hexes.length, x, y, number: t.number || null, corners: [], sides: [] };
    hIndex.set(hexKey(t.q, t.r), h.id);
    const X = 2 * t.q + t.r, Y = 3 * t.r;
    h.corners = CORNER_OFF.map(([dx, dy]) => vid(X + dx, Y + dy));
    h.sides = h.corners.map((c, i) => eid(c, h.corners[(i + 1) % 6]));
    for (const c of h.corners) vertices[c].hexes.push(h.id);
    for (const s of h.sides) edges[s].hexes.push(h.id);
    hexes.push(h);
  }
  const harbors = [];
  for (const hs of harborSpecs) {
    const hid = hIndex.get(hexKey(hs.q, hs.r));
    if (hid === undefined) continue;
    const h = hexes[hid];
    const e = edges[h.sides[hs.side]];
    const [dq, dr] = DIRS[hs.side];
    const out = hexCenter(hs.q + dq, hs.r + dr);
    const id = harbors.length;
    harbors.push({ id, type: hs.type, ratio: hs.type === 'any' ? 3 : 2, edge: e.id, vertices: [...e.v],
      x: +((e.x + out.x) / 2).toFixed(4), y: +((e.y + out.y) / 2).toFixed(4) });
    for (const v of e.v) vertices[v].harbor = id;
  }
  return { hexes, vertices, edges, harbors };
}
