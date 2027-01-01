# Module (expansion/scenario) plugin contract

A module is `shared/mods/<id>.js` with `export default { id, info, ...hooks }`.
Core (base game + Seafaring) lives in `shared/engine.js`; read it for exact behavior. Never import engine.js —
the engine passes `ctx` (below) into every hook. Allowed imports: `../constants.js`, `../names.js`, `../rules.js`,
`../hex.js`, `../boards.js`.

## Names
Every word a player sees must come from `shared/names.js`: `N('key')`, `N('key', 2)` (plural), or
`t('Move the {robber}. Build {a:settlement}. Two {city+s}.')`. Keys for all modules already exist there.
Do not edit names.js; if you truly need a missing key, use a plain word and list it in your final report.

## info (lobby + config)
`info: { group: 'expansion'|'scenario'|'variant', text: '<template>', vp?: n | (modules)=>n (added to 10),
vpSet?: n | (modules)=>n (absolute base instead of 10), options?: { key: { label, choices: { value: '<template>' } } },
excludes?: [ids], requires?: [ids] }`. Module ids: knights, fishing, rivers, caravans, raids, wagons, events, explorers,
plus core `seafarers` (options `seaMap`: islands|fog). `s.config.modules[id]` is true when on; options are `s.config.modules[key]`.

## State (plain JSON)
Keep module state in `s.mod[id]` (create in `init`). Core fields you may read/write:
- `s.players[i].hand` — card counts for every type in `s.res` (core RES + your `resTypes`). Module tokens that are NOT
  cards (gold, fish, spice…) go in `s.mod[id]`, never in `hand`.
- `s.buildings {v: {p, kind}}` (kind settlement|city|your kinds; extra flags allowed e.g. `wall`, `metro`),
  `s.roads {e: p}`, `s.ships {e: {p, turn}}`, `s.robber`, `s.pirate` (hex ids or null), `s.bank`, `s.devDeck`.
- `s.vpieces {v: {p, kind}}` — pieces on intersections (e.g. knights). Rules treat them as occupying the spot and
  blocking OTHER players' roads and longest road. `s.eblocked {e:true}` no one may build there; `s.vblocked {v:true}` no one may settle there.
- `s.phase`, `s.pending`, `s.stack`, `s.current`, `s.turn`, `s.dice` ([a,b]), `s.turnFlags`, `s.awards`.
- `s.board`: `hexes[{id,q,r,x,y,terrain,number,corners[6 vertex ids],sides[6 edge ids], ...your tile flags}]`,
  `vertices[{id,hexes,adj,edges,harbor}]`, `edges[{id,v:[a,b],hexes,x,y,angle}]`, `harbors[{type,ratio,edge,vertices}]`.
  Terrains: forest hills pasture fields mountains desert gold sea fog (+ your own, e.g. lake). `R.isLandHex` = not sea/fog.
  Hex flags core understands: `noProduce`, `noRobber`, `home` (Seafaring start island), `keep` (sea tile not trimmed).

## Hooks (all optional; every hook is called as fn(s, ctx, ...args))
- `board(gen, {cfg, n, rng, scale})` → gen. Runs before the board is built; gen = `{tiles:[{q,r,terrain,number?,...flags}], harbors:[{q,r,side,type}], main:[[q,r]]}`. Add/replace tiles (`boards.js` exports helpers: shuffle, assignWeighted, resourceList, placeHarbors, growBlob, RT, WEIGHTS).
- `init(rng)` set up `s.mod[id]`, bank stock, decks. `resTypes: ['paper',…]` + `bankStock(scale, n)` add card types to hands/bank.
- `kinds: { harbor: { vp: 2, prod: 1 } }` extra building kinds (VP and default production per hex).
- `setupKind(round)` → 'city' etc for that setup round. `setupResourceRound()` → round that pays resources (default 2).
  `setupSkipRoad(round)` → true to skip the road after a setup placement. `afterSetup()` runs once setup ends (may pushPhase).
- `devCards()` → false disables the core development-card deck. `disableAwards()` → true disables Longest Road / Largest Army.
- `rollDice(p, action)` → [a,b] to override the two dice (alchemist, event cards). `beforeProduce(p, dice)` runs right after
  the roll, before production/7 (event die, barbarians). If it pushes a phase, production/7 wait until that phase is done. `skipProduce(sum)` → true to skip core production.
  `onSeven(p)` → true if you fully handled the 7. `robberLocked()` → true: on a 7 players still discard but the robber does not move.
  `yieldFor(hex, building, v)` → `{type: n, gold?: n}` to replace what one building gets from one hex (or null for default).
  `produceExtra(sum, got)` add your own production (got[i] is what player i received this roll). `afterProduce(sum, got, gold)`.
  `afterRoll(p, dice)`.
- `cost(p, kind)` → cost object override for a core kind (road ship settlement city devCard).
- `canBuild(p, kind, at)` → error string to veto a core build. `built(p, kind, at, setup)` after any core placement.
- `handLimit(p)` → extra cards allowed before discarding on a 7. `vp(p)` → public VP. `hiddenVp(p)` → secret VP.
- `roadPieces(p)` → [[edgeId,'road'|'ship']] extra pieces counted for longest road. `roadBonus(p)` → extra length.
- `bankRates(p, rates)` mutate the rates object (keys = s.res). `bankTraded(p, give, get)`.
- `canBuildAny(p)` → true if p could build one of your things now (keeps them in the Extra Build phase).
- `beforeEndTurn(p)` → true to intercept End Turn (then call `ctx.finishTurn(s)` yourself later). `turnStart()`.
- `beforeEndFallback(p)` → the move an idle player must make before End Turn can work (used by `fallbackAction`), or null.
- `robberMoved(p, hex)`, `revealed(p, hexIds)`, `recompute()` (after every action; update your awards here).

## Actions and phases
- `actions: { '<id>.<verb>': (s, ctx, p, a) => ctx.OK | ctx.err('message') }`. Validate everything: whose turn, phase,
  legality, cost. Anything that counts as building must check `ctx.canBuildNow(s, p)` (your main phase, or your slot in the
  Extra Build phase). Trades/card plays: `s.current === p && s.phase === 'main'` (some cards allow 'roll').
- `phases: { '<id>.<name>': { who: (s, ctx) => [players], fallback: (s, ctx, p) => legalActionOrNull } }`. Enter with
  `ctx.pushPhase(s, '<id>.<name>', pending)`, leave with `ctx.popPhase(s)`. Core phases you can push: `robber`
  (`ctx.startRobber(s, {allowSea, allowLand, noSteal, stealAll, reason})`), `discard` (`ctx.discardPhase(s, {p: n})`),
  `gold` (`ctx.goldPhase(s, {p: n})`), `roadBuilding` (`ctx.freeRoads(s, p, n)`).
  `fallback` must always return a legal action for anyone in `who` (bots/AFK safety net).

## UI is generic — describe it, the client draws it
- `ui(s, ctx, p)` → `{ actions: [Desc], prompt: { text, actions: [Desc] } | null }` for viewer p.
  `prompt` = a decision p must make right now (your phases). `actions` = buttons in your panel (only currently legal ones).
  `Desc = { label, action: {type, ...}, enabled?, cost?: {res: n}, tokens?: {icon: n}, text?, hint?, group?, picks?: [Pick] }` (text: what it does; hint: why not)
  `ui()` may also return `off: [Desc]`: what can't be had now, each with its `hint`. The page shows them grey; bots only read `actions`.
  A prompt that must be answered has `late: 'random'|'vote'|'end'`: what happens when the time runs out.
  `Pick = { key, kind: 'vertex'|'edge'|'hex'|'player'|'choice'|'cards', label, options?: [ids] | [{value, label}],
  count?, from?: 'hand'|'bank', types?: [...] }`. The client asks each pick in order (board click for vertex/edge/hex,
  buttons for player/choice, a card picker for cards) and sets `action[key]` (cards → `{type: n}`).
- `pieces(s, ctx)` → `[{ at: {v}|{e}|{h}, kind, p?, label?, title?, dim? }]` drawn on the board. Kinds with art: knight
  (label 1/2/3, dim = inactive), wall, metropolis, merchant, fish, boot, bridge, camel, barbarian, castle, wagon, settler,
  crew, spice, lair, coin, flag, ship2 (movable ship).
- `panels(s, ctx, p)` → `[{ title, rows?: [{label, value, hint?}], bars?: [{label, value, max}], cards?: [{name, text, count, type?, why?}],
  race?: [{label, steps: [one per player], lead}] }]`. A card with a `type` is drawn with its picture; `why`: why it can't be played now.
- `playerTags(s, ctx, i)` → `[{icon, value, hint}]` under each player. `view(s, ctx, p)` → extra data at `view.mod[id]`
  (never leak other players' secrets).

## Bot
`bot(view, p, h)` → action or null. Called first when `view.ui.prompt` is set (`h.prompt === true`) and during p's main
turn / Extra Build slot (`h.prompt === false`, `h.windowOnly`). Return null to let the core bot continue. `h` has
`R, pickRes, bestVertex, bestEdge, target, missing`. Without a bot, prompts are answered with random legal picks.

## ctx
`OK, err(msg), N, t, R (rules.js), shuffle(a), d6(), clone, log(s, p|null, text), nm(s,p), fmt(cards), pay(s,p,cost),
give(s,p,type,n) (from bank, returns given), transfer(s,from,to,cards), validCards(s,cards), hasCards(hand,cards),
handSize(s,p), pushPhase, popPhase, startRobber, goldPhase, discardPhase, freeRoads, stealFrom(s,p,victim) (random card),
drawDev(s,p), recompute, produce(s,sum), canBuildNow(s,p), finishTurn(s), nextTurn(s), placeSettlement(s,p,v,setup,kind),
placeEdge(s,p,e,'road'|'ship',setup), revealAround, kindInfo, costOf(s,p,kind), handLimit, publicVp, totalVp,
fullRates(s,p), islandOfVertex, devEnabled(s), pips(n)`.

## Testing
`node test/sim.js <id>` runs bot-only games with your module at 2-8 players; all must end with a winner, ~0 errors,
and card counts (bank + hands) conserved. Also write focused unit tests in `test/mods/<id>.test.js` with node:assert.

## Rulebook pages (`info.help`, `info.points`)

The book (book button in game) shows one tab per active module, built from `info.help(ctx)`.
`ctx = { n, cfg, N, t, vpTarget, costs }` (n = players at this table). Return an array of pages:

```js
{ title: 'Barbarians',            // nav label, {name} tokens allowed
  g: 'ev:ship',                   // picture for the page (glyph spec, see below)
  intro: 'One or two sentences.',
  changes: [[glyph, 'Rule', 'base value', 'value with this module']],   // drawn "base -> now"
  items: [{ g: glyph | [glyph, glyph], name: '{knight}', tag: '2 {vp}', cost: { wool: 1, stone: 1 }, text: 'line' | ['line', 'line'] }],
  columns: [{ name, g, color, text, rows: [{ n: 1, cost, draws: 2, name, text }] }],   // paths side by side, one row a level
  table: { byCount: true, title: 'Supply', rows: [{ g, label, v: ['2-4 value', '5-6 value', '7-8 value'] }] },
  under: true,                    // in the book's list this page belongs to the entry before it
  brief: false,                   // not in the slides shown before a game (pages with a table never are)
  note: 'Small print.' }
```

- Page 1 is always `What changes`: every base rule this module replaces, as `changes` rows.
- Then one page per thing the module adds (piece, card group, tile, track, phase), every element as an item.
- Last page `More players` when anything differs by player count: a `byCount` table read from the module's own constants.
- Text goes through `t()`: use `{key}` / `{key+s}` / `{a:key}` from shared/names.js, never hard-coded names.
- Numbers come from the module's constants (interpolate them), so the book cannot drift from the code.
- Short plain sentences. No em dashes, no filler, no "simply/just/seamlessly".

`info.points(ctx)` returns the extra VP sources for the Points popover: `[{ g, label, vp: '+1' }]`.

Glyph specs (public/js/glyph.js, the same drawing code the board uses): `res:<resource|commodity>`, `tile:<terrain>`,
`piece:settlement|city|ship|robber|pirate`, `road`, `mod:<modPiece kind>[:label]` (kinds: knight wall metropolis merchant fish boot bridge camel
barbarian castle wagon settler crew spice lair coin flag), `token:<n>`, `harbor:<res|any>:<ratio>`, `die:red|yel:<n>`,
`ev:ship|science|trade|politics`, `card:back|action|science|trade|politics`, `ui:<public/js/icons.js name>`, `gi:<public/js/gicons.js name>`.
Use the picture the game shows for that thing (look at the module's `pieces`, `tags`, `panels` and the TILE table in public/js/game.js).
