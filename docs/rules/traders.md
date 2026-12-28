# Catan: Traders & Barbarians - implementation spec

Source: Klaus Teuber rulebook (Catan GmbH 2020) and 5-6 Player Extension booklet. (?) = unconfirmed or conflicting.

## Shared
- Campaign order: Fishermen, Rivers, Caravans, Barbarian Attack, Traders & Barbarians.
- Fish tokens and gold are not resources: no hand limit, not discarded on 7, not stolen, not taken by Monopoly.

## 1. The Fishermen of Catan - VP 10 (11 with old boot)
- Components: 6 fishing grounds (numbers 4,5,6,8,9,10), 1 lake, 29 fish tokens, 1 old boot.
- Fish values: 29 tokens; component list says "x11, x10, x8" (?).
- Setup: lake replaces desert, not on coast. Fish and boot shuffled face down. Fishing ground on a free vertex of each frame section. Robber off-board until first 7.
- Second settlement next to a fishing ground or lake: one random fish token (may be the boot).
- Lake numbers: caption says 2,3,11,12; component list says 4,5,6,8,9,10 (?).
- Collection: fishing ground number rolled -> adjacent settlement +1 fish, city +2. Lake on 2,3,11,12 -> same.
- Max 7 tokens (boot not counted); once per turn at 7, swap one held token for a fresh draw and stop drawing. Excess fish lost (no change). Fish drawn starting with the active player, clockwise. Multiple fish actions per turn, each paid separately. No fish trading.
- Empty supply: nobody draws. When last face-down token is drawn, flip used tokens and reshuffle.
- Old boot: reveal on draw. On your turn you may give it to a player with equal or more public VP. Holder needs +1 VP.
- Fish actions (discard face up on your turn):
  - 2: remove robber until next 7 or knight.
  - 3: steal random resource.
  - 4: take 1 resource from bank.
  - 5: build 1 free road.
  - 7: draw 1 free development card.

## 2. The Rivers of Catan - VP 10
- Components: 3 river tiles (one 3-hex, two 4-hex), 2 sea frame pieces (replace 4-5 and 5-6), 12 bridges, Wealthiest Settler (+1 VP), Poor Settler (-2 VP).
- Remove: 2 mountain, 2 hills, 2 pasture, 1 desert. Two swamps get no tokens; robber starts on swamp.
- Numbers: "A" on any coastal hex; token 2 goes on the 12 hex (produces on 2 and 12).
- Start: normal 2 settlements and roads; no roads on bridge sites (paths crossing a river).
- Coins: +1 per settlement touching a river; +1 per river-adjacent road; city upgrade gives 0.
- Bridge: 2 brick + 1 lumber, must connect to your network, 7 sites, max 3, +3 coins, counts as road.
- Gold: twice per turn, 2 gold -> 1 resource. Bank converts 4:1 to gold (3:1 with 3:1 harbor). Trade gold with players.
- Poor Settler: holder(s) of fewest coins, -2 VP. Wealthiest Settler: sole holder of most coins, +1 VP; lost when someone equals you.
- Ends at 10 VP.

## 3. The Caravans - VP 12
- Components: 1 oasis (replaces desert, center), 22 camels.
- Robber enters on first 7 onto a numbered hex (not oasis).
- One wagon per turn if you built any settlement/city (not one per building); placed after your turn by vote. Two players: 2 wagons per vote (majority picks both, on different trains; tie gives one each).
- Placement: on a path without a camel (road OK). Caravan's first camel starts from one of 3 oasis arrows. Each next camel touches the front of the previous camel, front pointing away. No branching.
- Caravans end when unextendable; all end when camels run out.
- Vote (starts with active player, clockwise): bid wool/grain, 1 vote per card. One player with over half of all votes chooses. Else the location with the most votes wins. Else the player with the most votes chooses. Else the active player. Bid cards discarded.
- Road on camel path counts double for Longest Road; settlement/city between camels +1 VP.

## 4. Barbarian Attack - VP 12
- Components (2018 rulebook v6.250701): 36 barbarians, 40 coins, 24 knights (6 per player), 26 cards (Knighthood 14, Swift Knight 4, Capture 4, Treason 4). No base dev cards, Largest Army or robber.
- Setup: castle + desert; 10 coastal hexes (2 hills, 2 forests, 3 pasture, 2 fields, 1 mountain), inner ring the rest; barbarians on the 2 and 12 hexes. Second placement is a city (1 card per hex).
- Attack (per building placed, not in setup): up to 3 landings; each roll must be a non-7 matching a coastal hex and differ from earlier rolls of this attack. A hex with 3 barbarians takes none (roll still used). Third barbarian conquers the hex at once: no production, no building on its edges/corners.
- Building touching only conquered hexes is sideways: 0 VP, port unusable. Victory un-conquers the hex.
- 7: discard as usual, no robber; steal 1 random card from a player of your choice. Coins are not cards.
- Coins: trade cards for 1 coin at bank rate (4:1, 3:1, 2:1), many times. 2 coins buy 1 chosen resource, twice per turn.
- Cards: building a card means playing it at once, then discard; any number per turn. Capture: remove a coastal barbarian into your prisoners (redraw if none). Treason: take 2 coins, move 2 barbarians from 2 different hexes to 2 other unconquered coastal hexes (supply fills any shortfall).
- End of turn: move each knight up to 3 paths (5 for 1 grain each); castle-path knights must move; end on an empty non-castle path.
- Victory check clockwise from the 4 hex: at least 1 barbarian and more knights than barbarians. Prisoners: sole involved player gets all; else 1 each, rest to most knights (tie: dice, others 3 coins); too few: dice, losers 3 coins. Then liberate the hex and roll a die (1/6, 2/5, 3/4 = pair of opposite paths): knights there go home, 3 coins each.
- 2 prisoners = 1 VP. Not implemented: coin trades between players, neutral knight (2-player Catan) and Event Cards tweaks.

## 5. Traders & Barbarians (main) - VP 13
- Components: 40 gold, 4 wagons, 30 barbarians (3 used), 20 baggage cards (5 per player, 1-5), 36 commodity tokens, 3 trade hexes, dev cards (see (?)).
- Setup: frame with 2 sea pieces (replacing 1-2 and 5-6). Remove desert, 1 pasture, 1 field. Trade hexes get no number; remove 2 and 12 tokens. Second settlement becomes city with your wagon on it. Start with 5 gold. Barbarians on 3 black-cross paths. No robber, no Longest Road.
- Commodities: castle gives tools and sand; quarry gives marble and sand; glassworks gives glass and tools. Deliver glass/marble to castle, tools to quarry, sand to glassworks. Token split per stack (?).
- Trade hexes: central plaza not buildable; 3 sea-side paths not buildable; 4 land corners buildable; interior paths buildable.
- Wagon: 4 MP base. Costs: 2 no road; 1 own road; 1 + 1 gold to owner for opponent road; +2 if barbarian. Stops on central plaza. No partial moves. Pay 1 grain for +2 MP once per move. Entering a plaza costs an interior path (2 MP). Swift Journey: take the move action again.
- Arrival at trade hex plaza: first time reveals top commodity and sets destination; later delivers: token face down (1 VP), gold per baggage card, reveal next token as destination.
- Baggage train: MP 4/5/6/7/7, gold per delivery 1-5, drive-off rolls none/6/5-6/4-6/3-6. Upgrade costs: wood+wool+ore twice, then 2 wood+wool+ore twice. Upgrade by paying top card cost; last card = +1 VP. Card costs and table (?); card 1 = 4 MP.
- Drive off barbarian (after one upgrade): stop adjacent, roll die, match roll -> move barbarian to empty path. Once per barbarian per turn.
- 7 rolled: move 1 barbarian to empty path; if on road, draw resource (not gold) from owner. Discard half over 7. 2/12 rolled: reroll.
- Dev cards: 25. Knight 16, Road Building 3, Swift Journey 3, VP cards Glassmaking, Toolmaking, Quarry (1 VP each).
- Ends at 13 VP.

## 6. Variants
### Friendly Robber
- Robber may not move next to a 2-VP player's settlement or city. No legal hex: robber to desert, nobody stolen from 2-VP players.

### Catan Event Cards (replaces dice)
- Prep: 5 cards face down, New Year on top, rest on top. Each New Year repeats prep.
- Cards (count, production, effect):
  - Robber Attacks x6 (7): discard half over 7; move robber, draw 1 from adjacent player.
  - Epidemic x2 (6, 8): 1 resource per producing city.
  - Earthquake x1 (6): each turns 1 road sideways; repair 1 lumber + 1 brick; no road building until repaired; no settlement adjacent.
  - Good Neighbors x1 (6): each gives 1 to left neighbor.
  - Tournament x1 (5): most revealed knights takes 1 from bank.
  - Trade Advantage x1 (5): Longest Road holder takes 1 from any player.
  - Calm Seas x2 (9, 12): most harbors takes 1 from bank.
  - Robber Flees x2 (4): robber to desert, no steal.
  - Helpful Neighbor x2 (10, 11): most VP gives 1 to a lower-VP player.
  - Conflict x1 (3): Largest Army holder (else the sole knight leader) steals a random card.
  - Plentiful Year x1 (2): each takes 1 from bank.
  - A Beautiful Day x16 (no event): 3, 4, 5x2, 6x2, 8x4, 9x3, 10x2, 11.
  - New Year x1: reshuffle trigger.
- Event resolves first, then production.

### Harbormaster (2 VP card)
- Settlement on harbor = 1 point, city = 2. First to 3 takes card; anyone with more points takes it. VP target +1.

### Catan for Two
- 5 chits each (20 total). Two neutral players build a free settlement or road whenever you do.
- Roll twice per turn, results must differ.
- Chit actions (1 or 2 chits; 1 if your VP <= opponent's): Forced Trade (draw 2 random, give 2) or Move Robber to desert.
- Chit income: settlement next to desert +2, coast +1, both +3.

## 7. 5-6 player extension
- Requires base, Settlers 5-6, T&B 3-4. Player 2 of a pair may spend coins and fish but not trade with players.
- Fishermen: 2 lakes replace both deserts; 2 more fishing grounds (8); 14 more tokens (4 one, 5 two, 5 three).
- Rivers: a third river of 3 hexes (lengths 3, 4, 3); still 2 swamps; 60 coins.
- Caravans: 2 oases (3 start arrows each, 6 total); 11 more camels (33). Player 2 also holds a vote after building, as the active player.
- Barbarian Attack: 2 castles; the 5 and 9 coastal hexes appear twice (12 coastal hexes); still 3 landings per build and 3 barbarians to conquer; 12 more barbarians (48); no extra cards.
- T&B: 2 castles, 3 quarries, 3 glassworks; 18 goods per kind; still 3 barbarians; 12 more cards (37); 60 coins; 2 and 12 are rolled normally (no reroll); roads and settlements allowed on trade hexes.
- Events: no change.
- 7-8 (ours): each step repeats the 5-6 growth (tokens, camels, coins, barbarians, cards), except where 5-6 adds nothing.

## Uncertain (?) summary
- Fish value split; lake numbers; T&B dev count (24 vs 25); commodity split; baggage costs/MP/roll table; Treason/Intrigue wording; Rivers starting coins; 5-6 VP targets.
