// Abuse limits for a server open to the internet: who is asking (client IP), how often they may ask
// (rate limits), how many live connections they may hold, and the response headers every page gets.
import net from 'node:net';
import crypto from 'node:crypto';

// Proxy headers are believed only from a proxy we trust: one on this machine (the share tunnel, a local
// nginx) or, with TRUST_PROXY=1, the hosting platform's load balancer. Anyone else could send them.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
// Some hosts (c2a) pass on only the address of their own load balancer, so all visitors look like one. Then the limits
// per address are for everybody together, and many times higher.
const SHARED = 60;
export const isShared = (ip) => TRUST_PROXY && net.isIP(ip) > 0 && inside(ip);
export const share = (max, ip) => (isShared(ip) ? max * SHARED : max);
// Cloudflare in front knows the visitor. Its word counts only with the key a rule there adds to every request
// (header x-edge-key), since anyone can call the host directly and send the same headers.
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const EDGE = String(process.env.EDGE_KEY || '').length >= 20 ? digest(process.env.EDGE_KEY) : null;
const viaEdge = (h) => !!EDGE && !!h['x-edge-key'] && crypto.timingSafeEqual(digest(h['x-edge-key']), EDGE);
// Addresses inside a private network: a host's own proxies, never a visitor from the internet.
const inside = (ip) => /^(::ffff:)?(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(ip) || /^(::1$|f[cd]|fe[89ab])/i.test(ip);
const isLocal = (ip) => ip === '127.0.0.1' || ip === '::1';
export const fromEdge = (req) => viaEdge(req.headers || {});
// EDGE_ONLY=1: whoever goes around Cloudflare is refused, so its rules can't be avoided. Needs the key, or nobody could get in.
const EDGE_ONLY = process.env.EDGE_ONLY === '1' && !!EDGE;
if (process.env.EDGE_ONLY === '1' && !EDGE) console.error('EDGE_ONLY is off: EDGE_KEY must have at least 20 characters');
export function aroundEdge(req) {
  if (!EDGE_ONLY || fromEdge(req)) return false;
  // The host's own checks don't pass its load balancer, which adds this header to every visitor's request.
  const peer = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return !!req.headers['x-forwarded-for'] || !(TRUST_PROXY || isLocal(peer));
}
export function clientIp(req) {
  const peer = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  const h = req.headers || {};
  // With TRUST_PROXY a local caller is the host's own helper (c2a has one), which passes on whatever the visitor sent.
  if (((isLocal(peer) && !TRUST_PROXY) || viaEdge(h)) && net.isIP(h['cf-connecting-ip'] || '')) return h['cf-connecting-ip'];
  if ((TRUST_PROXY || isLocal(peer)) && h['x-forwarded-for']) {
    // The last address was added by the proxy we trust; earlier ones are whatever the client sent, also when
    // the last one is the host's own.
    const last = String(h['x-forwarded-for']).split(',').pop().trim();
    if (net.isIP(last)) return last;
  }
  return peer || 'unknown';
}
// What limits count an address by: a whole IPv6 /64 is one caller, since a single connection has all of it.
export function ipKey(ip) {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4) return v4;
  if (!net.isIPv6(ip)) return ip;
  const [head, tail] = ip.split('%')[0].replace(/\d+\.\d+\.\d+\.\d+$/, '0:0').split('::').map((p) => (p ? p.split(':') : []));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(':') + '::/64';
}
// True when the browser reached us over https (directly or through a trusted proxy).
export function isHttps(req) {
  if (req.socket?.encrypted) return true;
  const peer = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return (TRUST_PROXY || isLocal(peer)) && String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

// Token buckets: each key may make `burst` requests at once, then one every `per` ms.
export const LIMITS = {
  api: { burst: 240, per: 50 },          // any /api request: 20 a second
  createRoom: { burst: 5, per: 120e3 },  // new rooms: 5 at once, then one every 2 minutes
  join: { burst: 12, per: 5e3 },         // taking a seat
  roomMiss: { burst: 25, per: 12e3 },    // asking for rooms that don't exist (guessing codes)
  action: { burst: 60, per: 100 },       // game actions: 10 a second
  chat: { burst: 6, per: 2500 },         // per seat: one line every 2.5 s after a burst of 6
  auth: { burst: 12, per: 20e3 },        // sign-in starts and callbacks
  adminKey: { burst: 5, per: 60e3 },     // wrong admin keys: 5, then one a minute
  helperKey: { burst: 5, per: 60e3 },    // wrong keys of a bot helper (helper.js): the same
  roomPass: { burst: 8, per: 15e3 },     // password tries for one room: 8, then one every 15 s
};
const COMMON = new Set(['api', 'createRoom', 'join', 'roomMiss', 'action', 'auth']); // not for guessing keys and passwords
const limit = (name, key) => { const l = LIMITS[name]; return l && COMMON.has(name) && isShared(key) ? { burst: l.burst * SHARED, per: l.per / SHARED } : l; };
const buckets = new Map();
export function allow(name, key, now = Date.now()) {
  const lim = limit(name, key);
  const k = name + '|' + key;
  let b = buckets.get(k);
  if (!b) buckets.set(k, (b = { tokens: lim.burst, t: now }));
  b.tokens = Math.min(lim.burst, b.tokens + (now - b.t) / lim.per);
  b.t = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}
// Seconds until the next request would be allowed (for Retry-After).
export function retryAfter(name, key) {
  const b = buckets.get(name + '|' + key);
  return b ? Math.max(1, Math.ceil((1 - b.tokens) * limit(name, key).per / 1000)) : 1;
}
// Forget buckets that have refilled, so the map only holds recent visitors.
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) {
    const lim = limit(k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1));
    if (!lim || b.tokens + (now - b.t) / lim.per >= lim.burst) buckets.delete(k);
  }
}, 60e3).unref();

// Live connections (event streams) per key, with a cap.
export function makeCounter(max) {
  const n = new Map();
  return {
    take(key) { const c = n.get(key) || 0; if (c >= share(max, key)) return false; n.set(key, c + 1); return true; },
    give(key) { const c = (n.get(key) || 1) - 1; if (c > 0) n.set(key, c); else n.delete(key); },
    count(key) { return n.get(key) || 0; },
  };
}

// A POST from another site carries that site's Origin. Requests with no Origin (scripts, tests) are
// judged by their own credentials; requests that rely on the sign-in cookie must send a matching one.
export function originOk(req, { required = false } = {}) {
  const o = req.headers?.origin;
  if (!o) return !required && req.headers?.['sec-fetch-site'] !== 'cross-site';
  let host; try { host = new URL(o).host; } catch { return false; }
  // Behind a custom domain the host may see its own internal name here, so the public address counts too.
  let own = null; try { own = new URL(process.env.PUBLIC_URL).host; } catch {}
  return host === req.headers.host || host === own;
}

// Sent with every response. The page loads only its own scripts, styles, fonts and images, can't be
// framed by other sites, and tells the browser not to guess content types or leak URLs to other sites.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
  "font-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'",
].join('; ');
export function securityHeaders(req, res) {
  res.setHeader('content-security-policy', CSP);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (isHttps(req)) res.setHeader('strict-transport-security', 'max-age=15552000');
}

// Text people type: no control characters, no invisible direction overrides, trimmed and capped.
export function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
