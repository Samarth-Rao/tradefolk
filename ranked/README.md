# Ranked play

Server-side module for rated games: profiles, ratings, game records, a watchlist
for suspicious patterns, bans and voids. No dependencies. Tests: `node test/ranked.test.js`.

- `rating.js`: Weng-Lin Bayesian ratings (Plackett-Luce, the OpenSkill method). Each player has a
  rating and an uncertainty, updated from the finishing order (winner, then by points; ties allowed).
  Elo-like scale, starting at 1500. Bot seats use fixed ratings (anchors), so human ratings sit on
  the same scale as the bots.
- `index.js`: `createRanked({ dir, totalVp })`: profiles, lobby checks, game recording, rating
  replay, stats and history, leaderboard, admin actions, HTTP API.
- `engine-match.js`: for each choice a person makes in a ranked game, whether SamBot (level 10, max) would make the same one. The chess-site check for engine help.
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

| flag | what it looks for |
|---|---|
| same-device | two ranked profiles at one table from the same device |
| feeding | 3+ lopsided trades from one player to the same player across games |
| win-trading | one of a pair wins 75%+ of their shared games while trade value flows to them |
| gift-trade | a trade where one side gives about 4x what it gets, or gets nothing |
| kingmaking | a favorable trade to someone within 2 points of winning who is leading |
| never-robs | 8+ steals in shared games, never from one particular player |
| strong-new-profile | 60%+ wins over the first 5-14 games (second account, or simply strong) |
| above-rating / below-rating | results far from what ratings predict over the last 6-10 games |
| abandons | left 2+ of the last 10 ranked games, worse if in last place |
| fast-play | under 0.7 s per decision across a whole game |
| engine-match | over the last 10 games, 75%+ of placements, robber moves, steals and discards are the ones SamBot would make (high at 85%). People and the site's bots agree 35-45%; copying SamBot gives 82-91% (`engine-match.js`) |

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
| GET | /api/ranked/admin/report | `x-admin-token` header | flags, bans, voids, shared devices |
| POST | /api/ranked/admin/{ban,unban,void,unvoid,dismiss,anchors} | `{id, reason, days}` / `{gameId}` / `{flagId}` / `{anchors}` | |

The admin token comes from `RANKED_ADMIN_TOKEN`, or is generated into `data/ranked/admin-token.json`.

## Client screens still to build

Profile creation (name, stored secret), a Ranked switch in the lobby with rating badges per seat,
a rating-change panel after the game, a leaderboard, a profile page (rating history chart, trend,
win conditions, "plays like" bot level), and an admin page (watchlist, ban/unban, void, dismiss).
Player-facing words come from `shared/names.js` (see docs/WRITING.md).

## Bot lab

`games.jsonl` uses the lab's game-log fields (`players`, `winner`, `vps`, `how`, `turns`), so the
lab can rate everyone together: `catanai$ $PY src/arena.py ratings --log hexstead --rank`.
