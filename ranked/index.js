// Ranked play for Tradefolk: profiles, ratings, game records, watchlist, bans.
//
// Server-side only, no dependencies. The server keeps rooms; this module keeps
// players and results. Integration (see ranked/README.md):
//   const ranked = createRanked({ dir: 'data/ranked', totalVp });
//   join:        ranked.attachProfile(seat, profileSecret, req)
//   lobby.start: const e = ranked.lobbyCheck(room); if (e) return { error: e }; ranked.onStart(room)
//   actions:     r = ranked.apply(room, p, action, applyAction, { auto })
//   host.bot:    ranked.onBotTakeover(room, seat)
//   http:        if (await ranked.http(req, res, url)) return;
//
// Storage (dir): profiles.json, bans.json, voids.json, dismissed.json,
// anchors.json (bot ratings), games.jsonl (one finished ranked game per line,
// in the bot lab's log format plus extra fields), admin-token.txt.
// Ratings are not stored: they are replayed from games.jsonl on start and after
// any void, so a voided game leaves no trace in anyone's rating.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { clientIp, ipKey, isShared, share, cleanText } from '../server/security.js';
import { bucket } from '../server/guard.js';
import { nameOk, NAME_REFUSED } from '../server/name-filter.js';
import { updateRatings, ranksFromVp, newRating, surprise, slope, conservative, isProvisional } from './rating.js';
import { scan, watchConfig, wonBy } from './watch.js';
import { scoreDecision, newTally, addScore } from './engine-match.js';
import { TERRAIN_RES, pips } from '../shared/constants.js';
import { tradesOf, focusTrade } from '../shared/engine.js';

// The calibrated bot strengths that come with the code (ranked/calibrate-bots.js writes them). Kept outside data/, so
// they are there with any data folder and in a Docker image; anchors.json in the data folder overrides them.
const DEFAULT_ANCHORS = JSON.parse(fs.readFileSync(new URL('./anchors.json', import.meta.url), 'utf8'));
const ANCHOR_SIGMA = 30;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function formatOf(config, nPlayers) {
  const m = config?.modules || {};
  const parts = Object.keys(m).filter((k) => m[k] === true).sort();
  if (m.seafarers && m.seaMap) parts.push(`map=${m.seaMap}`);
  const v = config?.variants || {};
  parts.push(...Object.keys(v).filter((k) => v[k] === true).sort());
  if (config?.vpTarget) parts.push(`vp=${config.vpTarget}`);
  const size = nPlayers <= 2 ? '2' : nPlayers <= 4 ? '3-4' : nPlayers <= 6 ? '5-6' : '7-8';
  return `${parts.length ? parts.join('+') : 'base'}/${size}`;
}

/** Value of one card of each resource on this board: rarer resources are worth more. */
export function resourceValues(board) {
  const tot = {};
  for (const h of board?.hexes || []) {
    const r = TERRAIN_RES[h.terrain];
    if (r && h.number) tot[r] = (tot[r] || 0) + pips(h.number);
  }
  const rs = Object.keys(tot);
  const avg = rs.reduce((t, r) => t + tot[r], 0) / (rs.length || 1);
  const out = {};
  for (const r of rs) out[r] = Math.round(Math.max(0.6, Math.min(1.8, avg / tot[r])) * 100) / 100;
  return out;
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return Math.round(s[Math.floor(s.length / 2)]);
};

export function createRanked({ dir, totalVp, now = () => Date.now(), adminToken = process.env.RANKED_ADMIN_TOKEN, quiet = false, watch = null, newProfile = bucket(100, 30e3) } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (n) => path.join(dir, n);
  // No file yet is normal. A damaged one is set aside, so the next save can't overwrite what is left of it.
  const readJson = (n, d) => {
    try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') {
        console.error(`${n} could not be read${n === 'watch.json' ? '' : `; kept as ${n}.bad`}`, e.message);
        if (n !== 'watch.json') try { fs.renameSync(file(n), file(n) + '.bad'); } catch {} // watch.json is written by hand and never saved over
      }
      return d;
    }
  };
  const writeJson = (n, v) => { fs.writeFileSync(file(n) + '.tmp', JSON.stringify(v, null, 1)); fs.renameSync(file(n) + '.tmp', file(n)); };

  const profiles = readJson('profiles.json', {}); // id -> {id, name, secretHash, created, devices:{hash: t}}
  const bans = readJson('bans.json', {}); // id -> {reason, at, until}
  const voids = readJson('voids.json', {}); // gameId -> {reason, at}
  const dismissed = readJson('dismissed.json', {}); // flagId -> t
  const anchors = { ...DEFAULT_ANCHORS, ...readJson('anchors.json', {}) };
  // Watchlist thresholds: public lenient defaults (watch.js), overridden by the server's private settings:
  // <dir>/watch.json (gitignored), then the RANKED_WATCH environment variable (JSON), then the `watch` option.
  let envWatch = {};
  try { envWatch = process.env.RANKED_WATCH ? JSON.parse(process.env.RANKED_WATCH) : {}; } catch { if (!quiet) console.error('ranked: RANKED_WATCH is not valid JSON; ignored'); }
  const merge = (...xs) => xs.reduce((a, x) => { for (const k of Object.keys(x || {})) a[k] = { ...(a[k] || {}), ...x[k] }; return a; }, {});
  const watchCfg = watchConfig(merge(readJson('watch.json', {}), envWatch, watch));
  // One game per line. A line that can't be read (a write cut short) is left in the file and skipped.
  const games = [];
  let torn = false; // the file doesn't end in a newline, so the next record must start one
  try {
    const text = fs.readFileSync(file('games.jsonl'), 'utf8');
    torn = !!text && !text.endsWith('\n');
    text.split('\n').forEach((line, i) => {
      if (!line) return;
      try {
        const rec = JSON.parse(line);
        if (!Array.isArray(rec?.players)) throw new Error('not a game record');
        games.push(rec);
      } catch (e) { console.error(`games.jsonl line ${i + 1} skipped`, e.message); }
    });
  } catch (e) { if (e.code !== 'ENOENT') console.error('games.jsonl could not be read', e.message); }

  if (!adminToken) {
    adminToken = readJson('admin-token.json', null)?.token;
    if (!adminToken) {
      adminToken = crypto.randomBytes(18).toString('base64url');
      writeJson('admin-token.json', { token: adminToken });
      try { fs.chmodSync(file('admin-token.json'), 0o600); } catch {}
      if (!quiet) console.log(`[ranked] admin token written to ${file('admin-token.json')}`);
    }
  }

  // ---------------------------------------------------------------- ratings (replayed)
  let ratings = new Map(); // `${format}|${pid}` -> {mu, sigma, games}
  let history = new Map(); // pid -> [{game, t, format, mu, sigma, place, n, vp}]
  let flags = null; // the watchlist, worked out when the admin report asks for it (null: something changed)
  const boards = new Map(); // format -> { t, board }: leaderboards made since the last change
  const stale = () => { flags = null; boards.clear(); };

  const key = (format, pid) => `${format}|${pid}`;
  const ratingOf = (format, pid) => {
    if (pid.startsWith('bot:')) return { mu: anchors[pid.slice(4)] ?? 1300, sigma: ANCHOR_SIGMA, fixed: true, games: 0 };
    return ratings.get(key(format, pid)) || { ...newRating(), games: 0 };
  };

  function applyRecord(rec) {
    stale();
    const before = rec.players.map((pid) => ratingOf(rec.format, pid));
    const ranks = rec.ranks;
    const after = updateRatings(before, ranks);
    rec.players.forEach((pid, i) => {
      if (pid.startsWith('bot:')) return;
      const r = { ...after[i], games: (before[i].games || 0) + 1 };
      ratings.set(key(rec.format, pid), r);
      if (!history.has(pid)) history.set(pid, []);
      history.get(pid).push({ game: rec.id, t: rec.t, format: rec.format, mu: Math.round(r.mu), sigma: Math.round(r.sigma), place: ranks[i], n: rec.players.length, vp: rec.vps[i] });
    });
    return { before, after };
  }

  function replay() {
    ratings = new Map();
    history = new Map();
    for (const rec of games) if (!voids[rec.id]) applyRecord(rec);
    stale();
  }

  function rescan() {
    const names = Object.fromEntries(Object.values(profiles).map((p) => [p.id, p.name]));
    flags = scan(games.filter((g) => !voids[g.id]), { names, config: watchCfg }).filter((f) => !dismissed[f.id]);
    return flags;
  }

  // ---------------------------------------------------------------- profiles
  function createProfile(name) {
    const id = crypto.randomBytes(6).toString('base64url');
    const secret = crypto.randomBytes(24).toString('base64url');
    profiles[id] = { id, name: cleanName(name), secretHash: sha(secret), created: now(), devices: {} };
    byHash.set(profiles[id].secretHash, profiles[id]);
    writeJson('profiles.json', profiles);
    return { id, secret, name: profiles[id].name };
  }
  const cleanName = (n) => cleanText(n, 20) || 'Player';
  // Names saved before the filter stay in the files, but players see 'Player' (admin pages show the real one).
  const seen = new Map();
  const shown = (n) => { if (typeof n !== 'string') return n; if (!seen.has(n)) { if (seen.size > 50000) seen.clear(); seen.set(n, nameOk(n) ? n : 'Player'); } return seen.get(n); };
  const byHash = new Map(Object.values(profiles).map((p) => [p.secretHash, p]));
  const bySecret = (secret) => (secret ? byHash.get(sha(secret)) || null : null);
  const isBanned = (id) => {
    const b = bans[id];
    return !!b && (!b.until || b.until > now());
  };
  // Profiles that never finished a ranked game are forgotten after 60 days, so names made by the thousand don't stay.
  const MAX_PROFILES = 20000, UNUSED = 60 * 864e5;
  function tidy() {
    const used = new Set(games.flatMap((g) => g.players)); let gone = 0;
    for (const p of Object.values(profiles)) if (!used.has(p.id) && !bans[p.id] && now() - p.created > UNUSED) { byHash.delete(p.secretHash); delete profiles[p.id]; gone++; }
    if (gone) writeJson('profiles.json', profiles);
    return gone;
  }
  tidy(); setInterval(tidy, 864e5 / 2).unref();
  // New profiles per address: 5 at once, then one every 10 minutes (the server's /api limit allows 20 a second).
  const PROFILE_BURST = 5, PROFILE_EVERY = 10 * 60e3, newProfiles = new Map();
  function profileAllowed(ip, t = Date.now()) {
    const most = share(PROFILE_BURST, ip), every = PROFILE_EVERY / share(1, ip); // more where one address stands for everybody
    const b = newProfiles.get(ip) || { tokens: most, t };
    b.tokens = Math.min(most, b.tokens + (t - b.t) / every); b.t = t;
    if (newProfiles.size > 50000) newProfiles.clear(); // a bound on memory; worst case a burst resets
    newProfiles.set(ip, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1; return true;
  }
  function deviceOf(req) {
    if (!req) return null;
    const h = req.headers || {};
    const ip = clientIp(req); // proxy headers only from a trusted proxy (server/security.js), so a client can't pick its own address
    if (isShared(ip)) return null; // everybody's address: it says nothing about who this is
    return sha(`${ip}|${h['user-agent'] || ''}`).slice(0, 16);
  }

  /** Link a room seat to a ranked profile. Returns {ok} or {error}. */
  function attachProfile(seat, secret, req) {
    const p = bySecret(secret);
    if (!p) return { error: 'Unknown profile' };
    if (isBanned(p.id)) return { error: 'This profile is banned from ranked games' };
    seat.profileId = p.id;
    const d = deviceOf(req);
    if (d) { const known = now() - p.devices[d] < 36e5; seat.device = d; if (!known) { p.devices[d] = now(); writeJson('profiles.json', profiles); } } // the time to the hour is enough
    return { ok: true, id: p.id, name: shown(p.name) };
  }

  // ---------------------------------------------------------------- game lifecycle
  function lobbyCheck(room) {
    if (!room.ranked) return null;
    const humans = room.seats.filter((s) => !s.isBot);
    if (!humans.length) return 'A ranked game needs at least one player';
    if (humans.some((s) => !s.profileId)) return 'Every player needs a ranked profile';
    const ids = humans.map((s) => s.profileId);
    if (new Set(ids).size !== ids.length) return 'One profile is in two seats';
    if (ids.some(isBanned)) return 'A banned profile is seated';
    const devs = humans.map((s) => s.device).filter(Boolean);
    if (new Set(devs).size !== devs.length) return 'Two ranked seats are on the same device';
    return null;
  }

  function onStart(room) {
    if (!room.ranked || !room.game) return;
    const s = room.game;
    room.rankedGame = {
      id: crypto.randomBytes(8).toString('base64url'),
      format: formatOf(s.config, s.players.length),
      startedAt: now(),
      seats: room.seats.map((st) => ({ pid: st.isBot ? `bot:${st.level || 'normal'}` : st.profileId, name: st.name, device: st.isBot ? null : st.device || null })),
      values: resourceValues(s.board),
      trades: [], steals: [], abandons: [], afk: room.seats.map(() => 0), times: room.seats.map(() => []),
      match: room.seats.map(() => newTally()), // agreement with SamBot per seat (engine-match.js)
      lastActAt: now(), done: false,
    };
  }

  /** Wraps engine applyAction for ranked rooms; records what the watchlist needs. */
  function apply(room, p, action, applyFn, { auto = false } = {}) {
    const g = room.rankedGame;
    const s = room.game;
    if (!g || g.done || !s) return applyFn(s, p, action);
    let ev = null;
    const vp = (i) => (totalVp ? totalVp(s, i) : s.players[i].vp || 0);
    // The offer and deal the engine will settle: the one named by id (else the player's oldest), and the partner's counter if they made one.
    const tr = action?.type === 'confirmTrade' ? (action.id != null ? tradesOf(s).find((x) => x.id === action.id) : focusTrade(s, p)) : null;
    if (tr) {
      const o = action.with;
      const deal = tr.responses?.[o] === 'counter' && tr.counters?.[o] ? tr.counters[o] : tr; // counters are in the offerer's terms
      const others = s.players.map((_, i) => i).filter((i) => i !== p && i !== o);
      ev = ['trade', { turn: s.turn, from: p, to: o, give: { ...deal.give }, get: { ...deal.get }, vpFrom: vp(p), vpTo: vp(o), maxOtherVp: Math.max(0, ...others.map(vp)) }];
    } else if (action?.type === 'steal') {
      ev = ['steal', { turn: s.turn, thief: p, victim: action.victim }];
    }
    const seat = room.seats[p];
    const person = seat && !seat.isBot && !seat.botFor && !auto;
    const sc = person && g.match ? scoreDecision(s, p, action, g.id, { minGap: watchCfg.match.minGap }) : null; // before the move: SamBot sees the same position
    const t = now();
    const r = applyFn(s, p, action);
    if (r && !r.error) {
      if (ev) g[ev[0] === 'trade' ? 'trades' : 'steals'].push(ev[1]);
      if (sc) addScore(g.match[p], sc);
      if (auto) g.afk[p]++;
      else if (seat && !seat.isBot && !seat.botFor) g.times[p].push(Math.min(120000, t - g.lastActAt));
      g.lastActAt = t;
      if (s.phase === 'over') finish(room);
    }
    return r;
  }

  function onBotTakeover(room, seatIdx) {
    const g = room.rankedGame;
    const s = room.game;
    if (!g || g.done || !s || !g.seats[seatIdx] || g.seats[seatIdx].pid.startsWith('bot:')) return;
    if (g.abandons.some((a) => a.seat === seatIdx)) return;
    const vps = s.players.map((_, i) => (totalVp ? totalVp(s, i) : s.players[i].vp || 0));
    g.abandons.push({ seat: seatIdx, turn: s.turn, vp: vps[seatIdx], last: vps[seatIdx] === Math.min(...vps) });
  }

  function finish(room) {
    const g = room.rankedGame;
    const s = room.game;
    if (!g || g.done) return null;
    // games.jsonl is written at once, the room a moment later: after a hard stop the ending is played again.
    if (games.some((x) => x.id === g.id)) { g.done = true; return null; }
    const n = s.players.length;
    const vps = s.players.map((_, i) => (totalVp ? totalVp(s, i) : s.players[i].vp || 0));
    let ranks = ranksFromVp(vps, s.winner);
    // A player who left finishes last (tied with anyone else who left).
    const left = new Set(g.abandons.map((a) => a.seat));
    if (left.size) {
      const stay = ranks.map((r, i) => (left.has(i) ? Infinity : r));
      ranks = stay.map((r) => (r === Infinity ? n : 1 + stay.filter((x) => x < r).length));
    }
    const how = s.players.map((pl, i) => {
      let cities = 0;
      let settlements = 0;
      for (const v in s.buildings) {
        const b = s.buildings[v];
        if (b.p !== i) continue;
        if (b.kind === 'city') cities++;
        else if (b.kind === 'settlement') settlements++;
      }
      return { road: s.awards?.longestRoad === i, army: s.awards?.largestArmy === i, vp_cards: pl.dev.filter((c) => c.type === 'victoryPoint').length, cities, settlements };
    });
    const players = g.seats.map((x) => x.pid);
    const before = players.map((pid) => ratingOf(g.format, pid));
    const rec = {
      id: g.id, t: now(), format: g.format, tag: `hexstead:${g.format}`, vpTarget: s.vpTarget,
      players, names: g.seats.map((x) => x.name), winner: s.winner, vps, ranks, how, turns: s.turn,
      trades: g.trades, steals: g.steals, abandons: g.abandons, afk: g.afk,
      medianMs: g.times.map(median), decisions: g.times.map((x) => x.length),
      devices: g.seats.map((x) => x.device), values: g.values,
      match: g.match ? g.match.map((m, i) => (g.seats[i].pid.startsWith('bot:') || !m.n ? null : m)) : undefined,
      surprise: players.map((pid, i) => (pid.startsWith('bot:') ? null : surprise(before, ranks, i))),
      durationMs: now() - g.startedAt,
    };
    try { fs.appendFileSync(file('games.jsonl'), (torn ? '\n' : '') + JSON.stringify(rec) + '\n'); } catch (e) { torn = true; throw e; }
    torn = false;
    g.done = true;
    games.push(rec);
    const { after } = applyRecord(rec);
    room.rankedResult = players.map((pid, i) => (pid.startsWith('bot:') ? null : {
      pid, place: ranks[i], before: Math.round(before[i].mu), after: Math.round(after[i].mu), sigma: Math.round(after[i].sigma),
    }));
    return rec;
  }

  // ---------------------------------------------------------------- queries
  function profileStats(pid) {
    const p = profiles[pid];
    if (!p) return null;
    const mine = games.filter((g) => !voids[g.id] && g.players.includes(pid));
    const seat = (g) => g.players.indexOf(pid);
    const wins = mine.filter((g) => wonBy(g) === seat(g));
    const formats = {};
    for (const [k, r] of ratings) {
      const [format, id] = k.split('|');
      if (id === pid) formats[format] = { mu: Math.round(r.mu), sigma: Math.round(r.sigma), games: r.games, provisional: isProvisional(r, r.games) };
    }
    const hist = history.get(pid) || [];
    const byFormat = (f) => hist.filter((h) => h.format === f).map((h) => h.mu);
    for (const f in formats) {
      const ys = byFormat(f);
      formats[f].trend = Math.round(slope(ys.slice(-20)) * 10) / 10; // rating points per game, last 20 games
      formats[f].best = Math.max(...ys);
      formats[f].playsLike = nearestBot(formats[f].mu);
    }
    const tradesMade = mine.reduce((t, g) => t + g.trades.filter((tr) => tr.from === seat(g) || tr.to === seat(g)).length, 0);
    return {
      id: pid, name: shown(p.name), banned: isBanned(pid) ? bans[pid] : null, created: p.created,
      games: mine.length, wins: wins.length,
      avgPlace: mine.length ? +(mine.reduce((t, g) => t + g.ranks[seat(g)], 0) / mine.length).toFixed(2) : null,
      avgVp: mine.length ? +(mine.reduce((t, g) => t + g.vps[seat(g)], 0) / mine.length).toFixed(1) : null,
      winsBy: {
        road: wins.filter((g) => g.how[seat(g)].road).length,
        army: wins.filter((g) => g.how[seat(g)].army).length,
        vpCards: wins.filter((g) => g.how[seat(g)].vp_cards > 0).length,
      },
      tradesPerGame: mine.length ? +(tradesMade / mine.length).toFixed(1) : 0,
      abandons: mine.filter((g) => g.abandons.some((a) => a.seat === seat(g))).length,
      formats, history: hist,
    };
  }

  function nearestBot(mu) {
    let best = null;
    for (const [lvl, a] of Object.entries(anchors)) if (!best || Math.abs(a - mu) < Math.abs(best[1] - mu)) best = [lvl, a];
    return best ? best[0] : null;
  }

  function leaderboard(format = 'base/3-4') {
    const had = boards.get(format);
    if (had && now() - had.t < 60e3) return had.board; // a minute: a ban can run out
    const rows = [];
    for (const [k, r] of ratings) {
      const [f, pid] = k.split('|');
      if (f !== format || isBanned(pid) || !profiles[pid]) continue;
      const ys = (history.get(pid) || []).filter((h) => h.format === f).map((h) => h.mu);
      rows.push({ id: pid, name: shown(profiles[pid].name), mu: Math.round(r.mu), sigma: Math.round(r.sigma), games: r.games, provisional: isProvisional(r, r.games), trend: Math.round(slope(ys.slice(-20)) * 10) / 10, score: conservative(r) });
    }
    rows.sort((a, b) => (a.provisional - b.provisional) || b.score - a.score);
    rows.forEach((r, i) => { r.rank = i + 1; delete r.score; });
    const board = { format, rows, bots: Object.entries(anchors).map(([level, mu]) => ({ level, mu })) };
    if (boards.size > 200) boards.clear(); // the format comes from the address
    boards.set(format, { t: now(), board });
    return board;
  }

  const formats = () => [...new Set(games.filter((g) => !voids[g.id]).map((g) => g.format))];

  // ---------------------------------------------------------------- admin
  function ban(id, reason = '', days = null) {
    if (!profiles[id]) return { error: 'Unknown profile' };
    bans[id] = { reason: String(reason).slice(0, 200), at: now(), until: days ? now() + days * 86400000 : null };
    writeJson('bans.json', bans); stale();
    return { ok: true };
  }
  function unban(id) { delete bans[id]; writeJson('bans.json', bans); stale(); return { ok: true }; }
  function voidGame(gameId, reason = '') {
    if (!games.some((g) => g.id === gameId)) return { error: 'Unknown game' };
    voids[gameId] = { reason: String(reason).slice(0, 200), at: now() };
    writeJson('voids.json', voids);
    replay();
    return { ok: true };
  }
  function unvoidGame(gameId) { delete voids[gameId]; writeJson('voids.json', voids); replay(); return { ok: true }; }
  function dismiss(flagId) { dismissed[flagId] = now(); writeJson('dismissed.json', dismissed); stale(); return { ok: true }; }
  function setAnchors(next) { Object.assign(anchors, next); writeJson('anchors.json', anchors); replay(); return { ok: true }; }
  function report() {
    return {
      flags: flags || rescan(),
      bans: Object.entries(bans).map(([id, b]) => ({ id, name: profiles[id]?.name, ...b, active: isBanned(id) })),
      voids,
      sharedDevices: sharedDevices(),
      counts: { profiles: Object.keys(profiles).length, games: games.length, voided: Object.keys(voids).length },
    };
  }
  function sharedDevices() {
    const byDev = {};
    for (const p of Object.values(profiles)) for (const d of Object.keys(p.devices || {})) (byDev[d] ||= []).push(p.id);
    return Object.values(byDev).filter((ids) => ids.length > 1).map((ids) => ids.map((id) => ({ id, name: profiles[id].name })));
  }

  // ---------------------------------------------------------------- HTTP
  const send = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
  const readBody = (req) => new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
  });
  const isAdmin = (req, url) => {
    const t = req.headers['x-admin-token'] || url.searchParams.get('token') || '';
    const a = Buffer.from(t), b = Buffer.from(adminToken); // byte lengths: timingSafeEqual throws when they differ
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };

  /** Handles /api/ranked/*; returns true if it answered. */
  async function http(req, res, url) {
    const pn = url.pathname;
    if (!pn.startsWith('/api/ranked/')) return false;
    const route = pn.slice('/api/ranked/'.length);
    const GET = req.method === 'GET';
    if (GET && route === 'leaderboard') return send(res, 200, { ...leaderboard(url.searchParams.get('format') || 'base/3-4'), formats: formats() }), true;
    if (GET && route.startsWith('profile/')) {
      const st = profileStats(decodeURIComponent(route.slice(8)));
      return send(res, st ? 200 : 404, st || { error: 'Unknown profile' }), true;
    }
    if (GET && route === 'games') {
      const pid = url.searchParams.get('profile');
      const list = games.filter((g) => !voids[g.id] && (!pid || g.players.includes(pid))).slice(-50).reverse()
        .map((g) => ({ id: g.id, t: g.t, format: g.format, names: g.names.map(shown), players: g.players, vps: g.vps, ranks: g.ranks, winner: g.winner, turns: g.turns }));
      return send(res, 200, { games: list }), true;
    }
    if (req.method === 'POST' && route === 'profile') {
      const b = await readBody(req);
      if (!nameOk(cleanName(b.name))) return send(res, 400, { error: NAME_REFUSED }), true; // before the limit, so another try costs nothing
      if (Object.keys(profiles).length >= MAX_PROFILES || !profileAllowed(ipKey(clientIp(req))) || !newProfile()) return send(res, 429, { error: 'Too many new profiles from here; try again later' }), true;
      return send(res, 200, createProfile(b.name)), true;
    }
    if (req.method === 'POST' && route === 'me') {
      const b = await readBody(req);
      const p = bySecret(b.secret);
      if (!p) return send(res, 404, { error: 'Unknown profile' }), true;
      if (typeof b.name === 'string' && b.name.trim() && !nameOk(cleanName(b.name))) return send(res, 400, { error: NAME_REFUSED }), true;
      if (typeof b.name === 'string' && b.name.trim()) { p.name = cleanName(b.name); writeJson('profiles.json', profiles); stale(); }
      return send(res, 200, profileStats(p.id)), true;
    }
    if (route.startsWith('admin/')) {
      if (!isAdmin(req, url)) return send(res, 403, { error: 'Admin token required' }), true;
      const op = route.slice(6);
      if (GET && op === 'report') return send(res, 200, report()), true;
      if (req.method === 'POST') {
        const b = await readBody(req);
        const r = op === 'ban' ? ban(b.id, b.reason, b.days)
          : op === 'unban' ? unban(b.id)
            : op === 'void' ? voidGame(b.gameId, b.reason)
              : op === 'unvoid' ? unvoidGame(b.gameId)
                : op === 'dismiss' ? dismiss(b.flagId)
                  : op === 'anchors' ? setAnchors(b.anchors || {})
                    : { error: 'Unknown admin action' };
        return send(res, r.error ? 400 : 200, r), true;
      }
    }
    return send(res, 404, { error: 'Not found' }), true;
  }

  const botStrength = (level) => anchors[level] ?? null;
  /** How strong the player in a seat is thought to be: a bot's calibrated rating, a person's own once they have played this format; otherwise null. */
  function strength(room, i) {
    const st = room.seats[i];
    if (st.isBot && !st.botFor) return botStrength(st.level || 'normal');
    const r = st.profileId ? ratingOf(formatOf(room.config, room.seats.length), st.profileId) : null;
    return r?.games ? r.mu : null;
  }

  /** What the room payload can show about ranked play. */
  function roomInfo(room) {
    if (!room.ranked) return null;
    const format = room.rankedGame?.format || formatOf(room.config, room.seats.length);
    return {
      format,
      seats: room.seats.map((st) => {
        if (st.isBot) return { bot: st.level || 'normal', mu: anchors[st.level || 'normal'] ?? null };
        if (!st.profileId) return null;
        const r = ratingOf(format, st.profileId);
        return { id: st.profileId, mu: Math.round(r.mu), provisional: isProvisional(r, r.games || 0) };
      }),
      result: room.rankedResult || null,
    };
  }

  replay();
  return {
    createProfile, attachProfile, bySecret, lobbyCheck, onStart, apply, onBotTakeover, finish, strength, botStrength,
    profileStats, leaderboard, formats, report, ban, unban, voidGame, unvoidGame, dismiss, setAnchors,
    http, roomInfo, isBanned, get adminToken() { return adminToken; }, get games() { return games; },
  };
}
