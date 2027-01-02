// The arithmetic of the Good Settler network (net.js): WebAssembly SIMD made here, byte by byte, so that there is nothing to build or to ship,
// and the same in plain JavaScript for where there is none. Both work on one block of memory; addresses are in bytes.
const SIMD = { load: 0, load8x8: 1, load16x4: 3, splat32: 9, store: 11, splat: 19, lane: 31, lt: 0x43, sel: 0x52, abs: 0xe0, neg: 0xe1, sqrt: 0xe3, add: 0xe4, sub: 0xe5, mul: 0xe6, div: 0xe7, min: 0xe8, max: 0xe9, near: 0x6a, toInt: 0xf8, iadd: 0xae, ishl: 0xab, madd: 0x105 };
const I32 = 0x7f, V128 = 0x7b, F32 = 0x7d;
const u = (n) => { const o = []; do { let b = n & 127; n >>>= 7; if (n) b |= 128; o.push(b); } while (n); return o; };
const si = (n) => { const o = []; for (;;) { const b = n & 127; n >>= 7; if ((n === 0 && !(b & 64)) || (n === -1 && b & 64)) { o.push(b); return o; } o.push(b | 128); } };
const fl = (x) => [...new Uint8Array(new Float32Array([x]).buffer)];
const v = (k, ...a) => [...a.flat(), 0xfd, ...u(SIMD[k])], mem = (k, at, off = 0) => [...at, 0xfd, ...u(SIMD[k]), 2, ...u(off)];
const get = (i) => [0x20, ...u(i)], set = (i, e) => [...e, 0x21, ...u(i)], int = (n) => [0x41, ...si(n)], i2 = (op) => (a, b) => [...a, ...b, op], add = i2(0x6a), sub = i2(0x6b), mul = i2(0x6c), lt = i2(0x48);
const num = (x) => [0xfd, 12, ...fl(x), ...fl(x), ...fl(x), ...fl(x)], whole = (n) => { const b = [...new Uint8Array(new Int32Array([n]).buffer)]; return [0xfd, 12, ...b, ...b, ...b, ...b]; };
const load = (at, off) => mem('load', at, off), store = (at, x, off = 0) => [...at, ...x, 0xfd, ...u(SIMD.store), 2, ...u(off)];
const sum4 = (x) => { const l = (i) => [...get(x), 0xfd, ...u(SIMD.lane), i]; return [...l(0), ...l(1), 0x92, ...l(2), 0x92, ...l(3), 0x92]; };
const loop = (i, step, end, body) => [0x03, 0x40, ...body, ...set(i, add(get(i), int(step))), ...lt(get(i), end), 0x0d, 0, 0x0b]; // at least once
const iff = (c, a, b = []) => [...c, 0x04, 0x40, ...a, ...(b.length ? [0x05, ...b] : []), 0x0b];
const MR = 6, NR = 8;

function build(fused) {
  const fma = (a, b, c) => (fused ? v('madd', a, b, c) : v('add', v('mul', a, b), c)); // a b + c
  // e^x of local x, with locals n and r (as ex() in the C++: 1e-7 of the value)
  const exp = (x, n, r) => [...set(n, v('near', v('mul', get(x), num(1.44269504088896341)))), ...set(r, v('add', v('sub', get(x), v('mul', get(n), num(0.693359375))), v('mul', get(n), num(2.12194440e-4)))),
    ...v('mul', [1.3981999507e-3, 8.3334519073e-3, 4.1665795894e-2, 1.6666665459e-1, 0.5, 1, 1].slice(1).reduce((p, c) => fma(p, get(r), num(c)), num(1.3981999507e-3)), [...v('iadd', v('toInt', get(n)), whole(127)), ...int(23), 0xfd, ...u(SIMD.ishl)])];
  // y[rows][8 out] += x[rows][k] times panels of weights [k][8]; x's rows lie xs bytes apart, y's ys. Parameters: rows out k x xs w y ys
  const ROWS = 0, OUT = 1, K = 2, X = 3, XS = 4, W = 5, Y = 6, YS = 7, P = 8, I = 9, Q = 10, PX = 11, PW = 12, PY = 13, END = 14, xr = (i) => 15 + i, ACC = 15 + MR + 1, w0 = ACC + 2 * MR, w1 = w0 + 1, s = w0 + 2;
  const block = (m) => { const a = (i, j) => ACC + 2 * i + j; let c = [...set(Q, int(0)), ...set(PW, add(get(W), mul(mul(get(P), get(K)), int(4))))];
    for (let i = 0; i < m; i++) c.push(...set(xr(i), i ? add(get(xr(i - 1)), get(XS)) : add(get(X), mul(get(I), get(XS)))));
    c.push(...set(PY, add(get(Y), add(mul(get(I), get(YS)), mul(get(P), int(4))))), ...set(END, get(PY)));
    for (let i = 0; i < m; i++) c.push(...set(a(i, 0), load(get(END), 0)), ...set(a(i, 1), load(get(END), 16)), ...set(END, add(get(END), get(YS))));
    const b = (n) => { const o = []; // n steps along k
      for (let k = 0; k < n; k++) { o.push(...set(w0, load(get(PW), 32 * k)), ...set(w1, load(get(PW), 32 * k + 16))); for (let i = 0; i < m; i++) o.push(...set(s, mem('splat32', get(xr(i)), 4 * k)), ...set(a(i, 0), fma(get(s), get(w0), get(a(i, 0)))), ...set(a(i, 1), fma(get(s), get(w1), get(a(i, 1))))); }
      for (let i = 0; i < m; i++) o.push(...set(xr(i), add(get(xr(i)), int(4 * n)))); return [...o, ...set(PW, add(get(PW), int(32 * n)))]; };
    c.push(...loop(Q, 4, sub(get(K), int(3)), b(4)), ...iff(lt(get(Q), get(K)), loop(Q, 1, get(K), b(1)))); // k is 4 or more
    for (let i = 0; i < m; i++) c.push(...store(get(PY), get(a(i, 0)), 0), ...store(get(PY), get(a(i, 1)), 16), ...set(PY, add(get(PY), get(YS))));
    return [...c, ...set(I, add(get(I), int(m)))]; };
  const many = (m) => [0x02, 0x40, 0x03, 0x40, ...lt(get(ROWS), add(get(I), int(m))), 0x0d, 1, ...block(m), 0x0c, 0, 0x0b, 0x0b]; // while m rows are left
  const gemm = [...set(P, int(0)), ...loop(P, NR, get(OUT), [...set(I, int(0)), ...many(MR), ...many(1)])];
  // rows of d numbers at x, y = (x - mean) / deviation * w + b: rows d x w b y
  const sumv = (r) => sum4(r), norm = (() => { const R = 0, D = 1, X = 2, W = 3, B = 4, Y = 5, J = 6, F = 7, m = 8, a = 9, e = 10;
    return [0x03, 0x40, ...set(a, num(0)), ...set(J, int(0)), ...loop(J, 16, get(D), set(a, v('add', get(a), load(add(get(X), get(J)))))), ...sumv(a), ...[0x43, ...fl(4)], 0x94, ...get(D), 0xb2, 0x95, 0x21, F, ...set(m, [...get(F), 0xfd, SIMD.splat]),
      ...set(a, num(0)), ...set(J, int(0)), ...loop(J, 16, get(D), [...set(e, v('sub', load(add(get(X), get(J))), get(m))), ...set(a, v('add', get(a), v('mul', get(e), get(e))))]), 0x43, ...fl(1), ...sumv(a), 0x43, ...fl(4), 0x94, ...get(D), 0xb2, 0x95, 0x43, ...fl(1e-5), 0x92, 0x91, 0x95, 0x21, F, ...set(a, [...get(F), 0xfd, SIMD.splat]),
      ...set(J, int(0)), ...loop(J, 16, get(D), store(add(get(Y), get(J)), v('add', v('mul', v('mul', v('sub', load(add(get(X), get(J))), get(m)), get(a)), load(add(get(W), get(J)))), load(add(get(B), get(J)))))),
      ...set(X, add(get(X), get(D))), ...set(Y, add(get(Y), get(D))), ...set(R, sub(get(R), int(1))), ...get(R), 0x0d, 0, 0x0b]; })();
  // x times the normal distribution below x, n numbers at x in place (Abramowitz and Stegun 7.1.26): bytes x
  const gelu = (() => { const N = 0, X = 1, J = 2, x = 3, a = 4, t = 5, n = 6, r = 7, q = 8; const poly = [-1.453152027, 1.421413741, -0.284496736, 0.254829592].reduce((p, c) => v('add', v('mul', p, get(t)), num(c)), num(1.061405429));
    return [...set(J, int(0)), ...loop(J, 16, get(N), [...set(x, load(add(get(X), get(J)))), ...set(a, v('mul', v('abs', get(x)), num(0.70710678118654752))), ...set(t, v('div', num(1), v('add', num(1), v('mul', num(0.3275911), get(a))))), ...set(a, v('max', v('neg', v('mul', get(a), get(a))), num(-80))), ...set(q, v('mul', v('mul', v('mul', poly, get(t)), exp(a, n, r)), num(0.5))),
      ...store(add(get(X), get(J)), v('mul', get(x), v('sel', get(q), v('sub', num(1), get(q)), v('lt', get(x), num(0)))))])]; })();
  // each row of d numbers (bytes, a multiple of 16) at x plus the row at b, then its softmax, in place: rows d x b
  const soft = (() => { const R = 0, D = 1, X = 2, B = 3, J = 4, F = 5, m = 6, x = 7, n = 8, r = 9, a = 10; const top = [1, 2, 3].reduce((p, i) => [...p, ...get(m), 0xfd, SIMD.lane, i, 0x97], [...get(m), 0xfd, SIMD.lane, 0]);
    return [0x03, 0x40, ...set(m, num(-1e30)), ...set(J, int(0)), ...loop(J, 16, get(D), [...set(x, v('add', load(add(get(X), get(J))), load(add(get(B), get(J))))), ...store(add(get(X), get(J)), get(x)), ...set(m, v('max', get(m), get(x)))]), ...set(m, [...top, 0xfd, SIMD.splat]), ...set(a, num(0)),
      ...set(J, int(0)), ...loop(J, 16, get(D), [...set(x, v('max', v('sub', load(add(get(X), get(J))), get(m)), num(-80))), ...set(x, exp(x, n, r)), ...store(add(get(X), get(J)), get(x)), ...set(a, v('add', get(a), get(x)))]), ...set(a, [0x43, ...fl(1), ...sum4(a), 0x95, 0xfd, SIMD.splat]),
      ...set(J, int(0)), ...loop(J, 16, get(D), store(add(get(X), get(J)), v('mul', load(add(get(X), get(J))), get(a)))), ...set(X, add(get(X), get(D))), ...set(B, add(get(B), get(D))), ...set(R, sub(get(R), int(1))), ...get(R), 0x0d, 0, 0x0b]; })();
  const sec = (id, b) => [id, ...u(b.length), ...b], vec = (l) => [...u(l.length), ...l.flat()], name = (s) => [...u(s.length), ...[...s].map((c) => c.charCodeAt(0))];
  const fn = (groups, code) => { const b = [...vec(groups.map(([n, t]) => [...u(n), t])), ...code, 0x0b]; return [...u(b.length), ...b]; }, type = (n) => [0x60, n, ...Array(n).fill(I32), 0], par = [8, 6, 2, 4];
  const code = [fn([[7 + MR + 1, I32], [2 * MR + 3, V128]], gemm), fn([[1, I32], [1, F32], [3, V128]], norm), fn([[1, I32], [6, V128]], gelu), fn([[1, I32], [1, F32], [5, V128]], soft)];
  return new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, ...sec(1, vec(par.map(type))), ...sec(2, vec([[...name('m'), ...name('m'), 2, 0, 1]])), ...sec(3, vec(par.map((_, i) => [i]))), ...sec(7, vec(['gemm', 'norm', 'gelu', 'soft'].map((k, i) => [...name(k), 0, i]))), ...sec(10, vec(code))]);
}

/** The same in plain JavaScript, on the numbers f. */
function plain(f) {
  const ex = (x) => Math.exp(x < -80 ? -80 : x);
  return {
    gemm(rows, out, k, x, xs, w, y, ys) { x >>= 2; xs >>= 2; w >>= 2; y >>= 2; ys >>= 2;
      for (let p = 0; p < out; p += 4) { const w0 = w + (p & ~7) * k + (p & 4);
        let i = 0; for (; i + 2 <= rows; i += 2) { let a = x + i * xs, b = a + xs, z = w0, o = y + i * ys + p, c0 = f[o], c1 = f[o + 1], c2 = f[o + 2], c3 = f[o + 3], d0 = f[o + ys], d1 = f[o + ys + 1], d2 = f[o + ys + 2], d3 = f[o + ys + 3];
          for (const e = a + k; a < e; a++, b++, z += 8) { const g = f[a], h = f[b], z0 = f[z], z1 = f[z + 1], z2 = f[z + 2], z3 = f[z + 3]; c0 += g * z0; c1 += g * z1; c2 += g * z2; c3 += g * z3; d0 += h * z0; d1 += h * z1; d2 += h * z2; d3 += h * z3; }
          f[o] = c0; f[o + 1] = c1; f[o + 2] = c2; f[o + 3] = c3; o += ys; f[o] = d0; f[o + 1] = d1; f[o + 2] = d2; f[o + 3] = d3; }
        if (i < rows) { let a = x + i * xs, z = w0; const o = y + i * ys + p; let c0 = f[o], c1 = f[o + 1], c2 = f[o + 2], c3 = f[o + 3]; for (const e = a + k; a < e; a++, z += 8) { const g = f[a]; c0 += g * f[z]; c1 += g * f[z + 1]; c2 += g * f[z + 2]; c3 += g * f[z + 3]; } f[o] = c0; f[o + 1] = c1; f[o + 2] = c2; f[o + 3] = c3; } } },
    norm(rows, d, x, w, b, y) { d >>= 2; x >>= 2; w >>= 2; b >>= 2; y >>= 2; for (let i = 0; i < rows; i++, x += d, y += d) { let m = 0, v = 0; for (let j = 0; j < d; j++) m += f[x + j]; m /= d; for (let j = 0; j < d; j++) { const e = f[x + j] - m; v += e * e; } const r = 1 / Math.sqrt(v / d + 1e-5); for (let j = 0; j < d; j++) f[y + j] = (f[x + j] - m) * r * f[w + j] + f[b + j]; } },
    gelu(n, x) { n >>= 2; x >>= 2; for (const e = x + n; x < e; x++) { const z = f[x], a = Math.abs(z) * Math.SQRT1_2, t = 1 / (1 + 0.3275911 * a), q = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * ex(-a * a) * 0.5; f[x] = z * (z < 0 ? q : 1 - q); } },
    soft(rows, d, x, b) { d >>= 2; x >>= 2; b >>= 2; for (let i = 0; i < rows; i++, x += d, b += d) { let m = -1e30, s = 0; for (let j = 0; j < d; j++) { const z = (f[x + j] += f[b + j]); if (z > m) m = z; } for (let j = 0; j < d; j++) s += f[x + j] = ex(f[x + j] - m); s = 1 / s; for (let j = 0; j < d; j++) f[x + j] *= s; } },
  };
}

/** The four functions on `pages` of 64 KB: { f: the numbers, how, gemm, norm, gelu, soft }. how: 'fused' (multiply and add in one step), 'simd' or 'plain'; the best there is when not given. */
export function kernels(pages, how) {
  const W = globalThis.WebAssembly;
  for (const k of how ? [how] : ['fused', 'simd']) if (W && k !== 'plain') { const b = build(k === 'fused'); if (!W.validate(b)) { if (how) throw new Error(`no ${how} here`); continue; } const m = new W.Memory({ initial: pages, maximum: pages }), e = new W.Instance(new W.Module(b), { m: { m } }).exports; return { f: new Float32Array(m.buffer), how: k, gemm: e.gemm, norm: e.norm, gelu: e.gelu, soft: e.soft }; }
  const f = new Float32Array(pages * 16384); return { f, how: 'plain', ...plain(f) };
}
