// Ranked play: rating math, game lifecycle on real bot games, bans, voids, watchlist, HTTP API.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { createGame, applyAction, viewFor, whoMustAct, totalVp, normalizeConfig, fallbackAction } from '../shared/engine.js';
import { SAM_LEVELS } from '../shared/sambot/index.js';
import { botAction, resetBot } from '../shared/bot.js';
import { mulberry } from './helpers.js';
import { updateRatings, ranksFromVp, newRating } from '../ranked/rating.js';
import { createRanked, formatOf } from '../ranked/index.js';
import { scan } from '../ranked/watch.js';
import { enableMatch } from '../ranked/engine-match.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ranked-'));
let n = 0;
const ok = (name) => { n++; console.log('  ok', name); };

// ---------------------------------------------------------------- rating math
{
  assert.deepEqual(ranksFromVp([10, 7, 7, 4], 0), [1, 2, 2, 4]);
  assert.deepEqual(ranksFromVp([8, 10, 9, 9], 1), [4, 1, 2, 2]);
  const r = updateRatings([newRating(), newRating(), newRating(), newRating()], [1, 2, 2, 4]);
  assert.ok(r[0].mu > r[1].mu && r[1].mu > r[3].mu, 'winner gains, last loses');
  assert.equal(Math.round(r[1].mu), Math.round(r[2].mu), 'tied players move together');
  assert.ok(r.every((x) => x.sigma < 350), 'uncertainty shrinks');
  const anchor = { mu: 1500, sigma: 30, fixed: true };
  const r2 = updateRatings([newRating(), anchor], [1, 2]);
  assert.equal(r2[1].mu, 1500, 'anchors never move');
  ok('rating math');
}

// ---------------------------------------------------------------- helpers: a room driven by bots
function makeRoom(ranked, seats) {
  const room = { id: 'T', ranked: true, seats, config: normalizeConfig({}) };
  return room;
}
function startGame(ranked, room, seed) {
  const players = room.seats.map((s, i) => ({ name: s.name, color: ['crimson', 'cobalt', 'amber', 'ivory'][i], isBot: s.isBot }));
  room.game = createGame(room.config, players, mulberry(seed));
  ranked.onStart(room);
}
function playOut(ranked, room, { maxSteps = 200000, onStep } = {}) {
  resetBot();
  const s = room.game;
  let steps = 0;
  while (s.phase !== 'over' && steps++ < maxSteps) {
    for (const p of whoMustAct(s)) {
      // like server.js: a rejected or missing bot move falls back to a simple legal one
      const a = botAction(viewFor(s, p), p, room.seats[p].level || 'normal');
      const r = a ? ranked.apply(room, p, a, applyAction) : { error: 'none' };
      if (r.error) { const fb = fallbackAction(s, p); if (fb) ranked.apply(room, p, fb, applyAction, { auto: true }); }
      if (onStep) onStep(steps);
      if (s.phase === 'over') break;
    }
  }
  assert.equal(s.phase, 'over', 'game finished');
}

// ---------------------------------------------------------------- lifecycle
{
  const dir = tmp();
  const ranked = createRanked({ dir, totalVp, quiet: true });
  const a = ranked.createProfile('Ana');
  const b = ranked.createProfile('Bo');
  // Through the local share tunnel (a loopback peer), whose X-Forwarded-For is believed.
  const req = (ip) => ({ headers: { 'x-forwarded-for': ip, 'user-agent': 'test' }, socket: { remoteAddress: '127.0.0.1' } });
  // A direct client can't pick its address by sending the header itself.
  const direct = (peer, fake) => ({ headers: { 'x-forwarded-for': fake, 'cf-connecting-ip': fake, 'user-agent': 'test' }, socket: { remoteAddress: peer } });
  const seats = [{ name: 'Ana', isBot: false }, { name: 'Bo', isBot: false }, { name: 'Bot 1', isBot: true, level: 'normal' }, { name: 'Bot 2', isBot: true, level: 'hard' }];
  const room = makeRoom(ranked, seats);

  assert.match(ranked.lobbyCheck(room), /profile/, 'needs profiles');
  assert.ok(ranked.attachProfile(seats[0], a.secret, req('1.1.1.1')).ok);
  assert.ok(ranked.attachProfile(seats[1], b.secret, req('1.1.1.1')).ok);
  assert.match(ranked.lobbyCheck(room), /same device/, 'two ranked seats on one device');
  ranked.attachProfile(seats[1], b.secret, req('2.2.2.2'));
  assert.equal(ranked.lobbyCheck(room), null);
  ranked.attachProfile(seats[0], a.secret, direct('9.9.9.9', '3.3.3.3'));
  ranked.attachProfile(seats[1], b.secret, direct('9.9.9.9', '4.4.4.4'));
  assert.match(ranked.lobbyCheck(room), /same device/, 'faked proxy headers are ignored');
  ranked.attachProfile(seats[0], a.secret, req('1.1.1.1'));
  ranked.attachProfile(seats[1], b.secret, req('2.2.2.2'));
  assert.equal(ranked.lobbyCheck(room), null);
  assert.equal(ranked.attachProfile({}, 'nope', null).error, 'Unknown profile');

  startGame(ranked, room, 11);
  assert.equal(room.rankedGame.format, 'base/3-4');
  playOut(ranked, room);
  const rec = ranked.games.at(-1);
  assert.ok(rec, 'game recorded');
  assert.deepEqual(rec.players, [a.id, b.id, 'bot:normal', 'bot:hard']);
  assert.equal(rec.ranks[rec.winner], 1);
  assert.ok(rec.vps[rec.winner] >= 10);
  assert.ok(room.rankedResult[0] && room.rankedResult[2] === null, 'result shown for humans only');
  const lines = fs.readFileSync(path.join(dir, 'games.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 1);
  const st = ranked.profileStats(a.id);
  assert.equal(st.games, 1);
  assert.equal(st.formats['base/3-4'].games, 1);
  assert.equal(st.history.length, 1);
  ok('ranked game recorded from real bot play');

  // ratings survive a restart (replayed from games.jsonl)
  const again = createRanked({ dir, totalVp, quiet: true });
  assert.equal(again.profileStats(a.id).formats['base/3-4'].mu, st.formats['base/3-4'].mu);
  ok('ratings replay identically after restart');
  assert.equal(again.bySecret(a.secret).id, a.id, 'found by secret after a restart');
  const c = again.createProfile('New');
  assert.equal(again.bySecret(c.secret).id, c.id, 'and as soon as it is made');
  { // unused profiles are forgotten after 60 days; players of a finished game stay
    const later = createRanked({ dir, totalVp, quiet: true, now: () => Date.now() + 61 * 864e5 });
    assert.deepEqual([later.bySecret(c.secret), later.bySecret(a.secret)?.id], [null, a.id]);
    fs.writeFileSync(path.join(dir, 'profiles.json'), JSON.stringify(again.profiles ?? Object.fromEntries([a, c].map((p) => [p.id, { ...again.bySecret(p.secret) }])))); // as before, for the checks below
    ok('unused profiles are forgotten');
  }
  assert.deepEqual([again.bySecret('nope'), again.bySecret(''), again.bySecret(undefined)], [null, null, null]);
  ok('profiles are found by their secret');

  // void removes the game from ratings
  again.voidGame(rec.id, 'test');
  assert.equal(again.profileStats(a.id).games, 0);
  assert.equal(again.leaderboard().rows.length, 0);
  again.unvoidGame(rec.id);
  assert.equal(again.profileStats(a.id).games, 1);
  ok('void and unvoid replay ratings');

  // bans block ranked seats
  again.ban(b.id, 'test', 1);
  assert.match(again.attachProfile({}, b.secret, null).error, /banned/);
  assert.equal(again.leaderboard().rows.some((r) => r.id === b.id), false, 'banned players leave the leaderboard');
  again.unban(b.id);
  assert.ok(again.leaderboard().rows.some((r) => r.id === b.id), 'and come back at once');
  assert.ok(again.attachProfile({}, b.secret, null).ok);
  const from = (ua) => ({ headers: { 'user-agent': ua }, socket: { remoteAddress: '192.0.2.9' } }), saved = () => fs.statSync(path.join(dir, 'profiles.json')).ino;
  again.attachProfile({}, b.secret, from('one')); const first = saved();
  again.attachProfile({}, b.secret, from('one')); assert.equal(saved(), first, 'a known device is not saved again');
  again.attachProfile({}, b.secret, from('two')); assert.notEqual(saved(), first, 'a new one is');
  ok('bans');

  // Behind a host that hides the visitors' addresses everybody seems to come from one: strangers are not one device,
  // and the limit on new profiles is for all of them together.
  {
    const code = `
      import { createRanked } from './ranked/index.js';
      const r = createRanked({ dir: process.argv[1], totalVp: () => 0, quiet: true });
      const req = (ip) => ({ headers: { 'user-agent': 'same', 'x-forwarded-for': ip }, socket: { remoteAddress: '10.0.0.9' } });
      const two = (ip) => { const seats = ['Ann', 'Bob'].map((n) => { const st = {}; r.attachProfile(st, r.createProfile(n).secret, req(ip)); return st; }); return r.lobbyCheck({ ranked: true, seats }); };
      const make = async (ip) => { let n = 0; for (let i = 0; i < 40; i++) { const q = Object.assign((await import('node:stream')).Readable.from([JSON.stringify({ name: 'P' + i })]), req(ip), { method: 'POST' }); await r.http(q, { writeHead(c) { n += c === 200; }, end() {} }, new URL('http://x/api/ranked/profile')); } return n; };
      console.log(JSON.stringify([two('10.1.2.3'), two('192.0.2.7'), await make('10.1.2.3'), await make('192.0.2.7')]));`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', code, fs.mkdtempSync(path.join(os.tmpdir(), 'shared-'))], { cwd: new URL('..', import.meta.url), env: { ...process.env, TRUST_PROXY: '1' }, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(out), [null, 'Two ranked seats are on the same device', 40, 5]);
    ok('one address for everybody: strangers can play ranked');
  }
}

// ---------------------------------------------------------------- abandon = last place
{
  const dir = tmp();
  const ranked = createRanked({ dir, totalVp, quiet: true });
  const a = ranked.createProfile('Quitter');
  const seats = [{ name: 'Quitter', isBot: false }, { name: 'B1', isBot: true, level: 'easy' }, { name: 'B2', isBot: true, level: 'easy' }, { name: 'B3', isBot: true, level: 'easy' }];
  const room = makeRoom(ranked, seats);
  ranked.attachProfile(seats[0], a.secret, { headers: {}, socket: { remoteAddress: '9.9.9.9' } });
  startGame(ranked, room, 5);
  playOut(ranked, room, { onStep: (k) => { if (k === 50) { ranked.onBotTakeover(room, 0); seats[0].isBot = true; seats[0].botFor = true; } } });
  const rec = ranked.games.at(-1);
  assert.equal(rec.abandons.length, 1);
  assert.equal(rec.ranks[0], 4, 'the player who left finishes last');
  ok('abandon counts as last place');
}

// ---------------------------------------------------------------- watchlist on synthetic records
{
  const base = (id, players, winner, extra = {}) => ({
    id, format: 'base/3-4', players, winner, vps: players.map((_, i) => (i === winner ? 10 : 5)), ranks: players.map((_, i) => (i === winner ? 1 : 2)),
    vpTarget: 10, trades: [], steals: [], abandons: [], devices: players.map((_, i) => `d${i}`), values: { wood: 1, brick: 1, wool: 1, grain: 1, stone: 1 }, ...extra,
  });
  const games = [];
  for (let k = 0; k < 5; k++) {
    games.push(base(`g${k}`, ['A', 'B', 'C', 'bot:hard'], 1, {
      trades: [{ turn: 10, from: 0, to: 1, give: { stone: 3 }, get: {}, vpFrom: 4, vpTo: 6, maxOtherVp: 5 }],
      steals: Array.from({ length: 2 }, () => ({ turn: 5, thief: 0, victim: 2 })),
    }));
  }
  games.push(base('g9', ['A', 'C', 'D', 'bot:hard'], 2, { devices: ['x', 'y', 'x', null] }));
  games.push(base('g10', ['C', 'A', 'bot:easy', 'bot:hard'], 0, { trades: [{ turn: 40, from: 1, to: 0, give: { grain: 2, stone: 1 }, get: { wool: 1 }, vpFrom: 5, vpTo: 9, maxOtherVp: 6 }] }));
  // Tight settings (as a server could set privately): each pattern can fire.
  const tight = { feeding: { lopsided: 3, games: 1 }, gift: { games: 1 }, kingmaking: { games: 1 }, winTrading: { games: 4, winShare: 0.75 }, neverRobs: { steals: 8, games: 1 } };
  const types = new Set(scan(games, { config: tight }).map((f) => f.type));
  for (const t of ['feeding', 'win-trading', 'never-robs', 'same-device', 'kingmaking']) assert.ok(types.has(t), `flags ${t}`);
  // gift-trade is reported only when the pair isn't already flagged for feeding
  assert.ok(scan(games, { config: { ...tight, feeding: { lopsided: 99 } } }).some((f) => f.type === 'gift-trade'), 'flags gift-trade');
  types.add('gift-trade');
  // Public defaults: a burst in one game, or a few games, is not enough for any trade or steal flag.
  const burst = [base('b1', ['A', 'B', 'bot:hard', 'bot:hard'], 1, { trades: Array.from({ length: 12 }, () => ({ turn: 10, from: 0, to: 1, give: { stone: 4 }, get: {}, vpFrom: 4, vpTo: 8, maxOtherVp: 5 })) })];
  const lenient = new Set(scan([...burst, ...games.slice(0, 2)], {}).map((f) => f.type)); // 14 lopsided trades, but in only 3 games
  for (const t of ['feeding', 'win-trading', 'gift-trade', 'never-robs', 'kingmaking']) assert.ok(!lenient.has(t), `no ${t} from a burst with the defaults`);
  ok(`watchlist flags: ${[...types].join(', ')}; none from one burst`);
}

// ---------------------------------------------------------------- engine match (agreement with SamBot)
{
  const g = (id, pid, n, hit) => ({ id, format: 'base/3-4', players: [pid, 'bot:hard', 'bot:hard', 'bot:hard'], winner: 0, vps: [10, 5, 5, 5], ranks: [1, 2, 2, 2], vpTarget: 10, trades: [], steals: [], abandons: [], devices: ['d', null, null, null], match: [{ n, hit, byCat: {} }, null, null, null] });
  const em = (gs, config) => scan(gs, { config }).filter((f) => f.type === 'engine-match' || f.type === 'match-rise');
  const copier = Array.from({ length: 20 }, (_, k) => g(`c${k}`, 'Copier', 4, 4));
  const honest = Array.from({ length: 20 }, (_, k) => g(`h${k}`, 'Honest', 4, 2));
  const flags = em([...copier, ...honest]);
  assert.deepEqual(flags.map((f) => f.profiles[0]), ['Copier'], 'only the copier is flagged');
  assert.equal(flags[0].severity, 'high');
  assert.equal(em(copier.slice(0, 10)).length, 0, 'too few games: no flag');
  assert.equal(em(copier, { match: { flag: 1.01 } }).length, 0, 'the threshold comes from the config');
  // A sustained rise toward SamBot is flagged; erratic play (agreement falling) never is.
  const riser = [...Array.from({ length: 15 }, (_, k) => g(`r${k}`, 'Riser', 4, 1)), ...Array.from({ length: 15 }, (_, k) => g(`s${k}`, 'Riser', 4, 4))];
  assert.ok(em(riser, { match: { flag: 1.01 } }).some((f) => f.type === 'match-rise'), 'rise flagged');
  const goofy = [...Array.from({ length: 15 }, (_, k) => g(`x${k}`, 'Goofy', 4, 2)), ...Array.from({ length: 15 }, (_, k) => g(`y${k}`, 'Goofy', 4, 0))];
  assert.equal(em(goofy).length, 0, 'agreement falling is never flagged');
  // live: a person's seat in a ranked game gets an agreement tally (skipped in the public export, where
  // shared/sambot is a stand-in with no levels and samAction() returns undefined)
  if (!SAM_LEVELS.length) { ok('engine match (flags only: no SamBot in this build)'); } else {
  await enableMatch();
  const ranked = createRanked({ dir: tmp(), totalVp, quiet: true });
  const a = ranked.createProfile('Live');
  const seats = [{ name: 'Live', isBot: false }, { name: 'B1', isBot: true, level: 'easy' }, { name: 'B2', isBot: true, level: 'easy' }, { name: 'B3', isBot: true, level: 'easy' }];
  const room = makeRoom(ranked, seats);
  ranked.attachProfile(seats[0], a.secret, { headers: {}, socket: { remoteAddress: '7.7.7.7' } });
  startGame(ranked, room, 11);
  playOut(ranked, room);
  const rec = ranked.games.at(-1);
  assert.ok(rec.match[0] && rec.match[0].n > 0, 'the person has scored decisions');
  assert.equal(rec.match[1], null, 'bots are not scored');
  ok(`engine match (live game: ${rec.match[0].hit}/${rec.match[0].n} agree)`);
  }
}

// ---------------------------------------------------------------- trade records
{
  // the record holds the deal that was made: the offer confirmed by id, or the partner's counter
  const ranked = createRanked({ dir: tmp(), totalVp, quiet: true });
  const seats = Array.from({ length: 3 }, (_, i) => ({ name: `T${i}`, isBot: true, level: 'easy' }));
  const room = makeRoom(ranked, seats);
  startGame(ranked, room, 5);
  const s = room.game;
  s.phase = 'main'; s.current = 0; s.pending = null; s.trade = null; s.trades = [];
  for (const pl of s.players) for (const r of s.res) pl.hand[r] = 5;
  const act = (p, a) => { const r = ranked.apply(room, p, a, applyAction); assert.ok(!r.error, `${a.type}: ${r.error}`); };
  const last = () => { const t = room.rankedGame.trades.at(-1); return [t.from, t.to, t.give, t.get]; };
  act(0, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } });
  act(0, { type: 'offerTrade', give: { wool: 2 }, get: { grain: 1 } });
  const [first, second] = s.trades.map((x) => x.id);
  act(1, { type: 'respondTrade', id: second, accept: true });
  act(0, { type: 'confirmTrade', id: second, with: 1 });
  assert.deepEqual(last(), [0, 1, { wool: 2 }, { grain: 1 }], 'the offer named by id');
  act(2, { type: 'counterTrade', id: first, give: { stone: 1 }, get: { wood: 3 } });
  act(0, { type: 'confirmTrade', id: first, with: 2 });
  assert.deepEqual(last(), [0, 2, { wood: 3 }, { stone: 1 }], 'the counter');
  act(0, { type: 'offerTrade', give: { brick: 1 }, get: { grain: 1 } });
  act(1, { type: 'respondTrade', accept: true });
  act(0, { type: 'confirmTrade', with: 1 });
  assert.deepEqual(last(), [0, 1, { brick: 1 }, { grain: 1 }], 'no id: the only offer');
  assert.equal(room.rankedGame.trades.length, 3);
  ok('trade records');
}

// ---------------------------------------------------------------- formats
{
  assert.equal(formatOf(normalizeConfig({}), 4), 'base/3-4');
  assert.equal(formatOf(normalizeConfig({ modules: { seafarers: true, seaMap: 'islands' } }), 5), 'seafarers+map=islands/5-6');
  ok('formats');
}

// ---------------------------------------------------------------- HTTP API
{
  const ranked = createRanked({ dir: tmp(), totalVp, quiet: true, adminToken: 'secret-admin-token' });
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!(await ranked.http(req, res, url))) { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}/api/ranked`;
  const j = async (p, opt) => { const r = await fetch(base + p, opt); return [r.status, await r.json()]; };
  const post = (body, headers = {}) => ({ method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const [, prof] = await j('/profile', post({ name: 'Cy' }));
  assert.ok(prof.id && prof.secret);
  const [, me] = await j('/me', post({ secret: prof.secret, name: 'Cyrus' }));
  assert.equal(me.name, 'Cyrus');
  for (let i = 0; i < 40; i++) assert.equal((await j('/profile', post({ name: 'sh1t' })))[0], 400, 'an offensive name makes no profile, and trying again is free');
  assert.equal((await j('/me', post({ secret: prof.secret, name: 'f u c k' })))[0], 400);
  assert.equal((await j('/me', post({ secret: prof.secret })))[1].name, 'Cyrus', 'the old name stays');
  assert.ok((await j('/profile', post({ name: 'Dee' })))[1].secret, 'a good name still works after refusals');
  const [lbStatus, lb] = await j('/leaderboard');
  assert.equal(lbStatus, 200); assert.equal(lb.format, 'base/3-4');
  assert.equal((await j('/admin/report'))[0], 403, 'admin needs the token');
  assert.equal((await j(`/admin/report?token=${encodeURIComponent('\u00e9'.repeat('secret-admin-token'.length))}`))[0], 403, 'same length in characters, not in bytes');
  const [rs] = await j('/admin/ban', post({ id: prof.id, reason: 'x' }, { 'x-admin-token': 'secret-admin-token' }));
  assert.equal(rs, 200);
  const [, rep] = await j('/admin/report?token=secret-admin-token');
  assert.equal(rep.bans[0].id, prof.id);
  srv.close();
  ok('HTTP API');
}

// ---------------------------------------------------------------- a bot's win in a seat its player left
{
  const dir = tmp();
  const ranked = createRanked({ dir, totalVp, quiet: true });
  const a = ranked.createProfile('Gone');
  const rec = { id: 'w', t: 1, format: 'base/2', players: [a.id, 'bot:hard'], names: ['Gone', 'B'], winner: 0, vps: [10, 3], ranks: [2, 1], how: [{ road: true }, {}], trades: [], steals: [], abandons: [{ seat: 0 }] };
  fs.writeFileSync(path.join(dir, 'games.jsonl'), JSON.stringify(rec) + '\n');
  const st = createRanked({ dir, totalVp, quiet: true }).profileStats(a.id);
  assert.deepEqual([st.games, st.wins, st.winsBy.road, st.abandons], [1, 0, 0, 1]);
  const five = Array.from({ length: 5 }, (_, i) => ({ ...rec, id: 'w' + i }));
  assert.ok(!scan(five, { config: { newProfile: { minGames: 5, winShare: 0.5 } } }).some((f) => f.type === 'strong-new-profile'));
  ok('a win after leaving is not counted');
}

// ---------------------------------------------------------------- bot ratings
{
  const shipped = JSON.parse(fs.readFileSync(new URL('../ranked/anchors.json', import.meta.url), 'utf8'));
  const bots = (dir) => Object.fromEntries(createRanked({ dir, totalVp, quiet: true }).leaderboard().bots.map((b) => [b.level, b.mu]));
  assert.deepEqual(bots(tmp()), shipped, 'an empty data folder still rates the bots');
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'anchors.json'), '{"easy":900}');
  assert.deepEqual(bots(dir), { ...shipped, easy: 900 }, 'the data folder overrides');
  ok('bot ratings ship with the code');
}

// ---------------------------------------------------------------- damaged files
{
  const dir = tmp();
  const game = (id) => JSON.stringify({ id, t: 1, format: 'base/2', players: ['bot:easy', 'bot:hard'], names: ['A', 'B'], winner: 1, vps: [3, 10], ranks: [2, 1], how: [{}, {}], trades: [], steals: [], abandons: [] });
  fs.writeFileSync(path.join(dir, 'games.jsonl'), `${game('one')}\n{"id":"torn","play\n${game('two')}\n{"id":"cut`);
  fs.writeFileSync(path.join(dir, 'profiles.json'), '{"half');
  const quiet = console.error; console.error = () => {};
  const ranked = createRanked({ dir, totalVp, quiet: true });
  console.error = quiet;
  assert.deepEqual(ranked.games.map((g) => g.id), ['one', 'two'], 'only the bad lines are lost');
  assert.equal(fs.readFileSync(path.join(dir, 'profiles.json.bad'), 'utf8'), '{"half', 'the damaged file is kept');
  // The next record goes on its own line, not onto the cut one.
  const room = makeRoom(ranked, [0, 1].map((i) => ({ name: `B${i}`, isBot: true, level: 'normal' })));
  startGame(ranked, room, 9);
  playOut(ranked, room);
  console.error = () => {};
  const again = createRanked({ dir, totalVp, quiet: true });
  console.error = quiet;
  assert.deepEqual(again.games.map((g) => g.id), ['one', 'two', room.rankedGame.id]);
  ok('a damaged record costs only itself');
  // A restart from a room saved just before the last move finishes the same game once more.
  room.rankedGame.done = false;
  assert.equal(again.finish(room), null);
  assert.equal(again.games.length, 3, 'counted once');
  assert.equal(fs.readFileSync(path.join(dir, 'games.jsonl'), 'utf8').split(room.rankedGame.id).length, 2);
  assert.equal(room.rankedGame.done, true);
  ok('a replayed ending is not counted twice');
}

console.log(`RANKED OK (${n} checks)`);
