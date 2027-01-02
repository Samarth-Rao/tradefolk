// A model.safetensors of 32-bit numbers as a smaller one: node pack.mjs IN OUT f16|i8. f16: every number in 16 bits. i8: the matrices in 8 bits with one
// factor for each row (name.scale), the rest as it was. net.js reads all three; the C++ (gsnet.cpp) the first two.
import fs from 'node:fs';
export function pack(b, kind) {
  const n = Number(b.readBigUInt64LE(0)), head = JSON.parse(b.subarray(8, 8 + n)), out = {}, parts = []; let at = 0; const put = (k, dtype, shape, buf) => { out[k] = { dtype, shape, data_offsets: [at, at + buf.length] }; at += buf.length; parts.push(buf); };
  const half = (x) => { const s = x < 0 || Object.is(x, -0) ? 32768 : 0, a = Math.abs(x); if (a < 2 ** -14) return s + even(a * 2 ** 24); let e = Math.floor(Math.log2(a)); if (2 ** e > a) e--; else if (2 ** (e + 1) <= a) e++; const m = even((a / 2 ** e - 1) * 1024); if (e > 15 || (e === 15 && m > 1023)) throw new Error('too large for 16 bits'); return s + ((e + 15) << 10) + m; }, even = (x) => { const r = Math.round(x); return r - x === 0.5 && r % 2 ? r - 1 : r; };
  const wide = []; for (const k of Object.keys(head).filter((x) => x !== '__metadata__')) { const t = head[k], p = 8 + n + t.data_offsets[0], size = (t.data_offsets[1] - t.data_offsets[0]) / 4; if (t.dtype !== 'F32') throw new Error(`${k} is ${t.dtype}`); const x = Float32Array.from({ length: size }, (_, i) => b.readFloatLE(p + 4 * i));
    if (kind === 'f16') { const o = Buffer.alloc(2 * size); x.forEach((v, i) => o.writeUInt16LE(half(v), 2 * i)); put(k, 'F16', t.shape, o); }
    else if (t.shape.length === 2 && /weight/.test(k)) { const [r, c] = t.shape, s = Buffer.alloc(4 * r), o = Buffer.alloc(size); for (let i = 0; i < r; i++) { let m = 0; for (let j = 0; j < c; j++) m = Math.max(m, Math.abs(x[i * c + j])); const f = Math.fround(m / 127 || 1); s.writeFloatLE(f, 4 * i); for (let j = 0; j < c; j++) o.writeInt8(Math.max(-127, Math.min(127, Math.round(x[i * c + j] / f))), i * c + j); } wide.push([`${k}.scale`, 'F32', [r], s]); wide.push([k, 'I8', t.shape, o]); }
    else wide.push([k, 'F32', t.shape, b.subarray(p, p + 4 * size)]); }
  for (const w of wide.sort((a, c) => (a[1] === 'I8') - (c[1] === 'I8'))) put(...w); // the 32-bit ones first: each at a multiple of 4
  let h = JSON.stringify({ __metadata__: { from: 'Good Settler (Apache-2.0, Copyright 2026 Good Start Labs)', changed: `stored as ${kind} for SamBot` }, ...out }); h += ' '.repeat((8 - h.length % 8) % 8); const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(h.length)); return Buffer.concat([l, Buffer.from(h), ...parts]);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) { const [src, to, kind] = process.argv.slice(2); fs.writeFileSync(to, pack(fs.readFileSync(src), kind)); }
