# Catan: Cities & Knights - implementation spec

Source: the official Cities & Knights rulebook and the 5-6 player supplement (docs/rulebooks/cities-knights/). Written in our own words.

## Setup
- Round 1: settlement + road, clockwise. Round 2: a city + road, reverse order. Highest roll starts.
- Starting resources: 1 card per land hex touching the round-2 city (resources only, never commodities).
- Robber starts on the desert but is inactive; barbarian ship starts at the first track space.
- Each player: improvement board with 3 markers at level 0, 6 knights (2 per level), 3 walls.

## Turn
1. Roll phase: optionally play Alchemist (the only card allowed before rolling). Roll all 3 dice. Event die resolves first, then production.
2. Event die: 3 ship faces move the ship 1 step; 3 gate faces (science / trade / politics) trigger card draws.
3. Production: settlement 1 resource; city 2 of fields/hills, but 1 resource + 1 commodity on forest (paper), pasture (cloth), mountains (coin). Gold hexes give no commodities. On a 7: no production, discard (resources + commodities) above 7 cards (+2 per wall); the robber stays on the desert until the first barbarian attack.
4. Action phase, any order: trade, build, knights, progress cards.
- Bank: 4:1 and 3:1 trades work with commodities too; a 2:1 harbor only takes its own resource. Players may trade any mix of resources and commodities; progress cards are never traded.

## Event die draws
- Level L on a track means you draw a card of that color when the red die is at most L+1 (level 1: 1-2, level 2: 1-3, ... level 5: 1-6). Level 0 never draws.
- Draw order starts with the current player, clockwise.
- VP cards (Printer, Constitution) are shown at once, even off turn, and never count toward the hand limit.
- Hand limit 4 progress cards. Off your turn you discard down immediately; on your own turn you have until the end of your Action phase.

## Barbarians
- Ship moves 7 steps from the start; on the 7th it attacks, then returns to the start.
- Barbarian strength = number of cities on the board (metropolis cities count once).
- Defense = total level of all active knights of all players.
- First attack: the robber (parked off-board) goes to the desert and becomes active.
- Defense >= strength: the player with the highest active total gets a 1 VP Defender token. If several tie for highest, nobody gets it; each tied player, starting with the current player, draws a progress card from the deck they choose.
- Defense < strength: the player(s) with the lowest active total lose a city (it becomes a settlement and its wall returns to the supply). A player with no active knights counts as lowest. A player with no pillageable city (none, or only metropolises) is skipped and the next lowest is hit. Metropolises are never pillaged.
- After every attack all knights are turned inactive.

## Knights
- 2 basic (1), 2 strong (2), 2 mighty (3) per player.
- Recruit a basic knight: 1 wool + 1 ore. Placed inactive on an empty intersection connected to one of your roads; the distance rule does not apply. If both basics are on the board you must promote one first.
- Promote: 1 wool + 1 ore, one level, replaces the piece and keeps its active state. Each knight at most once per turn. Strong to mighty needs Politics level 3 (Fortress). Only if the higher level piece is in supply.
- Activate: 1 grain. You may recruit then activate, or act then activate, but a knight activated this turn cannot act this turn.
- Actions (each active knight, once, then it becomes inactive):
  - Move along your own continuous route to an empty intersection. It may pass your own pieces, never an opponent's.
  - Displace: move along your route onto an opponent knight that is strictly weaker. The displaced knight must move along its owner's routes to an empty intersection (its state unchanged), else it is removed. The attacker ends inactive.
  - Chase the robber: an active knight on a corner of the robber's hex moves the robber and steals as on a 7. Only after the first attack.
- Knights block opponents' roads, settlement spots and break longest road like a building.

## City walls
- 2 brick, one per city, at most 3 per player. Each raises the discard threshold on a 7 by 2 (max 13).
- Lost with the city when it is pillaged.

## City improvements
- Three tracks (science/paper, trade/cloth, politics/coin), 5 levels. Level N costs N commodities of the track's kind. No skipping. You need at least 1 city to buy any level (losing all cities keeps your levels but blocks buying).
- Level 3 abilities: Science (Aqueduct) take 1 resource of choice when a non-7 roll gave you no cards. Trade (Merchant Guild) trade any 2 identical commodities for 1 resource or commodity. Politics (Fortress) promote strong to mighty.
- Level 1-2 also determine the red-die draw range (above).

## Metropolis
- 3 pieces, one per track. First player to reach level 4 on a track places it on one of their cities (it must be a city without one). Reaching level 5 first makes it permanent; a player holding it at level 4 loses it to the first player reaching level 5 (that player needs an eligible city).
- Worth 2 VP (city 2 + 2 = 4). Never pillaged.
- If you have no city free of a metropolis you cannot buy a level that would claim one.

## Progress cards (54: 18 per color)
Science: Alchemist 2, Crane 2, Engineer 1, Inventor 2, Irrigation 2, Medicine 2, Mining 2, Printer 1 (VP), Road Building 2, Smith 2.
Trade: Commercial Harbor 2, Master Merchant 2, Merchant 6, Merchant Fleet 2, Resource Monopoly 4, Trade Monopoly 2.
Politics: Bishop 2, Constitution 1 (VP), Deserter 2, Diplomat 2, Intrigue 2, Saboteur 2, Spy 3, Warlord 2, Wedding 2.
- Alchemist: choose both production dice before rolling (the event die is still rolled).
- Crane: one improvement costs 1 commodity less (can make level 1 free); one Crane per improvement.
- Engineer: free wall. Inventor: swap two number tokens except 2, 6, 8, 12. Irrigation / Mining: 2 grain / 2 ore per field / mountain hex touching any of your buildings (as many as remain). Medicine: settlement to city for 1 grain + 2 ore. Road Building: 2 free roads.
- Smith: free promotion of up to 2 knights (once per knight per turn, Fortress still needed for mighty).
- Commercial Harbor: offer each opponent 1 resource; each gives you 1 commodity of their choice, or you keep your card if they have none.
- Master Merchant: look at the hand of a player with more VP, take 2 cards of your choice.
- Merchant: take the merchant piece, place on a land hex next to your building; trade that hex's resource 2:1; holding it is 1 VP.
- Merchant Fleet: name a resource or commodity; 2:1 supply trades with it for the rest of the turn.
- Resource Monopoly: name a resource; each opponent gives 2 (or 1 if only one). Trade Monopoly: name a commodity; each gives 1.
- Bishop: move the robber (only after the first attack); take 1 random card from each opponent with a building there. Progress cards are never taken.
- Deserter: chosen opponent removes one of their knights; you may place one of yours of the same or lower level, with the same active state (even a mighty one without Fortress). They remove it even if you cannot place.
- Diplomat: remove an open road (one end touches none of its owner's other roads, buildings or knights). Your own: you may rebuild one free.
- Intrigue: displace an opponent knight touching your route, no knight of yours needed and no strength requirement.
- Saboteur: every player with as many or more VP than you discards half their cards (rounded down).
- Spy: look at another player's progress cards and take one (never VP cards).
- Warlord: activate all your knights free (they cannot act this turn).
- Wedding: each opponent with more VP gives you 2 cards of their choice (fewer if they have fewer).
- Cards are played on your own Action phase except Alchemist; VP cards at once. A played card goes to the bottom of its deck.

## Victory
- 13 VP checked on your own turn. VP: settlement 1, city 2, metropolis +2, Longest Road 2 (5+), Defender token 1 each, merchant control 1, Printer 1, Constitution 1. No Largest Army, no development cards.

## 5-6 players
- Commodity supply is 18 of each (12 with 3-4 players); progress cards and knights per player are unchanged. 13 VP stays.
- The old special build phase is replaced by paired players: player 1 takes a normal turn (and wins at once on 13 VP). Then player 2, the player 3 seats to the left, takes an extra Action phase with no trading with players (bank trade is fine). Then dice and markers pass left.
- Our engine applies this whenever Knights is on with 5+ players (core hook `pairedTurns`).

## Still unclear
- Whether a knight placed by Deserter may act the turn it appears (we allow it if it arrives active).
- Whether the paired player's extra phase counts as a separate turn for once-per-turn limits (we reuse the first player's turn count).
