// A learned judge of positions, beside the linear win model: every seat's features (kernel.js netRows) go through the same small
// network, which also sees the sum of the others' first layer, and a softmax over the seats gives each one's chance to win.
// Trained on SamBot's own games (judge-weights.js). shared/sambot/next.js `net` says how much of the win chance comes from it, at real
// decisions of the base game only. Server only: the page does not fetch it. SamBot's C++ engine does the same sums in the same order.

import { NET } from './judge-weights.js';

export const NET_FEATURES = NET.features;
const NFE = NET.features, H1 = NET.h1, H2 = NET.h2, MAXN = 8;
const w1 = new Float64Array(NFE), W = new Float64Array(NFE * H1), b1 = Float64Array.from(NET.b1), U = Float64Array.from(NET.U), b2 = Float64Array.from(NET.b2), u = Float64Array.from(NET.u);
for (let f = 0; f < NFE; f++) { // mean and scale go into the weights, so a feature that is 0 costs nothing
  w1[f] = NET.straight[f] * NET.scale[f];
  for (let k = 0; k < H1; k++) { const z = NET.W[f * H1 + k] * NET.scale[f]; W[f * H1 + k] = z; b1[k] -= NET.mean[f] * z; }
}
/** The features of seat q go to ROWS[q * NET_FEATURES + i] before netForward. */
export const ROWS = new Float64Array(MAXN * NFE);
// The first layer of the last few rows of each seat is kept: a move changes few seats' rows.
const KEEP = 4, seenRow = new Float64Array(MAXN * KEEP * NFE).fill(NaN), seenA = new Float64Array(MAXN * KEEP * H1), seenS = new Float64Array(MAXN * KEEP), turnOf = new Uint8Array(MAXN);
const at = new Int32Array(MAXN), S = new Float64Array(H1), T = new Float64Array(H2), H = new Float64Array(H2), L = new Float64Array(MAXN);

function firstLayer(q) { // where seat q's first layer stands in seenA
  const r0 = q * NFE;
  for (let j = 0; j < KEEP; j++) {
    const s = (q * KEEP + j) * NFE;
    let i = NFE - 1;
    while (i >= 0 && seenRow[s + i] === ROWS[r0 + i]) i--;
    if (i < 0) return q * KEEP + j;
  }
  const j = turnOf[q] = (turnOf[q] + 1) % KEEP, e = q * KEEP + j, a = e * H1, s = e * NFE;
  let t = 0;
  for (let k = 0; k < H1; k++) seenA[a + k] = b1[k];
  for (let f = 0; f < NFE; f++) {
    const x = ROWS[r0 + f];
    seenRow[s + f] = x;
    if (x === 0) continue;
    t += x * w1[f];
    for (let k = 0, g = f * H1; k < H1; k++) seenA[a + k] += x * W[g + k];
  }
  for (let k = 0; k < H1; k++) if (!(seenA[a + k] > 0)) seenA[a + k] = 0;
  seenS[e] = t;
  return e;
}

/** Each of n seats' chance to win into out, from ROWS. */
export function netForward(n, out) {
  S.fill(0);
  for (let q = 0; q < n; q++) { const a = (at[q] = firstLayer(q)) * H1; for (let i = 0; i < H1; i++) S[i] += seenA[a + i]; }
  for (let k = 0; k < H2; k++) T[k] = b2[k];
  for (let i = 0; i < H1; i++) if (S[i] !== 0) { const x = S[i] / 3, g = (H1 + i) * H2; for (let k = 0; k < H2; k++) T[k] += x * U[g + k]; } // what every seat gets from the sum
  for (let q = 0; q < n; q++) {
    const a = at[q] * H1;
    for (let k = 0; k < H2; k++) H[k] = T[k];
    for (let i = 0; i < H1; i++) {
      const x = seenA[a + i];
      if (x === 0) continue;
      const y = -x / 3, g = i * H2, h = (H1 + i) * H2;
      for (let k = 0; k < H2; k++) H[k] = H[k] + x * U[g + k] + y * U[h + k];
    }
    let t = 0;
    for (let k = 0; k < H2; k++) if (H[k] > 0) t += H[k] * u[k];
    L[q] = seenS[at[q]] + t;
  }
  let m = L[0];
  for (let q = 1; q < n; q++) if (L[q] > m) m = L[q];
  let z = 0;
  for (let q = 0; q < n; q++) { const e = Math.exp(L[q] - m); out[q] = e; z += e; }
  for (let q = 0; q < n; q++) out[q] /= z;
  return out;
}
