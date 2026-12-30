# Tradefolk protocol (contract between engine, server, client, bot)

Plain ES modules, no build step, no npm deps. Node 20+. Browser imports `/shared/*.js` directly.
Expansions are plugins in `shared/mods/` with their own state, phases and actions; their contract is in
`docs/MODULES.md`. This file covers the core.

## Files
- `shared/names.js` - every player-visible name, by key (`N('road')`, `t('{a:settlement}')`).
- `shared/constants.js` - resources, costs, development cards, variants, scaling by player count.
- `shared/hex.js` - `buildBoard(tiles, harbors)` graph (read its header comment).
- `shared/boards.js`, `shared/mapgen.js` - board generation, custom maps and map codes.
- `shared/rules.js` - pure legality helpers usable on a state OR a view (see below).
- `shared/engine.js` - `createGame`, `applyAction`, `viewFor`, `whoMustAct`, `fallbackAction`, `normalizeConfig`.
- `shared/bot.js` - `botAction(view, p, level)` with every bot; `shared/bot-classic.js` the same without SamBot (`shared/sambot/`), and the bot levels.
- `shared/timers.js` - turn timer presets.
- `server.js` - HTTP + SSE server, rooms, lobby, bots, persistence. `ranked/` - ratings.
- `public/` - client (`index.html`, `css/`, `js/app.js` shell and lobby, `js/game.js` game screen, `js/board.js`, `js/art.js`).

## Engine API
```js
createGame(config, players)   // players: [{name, color, isBot}] -> state (plain JSON, serialisable)
applyAction(state, p, action) // mutates state; returns {ok:true} or {error:'text'}; p = player index
viewFor(state, p)             // p = index or null (spectator) -> view (hidden info removed)
whoMustAct(state)             // -> [player indexes the game is waiting on]
fallbackAction(state, p)      // a simple legal action for p (timers, bots that fail)
normalizeConfig(config)       // fills defaults, drops clashing modules
```
config: `{ modules: { seafarers, knights, fishing, rivers, caravans, raids, wagons, events, explorers, ...module options },
variants: { friendlyRobber, harbormaster, specialBuild }, vpTarget, timer: 'off'|'relaxed'|'normal'|'fast', map? }`

## View (what the client receives; state has the same field names)
```js
{
  v, boardV,               // v increments every applied action; boardV when the board changes
  config, vpTarget, res,   // res = resource types in play
  board: { hexes, vertices, edges, harbors },   // see hex.js; omitted by the server when boardV is unchanged
  buildings: { [vid]: { p, kind: 'settlement'|'city' } },
  roads: { [eid]: p }, ships: { [eid]: { p, turn } },
  robber: hid, pirate: hid|null,
  phase: 'setup'|'roll'|'discard'|'robber'|'steal'|'gold'|'main'|'roadBuilding'|'window'|'over'|<module phase>,
  pending: {...},          // per phase, below
  current, turn, dice: [a,b]|null,
  bank: { res: n }, bankMax, deckCount, deckMax, devEnabled,
  trades: [ { id, from, give:{}, get:{}, to:null, responses:{ [p]: 'accept'|'decline'|'counter' }, counters:{ [p]: {give,get} } } ],  // open offers, oldest first; counters in the offerer's terms
  trade: null | offer,  // in the state: trades[0]; in a view: the offer this player deals with next (oldest one they owe an answer, else their own oldest)
  awards: { longestRoad: p|null, largestArmy: p|null, harbormaster: p|null },
  turnFlags: { devPlayed, shipMoved },
  log: [{ turn, p, text }],  // newest last, last 80
  winner: p|null, specialBuild, pairedOn, paired: { from, to }|null,
  players: [{ name, color, isBot, handCount, devCount, soldiers, vp /*public*/, piecesLeft, roadLen, islandVp, tags, vpTotal? }],
  mod: { [moduleId]: ... }, pieces, panels, ui: { actions, prompt },   // from modules
  you: p|null,
  // yours only:
  hand: { wood, brick, wool, grain, stone }, dev: [{ type, turn }], vpTotal, costs, handLimit, rates,
}
```
pending by phase:
- setup: `{ step: 'settlement'|'road', round, vertex /*settlement just placed; the road must touch it*/, kind, noRoad }`
- discard: `{ need: { [p]: count } }` (only players still owing)
- robber: `{ allowSea, allowLand, ... }`
- steal: `{ victims: [p] }`
- gold: `{ need: { [p]: count } }`
- roadBuilding: `{ left: n }` (free roads or ships)
- window: `{ order, idx }` (Extra Build: listed players may build or buy, then send windowDone)
- over: `{}`

## Actions `{type, ...}`
Setup: `placeSettlement{vertex}` `placeRoad{edge}` `placeShip{edge}`
Turn: `roll` `discard{cards}` `moveRobber{hex}` (a sea hex moves the pirate) `steal{victim}` `chooseGold{cards}` `endTurn`
Build (main, window, roadBuilding): `build{kind:'road'|'ship'|'settlement'|'city', at}` (at = edge or vertex id) `moveShip{from,to}` `buyDev`
Cards: `playDev{card, cards?, res?}` (yearOfPlenty: cards; monopoly: res) ; `skip` ends roadBuilding early
Trade: `bankTrade{give,get}` `offerTrade{give,get}` `respondTrade{accept,id?}` `counterTrade{give,get,id?}` `confirmTrade{with,id?}` `cancelTrade{id?,all?}`
- The player on turn can have up to `OPEN_OFFER_CAP` (3) offers open at once, and make `OFFER_CAP` (8) a turn. The same offer twice is refused. `id` names the offer; without it, the action goes to the view's `trade`. After every move, offers the offerer can no longer pay are dropped, and yes answers from players who can no longer pay become no. Confirming one offer leaves the others open.
- Every offer goes to the whole table (`to` is ignored and always null). At most `OFFER_CAP` (8) offers per player per turn.
- Answers can change while the offer is up. `counterTrade` is in the counterer's own terms; the engine stores it in `counters[p]` in the offerer's terms and sets `responses[p] = 'counter'`. A later `respondTrade` from that seat clears it.
- `confirmTrade{with:p}` trades the counter's terms when `responses[p]` is `'counter'`, otherwise the offer's.
- Timing lives outside the engine (`shared/trade-clock.js`, run by the server and practice mode): each offer has its own clock: silent players are declined after 10 s, those without cards at once (30 s from `holdTrade { id }`, sent when someone starts a counteroffer; `off: true` gives it up); when everyone has declined, the offer is withdrawn 3 s later. A bot's own `cancelTrade` is held (treated as `wait`) until then, unless someone accepted or countered.
- Every decision has a deadline (`deadline()` in `shared/timers.js`): the timer preset, or a 5-minute safety net with timers off. The default move is `fallbackAction` (random or do nothing). Stuck bots get it 30 s after the deadline.
Extra Build: `windowDone`
Module actions are named `<module>.<action>` (for example `caravans.bid`) and listed in each module file.

## rules.js (pure, works on state or view)
`legalSettlements(s,p)` `legalRoads(s,p)` `legalShips(s,p)` `legalCities(s,p)` `movableShips(s,p)` `shipTargets(s,p,from)`
`legalRobberHexes(s,p)` `stealVictims(s,p,hex)` `bankRates(s,p)`->{res:ratio} `canAfford(hand,cost)` `piecesLeft(s,p)`
All return arrays of ids (numbers). Setup placement is handled when s.phase==='setup'.

## Server (rooms + lobby live in server, game state in engine)
- `/api/ranked/*` profiles, leaderboard (see ranked/README.md). Create and join also take `profile` (the stored secret); `room.ranked` = format, per-seat ratings, and rating changes after the game.
- Chat: messages are never hidden. `server/chat-watch.js` records extreme ones per person and mutes for slurs and threats; the action answers `{ok, notice}` when a message muted its sender, and `{error}` while muted. `POST /api/auth/chat-rules` notes that an account accepted the chat rules card (`account.chatOk`).
- Admin app (`server/admin.js`, page in `admin/`; own port or `ADMIN_HOST`, never on the game site; header `x-admin-token`): `GET /api/report` → `{site, chat: [people, worst first], ranked}`; `POST /api/chat/mute {id, days|null}`, `unmute {id}`, `reviewed {id}`, `forgive {id, offence}`; `POST /api/ranked/{ban,unban,void,unvoid,dismiss}` with the bodies in ranked/README.md.
- `POST /api/rooms {name, profile?}` → `{roomId, token, seat}` (creator = host)
- `POST /api/rooms/:id/join {name, token?, password?}` → `{token, seat}` (token re-claims a seat; joining after start only via token). A locked room needs `password` for a new seat: 403 `{error, locked: true}` when it is missing or wrong, 429 after 8 tries per address and room.
- Locked rooms: `GET state` without a seat token returns only `{locked: true, room: {id, locked, started, players}}`, and `GET stream` without one is refused (403).
- `GET  /api/rooms/:id/stream?token=` → SSE. Event `state`, data = payload below. Heartbeat comment every 15s.
- `GET  /api/rooms/:id/state?token=` → payload (polling fallback)
- `POST /api/rooms/:id/action {token, action}` → `{ok:true}` | `{error}`
Payload: `{ room:{ id, hostSeat, seats:[...], config, started, chat:[...], ranked }, you: seat, view: viewFor(game, seat)|null }`
Lobby/server actions: `seat.away` (a bot plays for you; not in a ranked game) `seat.back` (take your seat back from the bot that played for you; any move does it too; `room.seats[i].botFor` marks such a seat, `left` a person who is gone) `host.bankCounts{on}` (host; exact bank numbers for the whole table, `room.bankCounts`, off at first) `lobby.password{password}` (host; `''` unlocks; the server keeps only a salted scrypt hash, and `room.locked` tells seats it is on) `lobby.config{config}` (host) `lobby.color{color}` `lobby.name{name}` `lobby.addBot` (host) `lobby.kick{seat}` (host) `lobby.start` (host, 2-8 seats) `lobby.ranked{on}` (host, before start; start is refused if `ranked.lobbyCheck` fails) `chat{text}` `host.bot{seat}` (host toggles bot control of a seat in-game).
Seat index = player index in game. Bots: server calls `botAction(viewFor(game,p),p,level)` for bot seats in `whoMustAct` with ~700ms delay. Levels are `BOT_LEVELS` ids (`sam1`..`sam10`, `easy`, `normal`, `hard`); new bots get `DEFAULT_BOT`. `botAction` can return `{type:'wait'}` while a bot waits for answers to its own offer: apply nothing and retry next tick. While an offer is open, bots that still owe an answer act before the offerer.
