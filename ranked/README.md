# Ranked play

Server-side module for rated games: profiles, ratings, game records, a watchlist
for suspicious patterns, bans and voids. No dependencies. Tests: `node test/ranked.test.js`.

- `rating.js`: Weng-Lin Bayesian ratings (Plackett-Luce, the OpenSkill method). Each player has a
  rating and an uncertainty, updated from the finishing order (winner, then by points; ties allowed).
  Elo-like scale, starting at 1500. Bot seats use fixed ratings (anchors), so human ratings sit on
  the same scale as the bots.
- `index.js`: `createRanked({ dir, totalVp })`: profiles, lobby checks, game recording, rating
  replay, stats and history, leaderboard, admin actions, HTTP API.
- `engine-match.js`: for each clear choice a person makes in a ranked game, whether SamBot (level 10, max) would make the same one. The chess-site check for engine help.
- `watch.js`: watchlist detectors. They only raise flags; an admin decides.
- `calibrate-bots.js`: plays the bot levels against each other and writes `anchors.json`
  (hard is pinned at 1500, which matches the bot lab's AlphaBeta = 1500 scale). It runs in parallel
  at low priority. `--levels easy,normal,hard,sam1,...,sam10` includes SamBot's strength levels
  (`shared/sambot`). A ranked bot seat's anchor key is its level id, so SamBot seats must use the
  level ids `sam1`..`sam10`.

## Rules

- Ladders are separate per format: rules (expansions, variants, VP target) plus table size
  (2, 3-4, 5-6, 7-8). The default leaderboard is `base/3-4`.
- Every human seat needs a profile, one seat per profile and per device. Banned profiles cannot sit.
- A player who leaves (seat handed to a bot) finishes last. Moves the server makes for an idle
  player are counted (`afk`).
- Ratings are replayed from `games.jsonl` on start and after any void. A voided game no longer
  affects anyone's rating.
- Profiles have no password. The browser keeps a secret and the server stores only its hash.
  Signing in with Discord could later attach to the same profile ids.

## Watchlist

Flags are for an admin to review on the admin page. Nothing is banned or voided automatically: only the
admin's ban, void and dismiss actions do that. Every check looks at long runs of games, because Catan is
played loosely (odd openings, trade sprees, mood swings): one strange game or one burst never flags
anyone. Erratic play only lowers agreement with the bot, so it can never cause an engine flag.

| flag | what it looks for (setting group) |
|---|---|
| same-device | two ranked profiles at one table from the same device |
| feeding | many lopsided trades from one player to the same partner, spread over several games (`feeding`) |
| gift-trade | trades giving far more than they get, to the same partner, in several different games (`gift`) |
| kingmaking | favorable trades to the same leader near the win, in several different games (`kingmaking`) |
| win-trading | one of a pair wins most of their shared games while trade value flows to them (`winTrading`) |
| never-robs | many steals over many shared games, never from one particular player (`neverRobs`) |
| strong-new-profile | a very high win share over a profile's first games: a second account, or simply strong (`newProfile`) |
| above-rating | finishing far above the rating's prediction over many games; finishing below is never flagged (`aboveRating`) |
| abandons | left several of the last ranked games, worse if in last place (`abandons`) |
| fast-play | bot-fast decisions in several of the last 10 games (`fastPlay`) |
| engine-match | over many games, the player's clear choices (placements, robber, steals, discards where SamBot's best choice is clearly ahead) are nearly always SamBot's (`match`, `engine-match.js`) |
| match-rise | a large, sustained rise in agreement with SamBot compared with the profile's own earlier games; only a rise counts (`rise`) |

### Private settings

`watch.js` holds lenient public defaults (`DEFAULTS`). The server runs with its own values, which are not
published: a cheater who knows the exact line can aim just under it. They are read, each overriding the
last, from:

1. `data/ranked/watch.json` (gitignored with the rest of `data/ranked/`, so a `git archive` export never includes it);
2. the `RANKED_WATCH` environment variable, as JSON;
3. the `watch` option of `createRanked`.

Each is an object of setting groups, and only the keys given change, e.g. `{ "match": { "flag": 0.9 } }`:

- `match`: `games`, `minDecisions`, `flag`, `high`, `minGap` (how far SamBot's best choice must lead the next, in win probability, for a decision to count)
- `rise`: `early`, `recent`, `minDecisions`, `z`, `minRise`, `minRate`
- `feeding`: `lopsided`, `games`, `ratio`; `gift`: `ratio`, `games`; `kingmaking`: `within`, `games`
- `winTrading`: `games`, `winShare`; `neverRobs`: `steals`, `games`
- `newProfile`: `minGames`, `maxGames`, `winShare`; `aboveRating`: `games`, `z`
- `fastPlay`: `ms`, `decisions`, `games`; `abandons`: `window`, `count`

## Server integration (server.js)

```js
// after the engine import (engine exports totalVp)
const { createRanked } = await import('./ranked/index.js');
const ranked = createRanked({ dir: path.join(ROOT, 'data', 'ranked'), totalVp });

// request handler, before other /api routes
if (await ranked.http(req, res, url)) return;

// create/join: the client sends its profile secret
if (body.profile) { const r = ranked.attachProfile(seat, body.profile, req); if (r.error && room.ranked) return { error: r.error }; }

// lobby: host toggles ranked before the start
if (t === 'lobby.ranked') { if (!host || room.game) return { error: 'host only' }; room.ranked = !!a.on; return { ok: true }; }

// lobby.start, before createGame:   const e = ranked.lobbyCheck(room); if (e) return { error: e };
// lobby.start, after createGame:    ranked.onStart(room);

// every applyAction(room.game, p, a) becomes:
r = ranked.apply(room, p, a, applyAction);              // human and bot moves
r = ranked.apply(room, p, fb, applyAction, { auto: true }); // moves the timer makes for an idle human

// host.bot, when a human seat is handed to a bot mid-game (before flipping isBot):
ranked.onBotTakeover(room, a.seat);

// room payload
room: { ..., ranked: ranked.roomInfo(room) }   // format, per-seat ratings, rating changes after the game
```

## HTTP API

| method | path | body / query | returns |
|---|---|---|---|
| POST | /api/ranked/profile | `{name}` | `{id, secret, name}` (client stores the secret) |
| POST | /api/ranked/me | `{secret, name?}` | own stats; renames if `name` given |
| GET | /api/ranked/leaderboard | `?format=base/3-4` | rows, bot anchors, formats played |
| GET | /api/ranked/profile/:id | | stats, per-format rating, trend, best, nearest bot level, history |
| GET | /api/ranked/games | `?profile=` | last 50 games |

The admin routes answer 404 on the game's port. The admin app (`server/admin.js`) serves them on its own port, by default
3901 on localhost (`ADMIN_PORT`, `ADMIN_BIND`, `ADMIN_HOST`), and passes them on to `ranked.http`:

| method | path (admin app) | body | returns |
|---|---|---|---|
| GET | /api/report | `x-admin-token` header | flags, bans, voids, shared devices |
| POST | /api/ranked/{ban,unban,void,unvoid,dismiss} | `{id, reason, days}` / `{gameId}` / `{flagId}` | |

`ranked.http` also knows `anchors` (`{anchors}`); the admin app does not offer it.

The admin token comes from `RANKED_ADMIN_TOKEN`, or is generated into `data/ranked/admin-token.json`.

## Client screens still to build

Profile creation (name, stored secret), a Ranked switch in the lobby with rating badges per seat,
a rating-change panel after the game, a leaderboard, a profile page (rating history chart, trend,
win conditions, "plays like" bot level). The admin page is `admin/`.
Player-facing words come from `shared/names.js` (see docs/WRITING.md).

## Bot lab

`games.jsonl` uses the lab's game-log fields (`players`, `winner`, `vps`, `how`, `turns`), so the
lab can rate everyone together: `catanai$ $PY src/arena.py ratings --log hexstead --rank`.
