// The Good Settler network (Apache-2.0, Copyright 2026 Good Start Labs: LICENSE, NOTICE) in JavaScript: a board transformer with a GRU memory, 4.56 million
// numbers. Changed from the original: written in JavaScript for SamBot; weights also read as 16-bit or 8-bit numbers.
// No file access here, so that it runs in a server's thread and on a page alike.
import { kernels } from './kernel.js';
import { HEX, EDGE, PORT } from './places.js';
export const OBS = 1084, ACT = 286, HID = 256;
const D = 192, H = 6, DH = D / H, L = 78, LP = 80, FF = 768, NL = 4, Z = 768, C2 = Z + HID, NGL = 63 + 78, clip = (x, a, b) => (x < a ? a : x > b ? b : x);
const round = (x) => { const r = Math.round(x); return r - x === 0.5 && r % 2 ? r - 1 : r; }; // a half to the even one, as everybody else does it
const SIDES = Array.from({ length: 54 }, () => []); EDGE.forEach((e, i) => e.forEach((v) => SIDES[v].push(i))); for (const l of SIDES) while (l.length < 3) l.push(-1);

/** The tensors of a safetensors file as Float32Arrays, one at a time: get(name, size). F32, F16, or I8 with one factor a row (name.scale). */
function reader(file) {
  const b = file instanceof Uint8Array ? file : new Uint8Array(file), dv = new DataView(b.buffer, b.byteOffset, b.byteLength), n = Number(dv.getBigUint64(0, true));
  if (n > 1 << 24 || n + 8 > b.length) throw new Error('not a safetensors file');
  const head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + n)));
  return function get(k, size) {
    const t = head[k]; if (!t) throw new Error(`weights without ${k}`);
    const [from, to] = t.data_offsets, at = 8 + n + from, o = new Float32Array(size), w = { F32: 4, F16: 2, I8: 1 }[t.dtype]; if (!w || to - from !== size * w || at + size * w > b.length) throw new Error(`weights: the type or size of ${k}`);
    if (w === 4) for (let i = 0; i < size; i++) o[i] = dv.getFloat32(at + 4 * i, true);
    else if (w === 2) for (let i = 0; i < size; i++) { const x = dv.getUint16(at + 2 * i, true), e = (x >> 10) & 31, m = x & 1023; o[i] = (x & 32768 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24); }
    else { const rows = t.shape[0], s = get(`${k}.scale`, rows), c = size / rows; for (let r = 0, i = 0; r < rows; r++) for (let j = 0; j < c; j++, i++) o[i] = dv.getInt8(at + i) * s[r]; }
    return o;
  };
}

/** The 63 structural features, from the 1,084 numbers (goodsettler/features.py); ports: the corners of the nine harbors (-1: none). */
const PHI = [0, 0.2, 0.4, 0.917, 1.591, 2.243, 2.783, 3.197, 3.513], CB = [15, 20, 20, 20, 15], CC = [90, 120, 120, 120, 90], S7 = [0, 1 - (5 / 6) ** 3, 1 - (5 / 6) ** 2, 1 / 6];
const np = new Float64Array(270), hp = new Float64Array(95), pip = new Float64Array(19), unit = new Float64Array(54), occ = new Uint8Array(54), adj = new Uint8Array(54), road = new Uint8Array(54), can = new Uint8Array(54), hand = new Float64Array(5), post = new Float64Array(5), up = (x) => (x > 0 ? x : 0);
export function features(o, f, at = 0, ports = PORT) {
  const pend = o[1057] + o[1058] + o[1059] + o[1060] > 0.5 ? 1 : 0, sign = o[1057] > 0.5 ? -1 : 1, n = round(o[1] * 25), k = clip(round(o[2] * 10 + o[3] * 10), 0, 8); let pay = 1;
  for (let r = 0; r < 5; r++) { const give = round(o[1062 + r] * 19), want = round(o[1067 + r] * 19), out = sign * want; hand[r] = round(o[64 + r] * 19); post[r] = up(hand[r] + sign * give - out); if (hand[r] - up(out) < 0) pay = 0; f[at + 11 + r] = give / 3; f[at + 16 + r] = want / 3; }
  const city = (h) => (up(2 - h[3]) + up(3 - h[4])) / 5, sett = (h) => (up(1 - h[3]) + up(1 - h[2]) + up(1 - h[0]) + up(1 - h[1])) / 4, dc = city(hand), ds = sett(hand), pc = city(post), ps = sett(post), sy = (2 - dc - ds) / 2, py = (2 - pc - ps) / 2;
  f[at] = sy; f[at + 1] = dc; f[at + 2] = ds; f[at + 3] = pend; f[at + 4] = py * pend; f[at + 5] = pc * pend; f[at + 6] = ps * pend; f[at + 7] = (py - sy) * pend; f[at + 8] = pay * pend; f[at + 9] = PHI[k] / 3; f[at + 10] = up(n - 7) / 10;
  np.fill(0); adj.fill(0); road.fill(0); const tot = [0, 0, 0, 0, 0], rem = [0, 0, 0, 0, 0], cur = [0, 0, 0, 0, 0], cei = [0, 0, 0, 0, 0];
  for (let h = 0; h < 19; h++) { const x = round(o[914 + h] * 12); pip[h] = x === 7 ? 0 : clip(6 - Math.abs(7 - x), 0, 5); for (let r = 0; r < 5; r++) { const y = hp[5 * h + r] = o[800 + 6 * h + r] * pip[h]; tot[r] += y; if (y) for (const v of HEX[h]) np[5 * v + r] += y; } }
  for (let v = 0; v < 54; v++) { let t = 0; for (let i = 0; i < 8; i++) t += o[80 + 8 * v + i]; occ[v] = t > 0.5 ? 1 : 0; unit[v] = o[80 + 8 * v] + 2 * o[81 + 8 * v]; }
  const setup = o[1006] + o[1007] > 0.5; for (let e = 0; e < 72; e++) { const a = EDGE[e][0], b = EDGE[e][1]; adj[a] |= occ[b]; adj[b] |= occ[a]; if (o[512 + 4 * e] > 0.5) road[a] = road[b] = 1; }
  for (let v = 0; v < 54; v++) { const legal = !occ[v] && !adj[v]; can[v] = legal && (setup || road[v]) ? 1 : 0; for (let r = 0; r < 5; r++) { const x = np[5 * v + r]; if (legal && x > rem[r]) rem[r] = x; if (can[v] && x > cei[r]) cei[r] = x; cur[r] += x * unit[v]; } }
  let most = 0, sum = 0; for (let h = 0; h < 19; h++) { let t = 0; for (const v of HEX[h]) t += unit[v]; t *= pip[h]; if (t > most) most = t; sum += t; }
  const own = [0, 0, 0, 0, 0, 0], near = [0, 0, 0, 0, 0, 0]; for (let p = 0; p < 9; p++) for (const v of ports[p]) if (v >= 0) for (let t = 0; t < 6; t++) if (o[933 + 6 * p + t] > 0.5) { if (unit[v] > 0.5) own[t] = 1; if (can[v]) near[t] = 1; }
  for (let r = 0; r < 5; r++) { const i = at + r; f[i + 21] = tot[r] / CB[r]; f[i + 26] = rem[r] / 15; f[i + 31] = cur[r] / CC[r]; f[i + 36] = cei[r] / 15; f[i + 41] = near[r] || o[8 + r] > 0.5 ? cei[r] / 15 : 0; f[i + 52] = own[r]; f[i + 57] = own[r] ? 1 : own[5] ? 0.5 : 0; }
  let rolled = 0, c7 = 0, over = 0; for (let i = 1019; i < 1031; i++) if (o[i] > 0.5) rolled = 1; for (let q = 0; q < 4; q++) { c7 += o[15 + 16 * q] * S7[rolled ? (q + 1) % 4 : q]; if (q && round(o[1 + 16 * q] * 25) > 7) over++; }
  f[at + 46] = clip((n - 4) / 6, 0, 1); f[at + 47] = c7 * (n > 7 ? 1 : n === 7 ? 0.5 : 0); f[at + 48] = n > 7 ? Math.floor(n / 2) / 10 : 0; f[at + 49] = most / Math.max(1, sum); f[at + 50] = over / 3; f[at + 51] = own[5]; f[at + 62] = own[5] && near[5] && !(near[0] || near[1] || near[2] || near[3] || near[4]) ? 1 : 0;
}

export class Net {
  /** file: the bytes of a model.safetensors of this shape; how: see kernels(). */
  constructor(file, how) {
    const get = reader(file); let top = 0; const room = (n) => { const a = top; top += (n + 3) & ~3; return a; }, later = [], up8 = (n) => (n + 7) & ~7; // places in numbers, each on 16 bytes
    const lin = (k, inn, out, w = `${k}.weight`, b = `${k}.bias`) => { const l = { in: inn, out, o8: up8(out), w: room(inn * up8(out)), b: room(up8(out)) }; later.push((f) => { const x = get(w, inn * out), y = get(b, out); f.set(y, l.b); for (let o = 0, i = 0; o < out; o++) for (let j = 0, at = l.w + (o & ~7) * inn + (o & 7); j < inn; j++, i++, at += 8) f[at] = x[i]; }); return l; };
    const norm = (k, n) => { const l = { w: room(n), b: room(n) }; later.push((f) => { f.set(get(`${k}.weight`, n), l.w); f.set(get(`${k}.bias`, n), l.b); }); return l; };
    this.node = lin('in_node', 26, D); this.hex = lin('in_hex', 8, D); this.seat = lin('in_seat', 32, D); this.glob = lin('in_global', NGL, D);
    this.layer = Array.from({ length: NL }, (_, i) => { const p = `layers.${i}.`; return { ln1: norm(`${p}ln1`, D), ln2: norm(`${p}ln2`, D), qkv: lin(`${p}qkv`, D, 3 * D), proj: lin(`${p}proj`, D, D), ff1: lin(`${p}ff1`, D, FF), ff2: lin(`${p}ff2`, FF, D) }; });
    this.out = norm('out_norm', D); this.readout = lin('readout', 4 * D, Z); this.read = norm('read_norm', Z); this.gi = lin('gru', Z, 3 * HID, 'gru.weight_ih', 'gru.bias_ih'); this.gh = lin('gru', HID, 3 * HID, 'gru.weight_hh', 'gru.bias_hh');
    this.policy = lin('policy_head', C2, ACT); this.q = ['q_settle', 'q_city', 'q_road', 'q_robber'].map((k) => lin(k, C2, D)); this.v0 = lin('value_head.0', C2, 256); this.v2 = lin('value_head.2', 256, 1);
    this.pos = room(L * D); this.bias = room(H * L * LP); // attention: what it adds for the kinds of two places and whether they touch
    this.at = { in: room(54 * 28 + 19 * 8 + 4 * 32 + 144), t: room(L * D), u: room(L * D), o: room(L * D), qkv: room(L * 3 * D), ff: room(L * FF), k: room(LP * DH), v: room(L * DH), sc: room(L * LP), pool: room(4 * D), z: room(Z), c: room(C2), gi: room(3 * HID), gh: room(3 * HID), h: room(HID), pol: room(up8(ACT)), q: room(4 * D), val: room(256), val2: room(8) };
    const K = kernels(Math.ceil((top + 16) / 16384), how), f = this.f = K.f; this.how = K.how; this.K = K; this.bytes = f.byteLength; for (const g of later) g(f);
    f.set(get('pos', L * D), this.pos); this.scale = Array.from(get('logit_scale', 4), (x) => clip(x, 0, 15));
    const rb = get('rel_bias', 50 * H), near = new Uint8Array(L * L), both = (a, b) => { near[a * L + b] = near[b * L + a] = 1; }, kind = (t) => (t < 54 ? 0 : t < 73 ? 2 : t < 77 ? 3 : 4); EDGE.forEach(([a, b]) => both(a, b));
    HEX.forEach((h, a) => { h.forEach((x) => both(54 + a, x)); HEX.forEach((g, b) => { if (a !== b && h.some((x) => g.includes(x))) both(54 + a, 54 + b); }); });
    for (let k = 0; k < H; k++) for (let a = 0; a < L; a++) for (let b = 0; b < LP; b++) f[this.bias + (k * L + a) * LP + b] = b < L ? rb[((kind(a) * 5 + kind(b)) * 2 + near[a * L + b]) * H + k] : -1e9; // the two places that only fill up a row get nothing
  }
  lin(l, rows, x, xs, y, ys, more = false) { const { f } = this; // y = x W + b, places and distances in numbers
    for (let i = 0; i < rows; i++) { const a = y + i * ys; if (more) for (let j = 0; j < l.out; j++) f[a + j] += f[l.b + j]; else f.copyWithin(a, l.b, l.b + l.o8); }
    this.K.gemm(rows, l.o8, l.in, 4 * x, 4 * xs, 4 * l.w, 4 * y, 4 * ys); }
  norm(g, rows, d, x, y) { this.K.norm(rows, 4 * d, 4 * x, 4 * g.w, 4 * g.b, 4 * y); }

  /** One question: obs (1,084 numbers), hid (256, the memory: in and out), logits (286, out). Returns the value with opts.value. */
  forward(obs, hid, logits, { ports = PORT, value = false } = {}) {
    const { f, K, at } = this, { t, u, o, qkv } = at; let x = at.in; f.fill(0, x, x + 54 * 28 + 19 * 8 + 4 * 32 + 144);
    for (let v = 0; v < 54; v++) { const y = x + 26 * v; for (let i = 0; i < 8; i++) f[y + i] = obs[80 + 8 * v + i]; for (let i = 0; i < 3; i++) { const e = SIDES[v][i]; if (e >= 0) for (let j = 0; j < 4; j++) f[y + 14 + 4 * i + j] = obs[512 + 4 * e + j]; } }
    for (let p = 0; p < 9; p++) for (const v of ports[p]) if (v >= 0) for (let i = 0; i < 6; i++) f[x + 26 * v + 8 + i] += obs[933 + 6 * p + i];
    this.lin(this.node, 54, x, 26, t, D); x += 54 * 28;
    for (let h = 0; h < 19; h++) { for (let i = 0; i < 6; i++) f[x + 8 * h + i] = obs[800 + 6 * h + i]; f[x + 8 * h + 6] = obs[914 + h]; f[x + 8 * h + 7] = obs[987 + h]; } this.lin(this.hex, 19, x, 8, t + 54 * D, D); x += 19 * 8;
    for (let q = 0; q < 4; q++) for (let i = 0; i < 16; i++) f[x + 32 * q + i] = obs[16 * q + i]; for (let i = 0; i < 16; i++) f[x + 16 + i] = obs[64 + i]; this.lin(this.seat, 4, x, 32, t + 73 * D, D); x += 4 * 32;
    for (let i = 0; i < 78; i++) f[x + i] = obs[1006 + i]; features(obs, f, x + 78, ports); this.lin(this.glob, 1, x, NGL, t + 77 * D, D); for (let i = 0; i < L * D; i++) f[t + i] += f[this.pos + i];
    const s1 = 1 / Math.sqrt(DH);
    for (const l of this.layer) {
      this.norm(l.ln1, L, D, t, u); this.lin(l.qkv, L, u, D, qkv, 3 * D); f.fill(0, o, o + L * D);
      for (let h = 0; h < H; h++) { const a = qkv + h * DH; // q, k and v of a head lie D apart in a row; k and v are laid out as weights
        for (let i = 0; i < L; i++) { const from = a + i * 3 * D + D, kk = at.k + (i & ~7) * DH + (i & 7), vv = at.v + 8 * i; for (let j = 0; j < DH; j++) f[kk + 8 * j] = f[from + j] * s1; for (let p = 0; p < DH; p += 8) { const y = vv + p * L; for (let j = 0; j < 8; j++) f[y + j] = f[from + D + p + j]; } }
        f.fill(0, at.sc, at.sc + L * LP); K.gemm(L, LP, DH, 4 * a, 12 * D, 4 * at.k, 4 * at.sc, 4 * LP); K.soft(L, 4 * LP, 4 * at.sc, 4 * (this.bias + h * L * LP)); K.gemm(L, DH, L, 4 * at.sc, 4 * LP, 4 * at.v, 4 * (o + h * DH), 4 * D); }
      this.lin(l.proj, L, o, D, t, D, true); this.norm(l.ln2, L, D, t, u); this.lin(l.ff1, L, u, D, at.ff, FF); K.gelu(4 * L * FF, 4 * at.ff); this.lin(l.ff2, L, at.ff, FF, t, D, true);
    }
    this.norm(this.out, L, D, t, u); const p = at.pool; for (let j = 0; j < D; j++) { f[p + j] = f[u + 77 * D + j]; f[p + D + j] = f[u + 73 * D + j]; let a = 0, b = 0; for (let v = 0; v < 54; v++) a += f[u + v * D + j]; for (let h = 54; h < 73; h++) b += f[u + h * D + j]; f[p + 2 * D + j] = a / 54; f[p + 3 * D + j] = b / 19; }
    this.lin(this.readout, 1, p, 4 * D, at.z, Z); for (let j = 0; j < Z; j++) if (f[at.z + j] < 0) f[at.z + j] = 0; this.norm(this.read, 1, Z, at.z, at.c);
    f.set(hid, at.h); this.lin(this.gi, 1, at.c, Z, at.gi, 3 * HID); this.lin(this.gh, 1, at.h, HID, at.gh, 3 * HID); const i0 = at.gi, h0 = at.gh;
    for (let j = 0; j < HID; j++) { const r = 1 / (1 + Math.exp(-f[i0 + j] - f[h0 + j])), q = 1 / (1 + Math.exp(-f[i0 + HID + j] - f[h0 + HID + j])), n = Math.tanh(f[i0 + 2 * HID + j] + r * f[h0 + 2 * HID + j]); hid[j] = f[at.c + Z + j] = n + q * (f[at.h + j] - n); }
    this.lin(this.policy, 1, at.c, C2, at.pol, 288); for (let j = 0; j < ACT; j++) logits[j] = f[at.pol + j];
    for (let k = 0; k < 4; k++) { const q = at.q + k * D; this.lin(this.q[k], 1, at.c, C2, q, D); let s = 0; for (let j = 0; j < D; j++) s += f[q + j] * f[q + j]; const c = this.scale[k] / Math.max(1e-12, Math.sqrt(s)), n = k < 2 ? 54 : k === 2 ? 72 : 19, to = [0, 54, 108, 187][k]; // the likeness of a place and what is looked for
      for (let v = 0; v < n; v++) { const a = u + (k === 2 ? EDGE[v][0] : k === 3 ? 54 + v : v) * D, b = u + (k === 2 ? EDGE[v][1] * D : 0); let d = 0, m = 0; if (k === 2) for (let j = 0; j < D; j++) { const e = f[a + j] + f[b + j]; d += e * f[q + j]; m += e * e; } else for (let j = 0; j < D; j++) { const e = f[a + j]; d += e * f[q + j]; m += e * e; } logits[to + v] += d * c / Math.max(1e-12, Math.sqrt(m)); } }
    if (!value) return 0;
    this.lin(this.v0, 1, at.c, C2, at.val, 256); for (let j = 0; j < 256; j++) if (f[at.val + j] < 0) f[at.val + j] = 0; this.lin(this.v2, 1, at.val, 256, at.val2, 8); return Math.tanh(f[at.val2]);
  }
}
