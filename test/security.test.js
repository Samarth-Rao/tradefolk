// Security: client IPs behind proxies, rate limits, text cleaning, the sign-in flow (against a fake
// Discord and Google, never the real ones) and the live server's limits, headers and input checks.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { attachedSettings } from '../server/settings.js';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { clientIp, ipKey, allow, cleanText, originOk } from '../server/security.js';
import { createAuth, safeNext, PROVIDERS } from '../server/auth.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };
const fakeReq = (peer, headers = {}) => ({ socket: { remoteAddress: peer }, headers });

// ---------------------------------------------------------------- helpers in server/security.js
{
  assert.equal(clientIp(fakeReq('203.0.113.9', { 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '5.6.7.8' })), '203.0.113.9', 'strangers cannot pick their IP');
  assert.equal(clientIp(fakeReq('127.0.0.1', { 'cf-connecting-ip': '5.6.7.8' })), '5.6.7.8', 'the local tunnel is trusted');
  assert.equal(clientIp(fakeReq('::ffff:127.0.0.1', { 'x-forwarded-for': '9.9.9.9, 1.2.3.4' })), '1.2.3.4', 'the last hop is the one our proxy added');
  assert.equal(clientIp(fakeReq('127.0.0.1', { 'x-forwarded-for': 'not-an-ip' })), '127.0.0.1');
  assert.equal(clientIp(fakeReq('127.0.0.1', { 'x-forwarded-for': '192.168.1.5' })), '192.168.1.5', 'a visitor from the same network');
  assert.deepEqual(attachedSettings({ C2A_SYSTEM_ENV: '{"binding":{"any":{"CONTACT":"a@b.c","PATH":"/evil","ADMIN_HOST":""},"db":{"host":"h"}}}' }), { CONTACT: 'a@b.c' }, 'only known settings are taken over');
  assert.deepEqual(attachedSettings({ C2A_SYSTEM_ENV: 'nonsense' }), {});
  ok('client IP only trusts proxies we know');

  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:0DB8:0001:0002:ffff:ffff:ffff:ffff'), 'one /64 is one caller');
  assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
  assert.deepEqual(['2001:db8::1', '::1', 'fe80::1%en0', '1:2:3:4:5:6:1.2.3.4'].map(ipKey), ['2001:db8:0:0::/64', '0:0:0:0::/64', 'fe80:0:0:0::/64', '1:2:3:4::/64']);
  assert.deepEqual(['203.0.113.9', '::ffff:203.0.113.9', 'unknown'].map(ipKey), ['203.0.113.9', '203.0.113.9', 'unknown']);
  ok('limits count an IPv6 /64 as one caller');

  const t0 = 1e9;
  let passed = 0;
  for (let i = 0; i < 10; i++) if (allow('createRoom', 'ip-a', t0)) passed++;
  assert.equal(passed, 5, 'burst of 5 rooms');
  assert.equal(allow('createRoom', 'ip-b', t0), true, 'limits are per key');
  assert.equal(allow('createRoom', 'ip-a', t0 + 119e3), false);
  assert.equal(allow('createRoom', 'ip-a', t0 + 121e3), true, 'one more every 2 minutes');
  ok('token buckets');

  assert.equal(cleanText('  Al\u202eice\u0000 \n bob  ', 20), 'Al ice bob');
  assert.equal(cleanText('x'.repeat(50), 20).length, 20);
  assert.equal(cleanText(42, 20), '');
  ok('typed text loses control and direction-override characters');

  assert.equal(originOk({ headers: { host: 'a.test', origin: 'https://a.test' } }), true);
  assert.equal(originOk({ headers: { host: 'a.test', origin: 'https://evil.test' } }), false);
  assert.equal(originOk({ headers: { host: 'a.test' } }), true, 'scripts without an Origin are judged by their token');
  assert.equal(originOk({ headers: { host: 'a.test' } }, { required: true }), false, 'cookie actions need our Origin');
  assert.equal(originOk({ headers: { host: 'a.test', 'sec-fetch-site': 'cross-site' } }), false);
  ok('origin checks');

  for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', '/r/AB CD', 'javascript:alert(1)', '/a"onload', '', null, '/' + 'a'.repeat(300)]) assert.equal(safeNext(bad), '/', 'rejects ' + bad);
  for (const good of ['/', '/r/ABCD', '/maps', '/profile/x_y-1', '/practice?map=abc']) assert.equal(safeNext(good), good);
  ok('sign-in only returns to paths on this site');
}

// ---------------------------------------------------------------- the sign-in flow, end to end
const env = { DISCORD_CLIENT_ID: 'd-id', DISCORD_CLIENT_SECRET: 'd-secret', GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret' };
let challenge = null;            // what the browser was sent to Google with
const calls = [];
async function fakeFetch(url, opt = {}) {
  calls.push(url);
  const reply = (status, obj) => ({ ok: status < 300, status, json: async () => obj });
  if (url === PROVIDERS.discord.token || url === PROVIDERS.google.token) {
    const f = new URLSearchParams(String(opt.body));
    const google = url === PROVIDERS.google.token;
    if (f.get('client_secret') !== (google ? 'g-secret' : 'd-secret')) return reply(401, { error: 'invalid_client' });
    if (!/\/auth\/(discord|google)\/callback$/.test(f.get('redirect_uri'))) return reply(400, { error: 'bad redirect' });
    if (google && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== challenge) return reply(400, { error: 'pkce' });
    if (f.get('code') !== 'good-code') return reply(400, { error: 'invalid_grant' });
    return reply(200, { access_token: google ? 'g-at' : 'd-at' });
  }
  const auth = opt.headers?.authorization;
  if (url === PROVIDERS.discord.user) return auth === 'Bearer d-at' ? reply(200, { id: '1001', username: 'alice', global_name: 'Alice\u202e' }) : reply(401, {});
  if (url === PROVIDERS.google.user) return auth === 'Bearer g-at' ? reply(200, { sub: 'g-77', given_name: 'Gwen', name: 'Gwen G' }) : reply(401, {});
  throw new Error('unexpected fetch ' + url);
}
{
  const dir = tmp();
  let base;
  const auth = createAuth({ dir, env, fetch: fakeFetch, baseUrl: () => base, log: () => {} });
  const srv = http.createServer(async (req, res) => { if (!(await auth.http(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end(); } });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  const get = (p, headers = {}) => fetch(base + p, { redirect: 'manual', headers });
  const post = (p, headers = {}, body = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const setCookies = (r) => r.headers.getSetCookie();
  const cookieVal = (r, name) => { const c = setCookies(r).find((x) => x.startsWith(name + '=')); return c ? decodeURIComponent(c.split(';')[0].slice(name.length + 1)) : null; };
  const self = { origin: base };

  let ipN = 0; // each sign-in from its own address (the local test server trusts X-Forwarded-For), so the rate limit stays out of the way
  async function signIn(prov, next = '/r/ABCD', code = 'good-code', { wrongCookie = false } = {}) {
    const xff = { 'x-forwarded-for': `198.51.100.${++ipN}` };
    const s = await get(`/auth/${prov}/start?next=${encodeURIComponent(next)}`, xff);
    assert.equal(s.status, 302);
    const loc = new URL(s.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, PROVIDERS[prov].authorize);
    const state = loc.searchParams.get('state');
    challenge = loc.searchParams.get('code_challenge');
    assert.equal(cookieVal(s, 'tf_oauth'), state);
    assert.match(setCookies(s).find((c) => c.startsWith('tf_oauth=')), /HttpOnly; SameSite=Lax/);
    const cb = await get(`/auth/${prov}/callback?code=${code}&state=${state}`, { ...xff, cookie: `tf_oauth=${wrongCookie ? 'other' : state}` });
    return { cb, state, loc };
  }

  const { cb, state, loc } = await signIn('discord');
  assert.equal(loc.searchParams.get('scope'), 'identify');
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/r/ABCD');
  const sid = cookieVal(cb, 'tf_sid');
  assert.ok(sid && sid.length >= 40, 'a long random session id');
  assert.match(setCookies(cb).find((c) => c.startsWith('tf_sid=')), /HttpOnly; SameSite=Lax; Max-Age=2592000/);
  assert.ok(!Object.keys(auth._debug.sessions).includes(sid), 'only a hash of the session id is stored');
  let me = await (await get('/api/auth/me', { cookie: `tf_sid=${sid}` })).json();
  assert.equal(me.account.name, 'Alice', 'name from Discord, cleaned');
  assert.deepEqual(me.providers.map((p) => p.id), ['discord', 'google']);
  ok('Discord sign-in creates a session');

  const replay = await get(`/auth/discord/callback?code=good-code&state=${state}`, { cookie: `tf_oauth=${state}` });
  assert.equal(replay.headers.get('location'), '/?signin=failed');
  assert.equal(cookieVal(replay, 'tf_sid'), null, 'a used state signs nobody in');
  const forged = await signIn('discord', '/maps', 'good-code', { wrongCookie: true });
  assert.equal(forged.cb.headers.get('location'), '/maps?signin=failed', 'a state from someone else\'s browser is refused');
  assert.equal(cookieVal(forged.cb, 'tf_sid'), null);
  const badCode = await signIn('discord', '/', 'bad-code');
  assert.equal(badCode.cb.headers.get('location'), '/?signin=failed');
  for (const evil of ['//evil.com/x', 'https://evil.com']) assert.equal((await signIn('discord', evil)).cb.headers.get('location'), '/', 'no open redirect');
  ok('replayed, forged, failed and redirect-trick sign-ins are refused');

  const g = await signIn('google', '/maps');
  assert.ok(challenge && g.loc.searchParams.get('code_challenge_method') === 'S256', 'PKCE for Google');
  assert.equal(g.cb.headers.get('location'), '/maps');
  const gsid = cookieVal(g.cb, 'tf_sid');
  me = await (await get('/api/auth/me', { cookie: `tf_sid=${gsid}` })).json();
  assert.equal(me.account.name, 'Gwen');
  assert.equal(me.account.provider, 'google');
  ok('Google sign-in with PKCE');

  const c = { cookie: `tf_sid=${sid}` };
  assert.equal((await post('/api/auth/name', c, { name: 'Ali' })).status, 403, 'no Origin: refused');
  assert.equal((await post('/api/auth/name', { ...c, origin: 'https://evil.example' }, { name: 'Ali' })).status, 403);
  const rn = await post('/api/auth/name', { ...c, ...self }, { name: '  Ali\u0000ce  ' });
  assert.equal((await rn.json()).account.name, 'Ali ce');
  assert.equal((await post('/api/auth/logout', { ...c, origin: 'https://evil.example' })).status, 403, 'other sites cannot sign you out');
  assert.equal((await (await get('/api/auth/me', c)).json()).account.chatOk, false);
  assert.equal((await post('/api/auth/chat-rules', { ...c, origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/api/auth/chat-rules', { ...c, ...self })).status, 200);
  assert.equal((await (await get('/api/auth/me', c)).json()).account.chatOk, true, 'reading the chat rules is kept with the account');
  const lo = await post('/api/auth/logout', { ...c, ...self });
  assert.match(setCookies(lo).find((x) => x.startsWith('tf_sid=')), /Max-Age=0/);
  me = await (await get('/api/auth/me', c)).json();
  assert.equal(me.account, null, 'signed out on the server, not just in the browser');
  ok('account changes need our Origin; sign-out ends the session');

  const again = cookieVal((await signIn('discord')).cb, 'tf_sid');
  const id = (await (await get('/api/auth/me', { cookie: `tf_sid=${again}` })).json()).account.id;
  auth.setBanned(id, true);
  assert.equal((await (await get('/api/auth/me', { cookie: `tf_sid=${again}` })).json()).account, null, 'a ban signs out everywhere');
  assert.equal((await signIn('discord')).cb.headers.get('location'), '/r/ABCD?signin=failed', 'and blocks signing in');
  auth.setBanned(id, false);
  const back = cookieVal((await signIn('discord')).cb, 'tf_sid');
  const del = await post('/api/auth/delete', { cookie: `tf_sid=${back}`, ...self });
  assert.equal(del.status, 200);
  assert.equal((await (await get('/api/auth/me', { cookie: `tf_sid=${back}` })).json()).account, null, 'deleted accounts are gone');
  ok('bans and account deletion');

  const https = await get('/auth/discord/start', { 'x-forwarded-proto': 'https' });
  assert.match(setCookies(https)[0], /; Secure/, 'Secure cookies behind an https tunnel');
  assert.equal((await get('/auth/github/start')).status, 404, 'unknown providers are not offered');
  const only = createAuth({ dir: tmp(), env: { DISCORD_CLIENT_ID: 'a', DISCORD_CLIENT_SECRET: 'b' }, fetch: fakeFetch, baseUrl: () => base });
  assert.deepEqual(only.enabled, ['discord'], 'a provider without a secret is not offered');
  only.close();
  ok('cookie flags and provider setup');

  // A sign-in attempt flood from one address is cut off.
  let limited = false;
  for (let i = 0; i < 20 && !limited; i++) limited = (await get('/auth/discord/start', { 'x-forwarded-for': '192.0.2.200' })).status === 429;
  assert.ok(limited, 'sign-in attempts are rate limited');
  ok('sign-in rate limit');

  await new Promise((r) => setTimeout(r, 1200)); // let the debounced save run
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'));
  assert.ok(Object.keys(saved).length >= 1 && !JSON.stringify(saved).includes('d-at'), 'provider tokens are never stored');
  auth.close(); srv.close();
}

// ---------------------------------------------------------------- damaged account files
{
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'accounts.json'), '{"half');
  const quiet = console.error; console.error = () => {};
  const auth = createAuth({ dir, env: {}, baseUrl: () => '' });
  console.error = quiet;
  assert.equal(fs.readFileSync(path.join(dir, 'accounts.json.bad'), 'utf8'), '{"half');
  auth.close();
  ok('a damaged account file is set aside, not saved over');
}

// ---------------------------------------------------------------- the live server
{
  const port = 41000 + Math.floor(Math.random() * 8000), adminPort = port + 8001;
  const data = tmp();
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: String(adminPort), ADMIN_HOST: 'admin.test.example', DATA_DIR: data, NO_OPEN: '1', PUBLIC_URL: '', HOST_AWAY_MS: '1500' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((ready, fail) => {
      const t = setTimeout(() => fail(new Error('server did not start')), 15000);
      proc.stdout.on('data', (d) => { if (/running on/.test(d)) { clearTimeout(t); ready(); } });
      proc.on('exit', (code) => fail(new Error('server exited ' + code)));
    });
    const B = `http://127.0.0.1:${port}`;
    const j = async (p, opt = {}) => { const r = await fetch(B + p, opt); return [r.status, await r.json().catch(() => null), r]; };
    const postJ = (p, body, headers = {}) => j(p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

    const page = await fetch(B + '/');
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(page.headers.get('x-frame-options'), 'DENY');
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
    for (const p of ['/shared/sambot/README.md', '/shared/../server.js', '/shared/%2e%2e/server.js', '/.env', '/js/missing.js']) assert.equal((await fetch(B + p)).status, 404, p);
    ok('headers on every page; only site files are served');

    assert.equal((await postJ('/api/rooms', { name: 'x' }, { origin: 'https://evil.example' }))[0], 403, 'cross-site room creation refused');
    const [, room] = await postJ('/api/rooms', { name: 'Host\u202e<b>' });
    const act = (action, token = room.token) => postJ(`/api/rooms/${room.roomId}/action`, { token, action });
    assert.equal((await act({ type: 'lobby.color', color: 'red"/><img src=x onerror=alert(1)>' }))[1].error, 'bad color');
    assert.equal((await act({ type: 'lobby.color', color: '#2e5fb8' }))[0], 200, 'palette colours are fine');
    assert.equal((await act({ type: 'x'.repeat(100) }))[0], 400, 'oversized action type');
    await act({ type: 'chat', text: 'hi\u0000 there\u202e' });
    const [, st] = await j(`/api/rooms/${room.roomId}/state?token=${room.token}`);
    assert.equal(st.room.seats[0].name, 'Host\u00a0<b>', 'names are cleaned (and escaped by the page)');
    assert.equal(st.room.chat[0].text, 'hi there');
    ok('colours limited to the palette; names and chat cleaned');

    let chatLimited = false;
    for (let i = 0; i < 12 && !chatLimited; i++) chatLimited = (await act({ type: 'chat', text: 'spam ' + i }))[0] === 429;
    assert.ok(chatLimited, 'chat flood is slowed down');
    let missLimited = false;
    for (let i = 0; i < 40 && !missLimited; i++) missLimited = (await j(`/api/rooms/ZZZ${'ABCDEFGHJKLMNPQRSTUVWXYZ'[i % 24]}/state`))[0] === 429;
    assert.ok(missLimited, 'guessing room codes is slowed down');
    ok('chat and room-code guessing are rate limited');

    // Optional room passwords
    const [, lr] = await postJ('/api/rooms', { name: 'Hostess' });
    const lact = (action, token = lr.token) => postJ(`/api/rooms/${lr.roomId}/action`, { token, action });
    assert.equal((await lact({ type: 'lobby.password', password: 'wheat for sheep' }))[1].locked, true);
    const [, peek] = await j(`/api/rooms/${lr.roomId}/state`);
    assert.deepEqual(Object.keys(peek.room).sort(), ['id', 'locked', 'players', 'started'], 'outsiders learn only that the room is locked');
    assert.equal((await fetch(`${B}/api/rooms/${lr.roomId}/stream`)).status, 403, 'and cannot watch it');
    const joinL = (body) => postJ(`/api/rooms/${lr.roomId}/join`, body);
    assert.equal((await joinL({ name: 'Eve' }))[0], 403);
    assert.equal((await joinL({ name: 'Eve', password: 'nope' }))[1].error, 'Wrong password');
    const [okCode, gwen] = await joinL({ name: 'Gwen', password: 'wheat for sheep' });
    assert.equal(okCode, 200);
    assert.equal((await joinL({ token: gwen.token }))[1].seat, 1, 'a seated player rejoins without the password');
    const [, seen] = await j(`/api/rooms/${lr.roomId}/state?token=${gwen.token}`);
    assert.equal(seen.room.locked, true);
    assert.ok(!JSON.stringify(seen).includes('salt'), 'the hash never leaves the server');
    assert.equal((await lact({ type: 'lobby.password', password: '' }, gwen.token))[0], 403, 'only the host locks or unlocks');
    let guessLimited = '';
    for (let i = 0; i < 8 && !guessLimited; i++) { const [c, d] = await joinL({ name: 'Bot', password: 'guess' + i }); if (c === 429) guessLimited = d.error; }
    assert.match(guessLimited, /password tries/, 'password guessing is rate limited');
    await new Promise((r) => setTimeout(r, 2300)); // rooms are saved two seconds after a change
    assert.ok(!fs.readFileSync(path.join(data, 'rooms.json'), 'utf8').includes('wheat for sheep'), 'only a hash is saved');
    assert.equal((await lact({ type: 'lobby.password', password: '' }))[1].locked, false);
    assert.ok((await j(`/api/rooms/${lr.roomId}/state`))[1].room.seats, 'unlocked rooms are open again');
    ok('room passwords: locked peek, wrong and right passwords, rejoin, host only, guess limit, hash only');

    // Malformed input: refused, never a server error, and never written outside the room.
    const from = (ip) => ({ 'x-forwarded-for': ip });
    const [, hr] = await postJ('/api/rooms', { name: 'H' }, from('192.0.2.10'));
    const hact = (action) => postJ(`/api/rooms/${hr.roomId}/action`, { token: hr.token, action });
    for (const seat of ['__proto__', 'constructor', 'length', '0', -1, 1.5, 99, null]) {
      assert.equal((await hact({ type: 'host.bot', seat }))[1].error, 'bad seat', `host.bot seat ${seat}`);
      assert.equal((await hact({ type: 'lobby.botLevel', seat, level: 'normal' }))[1].error, 'not a bot seat', `lobby.botLevel seat ${seat}`);
    }
    assert.equal((await fetch(B + '/api/auth/me', { headers: { cookie: 'other=%; x=1' } })).status, 200, "another app's broken cookie is ignored");
    assert.equal((await postJ('/api/rooms', null, from('192.0.2.11')))[0], 200, 'a null body counts as empty');
    assert.equal((await fetch(B + '/api/ranked/profile/%')).status, 400);
    const raw = await new Promise((r) => { const q = http.request({ port, path: '//' }, (x) => { x.resume(); r(x.statusCode); }); q.end(); });
    assert.equal(raw, 400, 'GET //');
    ok('odd seats, cookies, bodies and paths are refused cleanly');

    // Joins that arrive together while the password is being checked cannot overfill the table.
    await hact({ type: 'lobby.password', password: 'pw' });
    const rush = await Promise.all(Array.from({ length: 11 }, (_, i) => postJ(`/api/rooms/${hr.roomId}/join`, { name: 'P' + i, password: 'pw' }, from('198.51.100.' + i))));
    assert.equal(rush.filter((x) => x[0] === 200).length, 7, 'seven seats were free');
    assert.equal((await j(`/api/rooms/${hr.roomId}/state?token=${hr.token}`))[1].room.seats.length, 8);
    ok('a rush of joins stops at 8 seats');

    // The host leaves: the next person who is connected can act for them, and only then.
    const [, ar] = await postJ('/api/rooms', { name: 'Absent' }, from('192.0.2.20'));
    const [, g1] = await postJ(`/api/rooms/${ar.roomId}/join`, { name: 'Here' }, from('192.0.2.21'));
    const aact = (action, token) => postJ(`/api/rooms/${ar.roomId}/action`, { token, action });
    const hostNow = async () => (await j(`/api/rooms/${ar.roomId}/state?token=${g1.token}`))[1].room.hostSeat;
    const held = []; // an unread response nobody holds is closed when memory is cleaned up
    const watch = (token) => { const c = new AbortController(); return fetch(`${B}/api/rooms/${ar.roomId}/stream?token=${token}`, { signal: c.signal }).then((res) => { held.push(res); return () => c.abort(); }); };
    const stopHost = await watch(ar.token), stopGuest = await watch(g1.token);
    assert.equal((await aact({ type: 'lobby.addBot' }, g1.token))[1].error, 'host only', 'not while the host is here');
    stopHost();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(await hostNow(), 0, 'a short drop changes nothing');
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(await hostNow(), 1, 'the person still here takes over');
    assert.equal((await aact({ type: 'lobby.addBot' }, g1.token))[0], 200);
    const stopBack = await watch(ar.token);
    assert.equal(await hostNow(), 0, 'the host gets it back');
    assert.equal((await aact({ type: 'lobby.kick', seat: 0 }, g1.token))[1].error, 'host only');
    stopBack();
    await new Promise((r) => setTimeout(r, 2000));
    assert.equal((await aact({ type: 'lobby.kick', seat: 1 }, g1.token))[1].error, 'bad seat', 'nobody can remove themselves');
    assert.equal((await aact({ type: 'lobby.kick', seat: 0 }, g1.token))[0], 200, 'an absent host can be removed');
    const [, left] = await j(`/api/rooms/${ar.roomId}/state?token=${g1.token}`);
    assert.deepEqual([left.you, left.room.hostSeat, left.room.seats.length], [0, 0, 2], 'and the acting host becomes the host');
    stopGuest();
    ok('an absent host is stood in for, and gets the role back');

    // Names: one player each, whatever way they arrive, and none that breaks up a log line.
    const [, nr] = await postJ('/api/rooms', { name: 'Sam' }, from('192.0.2.30'));
    const nJoin = (body) => postJ(`/api/rooms/${nr.roomId}/join`, body, from('192.0.2.31'));
    const nAct = (action, token = nr.token) => postJ(`/api/rooms/${nr.roomId}/action`, { token, action });
    const nState = async () => (await j(`/api/rooms/${nr.roomId}/state?token=${nr.token}`))[1];
    const nNames = async () => (await nState()).room.seats.map((s) => s.name.replace(/\u00a0/g, ' '));
    const [, n1] = await nJoin({ name: ' sAM ' });
    const [, n2] = await nJoin({ name: 'Me with 1 Wheat' });
    await nJoin({ name: 'with' });
    assert.deepEqual(await nNames(), ['Sam', 'sAM 2', 'Me with 1 Wheat', 'with 2']);
    assert.ok((await nState()).room.seats.every((s) => !s.name.includes(' ')), 'no plain spaces for the log to split on');
    await nAct({ type: 'lobby.addBot' });
    const bot = (await nNames())[4];
    await nAct({ type: 'lobby.name', name: bot.toUpperCase() }, n2.token);
    assert.equal((await nNames())[2], `${bot.toUpperCase()} 2`, "a bot's name is taken too");
    await nAct({ type: 'lobby.name', name: 'Sam' });
    assert.equal((await nNames())[0], 'Sam', 'keeping your own name changes nothing');
    assert.equal((await nJoin({ name: 'sAM', token: n1.token }))[1].seat, 1);
    assert.equal((await nNames())[1], 'sAM 2', 'rejoining keeps the seat and the number');
    await nAct({ type: 'lobby.name', name: 'x'.repeat(20) });
    await nAct({ type: 'lobby.name', name: 'x'.repeat(20) }, n2.token);
    assert.equal((await nNames())[2], 'x'.repeat(18) + ' 2', 'still at most 20 characters');
    assert.equal((await nAct({ type: 'lobby.start' }))[0], 200);
    const before = await nNames();
    assert.deepEqual((await nState()).view.players.map((p) => p.name.replace(/\u00a0/g, ' ')), before);
    await nAct({ type: 'lobby.name', name: 'Other' });
    await nAct({ type: 'lobby.name', name: 'x'.repeat(20) }, n1.token);
    assert.equal((await nNames())[1], 'x'.repeat(18) + ' 3', 'a name still in the log is not free during the game');
    ok('names are unique at a table');

    // Offensive names are refused wherever one can be set; a seat already held is kept.
    const [badMake, badMsg] = await postJ('/api/rooms', { name: 'Hitler' }, from('192.0.2.40'));
    assert.deepEqual([badMake, /pick another/.test(badMsg.error)], [400, true]);
    for (let i = 0; i < 8; i++) await postJ('/api/rooms', { name: 'H1tl3r' }, from('192.0.2.40'));
    const [mk, fr] = await postJ('/api/rooms', { name: 'Fine' }, from('192.0.2.40'));
    assert.equal(mk, 200, 'refused names do not use up new rooms');
    const fJoin = (b) => postJ(`/api/rooms/${fr.roomId}/join`, b, from('192.0.2.41'));
    assert.equal((await fJoin({ name: 'f u c k' }))[0], 400);
    const fName = async () => (await j(`/api/rooms/${fr.roomId}/state?token=${fr.token}`))[1].room.seats.map((s) => s.name);
    assert.match((await postJ(`/api/rooms/${fr.roomId}/action`, { token: fr.token, action: { type: 'lobby.name', name: 'Sh1t' } }))[1].error, /pick another/);
    assert.equal((await fJoin({ name: 'Sh1t', token: fr.token }))[1].seat, 0, 'rejoining still works');
    assert.deepEqual(await fName(), ['Fine']);
    ok('offensive names are refused');

    // Chat: a slur or threat mutes at once and reaches the admin app, which the game site knows nothing about.
    const say = async (text) => (await postJ(`/api/rooms/${fr.roomId}/action`, { token: fr.token, action: { type: 'chat', text } }, from('192.0.2.42'))).slice(0, 2);
    const key = { 'x-admin-token': JSON.parse(fs.readFileSync(path.join(data, 'ranked', 'admin-token.json'), 'utf8')).token };
    const ask = async (p, b, h = key) => { const r = await fetch(`http://127.0.0.1:${adminPort}${p}`, { method: b ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...h }, body: b && JSON.stringify(b) }); return [r.status, await r.json().catch(() => null)]; };
    const top = async () => (await ask('/api/report'))[1].chat[0];
    assert.deepEqual(await say('damn this fucking robber'), [200, { ok: true }]);
    assert.deepEqual(await say('grammar nazi'), [200, { ok: true }], 'a mention is only recorded');
    assert.match((await say('go kill yourself'))[1].notice, /Hours left: 24\./, 'sent, and muted for a day');
    assert.match((await say('hello'))[1].error, /Hours left: 24\./);
    let p = await top();
    assert.deepEqual([p.offences.map((o) => o.level), p.mute.by, p.score], [[3, 1], 'auto', 5]);
    assert.equal(JSON.stringify(p).includes(fr.token), false, 'no seat keys in the report');
    for (const days of [0, -1, 'x', 1e9, undefined]) assert.equal((await ask('/api/chat/mute', { id: p.id, days }))[0], 400);
    assert.equal((await ask('/api/chat/unmute', { id: p.id }))[0], 200);
    assert.deepEqual(await say('hello'), [200, { ok: true }]);
    assert.equal((await ask('/api/chat/mute', { id: p.id, days: null }))[0], 200);
    assert.match((await say('hello'))[1].error, /permanently muted/);
    ok('threats mute at once; the admin can undo or extend it');

    for (const bad of ['/api/ranked/admin/report', '/api/ranked//admin/report', '/api/ranked/%61dmin/report', '/api/ranked/x/../admin/report', '/api/chat/admin/report', '/api/report', '/admin.js', '/admin/admin.js', '/../admin/admin.js', '/server/admin.js']) assert.equal((await fetch(B + bad, { headers: key })).status, 404, `${bad} is not on the game site`);
    assert.equal((await postJ('/api/ranked/admin/ban', { id: 'x' }, key))[0], 404);
    const html = async (u) => (await fetch(B + u)).text();
    assert.equal((await html('/admin')).replaceAll('/admin', '/zzzzz'), await html('/zzzzz'), '/admin is any unknown address');
    const viaHost = (host, prt) => new Promise((r) => { http.get({ port: prt, path: '/', headers: { host } }, (x) => { let d = ''; x.on('data', (c) => { d += c; }); x.on('end', () => r(x.statusCode + (d.includes('/admin.js') ? ' admin' : ''))); }); });
    assert.deepEqual([await viaHost('evil.example', adminPort), await viaHost('admin.test.example', adminPort), await viaHost('admin.test.example', port), await viaHost('localhost', port)], ['404', '200 admin', '200 admin', '200']);
    for (let i = 0; i < 5; i++) assert.equal((await ask('/api/report', null, { 'x-admin-token': 'no' }))[0], 403);
    assert.equal((await ask('/api/report', null, {}))[0], 429, 'guessing the key is slowed down');
    assert.equal((await ask('/api/report'))[0], 200, 'the right key still works');
    const { host } = (await ask('/api/report'))[1];
    assert.ok(host.memory > 0 && host.used > 0 && host.processors > 0 && host.startMs > 0, 'the report says what the host gives');
    assert.ok(host.first.length && host.first.length <= 5 && host.first.every((x) => /^[A-Z]+ \//.test(x) && !/\?|rooms\/[A-Z]{4}\b/.test(x)), 'and what was asked for first, without room codes');
    assert.ok(!('host' in (await (await fetch(B + '/api/health')).json())), 'which the public health check does not say');
    assert.equal((await ask('/api/ranked/anchors', {}))[0], 404);
    assert.deepEqual(await ask('/api/ranked/ban', { id: 'nobody' }), [400, { error: 'Unknown profile' }]);
    ok('the admin app is apart from the game site');

    let v6Limited = false;
    for (let i = 0; i < 8 && !v6Limited; i++) v6Limited = (await postJ('/api/rooms', { name: 'v' + i }, from(`2001:db8:7:7::${i + 1}`)))[0] === 429;
    assert.ok(v6Limited, 'a new address in the same /64 is not a new caller');
    ok('the server limits by /64');

    let roomLimited = false;
    for (let i = 0; i < 10 && !roomLimited; i++) roomLimited = (await postJ('/api/rooms', { name: 'r' + i }))[0] === 429;
    assert.ok(roomLimited, 'room creation is rate limited');
    ok('room creation is rate limited');
  } finally { proc.kill(); }
}

// ---------------------------------------------------------------- a host that hides visitors' addresses (c2a), with a custom domain
{
  const port = 41000 + Math.floor(Math.random() * 8000), B = `http://127.0.0.1:${port}`, edge = 'edge-key-for-this-test-only', stop = new AbortController();
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: tmp(), TRUST_PROXY: '1', EDGE_KEY: edge, PUBLIC_URL: 'https://www.game.example' }, stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise((r) => proc.stdout.on('data', (d) => { if (/running on/.test(d)) r(); }));
    const lb = { 'x-forwarded-for': '172.31.2.143' }, you = async (h) => (await (await fetch(B + '/api/info', { headers: h })).json()).you;
    const make = async (h) => { const r = await fetch(B + '/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: '{"name":"A"}' }); return [r.status, await r.json()]; };
    assert.equal(await you({ 'x-forwarded-for': '203.0.113.77, 172.31.2.143' }), '172.31.2.143', 'an address the visitor made up does not count');
    assert.equal(await you({ ...lb, 'cf-connecting-ip': '203.0.113.5' }), '172.31.2.143', 'nor without the edge key');
    assert.equal(await you({ ...lb, 'cf-connecting-ip': '203.0.113.5', 'x-edge-key': 'wrong' }), '172.31.2.143');
    assert.equal(await you({ ...lb, 'cf-connecting-ip': '203.0.113.5', 'x-edge-key': edge }), '203.0.113.5', 'Cloudflare is believed with the key');
    let room; for (let i = 0; i < 40; i++) { const [c, r] = await make({ ...lb, origin: 'https://www.game.example' }); assert.equal(c, 200, 'room ' + i); room = r; }
    const open = await Promise.all(Array.from({ length: 30 }, () => fetch(`${B}/api/rooms/${room.roomId}/stream`, { headers: lb, signal: stop.signal })));
    assert.ok(open.every((r) => r.status === 200), '30 visitors behind one address all get live updates');
    const one = { ...lb, 'cf-connecting-ip': '203.0.113.9', 'x-edge-key': edge }; let last;
    for (let i = 0; i < 6; i++) [last] = await make(one);
    assert.equal(last, 429, 'a visitor who is known has the usual limits');
    assert.equal((await make({ ...lb, origin: 'https://evil.example' }))[0], 403);
    ok('visitors behind a shared address are not limited as one; made-up addresses do not count');
  } finally { stop.abort(); proc.kill(); }
}

// ---------------------------------------------------------------- EDGE_ONLY: nobody gets around Cloudflare
{
  const edge = 'edge-key-for-this-test-only', admin = 'admin.game.example';
  const start = async (env) => {
    const port = 41000 + Math.floor(Math.random() * 8000);
    const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: tmp(), TRUST_PROXY: '1', EDGE_ONLY: '1', ADMIN_HOST: admin, RANKED_ADMIN_TOKEN: 'admin-token-for-this-test', ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((r, no) => { proc.on('exit', no); proc.stdout.on('data', (d) => { if (/running on/.test(d)) r(); }); });
    const get = async (p, headers = {}) => { const r = await fetch(`http://127.0.0.1:${port}${p}`, { headers }); return [r.status, await r.text()]; };
    return { proc, get };
  };
  const lb = { 'x-forwarded-for': '172.31.2.143' }, key = { ...lb, 'cf-connecting-ip': '203.0.113.5', 'x-edge-key': edge };
  const [on, noKey] = await Promise.all([start({ EDGE_KEY: edge }), start({ EDGE_KEY: 'short' })]);
  try {
    for (const p of ['/', '/api/info', '/js/app.js', '/api/healthz', '/api/rooms/ABCD/stream']) {
      assert.equal((await on.get(p, lb))[0], 403, p + ' without the key');
      assert.equal((await on.get(p, { ...key, 'x-edge-key': 'wrong' }))[0], 403, p + ' with a wrong key');
    }
    assert.equal((await on.get('/', { ...lb, 'x-forwarded-host': admin }))[0], 403, 'the admin address too');
    assert.equal((await on.get('/', { ...key, 'x-forwarded-host': admin }))[0], 200);
    assert.equal((await on.get('/', key))[0], 200, 'through Cloudflare');
    assert.deepEqual(JSON.parse((await on.get('/api/info', key))[1]).edge, true);
    assert.equal((await on.get('/api/health', lb))[0], 200, 'an uptime monitor');
    assert.equal((await on.get('/'))[0], 200, "the host's own check, which has not passed its load balancer");
    const [c, t] = await noKey.get('/api/info', lb);
    assert.equal(c, 200, 'without a good key the setting is off, or nobody could get in'); assert.equal(JSON.parse(t).edge, false);
    ok('EDGE_ONLY refuses whoever goes around Cloudflare');
  } finally { on.proc.kill(); noKey.proc.kill(); }
}

console.log(`security OK (${n} checks)`);
