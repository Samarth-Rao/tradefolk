# Tradefolk

A free, open multiplayer hex-island building and trading game for **2-8 players**, played in the browser.
Classic "settle, harvest, trade" rules with every expansion built in, free, and scaling to 8 players.

No accounts and no installs for your friends: you run it, send a link in your group chat, and everyone plays in their browser
(phones work too).

## Play with friends (2 minutes)

Requires [Node.js](https://nodejs.org) 20+ and `cloudflared` (`brew install cloudflared`), both free.

```bash
npm run share
```

This starts the game server and opens a free public tunnel, then prints a link like
`https://something-random.trycloudflare.com` and opens it for you. Then:

1. Enter your name and click **Create game**.
2. Copy the invite link from the lobby and paste it into your group chat.
3. Friends open it, type a name, and take a seat. As host, you pick expansions and variants, add bots if you like, and press **Start**.

Keep the terminal open while you play. The link changes each time you run `npm run share`. Games are saved to
`data/rooms.json`, so if you restart, everyone can rejoin the same room link and pick up where they left off.

If someone drops out, they can just reopen the link, because their seat is remembered in their browser. The host can also hand any seat to
a bot (robot button on the player card), or take it back.

### Always-on link (optional)

To get a permanent URL that works when your computer is off, deploy the repo to any Node host:

- **Render (free):** push this folder to GitHub, then on render.com choose *New → Blueprint* and pick the repo (`render.yaml` is included).
  The free tier sleeps when idle and takes about 30s to wake on the first visit.
- **Fly.io / Railway / any VPS:** a `Dockerfile` is included (`docker build -t tradefolk . && docker run -p 3000:3000 tradefolk`).

On a host, set `PUBLIC_URL` if invite links should use a custom domain. Behind a host's load balancer (Render, Fly,
Railway, nginx on another machine) also set `TRUST_PROXY=1`, so rate limits see each player's address instead of the
balancer's. Don't set it when people connect to the server directly, or they could pretend to be anyone.

### Sign-in (optional)

Guests never need an account. Signing in keeps a name and lets a player take their seat back from another device.
Players sign in with Discord or Google; the server stores no passwords and no email addresses.

1. Create an app at the [Discord developer portal](https://discord.com/developers/applications) (OAuth2 section) and/or a
   Google Cloud OAuth client of type *Web application*.
2. Add the redirect URI `<PUBLIC_URL>/auth/discord/callback` (or `/auth/google/callback`). For testing on your own
   computer, `http://localhost:3000/auth/discord/callback` works too.
3. Start the server with `PUBLIC_URL` and the pair for each provider: `DISCORD_CLIENT_ID` + `DISCORD_CLIENT_SECRET`,
   `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`. A provider without both is simply not offered.

Sign-in needs a fixed address, because providers only send people back to redirect URIs registered in advance. The
`npm run share` link changes every run, so use a host (or a named Cloudflare tunnel) for it. Accounts and sessions are
kept in `data/auth/`; on hosts without a persistent disk (Render's free tier) everyone is signed out on each restart.

### Safety limits

The server is built to sit on the open internet: per-address rate limits on new rooms, joins, game actions, chat and
room-code guessing; caps on waiting lobbies, rooms and live connections; strict security headers; player colours
limited to the palette and names and chat cleaned of control characters; cross-site requests refused. A host can
lock a room with a password (kept only as a hash; outsiders see nothing of a locked room, and guesses are limited). `MAX_ROOMS`
(default 3000) and `MAX_CONNECTIONS` (default 4000) can be changed with environment variables.

### Local only
`npm start` serves at http://localhost:3000 (players on the same Wi-Fi can use your LAN IP).

## Renaming things

Every name in the game (resources, buildings, cards, the robber, expansions, even the game title) comes from
one file: **`shared/names.js`**. Change a value there, restart the server, reload the page, and it changes everywhere
(board, buttons, cards, log, rules tab). Names can reference each other, e.g. `robberFlees: '{robber} Flees'`.
Text in the code refers to names by key (`'{a:settlement}'`, `'{city+s}'`), never by the word itself. The names in this
README are the defaults.

## The game

The rules follow the official base game and expansions one-for-one (plain default names, original art).
Rule summaries used for the implementation are in `docs/rules/`.

**Base game (3-4 players):** 19 land hexes, 19 of each resource, 25 development cards (14 Soldier, 5 Victory Point, 2 Road Building,
2 Year of Plenty, 2 Monopoly), 9 ports. Roll, collect, trade (players, bank 4:1, ports 3:1/2:1), build. One development card per turn,
not on the turn you bought it. 7 = discard half if you hold more than 7, move the Robber, steal. Longest Road (5+) and
Largest Army (3+ Soldiers) are worth 2 VP. First to 10 VP on their own turn wins.

**5-6 players:** the official 5-6 extension: 30 land hexes, 24 of each resource, 34 development cards, 11 ports and the
**Extra Build** phase (after each turn, every other player in order may build or buy, but not trade or play cards).
**7-8 players:** extrapolated the same way (37 land hexes, 29 per resource, 43 development cards, 13 ports, Extra Build phase).

**Expansions and scenarios** (lobby checkboxes; incompatible combinations are greyed out):

| Module | Based on | VP |
|---|---|---|
| Seafaring | ships, pirate, gold fields; *New Islands* (+2 VP per new island) or *Fog Islands* (explore for resources) | 14 / 12 |
| Knights | barbarians, knights, city improvements, metropolises, commodities, 54 progress cards | 13 |
| Fishing | fishing grounds, lake, fish tokens, old boot | 10 |
| Rivers | rivers, bridges, gold, richest/poorest settler | 10 |
| Caravans | oasis, camel caravans placed by vote | 12 |
| Barbarian Raids | castle, invading barbarians, knights on roads, prisoners | 12 |
| Merchant Wagons | wagons, castle/quarry/glassworks deliveries, baggage trains | 13 |
| Event Cards | a 36-card deck with exact dice odds and events replaces the dice | 10 |
| Exploration | settler ships, crews, port settlements, pirate lairs, fish and spice missions | 8-17 |

Variants: Friendly Robber, Port Master (+1 VP target), Extra Build phase for 3-4 players.

**How faithful is it?** The base game, 5-6 extension, Seafaring, Knights, Fishing, Rivers and Event Cards follow
the official rules. Known gaps: gold (Rivers/Exploration) can't be traded between players; in Knights the Crane is
applied when you improve and a Deserter's replacement knight is placed automatically. Merchant Wagons (baggage-train
numbers, Swift Journey) and Exploration (mission-track VP) use best-guess numbers where the rule summaries were unclear.
There is no official 7-8 player box for the expansions, so their 7-8 setups are scaled the same way as 5-6. Expect
those to be less balanced than 2-6. Barbarian Raids at 7-8 needs 5 barbarians to trigger a fight instead of 3; even so,
bot-only games there sometimes stall once most of the coast is conquered.

## Bots and timers

Empty seats can be filled with bots. The lobby offers Easy, Medium, Hard and Expert, plus a menu with every level.

SamBot (`shared/sambot/`) is an optional add-on: the public repo ships without it, and then the lobby offers Easy, Medium
and Hard from the Classic bots.

- **Levels 1 to 10 (SamBot).** A learned model with a short search over its own turn. It counts cards,
  makes trade offers to everyone at the table and answers theirs. Anyone who hasn't answered an offer after 10 seconds declines it.
  Once everyone has said no, the offer stays up 3 more seconds in case someone changes their mind. Easy, Medium, Hard and Expert are Levels 3, 7, 10 and Max for now; change `BOT_PRESETS` in `shared/bot.js` after playtesting.
  SamBot plays every expansion. Any expansion choice it has no answer for goes to Classic Hard.
- **Max.** SamBot's strongest setting: it plays only to win and trades harder (at most 4 offers a turn). The lobby's Expert
  button picks it. In ranked games every SamBot level is told the players' ratings.
- **Classic Easy, Medium and Hard.** The older bots. Easy makes loose choices, Medium follows simple build priorities, and
  Hard scores every legal move with a board evaluation (production, reach, road race, hand value) and plans up to two bank
  trades ahead. Its scoring idea follows the open-source Catanatron project (value-function player); the code here is a
  separate JavaScript implementation.

Measured ratings (bot games, Classic Hard pinned at 1500): Level 3 is 965, Level 7 is 1283, Level 10 is 1647, Max is 1691,
Classic Easy 985, Classic Medium 1355. Ranked play reads these from `data/ranked/anchors.json`
(`node ranked/calibrate-bots.js` refreshes them).

Timers keep games moving. The host picks Off, Relaxed, Normal or Fast in the lobby. On Normal you get 10 seconds to roll,
2 minutes for a turn, 45 seconds to discard and 30 to move the Robber. When time runs out the game makes a safe default move.

## Map maker

Open `/maps` (or Map maker on the home page). Pick a shape (classic, continent, main island and isles, archipelago, two
islands, ring), size, tile mix, desert spot, number rules, port placement and balance checks, then reroll until you like
it. Click a hex to change it by hand.

- **Online:** Play online opens a room with the map. In any lobby the host can paste a map code instead.
- **Practice:** opens an offline game on the map.
- **Real table:** Print gives the large map plus a list of tiles, number tokens and ports to lay out. Pieces limits
  the map to what a physical box holds (base, 5-6, Seafarers).
- **Sharing:** every map has a short code. The same code always gives the same map.

Expansions add their own tiles on top of a custom map (rivers, fishing grounds, oases). Maps with more than one island
turn Seafaring on. Exploration always builds its own map.

## Credits

- Resource, tile and piece art: original, drawn for this project (`public/js/artkit.js`, `public/js/art.js`).
- Some UI symbols come from [game-icons.net](https://game-icons.net) by Lorc, Delapouite, Sbed and Faithtoken, licensed
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Fonts: [Grenze](https://github.com/Omnibus-Type/Grenze) by Omnibus-Type and Caudex by Hjort Nidudsson, both under the
  [SIL Open Font License 1.1](https://openfontlicense.org) (see `public/fonts/OFL.txt`).
- Hard bot approach: [Catanatron](https://github.com/bcollazo/catanatron) (idea only, no code copied).

## Development

```
server.js            zero-dependency HTTP + Server-Sent Events server (rooms, lobby, bots, persistence)
shared/              runs on both server and browser
  names.js           every player-visible name (edit to rename anything)
  constants.js       costs, cards, scaling tables
  hex.js boards.js   hex geometry, board generation for every player count
  mapgen.js          map maker shapes, custom maps and map codes
  rules.js engine.js legality helpers + the authoritative rules engine (base + Seafaring)
  mods/              one plugin per expansion/scenario (contract: docs/MODULES.md)
  bot.js bot-strong.js  AI players (levels, presets, Classic bots); sambot/ is SamBot (optional)
  timers.js          turn timer presets
public/              browser client (no build step): page shell and lobby, SVG board + art, game UI
server/              security.js (rate limits, client address, headers), auth.js (optional Discord/Google sign-in)
ranked/              rated games: profiles, ratings, bot anchors (ranked/README.md)
scripts/             share.js (npm run share), preload.js (npm run preload)
docs/                engine/server contract (PROTOCOL.md), module contract (MODULES.md), writing guide,
                     rule summaries (rules/), playtest notes (playtest/), official rulebook PDFs (rulebooks/, not committed)
test/                rules, boards, map codes, rulebook and writing checks, ranked, bot-vs-bot games
```

`npm test` runs every test file in parallel, including thousands of simulated bot games across every module
combination at 2-8 players.

`public/index.html` lists every browser module as a `modulepreload` link so the browser fetches them in parallel.
After adding, removing or renaming a module under `public/js/` or `shared/`, run `npm run preload` to refresh the list.
