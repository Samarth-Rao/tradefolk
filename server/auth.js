// Optional sign-in with Discord or Google. Guests never need it; an account keeps a name and lets a
// player take their seat back from any device.
//
// Setup: register an OAuth app with the provider, set its redirect URI to
//   <PUBLIC_URL>/auth/discord/callback   or   <PUBLIC_URL>/auth/google/callback
// and start the server with DISCORD_CLIENT_ID + DISCORD_CLIENT_SECRET and/or GOOGLE_CLIENT_ID +
// GOOGLE_CLIENT_SECRET (and PUBLIC_URL). A provider without both values is simply not offered.
//
// Protections: the authorization-code flow with a one-time `state` bound to the browser by a cookie
// (stops forged logins), PKCE where the provider supports it, redirects only to paths on this site, the
// provider's access token is used once and never stored, session ids are random and stored only as
// hashes, cookies are HttpOnly + SameSite=Lax (+ Secure over https), and cookie-authenticated POSTs
// must come from this site's own pages.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nameOk, NAME_REFUSED } from './name-filter.js';
import { allow, clientIp, ipKey, isHttps, originOk, cleanText, retryAfter } from './security.js';

export const PROVIDERS = {
  discord: {
    label: 'Discord',
    authorize: 'https://discord.com/oauth2/authorize',
    token: 'https://discord.com/api/oauth2/token',
    user: 'https://discord.com/api/users/@me',
    scope: 'identify',
    pkce: false,
    profile: (u) => ({ sub: String(u.id || ''), name: u.global_name || u.username || '' }),
  },
  google: {
    label: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    user: 'https://openidconnect.googleapis.com/v1/userinfo',
    scope: 'openid profile',
    pkce: true,
    profile: (u) => ({ sub: String(u.sub || ''), name: u.given_name || u.name || '' }),
  },
};

const SESSION_DAYS = 30;
const SID = 'tf_sid', OAUTH = 'tf_oauth';
const sha = (s) => crypto.createHash('sha256').update(s).digest('base64url');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const NAME_MAX = 20;

// Only same-site paths: "/r/ABCD", "/maps", "/?x=1". Never "//evil.com", "/\evil.com" or a full URL.
export function safeNext(n) {
  return typeof n === 'string' && n.length <= 200 && /^\/(?![\/\\])[A-Za-z0-9\/_\-.]*(\?[A-Za-z0-9=&_\-.%]*)?$/.test(n) ? n : '/';
}
function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const v = part.slice(i + 1).trim();
    try { out[part.slice(0, i).trim()] = decodeURIComponent(v); } catch { /* another app's cookie on this host; not ours */ }
  }
  return out;
}
function cookie(req, name, value, { maxAge, path: p = '/' } = {}) {
  return [`${name}=${encodeURIComponent(value)}`, `Path=${p}`, 'HttpOnly', 'SameSite=Lax', maxAge != null ? `Max-Age=${maxAge}` : '', isHttps(req) ? 'Secure' : '']
    .filter(Boolean).join('; ');
}

export function createAuth({ dir, env = process.env, fetch: fetchFn = globalThis.fetch, baseUrl, log = console.warn }) {
  const enabled = Object.keys(PROVIDERS).filter((k) => env[`${k.toUpperCase()}_CLIENT_ID`] && env[`${k.toUpperCase()}_CLIENT_SECRET`]);
  const file = (n) => path.join(dir, n);
  // No file yet is normal. A damaged one is set aside, so the next save can't overwrite what is left of it.
  const read = (n, d) => {
    try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') { console.error(`${n} could not be read; kept as ${n}.bad`, e.message); try { fs.renameSync(file(n), file(n) + '.bad'); } catch {} }
      return d;
    }
  };
  const accounts = read('accounts.json', {});   // id -> { id, provider, sub, name, created, seen, banned? }
  const sessions = read('sessions.json', {});   // sha(sid) -> { acct, created, seen }
  const byLogin = new Map(Object.values(accounts).map((a) => [a.provider + ':' + a.sub, a.id]));
  const pending = new Map();                    // state -> { provider, verifier, next, t }

  let saveT = null;
  function write() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      for (const [n, data] of [['accounts.json', accounts], ['sessions.json', sessions]]) {
        fs.writeFileSync(file(n) + '.tmp', JSON.stringify(data), { mode: 0o600 });
        fs.renameSync(file(n) + '.tmp', file(n));
      }
    } catch (e) { console.error('auth save', e); }
  }
  function save() {
    if (saveT) return;
    saveT = setTimeout(() => { saveT = null; write(); }, 1000);
    saveT.unref?.();
  }
  function flush() { if (saveT) { clearTimeout(saveT); saveT = null; write(); } } // on shutdown
  // Old sessions and abandoned sign-ins expire.
  const sweep = setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const [k, s] of Object.entries(sessions)) if (now - s.seen > SESSION_DAYS * 864e5 || !accounts[s.acct]) { delete sessions[k]; changed = true; }
    for (const [k, p] of pending) if (now - p.t > 600e3) pending.delete(k);
    if (changed) save();
  }, 36e5);
  sweep.unref?.();

  // The signed-in account for a request, or null.
  function accountOf(req) {
    const sid = cookies(req)[SID];
    if (!sid || sid.length > 100) return null;
    const s = sessions[sha(sid)];
    const a = s && accounts[s.acct];
    if (!a || a.banned) return null;
    const now = Date.now();
    if (now - s.seen > 36e5) { s.seen = now; a.seen = now; save(); }
    return a;
  }
  const publicAccount = (a) => (a ? { id: a.id, name: a.name, provider: a.provider, chatOk: !!a.chatOk } : null);
  const redirectUri = (prov) => `${baseUrl().replace(/\/$/, '')}/auth/${prov}/callback`;

  function newSession(acct) {
    const sid = rand();
    sessions[sha(sid)] = { acct: acct.id, created: Date.now(), seen: Date.now() };
    // At most 20 signed-in devices per account: the oldest is signed out.
    const mine = Object.entries(sessions).filter(([, s]) => s.acct === acct.id).sort((a, b) => a[1].seen - b[1].seen);
    for (const [k] of mine.slice(0, Math.max(0, mine.length - 20))) delete sessions[k];
    save();
    return sid;
  }
  function loginAs(provider, profile) {
    const key = provider + ':' + profile.sub;
    let a = accounts[byLogin.get(key)];
    if (!a) {
      a = { id: rand(9), provider, sub: profile.sub, name: (nameOk(cleanText(profile.name, NAME_MAX)) && cleanText(profile.name, NAME_MAX)) || 'Player', created: Date.now(), seen: Date.now() };
      accounts[a.id] = a; byLogin.set(key, a.id);
    }
    save();
    return a;
  }

  const redirect = (res, to, setCookies = []) => { res.writeHead(302, { location: to, 'cache-control': 'no-store', ...(setCookies.length ? { 'set-cookie': setCookies } : {}) }); res.end(); };
  const json = (res, code, obj, extra = {}) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); };
  function readBody(req) {
    return new Promise((ok, no) => {
      let n = 0; const ch = [];
      req.on('data', (d) => { n += d.length; if (n > 4096) { no(new Error('too large')); req.destroy(); } else ch.push(d); });
      req.on('end', () => { try { const b = ch.length ? JSON.parse(Buffer.concat(ch)) : {}; ok(b && typeof b === 'object' ? b : {}); } catch { no(new Error('bad json')); } });
      req.on('error', no);
    });
  }

  async function finish(req, res, prov, url) {
    const P = PROVIDERS[prov], up = prov.toUpperCase();
    const state = url.searchParams.get('state') || '';
    const p = pending.get(state);
    pending.delete(state);                                  // one use, whatever happens next
    const clear = cookie(req, OAUTH, '', { maxAge: 0, path: '/auth' });
    const fail = (why) => { log('sign-in failed:', why); return redirect(res, (p ? p.next : '/') + ((p ? p.next : '/').includes('?') ? '&' : '?') + 'signin=failed', [clear]); };
    if (!p || p.provider !== prov || Date.now() - p.t > 600e3) return fail('unknown or expired state');
    if (cookies(req)[OAUTH] !== state) return fail('state cookie mismatch');
    if (url.searchParams.get('error')) return fail('provider said ' + cleanText(url.searchParams.get('error'), 40));
    const code = url.searchParams.get('code');
    if (!code || code.length > 2000) return fail('no code');
    try {
      const form = new URLSearchParams({ client_id: env[`${up}_CLIENT_ID`], client_secret: env[`${up}_CLIENT_SECRET`], grant_type: 'authorization_code', code, redirect_uri: redirectUri(prov) });
      if (P.pkce) form.set('code_verifier', p.verifier);
      const tr = await fetchFn(P.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form, signal: AbortSignal.timeout(8000) });
      const tok = await tr.json().catch(() => ({}));
      if (!tr.ok || typeof tok.access_token !== 'string') return fail('token exchange ' + tr.status);
      const ur = await fetchFn(P.user, { headers: { authorization: `Bearer ${tok.access_token}`, accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      const u = await ur.json().catch(() => ({}));
      const profile = P.profile(u);
      if (!ur.ok || !profile.sub || profile.sub.length > 100) return fail('profile ' + ur.status);
      const acct = loginAs(prov, profile);
      if (acct.banned) return fail('banned account');
      return redirect(res, p.next, [clear, cookie(req, SID, newSession(acct), { maxAge: SESSION_DAYS * 86400 })]);
    } catch (e) { return fail(e.name === 'TimeoutError' ? 'provider timed out' : 'provider error'); }
  }

  // Handles /auth/* and /api/auth/*. Returns true when it answered.
  async function http(req, res, url) {
    const pn = url.pathname, ip = ipKey(clientIp(req));
    const m = /^\/auth\/([a-z]+)\/(start|callback)$/.exec(pn);
    if (m) {
      if (req.method !== 'GET') return json(res, 405, { error: 'method' }), true;
      if (!enabled.includes(m[1])) return json(res, 404, { error: 'sign-in with that provider is not set up' }), true;
      if (!allow('auth', ip)) return json(res, 429, { error: 'too many sign-in attempts, wait a minute' }, { 'retry-after': String(retryAfter('auth', ip)) }), true;
      if (m[2] === 'callback') { await finish(req, res, m[1], url); return true; }
      const P = PROVIDERS[m[1]], state = rand(24), verifier = rand(48);
      if (pending.size > 20000) pending.delete(pending.keys().next().value);
      pending.set(state, { provider: m[1], verifier, next: safeNext(url.searchParams.get('next')), t: Date.now() });
      const q = new URLSearchParams({ client_id: env[`${m[1].toUpperCase()}_CLIENT_ID`], redirect_uri: redirectUri(m[1]), response_type: 'code', scope: P.scope, state, prompt: m[1] === 'google' ? 'select_account' : 'none' });
      if (P.pkce) { q.set('code_challenge', crypto.createHash('sha256').update(verifier).digest('base64url')); q.set('code_challenge_method', 'S256'); }
      redirect(res, `${P.authorize}?${q}`, [cookie(req, OAUTH, state, { maxAge: 600, path: '/auth' })]);
      return true;
    }
    if (!pn.startsWith('/api/auth/')) return false;
    const op = pn.slice('/api/auth/'.length);
    if (op === 'me' && req.method === 'GET') return json(res, 200, { account: publicAccount(accountOf(req)), providers: enabled.map((k) => ({ id: k, label: PROVIDERS[k].label })) }), true;
    if (req.method !== 'POST') return json(res, 404, { error: 'not found' }), true;
    // Everything below changes the account, which the cookie alone would allow: demand our own Origin.
    if (!originOk(req, { required: true })) return json(res, 403, { error: 'bad origin' }), true;
    const a = accountOf(req);
    const sid = cookies(req)[SID];
    if (op === 'logout') {
      if (sid) { delete sessions[sha(sid)]; save(); }
      res.setHeader('set-cookie', cookie(req, SID, '', { maxAge: 0 }));
      return json(res, 200, { ok: true }), true;
    }
    if (!a) return json(res, 401, { error: 'not signed in' }), true;
    if (op === 'name') {
      const b = await readBody(req).catch(() => ({}));
      const name = cleanText(b.name, NAME_MAX);
      if (!name) return json(res, 400, { error: 'empty name' }), true;
      if (!nameOk(name)) return json(res, 400, { error: NAME_REFUSED }), true;
      a.name = name; save();
      return json(res, 200, { account: publicAccount(a) }), true;
    }
    if (op === 'chat-rules') { a.chatOk = Date.now(); save(); return json(res, 200, { account: publicAccount(a) }), true; } // read the chat rules
    if (op === 'delete') { // forget the account and sign out everywhere
      for (const [k, s] of Object.entries(sessions)) if (s.acct === a.id) delete sessions[k];
      byLogin.delete(a.provider + ':' + a.sub); delete accounts[a.id]; save();
      res.setHeader('set-cookie', cookie(req, SID, '', { maxAge: 0 }));
      return json(res, 200, { ok: true }), true;
    }
    return json(res, 404, { error: 'not found' }), true;
  }

  // For admins: ban or unban by account id (signs the account out everywhere).
  function setBanned(id, banned) {
    const a = accounts[id]; if (!a) return false;
    if (banned) { a.banned = true; for (const [k, s] of Object.entries(sessions)) if (s.acct === id) delete sessions[k]; } else delete a.banned;
    save(); return true;
  }
  function close() { clearInterval(sweep); clearTimeout(saveT); }
  return { http, accountOf, publicAccount, setBanned, enabled, close, flush, _debug: { accounts, sessions, pending } };
}
