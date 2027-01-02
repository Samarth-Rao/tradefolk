# Tradefolk

**Play it now at [tradefolk.io](https://www.tradefolk.io)**: free, in your browser, no account. Its bot is open source too: [SamBot](https://github.com/Samarth-Rao/sambot).

A free, unofficial alternative to The Settlers of Catan (now CATAN) and its expansions, played in the browser by 2-8 players. Every expansion is built in and free. You run the server, send a link to your group chat, and everyone plays from the link (phones work too). No accounts or installs for your friends.

## Run it

You need [Node.js](https://nodejs.org) 20+ and `cloudflared` (`brew install cloudflared`).

```bash
npm run share
```

This starts the server, opens a free public tunnel and prints a link like `https://something-random.trycloudflare.com`. Create a game, copy the invite link from the lobby and paste it into the chat. As host you pick expansions, add bots and press Start.

Keep the terminal open while you play. The link changes every run. Games are saved to `data/rooms.json`, so after a restart everyone can reopen the same link and carry on. A player who drops can reopen the link and get their seat back. The host can give any seat to a bot, or lock the room with a password.

To play only on your own machine, run `npm start` and open http://localhost:3000 (people on the same Wi-Fi can use your LAN IP).

## Hosting it

For a permanent link, deploy to any Node host. On Render, push the repo to GitHub and choose New, then Blueprint (`render.yaml` is included). The free tier sleeps when idle and takes about 30 seconds to wake. For Fly.io, Railway or a VPS, use the `Dockerfile`:

```bash
docker build -t tradefolk . && docker run -p 3000:3000 tradefolk
```

Set `PUBLIC_URL` if invite links should use a custom domain. Behind a load balancer (Render, Fly, Railway, nginx on another machine) also set `TRUST_PROXY=1` so rate limits see each player's address. Don't set it if people connect to the server directly, or they could pretend to be anyone. `/api/info` shows the address the server sees for you. If that is a private one (10.x, 172.16-31.x, 192.168.x), the host hides its visitors: limits per address are then 60 times higher, as all visitors share them. With Cloudflare in front, set `EDGE_KEY` to a random text of 20 characters or more and add a rule there that sends it as the header `x-edge-key`; Cloudflare's visitor address is then used, and `/api/info` says `"edge":true`. Once it does, on the admin address too if that is public, `EDGE_ONLY=1` refuses everyone who goes around Cloudflare to the host directly; only `/api/health` and the host's own checks still get through. `MAX_ROOMS` (default 3000) and `MAX_CONNECTIONS` (default 4000) can also be changed. Set `CONTACT` to an email or web address for privacy questions; it appears on the `/privacy` page, which describes what the site stores. `ADSENSE_ID` (`pub-...`) publishes `/ads.txt`, which proves to Google AdSense that the site is yours; it doesn't show or load any ads.

Limits for everybody together (`server/guard.js`): `MAX_GB_PER_DAY` (5), `MAX_PLAYERS` (400 live connections), `MAX_ROOMS` (1000), 150 requests a second from visitors. Past them new visitors get a short "full" page; people at a table go on until twice as much. Counts start again when the server restarts.

Search engines: page titles and descriptions are in `shared/names.js` (`SITE`). `/rules` is sent as text from `server/rules.html`; run `npm run rules` after changing rules texts or names. `public/robots.txt` says who may read what: AI crawlers get the home page, the map generator, the rules and `/llms.txt`. `/sitemap.xml` needs `PUBLIC_URL`.

## Admin app

Reviewing flagged chat, muting players, ranked bans and voided games happen in a separate app. The game site has no admin page, link, code or API.

- By default it runs at `http://localhost:3901` on the machine that runs the server, and nothing outside that machine can reach it. `ADMIN_PORT` changes the port (`0` turns the app off).
- The key is `RANKED_ADMIN_TOKEN`, or the one generated in `data/ranked/admin-token.json`.
- **In a container:** set `ADMIN_BIND=0.0.0.0`, publish only the game port to the internet, and keep port 3901 on the private network, for example `docker run -p 3000:3000 -p 127.0.0.1:3901:3901 -e ADMIN_BIND=0.0.0.0 -v tradefolk-data:/app/data tradefolk`. The port only answers to `localhost` or to the name in `ADMIN_HOST`, so set `ADMIN_HOST` to the private hostname if you open it by one.
- **On hosts with a single public port (Render):** set `ADMIN_HOST=admin.example.com` and point that domain at the same service. The key page is then on the internet, so also set a long random `RANKED_ADMIN_TOKEN` (20 characters or more) and, if you can, put an access gate such as Cloudflare Access in front. Leave `ADMIN_HOST` empty otherwise.

- **On c2a:** put the settings in a Daari Secret and attach it: `c2a daari secrets create tradefolk-settings --from-literal ADMIN_HOST=... --from-literal RANKED_ADMIN_TOKEN=... --from-literal CONTACT=...`, then `c2a daari secrets bind tradefolk <full name>`. The server takes the names listed in `server/settings.js` from it as if they were environment variables. After a change (`rotate`), bind it again.

### Watching it and backing it up

- `/api/health` answers 200 with the number of players and games, or 503 when saving to the database has failed for a minute. Point an uptime monitor at it.
- The admin app shows the server's state and its last 300 log lines, and downloads a backup of everything.
- `ADMIN_KEY_FILE=key.txt node scripts/backup.js https://admin.example.com backups` saves a backup from the command line and keeps the newest 30, for a daily job. `--restore FILE` puts one back and **replaces all data on the server**. Backups hold sign-ins and seat keys: keep them private.
- `node scripts/load.js 30 3 1 hard` plays 30 tables of three people and a bot against a server on your own machine and prints answer times and processor use.

Everything is stored as files in `data/` (`DATA_DIR`): rooms, accounts, ranked results, chat offences and mutes. Give a container a persistent volume there and run one instance.

**Without a persistent disk, use Postgres.** Set `DATABASE_URL`, or attach a c2a Postgres to the app (`c2a daari postgres bind`), and everything in `DATA_DIR` is loaded from the database at start and saved back about a second after a change (`server/store.js`). `DATA_DIR` then only has to be writable. One server writes at a time: in a deploy the old one saves and hands over to the new one. The connection is encrypted; set `DATABASE_CA` (PEM text) to also verify the database's certificate, or `DATABASE_SSL=0` for a database without encryption on a private network. With a database set, the server waits for it and does not start with empty data.

A slur, a threat or telling someone to hurt themselves mutes the sender at once: 1 day, then 3, 7 and 30 for repeats within 90 days. Words that may only be a mention are listed without a mute. The word lists are the `[slur]`, `[threat]` and `[mention]` sections of `server/blocked-names.txt`.

## Sign-in

Guests never need an account. Signing in keeps a name and lets a player reclaim their seat from another device. Discord and Google are supported. No passwords or email addresses are stored.

1. Create an app in the [Discord developer portal](https://discord.com/developers/applications) (OAuth2 section) and/or a Google Cloud OAuth client of type Web application.
2. Add the redirect URI `<PUBLIC_URL>/auth/discord/callback` (or `/auth/google/callback`). For local testing, `http://localhost:3000/auth/discord/callback` works.
3. Start the server with `PUBLIC_URL` and the pair for each provider: `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. A provider without both is not offered.

Sign-in needs a fixed address, so use a host or a named Cloudflare tunnel, not `npm run share`. Accounts and sessions live in `data/auth/`. On hosts without a persistent disk (Render's free tier) everyone is signed out on each restart.

## Rules, names and maps

The rules follow the published base game and expansions as closely as we could manage. The code and art are our own. Choose expansions and variants in the lobby. The in-game rulebook covers the rules, and summaries are in `docs/rules/`. There is no official 7-8 player setup for the expansions, so those are scaled up from 5-6 and may be less balanced.

Every name in the game (resources, buildings, cards, expansions, even the title) comes from `shared/names.js`. Change it, restart the server and reload the page.

Open `/map-generator` for the map generator (`/maps` leads there). Every map has a short code that always gives the same map. You can play it online, practise offline or print it for a real table.

## Bots and timers

Empty seats can be filled with bots. They are SamBot (`shared/sambot/`), a bot that learned from its own games, at two strengths: Normal and Max. SamBot is free software under the [GNU GPL v3](shared/sambot/LICENSE), and [its own repo](https://github.com/Samarth-Rao/sambot) has the benchmarks and the tools to test your bot against it. In practice games it runs in the browser, which fetches it only then. At online tables it thinks in a thread of its own on the server (`server/bots.js`), which starts with the first move and ends after five quiet minutes. `SAMBOT_MAX=3` in the environment gives Max a stronger form in unranked base games with four players (`server/max/`, its settings in `form.json`): a second judge of positions, and the opinion of the network of [Good Settler](server/max/gs/NOTICE) (Apache 2.0). `SAMBOT=off` puts the Classic hard bot in its seats without a new build. The thinking can also be done on your own computer: with a random `BOT_HELPER_KEY` of 32 characters or more in the server's environment, `node scripts/bot-helper.js` connects to the site and answers for SamBot while it runs (`server/helper.js`). The server plays by itself whenever no helper is there or its answer is late or wrong. With an empty list in `shared/sambot/levels.js` the lobby offers two of the Classic bots. Presets are set by `BOT_PRESETS` in `shared/bot-classic.js`. In ranked games the server can also count how often a player chooses what SamBot would (`RANKED_MATCH=1`, off by default). Ranked play reads bot ratings from `data/ranked/anchors.json`, and `node ranked/calibrate-bots.js` refreshes them (see `ranked/README.md`).

Trade offers are timed. A player who hasn't answered after 10 seconds declines; starting a counteroffer gives 30 seconds to finish it, and a player without cards declines at once. A bot leaves its offer up until every person has answered, unless another deal has changed its cards. Once everyone has said no, the offer stays up 3 more seconds in case someone changes their mind. The player on turn can have up to 3 offers open at once. The host can also set turn timers (Off, Relaxed, Normal or Fast) in the lobby. When a player's time runs out on two turns in a row (once, after 5 minutes, with timers off), a bot plays for them until they press "I'm back" or make a move. It is weaker than the table is on average. The gear menu can also hand over a seat.

The server keeps a record of every game's moves in `ranked/moves.jsonl` in its data folder (`server/game-log.js`), to test the game and train its bots. It holds no names of people, no chat and no room codes; bots keep their name and level. `replay()` plays a line again exactly. `GET /api/game-log` with the header `x-log-key` downloads that file and nothing else. It is closed until you set `GAME_LOG_KEY_SHA256` to the SHA-256 of a long random key.

## Development

The server is `server.js` (its only dependency is `pg`, loaded only when a database is set). Shared game code is in `shared/`, the browser client is in `public/` (no build step), and `server/` has rate limits and sign-in. Docs are in `docs/`: `PROTOCOL.md` for the engine and server contract, `MODULES.md` for writing an expansion plugin.

`npm test` runs every test, including thousands of simulated bot games. If you add, remove or rename a module under `public/js/` or `shared/`, run `npm run preload` to refresh the `modulepreload` list in `public/index.html`.

## Credits

Tradefolk is a fan project. It is not affiliated with or endorsed by CATAN GmbH or Catan Studio, and it uses none of their art or logos. CATAN and The Settlers of Catan are trademarks of CATAN GmbH. The art here was drawn for this project (`public/js/artkit.js`, `public/js/art.js`). Some UI symbols are from [game-icons.net](https://game-icons.net) by Lorc, Delapouite, Sbed and Faithtoken, under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Fonts are [Grenze](https://github.com/Omnibus-Type/Grenze) by Omnibus-Type and Caudex by Hjort Nidudsson, under the [SIL Open Font License 1.1](https://openfontlicense.org) (see `public/fonts/OFL.txt`). The Classic Hard bot's scoring idea comes from [Catanatron](https://github.com/bcollazo/catanatron) (idea only, no code copied).
