# SamBot for Tradefolk

A strong bot for the base game. It plays like a person: it trades, offers deals, refuses to feed the leader, counts cards, and has ten strength levels. It is trained and rated in the bot lab (`catanai/`) and ported here. Every file here is plain ES modules with no dependencies, so it runs in the server and in the browser.

SamBot is free software under the GNU General Public License, version 3 (`LICENSE`). Its own repo is [Samarth-Rao/sambot](https://github.com/Samarth-Rao/sambot).

Where its numbers come from: games between bots. The tables for who takes an offer are fitted on bots' answers alone. Before 28 December 2026 they were partly fitted on recorded human games; the starting point of today's base game weights, and the expansions' weights, were tuned on wins while those older tables were in the bot.

| File | What it does |
|---|---|
| `index.js` | `samAction(view, seat, opts)`: the bot's move. Setup, rolling, robber, discards, free roads, its own turn (a short search over its moves), and trading. |
| `brain.js` | The learned win model (softmax over seats of weights · features), beliefs about hidden victory point cards, and the trade judge with personas. |
| `features.js` | The 46 position features the model was trained on (a port of `catanai/src/sam_features.py`). |
| `sim.js` | Hypothetical moves on a copy of the view, for the search. |
| `tracker.js` | Card counting from the game log, the way a careful player at the table would, checked against hand sizes and the bank. Also collects each player's tells (opening, wasted bank trades, discards, who robbed whom). |
| `forecast.js` | Looks 1–3 rounds ahead: dice at their real odds, each seat's production, builds, and bank trades at 2:1, 3:1 and 4:1. Gives build odds per seat and a win estimate. |
| `playout.js` | Close choices between my best moves played out with the engine's own rules, from what the seat may know (`opts.playouts`, off by default; base game, 3–4 players, level 10). |
| `trade.js` | Judges a trade by the position after it and by the forecast, for both sides, and writes the pros and cons. |
| `opponents.js` | Reads how strong each opponent is from costly signals (mainly their opening), and how they answer offers (weaker players judge less sharply; people hold grudges). |
| `takes.js` | Who takes an offer: a chance per player, learned from the answers that player gives in the game (base game; `opts.learn`, off by default). Its tables are written by `catanai/research/r9g/takes_js.mjs`. |
| `index.js` `secondOffer`, `settleOpen` | Two offers open at once (base game, level 10 and max; `opts.atonce` = 2 and `opts.waits`, off by default: `ROOT_ATONCE`, `ROOT_WAITS`). Both are chosen together; the second goes up at the next call, and both are settled on one clock. With people at the table the limits count waits: level 10 makes 4 offers a turn in 2 waits, max 5 in 3, and a fast timer leaves 2 waits. A withdrawal with `now: true` follows a deal and need not be held for late answers. |
| `weights.js` | Model weights (`MODEL`: the base game; `MODEL_MODULES`: Seafaring and the other modules), styles, personas, levels. First written by `catanai/src/export_web.py`; since 26 December the weights are tuned on wins (`catanai/research/tune`). |
| `mods.js` | Game variants: which modules are on, and `modMain`, which asks each module's own bot for its turn actions (as Tradefolk's hard bot does), with helpers ported from `shared/bot.js`. |
| `modplay.js` | Module prompts SamBot answers itself, by its win model: event cards (which card to take, give or steal, which road an earthquake breaks). Every other prompt goes to the module's bot. |
| `modsim.js` | Module state the search simulates (river coins and their points, caravan junction points) and module moves SamBot scores itself (coin exchanges, bridges). |
| `dice.js` | Dice odds when they aren't two plain dice: the event deck (counted from the log since the last reshuffle) and Merchant Wagons (no 2 or 12). |
| `weights-variants.js` | **Generated** by `catanai/src/export_variants.py`: win models trained on one variant, used in that variant instead of `weights.js`. Empty now: the one tried (knights) did no better. |

## Using it

```js
import { samAction, SAM_LEVELS, SAM_SUGGESTED } from './sambot/index.js';

const a = samAction(view, seat, { level: 6 });   // level 1 (weakest) .. 10 (strongest)
if (a === undefined) { /* not SamBot's call: use another bot */ }
else if (a.type === 'wait') { /* SamBot is waiting for answers to its trade offer: try again next tick */ }
else applyAction(game, seat, a);
```

- **Scope:** every variant and table size (3–6 players, all modules and variants). Module prompts and module phases it doesn't decide itself return `undefined`, so the caller uses its usual bot chain (the hard bot, which asks the module's bot). See Variants.
- **Options:**
  - `level` 1–10 (default 10);
  - `style`: `cities`, `expand`, `army`, `ports`, `bully`, `trader` or `noleader`, combinable with `+`;
  - `persona`: `default`, `cautious`, `friendly`, `shark` or `impulsive`;
  - `trade: false` turns domestic trading off;
  - `mode: 'max'` plays for the win and nothing else (see Max mode);
  - `skill: true` reads opponents' strength and treats strong ones as bigger threats; `ratings: { seat: rating }` gives known ratings (ranked play).
  - `playouts: { n1: 8, n2: 24, turns: 16, mine: true, others: true }` plays out close choices (`playout.js`): `n1` playouts of each move, `n2` more of the best two, `turns` long, with a light SamBot (or the hard bot: `false`) in my seat and in the others.
- **Playouts in slices:** such a decision takes about 1 s (up to 2 s) on a quiet laptop, so a server with many rooms should not run it in one go. `const d = samStart(view, seat, opts)` returns `{ act, done, step(n) }`: call `d.step(1)` (about 4 ms) between other work until it returns true, then play `d.act`. `d.act` is a legal move at any time, so a deadline can take the best so far. Keep the view as it was, and ask the seat nothing else, until then.
- **Trade advisor:** `evaluateTrade(view, seat, { from, to, give, get })` (`from` gives `give` and gets `get`) returns `{ accept, counter, gain, staticGain, forecastGain, pros, cons, forecast }`. `counter` is a suggested counteroffer `{ give, get, chance }` in the seat's own terms, when the seat is answering and the trade isn't worth taking. Keep the advisor off in ranked games: it's an assist. `gain` is the change in the seat's win chance; `pros`/`cons` are short lines such as "chance you build a city this round: 35% → 87%". About 10–20 ms.
- **Counteroffers:** when the engine takes them (`view.trade.counters` exists), SamBot answers an offer by accepting, countering (`{ type: 'counterTrade', give, get }` in its own terms) or declining. It counters only with a deal that is good for it and that the offerer would likely take. On its own offers it weighs every accept and counter and confirms the best with `confirmTrade { with }`. Its offers go to the whole table; it values each by the best expected taker. Turn it off with `counter: false`.
- **`{ type: 'wait' }`:** after making an offer, SamBot waits for answers. Bots answer on the next tick; people get about 6 seconds, then 3 once someone has accepted. Then SamBot confirms the best taker or withdraws. The server must not apply `wait`, and it must let answering bots act before the offerer (see Server).
- **Speed:** a few ms per move on a laptop. The turn search (3 moves deep, top 10) stops deepening after 150 ms, so the worst case stays around 200 ms.
- **Fairness:** SamBot sees only what a player sees: the board, card counts, its own cards and the log. Opponents' hands come from the card counter, and hidden victory point cards are estimated from how many action cards each player holds.

## Server

- **Dispatch:** for a level id `sam1`..`sam10`, call `samAction(view, seat, { level })`. On `undefined`, fall back to the hard bot.
- **Wait:** when the result is `{ type: 'wait' }`, apply nothing, don't count it as a failure, and try again on the next tick.
- **Answers first:** while a trade offer is open, let bots that still have to answer it act before the player who made it. Otherwise SamBot keeps waiting and the bots never answer. After about 24 seconds it withdraws the offer anyway.

## Max mode

`samAction(view, seat, { mode: 'max' })` (opponent skill reading is on by default in this mode): no persona rules, no grudges against the leader. Each trade is judged by how it changes the bot's win chance, now (the learned model after its best follow-up moves) and over the next 2 rounds (the forecast), blended half and half. Offers go to one player at a time: the one where (chance they accept) × (what the bot gains) is highest. The chance they accept comes from their own judgement of the trade, made noisier for weaker players, lowered after the bot robbed a person, and corrected by how they have actually answered the bot's offers this game.

Measured in Tradefolk (win share; a fair share is 25%):

| Table | Max mode | Others |
|---|---|---|
| max, normal SamBot, hard, hard (1,200 games; both at one table, see the note) | 44.6% | SamBot 23.5%, hard 16.0% |
| max with the trade forecast vs max without it; field max, hard, hard (1,500 paired boards) | 48.5% | without forecast 46.7% (+1.8 ±3.0) |
| max vs three hard (400) | 55.0% | hard 15.0% |
| max with skill reading vs max without; field hard, normal, easy (1,500 paired boards) | 77.5% | without 75.1% (+2.3 ±2.3) |
| max with skill reading vs max without; field max, easy, normal (1,500 paired boards) | 53.9% | without 52.9% (+1.0 ±2.7) |
| max with counteroffers vs max without; field max, hard, hard (1,500 paired boards) | 46.2% | without 45.9% (+0.3 ±2.2) |
| max with the win-now check vs max without; three hard (1,500 paired boards) | 74.7% | without 74.7% (every game identical) |
| max with the win-now check vs max without; field max, hard, hard (1,500 paired boards) | 47.7% | without 47.5% (+0.1 ±0.2; 1,493 games identical) |
| human-like with counteroffers vs without, hard, hard (1,600; both at one table, see the note; not measured again) | 35.3% | without 30.8% |
| on the real engine (counters native, offer cap 8): max with counteroffers vs without (800; both at one table, see the note; not measured again) | 37.8% | without 33.5% |
| on the real engine: max vs three hard (400) | 55.5% | hard 14.8% |

Note on the "with vs without" rows. "Paired" rows were measured on 12/24 with `catanai/research/pbench.mjs` in a copy of the live tree: the two variants play the same boards in the same seat, in separate games, against the field named. Before that, both variants sat at one table, the first-listed always directly before the second (`catanai/web/bench.mjs` before its seating fix), and that seating favoured the first-listed. Measured that way, the trade forecast had read 38.3% vs 32.1%, skill reading 47.8% vs 39.8% and 46.0% vs 33.4%, counteroffers 39.4% vs 29.6%, the win-now check 47.5% vs 37.4%. The rows marked "both at one table" still carry that seating.

Ranked scale (`data/ranked/anchors.json`, hard = 1500, measured before counteroffers): `sam10max` 1609, `sam10` 1577, normal 1346, easy 985. Use level id `sam10max` for max mode so ranked play finds its rating.

## Exploit testing

`catanai/web/adversaries.mjs` has attackers: players doing odd things on purpose. Run one as `adv:<kind>` in `catanai/web/bench.mjs`; a seat ending in `!` is what the attackers target (default: SamBot seats). Results against max mode (400 games each; baseline 55.0% against three hard bots):

| Attacker | Max mode wins (baseline 55.0%) | Human-like SamBot wins (baseline 42.4%) | Attacker wins (vs max) | – | Verdict | – |
|---|---|---|---|---|---|---|
| fisher: lopsided offers every turn | 54.0% | 45.0% | 14.2% | – | no effect | – |
| spammer: generous offers, then cancelled | 54.8% | 43.0% (2,000 games) | 15.0% | – | no effect (a 39.8% at 400 games was noise) | – |
| flooder: 90 offers a turn to push events out of the log | 49.3% before the engine's offer cap; **57.3% with it** | 45.0% | 14.0% | – | fixed: the engine now allows 8 offers per player per turn | – |
| feeder: generous trades early | 53.5% | 44.0% | 6.5% | – | no effect | – |
| sandbag: poor opening on purpose | 54.3% | 43.0% | 0.0% | – | no effect | – |
| griefer: always robs SamBot, refuses its offers | 33.8% | 25.8% | 11.8% | – | hurts, but the griefer loses too (spite, not a winning line). A plain hard bot targeted the same way falls from 25% to 16%: the same relative loss, so this is the game, not a SamBot flaw | – |
| roads only | 53.8% | 45.8% | 0.0% | – | no effect | – |
| army: buys and plays every action card | 51.5% | 42.8% | 14.8% | – | no effect | – |
| hoarder: saves for cities only | 54.3% | 51.0% | 0.0% | – | no effect | – |
| random legal moves | 55.8% | 47.3% | 0.0% | – | no effect | – |

400 games per row (±5 points) unless noted; baselines are SamBot against three hard bots (max: 400 games; human-like: 2,000 games).

Defenses built in:
- **Offers cost nothing, so they count for nothing.** The skill read uses only costly signals: the opening, bank trades below a player's rate, cards lost to 7s. Completed-trade balance was tested and dropped (it predicted nothing, and feeding trades could have faked a weak profile).
- **Every skill effect is capped.** At most −0.75 / +0.5 logits in the win model, so a sandbagger can only shift the bot's view a little, and pays for it with a bad opening.
- **Flooding:** when more lines arrive than the log window shows, the counter keeps what it had, pays for purchases it can see on the board (new roads, villages, cities, action cards), and recovers a missed dice roll from the bank totals. Error per opponent hand with a flooder: 1.19 cards before, 0.62 now (0.25 without a flooder). The full fix belongs in the engine: a cap on offers per turn.

## Variants

SamBot plays every variant and module itself, except where its own version measured worse:

- **Its own moves everywhere:** setup, robber and pirate, discards (commodities too), free roads, its turn, trades (offers and answers use base resources only: the model gives module cards no value, so it never trades them).
- **Ships (Seafaring):** ships are moves in its search and in its opening; ship routes count for the longest road; gold tiles count as production of what it lacks; settling a new island scores the +2 in its search; the pirate goes on sea hexes.
- **Points to win:** the model was trained to 10, so VP features are scaled by 10 / target (14 on the islands map, 13 with knights, and so on).
- **Dice odds (`dice.js`):** the event deck is counted from the log since the last reshuffle; Merchant Wagons at 3–4 players rerolls 2 and 12. Production, forecasts and rollouts use these odds.
- **Module state in the search (`modsim.js`):** river coins (+1 for settling or building a road by a river, +3 for a bridge, richest +1 VP, poorest −2) and caravan junction points. Coin exchanges, buying coins and bridges are SamBot's own moves, scored by its model.
- **Production from module tiles:** fishing grounds and the lake count as about half a card per fish roll.
- **Harbormaster:** the +2 for most harbor points is simulated; harbor rates come from the engine.
- **Event cards (`modplay.js`):** which card to take, give, or steal, and which road an earthquake breaks, are chosen by its model.
- **Explorers moves of its own (`modown.js`, level 10):** buying a resource for 2 coins and upgrading to a harbor settlement are moves in its search, so bank trades and coin purchases toward a harbor settlement are planned (the module bot bought only a target's last missing card, and SamBot ended games holding 11.6 coins against the hard bots' 7.5). Paired games against three hard bots (`catanai/web/pairbench.mjs`), land ho, 1,000 each: coins +3.7 ±3.1, harbor settlements +3.8 ±2.3; with SamBot also steering its settler ships (lab part `exs`): full scenario +6.0 ±2.5 (2,000), lairs +7.0, fish +0.2, spices +1.8, land ho -4.2 (500 each). Steering alone lost on land ho (-4.0 ±3.1), so it stays a lab part.
- **Knights choices of its own (`modown.js`, level 10):** the alchemist (the module bot never played it and discarded it first at the hand cap): SamBot picks the roll its model likes best and plays the card when that beats an ordinary roll; the inventor's two number tokens and the resource monopoly's resource by its model (or it keeps the card); and which city to lose to the barbarians. 2,200 paired games against three hard bots: 35.0% vs 28.7%, +6.3 ±2.2.
- **Left to the module bots:** every other module prompt and module turn action (knights, recruiting and city improvements, wagons, raids, explorers ships and crews, the caravan vote, ...). On its turn SamBot asks the module bot first unless its own best move builds a settlement or city, as Tradefolk's hard bot does.
- **Left to the hard bot:** the Extra Build phase (special build variant, and 5–6 players). SamBot's own build search there did worse at 6 players.
- **Research settings at level 10 (`next.js`)** (the forecast move choice, the opening model, the card bonus): on in module games per module, where head-to-head benchmarks showed a gain (`NEXT_MODULES`; a game with several modules gets only what all of them allow). Level 10 with them vs level 10 without, two hard bots at the table, 600 games each: events 57.7% vs 17.2%, fishing 50.3% vs 30.8%, rivers 52.2% vs 25.3%, caravans 47.0% vs 23.0%, wagons 39.3% vs 27.5%, knights 30.8% vs 24.3%, raids 34.7% vs 30.0% (1,200), fog 41.8% vs 22.0%. On the islands map and in explorers only the forecast move choice is on (islands 38.7% vs 26.3%; explorers 28.8% vs 24.0%, 1,200 games): with the opening model they were even or worse.
- **Offers and endgame pieces in module games (`next.js` `modCaps`, Dec 25):** the default-mode offers (up to 5 a turn), win offers, win steals and the forced win now also play in module games at level 10 (before, they were tied to the knight forecast, base game only). Switch: `ROOT_MODPORT = 0` (lab: `mp0` / `mp1`). Paired vs three hard bots, 800 boards each, all four pieces vs none: islands +11.0 ±3.9, fog +13.8 ±4.0, knights +11.6 ±3.9, explorers +6.6 ±3.6, events +15.3 ±4.0, fishing +11.4 ±3.8, caravans +13.8 ±4.1, raids +12.6 ±4.1, wagons +8.9 ±4.0. Worst move on the islands map rose from about 300 to about 520 ms under load (6 processes). Backup: `catanai/backups/sambot-before-modport/`.
- **Knight forecast in module games (`next.js` `ROOT_FKMODS`, Dec 25):** the forecast plays knights, the robber, Largest Army and the other action cards (as in the base game) in events, fishing, rivers and caravans and their combinations: the modules with the base game's cards, robber and awards (`fkModulesOk`; a robber not yet on the board is off every hex). Paired vs three hard bots, 800 boards on each of two seeds: events +3.0 ±3.3 / +0.9 ±3.1, rivers +4.1 ±3.2 / +3.6 ±3.4, caravans +2.4 ±3.4 / +0.9 ±3.2, fishing +0.3 ±2.5 / +1.5 ±2.6; together about +2.1 ±1.1. Switch: `ROOT_FKMODS = 0` (lab: `nofk` off, `fkx` on). Backup: `catanai/backups/sambot-before-fkmods/`.
- **Card counting in knights (`tracker.js` `TRACK_COM`, Dec 25):** commodities are counted apart from resources (the hand counts include them; production lines with a commodity were dropped whole), and recruiting, activating, promoting, walls, improvements, Irrigation, Mining, Medicine, the 2-card resource monopoly, Wedding, Master Merchant and Commercial Harbor move the right cards. Misplaced cards per opponent hand 1.4–1.9 → 0.2–0.4 (base game 0.1–0.2). Paired vs three hard bots: +1.5 ±2.7 (1,600 boards), -0.1 ±4.0 (800); kept as a correctness fix. Switch: `TRACK_COM = 0` (lab: `notcom`). Backup: `catanai/backups/sambot-before-tcom/`.
- **Card counting in other modules (`tracker.js` `TRACK_MODS`, Dec 25):** module purchases and payments move the right cards (settlers, crews, port settlements, baggage upgrades, caravan bids, raid knights' grain, gold trades and sales; log endings such as "for the discovery" are stripped). Misplaced cards per opponent hand: explorers 0.60 → 0.06, rivers 0.40 → 0.17, raids 0.21 → 0.09, fog 0.32 → 0.20, wagons and caravans about unchanged. Paired vs three hard bots, 1,600 boards: explorers +1.8 ±2.3, rivers +1.2 ±2.3 (earlier 800: -2.8 ±3.3, +2.1 ±3.5). Switch: `TRACK_MODS = 0` (lab: `notmod`). Backup: `catanai/backups/sambot-before-tmod/`.
- **Ships in the seafarers forecast (`next.js` `ROOT_PH` = `PH_SHIP`, Dec 25):** the plain forecast's settlers reach spots by road or ship (up to 3 steps), build ships toward them and count the +2 for a first settlement on a new island (`forecast.js` `spotsSea`). Paired vs three hard bots on the islands map: +4.1 ±3.2 (800 boards) and +2.2 ±2.2 (1,600 fresh boards); fog +0.1 ±1.6. Other modules unchanged (the bit is read only in sea games). Switch: `ROOT_PH = 0` (lab: `phx` clears it; any `phN` replaces it). Backup: `catanai/backups/sambot-before-phship/`.
- **Card counting fixes from the tracker audit (`tracker.js` `TRACK_FIX`, Dec 25):** `catanai/research/modport/trackaudit.mjs` diffs the tracker against true hands after every move and charges each new error to the move that caused it. Fixed: events' "gives 1 card to" gifts (an unknown card, moved like a steal) and road repairs, rivers' bridges, knights' Trade Monopoly (at most 1 commodity from each) and the commodity share of Wedding / Master Merchant. Error per opponent hand: events 0.71 → 0.56, rivers 0.41 → 0.35, knights 0.91 → 0.82; every other variant unchanged. Paired vs three hard bots (800 boards): events +0.3 ±2.8, rivers -0.4 ±1.9, knights +1.1 ±2.3. Switch: `TRACK_FIX = 0` (lab: `notfix`). Not on: wagons' unlogged grain for extra movement (lab `twg`; -1.4 ±2.2). Backup: `catanai/backups/sambot-before-tfix/`.
- **Root corrections in knights (`next.js` `RESID_MODULES`, Dec 26):** the root corrections (`ROOT_TERMS`, as in the base game) now also run in knights games, where the forecast plays no knights. Paired: vs three hard bots +4.9 ±3.4 (800 boards) and +2.0 ±2.4 (1,600 fresh boards); vs SamBot and two hard bots +1.4 ±3.3 (800). Not in events, fishing or rivers (-1.3, +1.5, -1.5 at 800, null), nor in knights combinations (unmeasured). Switch: empty `RESID_MODULES` (lab: `rs0`, `rs1`). Backup: `catanai/backups/sambot-before-knresid/`.
- **Explorers consistency fixes (`next.js` `PH_SCENARIO`, Dec 26):** on the full explorers map the plain forecast and features drop the phantom action-card deck and card features (the module has no action cards), the road features without awards, know its harbors (2 stone + 2 grain for +1 VP) and 2-ore cities, and skip blocked spots and edges (`forecast.js` / `features.js` `PH_DECK`, `PH_DEV`, `PH_ROAD`, `PH_EXH`, `PH_BLOCK`). Paired vs three hard bots +4.3 ±4.1 (800 boards) and +4.5 ±2.9 (1,600 fresh); vs SamBot and two hard bots +0.8 ±4.4 (600). Lairs scenario (added Dec 26): +14.6 ±4.2 (800) and +11.5 ±5.8 (400 fresh) vs three hard bots, +9.8 ±6.1 (400) vs SamBot and two hard bots; backup `catanai/backups/sambot-before-exlairs/`. Land Ho scenario (added Dec 26): +18.3 ±4.5 (600) and +19.0 ±6.1 (300 fresh) vs three hard bots, +19.3 ±6.7 (300) vs SamBot and two hard bots; backup `catanai/backups/sambot-before-exlandho/`. Switch: empty `PH_SCENARIO` (lab: `phx`, `phN`). Backup: `catanai/backups/sambot-before-exph/`.
- **Raids consistency fixes (`next.js` `PH_RAIDS`, Dec 25):** games with only the raids module get the same fixes except the explorers harbors: no phantom action-card deck or card features, road features follow the awards rule, blocked spots and edges are skipped. Paired vs three hard bots +6.5 ±4.7 (600 boards) and +2.5 ±3.7 (1,000 fresh), pooled +4.0 ±2.9; vs SamBot and two hard bots +1.3 ±4.6 (600). Switch: `PH_RAIDS = 0` (lab: `phx`, `phN`). Backup: `catanai/backups/sambot-before-raids/`.
- **Speed:** event-deck games run on the fast kernel (`kernel.js` now models dice odds and blocked spots; checked number for number against the plain code). The other module games use the plain code, which keeps each seat's production, harbors and expansion per position (`w.pk`, a token every change of pieces replaces) and reuses what a move can't change; whole games replay move for move the same. Average ms per move, one process: events 3.7 → 0.6, knights 3.7 → about 2, fog 8.6 → about 5, explorers 6.7 → about 4.
- **Failure sweep:** `node catanai/web/sweep.mjs` plays easy, normal, hard, SamBot 1, 5, 10 and max in every module combination the engine accepts (single modules with every option, all pairs, rule variants off and on, 3–8 seats) and lists crashes, illegal moves and unfinished games with a repro line each. Last run (360 games): no crashes, no unfinished games, no illegal SamBot moves.

Measured against three hard bots (fair share 25%; 400 games, seed 41, unless noted). "Now" is the code with the research merge, the per-module research settings and the speed work (400 games, seed 41, 4 processes). "Before" is the original SamBot, which passed every module game and harbormaster to the hard bot, so 25%. "Delegating" is SamBot playing only its core moves and passing every module decision on, on the same engine.

| Variant | Before | Delegating | Then | Now (with research settings, Dec 2026) | ms per move then | ms per move now |
|---|---|---|---|---|---|---|
| base (1,200 games, seed 81) | 39.3% | 41.5% | 42.1% | 60.8% (400 games) | 4.3 / 160 | 0.7 / 28 |
| friendly robber | 41.3% | 41.3% | 42.8% | 56.8% | 4.3 / 158 | 1.0 / 108 |
| harbormaster | 25% | 36.8% | 44.5% | 57.0% | 4.9 / 161 | 3.6 / 170 |
| special build | 47.0% | 47.0% | 46.0% | 47.8% | 1.9 / 152 | 0.6 / 32 |
| events | 25% | 35.5% | 42.3% | 65.5% | 3.4 / 152 | 0.8 / 37 |
| Seafaring, islands | 25% | 13.8% | 38.3% | 41.5% | 8.5 / 180 | 4.8 / 166 |
| Seafaring, fog | 25% | 34.8% | 37.8% (40.6%, 1,800 games) | 51.2% | 10.0 / 174 | 5.2 / 178 |
| fishing | 25% | 37.5% | 59.0% | 64.8% | 4.4 / 165 | 2.9 / 103 |
| rivers | 25% | 21.8% | 39.5% | 48.0% | 3.6 / 152 | 3.9 / 77 |
| caravans | 25% | 34.3% | 37.8% (40.4%, 1,200 games) | 57.5% | 3.8 / 163 | 3.1 / 151 |
| raids | 25% | 40.3% | 42.8% | 45.8% | 3.7 / 152 | 3.8 / 101 |
| wagons | 25% | 24.3% | 40.5% | 41.3% | 3.2 / 151 | 3.7 / 82 |
| knights | 25% | 32.8% | 35.3% (28–31% on other seeds) | 29.8% | 3.6 / 165 | 3.3 / 151 |
| explorers | 25% | 20.0% | 26.3% | 24.3% | 6.1 / 178 | 3.3 / 158 |
| 3 players, special build (fair 33%) | 45.3% | 45.3% | 48.0% | – | 1.3 / 152 | – |
| 5 players, special build (fair 20%) | 35.8% | 35.8% | 40.3% | – | 4.1 / 164 | – |
| 6 players, special build (fair 17%) | 40.0% | 40.0% | 42.0% | – | 5.6 / 162 | – |
| 6 players, paired turns (fair 17%; 1,000 games) | 33.2% | 33.2% | 29.7% | – | 8.3 / 184 | – |

Tried and dropped (no gain measured): a value for turning over fog tiles; SamBot voting on caravans itself (2–3 points worse); valuing the knights, raids and wagons second opening as a city; a model trained on knights games (26.1% vs 28.4%, 800 games each); module actions after its own moves.

Per-variant models: `catanai/results/variant_data.sh VARIANT GAMES` generates games, converts them and fits `models/web_VARIANT.json`. Try it with `bench.mjs "sam@/abs/path/web_VARIANT.json,hard,hard,hard" N 6 SEED --variant VARIANT`. If it wins, run `python src/export_variants.py VARIANT=models/web_VARIANT.json` and SamBot uses it in that variant (`variantKey` in `index.js`).

Lab flags (5th spec field): `nomod` turns off module actions on SamBot's turn; `modlate` lets module actions come only after its own moves; `nonext` turns the research settings off; `nx` turns all of them on in any module game, `nxr` / `nxo` / `nxd` one part (forecast choice, opening model, card bonus). `win` makes SamBot play its own Extra Build slot (off by default: it measured worse). `mx=a+b` sets the module moves SamBot plays itself (`modown.js` parts, e.g. `mx=exg+exh+exs`, `mx=kna+knp`; `mx=none` for none) instead of the per-module defaults. `catanai/web/pairbench.mjs A B GAMES` plays every game seed twice, A or B in the same seat against the same table, and reports the paired difference; `catanai/web/modstats.mjs` tallies how each seat scored in module games.

## Levels

`SAM_LEVELS[i] = { level, temperature, elo, slip?, slipT? }`. Levels 1-6 loosen every choice by `temperature` (and so skip the forecast choice, the opening book and module moves). Levels 7-9 play the full level-10 bot but, on a `slip` share of turn and opening decisions, pick by score at random (softmax at `slipT`): an occasional mistake rather than constant looseness. `elo` is the ranked anchor (Tradefolk hard bot = 1500), rebuilt on 2026-12-24 for even steps of about 100:

| Level | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 10 max |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Setting | T 3 | T 0.121 | T 0.0573 | T 0.0397 | T 0.0291 | T 0.0215 | slip 0.765 | slip 0.50 | slip 0.25 | best move | max mode |
| Rating | 820 | 930 | 1042 | 1121 | 1230 | 1300 | 1422 | 1522 | 1599 | 1702 | 1764 |

Built-in bots on the same scale: easy 1010, normal 1360, hard 1500. Ratings come from:

```
node ranked/calibrate-bots.js 12000 data/ranked --levels easy,normal,hard,sam1,sam2,sam3,sam4,sam5,sam6,sam7,sam8,sam9,sam10,sam10max --refs easy,normal,hard --procs 4
```

This writes `data/ranked/anchors.json` with level ids `sam1`..`sam10`. Use those ids for the bot levels so ranked play can find their ratings. `SAM_SUGGESTED` maps easy/medium/hard to a level, as a starting point for playtesting.

## Updating the brain

The base game's weights and settings come from `catanai/research/tune` (tuned on wins). A better set goes into `MODEL` in `weights.js`
and the numbers beside it in `next.js` (`NEXT.devbias`, `ROOT_MIX`, `ROOT_RESID`, `ROOT_CAP`, `ROOT_ROADTHIN`, `ROOT_WINGAPS`).
Then renew the two games in `test/sambot-playouts.test.js` (`node catanai/native/playout-fixture.mjs 10`, and with `race`),
run `catanai/research/gate/gate.mjs`, and check the expansions too. Do not run `catanai/src/export_web.py`: it knows only the first model and refuses.

`catanai/web/` has Node tools that play Tradefolk games for the lab:
- `play.mjs`: game loop and seat specs;
- `datagen.mjs`: training data from Tradefolk games, converted with `src/import_web.py`;
- `bench.mjs`: win rates per bot, seats rotated.

## Research upgrade (`next`), on by default at level 10

Merged 2026-12-24 from `shared/sambot-next/` (full write-up: `catanai/research/REPORT.md`).

- **Faster:** a typed-array kernel (`kernel.js`, `fast.js`) that plays bit-identical games, 8-10x faster per decision.
- **Stronger:** three changes behind `next` (`next.js`):
  - picks among its top 4 moves by a two-round forecast;
  - scores opening drafts half by a model learned from 30,000 self-play games (`opening.js`, `opening-weights.js`);
  - adds a bonus for buying action cards in that choice.
- **Where it applies:** level 10, in games without scenario modules or ships. Everything else plays as before.
- **Turn it off:** set `NEXT_DEFAULT = false` in `next.js`, or pass `{ next: false }`.
- **Backup** of the pre-merge files: `catanai/backups/sambot-before-next/`.

| Live engine, vs 3 hard bots | Before | After |
|---|---|---|
| Level 10 (600 games) | 42.9% | 58.7%, 0.7 ms/move (worst 29 ms) |
| Max mode (400 games) | 52.5% | 69.8%, 1.3 ms/move (worst 27 ms) |

Ranked anchors after the merge (1,500 games, hard pinned at 1500): easy 985, normal 1355, sam9 1511, sam10 1647 (was 1577), sam10max 1691 (was 1609).

### Added later on 2026-12-24 (level 10, base game and rule variants; all paired, 95% intervals)

| Change | Switch off | vs 3 hard bots | SamBot + 2 hard | Max mode |
|---|---|---|---|---|
| Forecast plays knights, robber, Largest Army and action cards; card bonus 0.05 → 0.025 (`forecast.js`) | `NEXT.fk = 0` / flag `nofk` | +4.4 ±1.5 (4,000 boards) | +2.4 ±2.2 | +5.3 ±1.9 |
| Root corrections: 36 fitted terms on a move's score, mostly "play Road Building / Year of Plenty / Monopoly instead of holding them" (`next.js` rootBias) | `ROOT_RESID = 0` | +1.1 ±0.8 (16,000) | +2.5 ±1.6 | +2.5 ±1.6 |
| Forced win this turn: exact search for builds and bank trades that reach the target now (`winturn.js`) | `ROOT_WINTURN = 0` | +1.1 ±0.2 (8,000) | +1.0 ±0.3 | +0.9 ±0.3 |
| Opening book: opening-spot model fitted on playouts, tables of 3–6 (`opening-book.js`) | `BOOK_SEATS = []` | +1.2 ±1.0 (8,000) | +1.8 ±1.4 | +0.9 ±1.4 |
| Win offers: when one card from a player completes a winning line this turn, offer that trade to the table and confirm any taker (`winturn.js` winTrades, `index.js` winOffer). The usual offer logic offers nothing at 8+ points | `ROOT_WINOFFER = 0` | +1.2 ±0.2 (8,000; 99 games won only with it, 0 only without) | +1.3 ±0.4 | +0.6 ±0.3 |
| Endgame offers and steals, on top of the row above: up to 7 win offers a turn (was 3), asking for up to 3 cards (was 1); the robber, its victim and a knight are valued by the chance the steal completes a winning line this turn (`winturn.js` winTrades, `index.js` winOffer, winAfter) | `ROOT_WINOFFER = 3` + `ROOT_WINGET = 1` + `ROOT_WINSTEAL = 0` (all off: `ROOT_WINOFFER = 0`) | +1.2 ±0.2 (8,000; 100 games won only with it, 3 only without) | +1.1 ±0.4 | +0.7 ±0.3 |
| Default-mode offers: up to 3 a turn (was 1; 5 since the next row): first those a player like me would take, then, when none of them pays, the best for me alone; none repeated the next turn (`index.js` bestOffer). Max mode unchanged. Most of the gain against hard bots comes from them accepting readily; the gain against SamBots alone is the column after next | `ROOT_SELFOFFER = 0` | +7.3 ±1.2 (8,000) | +9.7 ±1.8 (4 SamBots only: +2.3 ±1.7; 3 SamBots: +1.3 ±1.9) | identical |
- At a table with any person (a seat with `isBot: false`), default-mode offers are capped at 2 a turn (`ROOT_HUMANOFFERS`): bots answer at once, but each offer holds people up to about 9 s (6 s to answer, 3 s grace), so 5 a turn could cost them 45 s per SamBot turn. Lab: `PLAY_HUMANS=3` marks seat 3 as a person.
| The same with up to 5 offers a turn (`ROOT_SELFOFFER = 5`; 3 before), against the row above | `ROOT_SELFOFFER = 3` | +1.2 ±1.0 (8,000) | +2.5 ±1.7 (4 SamBots only: +1.7 ±1.5) | identical |

- Each change was measured against the bot just before it; no attacker bot gained from any of them.
- Level 10 against 3 hard bots, 1,200 games, seed 402: 62.3% with the forecast change, **66.8%** after all four. Without the forecast change, 57.7% on the same seed.
- About 0.6 ms per move (1.3 in max mode); worst move 127 ms (max mode, after the endgame row).
- Backups: `catanai/backups/sambot-before-fk/`, `-m3/`, `-m5/`, `-m6/`, `-m7/`, `-m8/`, `-m9/`, `-m9b/`.
- Module play shipped the same day (`modown.js`, see Variants): knights +6.3 ±2.2, explorers +8.2 (2,000 paired games). Re-checked on the fixed harness (replay memory bias removed, 1,500 paired games): knights +4.5 ±2.1, explorers +4.9 ±2.7.
- Lab flags re-checked and left off (2,000 paired games vs level 10): fk robber weighted by hidden VP `rbl1` +0.7 ±1.0, by win chance `rbl2` +0.5 ±1.3, a 3-round forecast `hz3` -0.8 ±1.6.
- Not shipped: card plays searched below the root (+0.3 ±0.7), and five other fixes that read as "obviously right" but measured null on the paired harness: the win-now check v2 (`wn2`), the robber threat bonus (`wr`), the calibrated hidden-VP belief (`hv`), the special-build forecast (`sbf`) and pair-aware turn order (`pt`). They stay as lab flags.

## Trade sanity rules (all modes and personas)

Found with `catanai/web/tradeaudit.mjs`, which plays games and judges every completed trade with the true hands.

- **Never hand the player on turn the game** (`winnow.js`).
  - SamBot estimates their chance of reaching the target this turn, with and without the trade, from:
    - every order of up to 4 builds, paid at their bank rates;
    - a knight for Largest Army;
    - their likely hidden VP cards.
  - It refuses the trade, and filters counters, if that chance rises by more than 1 point.
  - Results:
    - same-turn wins after a SamBot acceptance fell from 57 to 28 per ~14,000 trades (most of the rest would have happened anyway);
    - max mode, paired (1,500 boards each): no difference against three hard bots (every game identical) and +0.1 ±0.2 at a table with another max bot (1,493 games identical); the earlier +10 points head-to-head (47.5% vs 37.4%, 800 games) was the seating bias noted under the max-mode table;
    - default mode unchanged (its persona already refuses players at 8+);
    - cost is not measurable (1.10 vs 1.18 ms per move).
  - Lab flag to turn it off: `nowin`.
- **Never give a player what the bank would take for the same cards** (`bankBeats`).
  - At an equal price the bank is better, because a player trade also helps the partner.
  - It's filtered from offers, answers, counters and confirmations.
  - Such trades were about 1% of SamBot trades; now 0.

Personas keep their character: impulsive still takes slightly losing trades to build now. None of the remaining worst trades costs more than about 3 points of win chance.
