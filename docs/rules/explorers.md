# Catan: Explorers & Pirates - implementation spec

Source: 2025 (6th edition) Explorers & Pirates rulebook, mission guide and 5-6 player book. Base Catan rules apply unless overridden.

## Components (per color, 4 colors)
- 5 settlements, 15 roads, 4 harbor settlements, 3 ships, 2 settlers, 9 crews, 1 pirate ship, 3 markers
- Neutral: 24 spice sacks, 6 fish hauls, 48 gold (value 1), 40 gold (value 3)
- 6 pirate lair tokens, 6 pirate lair/gold field hexes, 6 fish shoal hexes, 6 spice hexes, VP cards, mission cards
- No cities, no development cards, no Longest Road / Largest Army

## Build costs
- Road: 1 brick + 1 lumber (as in the base game)
- Settlement or settler: 1 brick, 1 lumber, 1 grain, 1 wool
- Harbor settlement: upgrade a coastal settlement for 2 grain + 2 ore (returns settlement to supply); 2 VP; produces 1 resource per roll
- Ship: 1 lumber + 1 wool
- Crew: 1 ore + 1 wool

## Setup
- Scenarios are cumulative: 1 Land Ho!, 2 Pirate Lairs, 3 Fish for Catan, 4 Spices for Catan, 5 Explorers & Pirates.
- Board: starting island (west); northern and southern unexplored areas (east, split by F1/F2 frame).
- Unexplored hexes: green-moon and orange-sun backs, shuffled into separate face-down stacks per area; matching number-token stacks.
- Free setup (scenario 2+): in turn order, harbor settlement then regular settlement (no road). Last player places road, then a settler ship adjacent to their harbor; others clockwise. Starting resources: 1 per adjacent terrain hex of the regular settlement.
- Scenario 1: fixed positions, 1 harbor + 1 settler ship + 1 settlement + 1 road.
- Every player starts with 2 gold (all scenarios). Scenario 1 has no pirate ship; a 7 only makes players discard.
- 2 players: unused colors' harbor settlements placed as neutral obstacles; non-chosen settler ships removed.

## Turn structure
1. Production roll. Gold compensation: if a non-7 roll gives you nothing, take 1 gold.
2. Trade and build (any order, repeatable).
3. Movement phase: move ships, load/unload, pirates, fish, spices. No trading or building here, except "Building a Settlement with the Aid of a Settler Ship."
- 7 rolled: players with more than 7 cards discard half (round down). Pirate ship then moves.

## Trade and gold
- 3:1 with bank: return 3 same resources for 1 of choice, or for 1 gold.
- Pay 2 gold for any 1 resource, at most twice per turn.
- Gold trades with opponents like cards.
- Gold earned: 1 by gold compensation; 2 for discovering any non-terrain hex (sea, fish shoal, gold field, spice); 2 per lair captured per participating player; gold field production: 2 per settlement/harbor touching it on a rolled number; 1 when a pirate finds the victim has no cards.
- Gold spent: 2:1 resource buy; pirate tribute (1 per ship); 3:1 gold purchase; opponent trades.
- Fast Gold advantage: sell 1 resource for 1 gold once per trade/build phase (twice if both villages friended).

## Ships and movement
- Only in movement phase. 4 movement points per ship.
- 1 point per move to an adjacent sea route. Free direction changes.
- Finish one ship before starting the next.
- Extra: once per ship per turn, pay 1 wool for 2 extra points.
- Max 2 ships per sea route (any owners). Can pass through; cannot end on a full route.
- Load/unload costs 0 points; may keep moving.
- Hold: 1 large (settler, fish haul) OR 2 small (crew, spice sack).
- Transshipping: ship <-> own harbor basin/ship at the same harbor; no direct ship-to-ship transfer.
- Loading a settler at a harbor does not end movement.

## Discovery
- Ship end pointing at an undiscovered hex's corner discovers it: flip; terrain gets a number token.
- Reward: terrain -> 1 resource of its type; any other hex -> 2 gold.
- Discovery ends the ship's movement (points forfeited).
- Roads/settlements cannot discover hexes.
- New areas: first settlement must be made with a settler ship (ship and settler return to supply; free settlement on corner, distance rule applies). Settlers never go on land except by ship.

## Pirate ship (scenario 2+)
- Placed on any sea hex when a 7 is rolled, except: adjacent to starting island, or on outer frame (A1, A2, B1-B3, base frame).
- One pirate on board at a time: a new 7 returns the existing one to its owner and places your own.
- Placing: steal 1 random card from an adjacent opponent ship owner; if none, take 1 gold.
- Tribute: moving a ship onto/along/off a pirate hex costs 1 gold per ship per turn (owner exempt).
- Chase away: each ship not yet moved this turn with one end at a pirate hex corner gets 1 die roll; 6 succeeds (Pirate Bonus adds 5 and/or 4 if friended). Success: return pirate, place your own, steal. Failure: pay tribute or avoid that hex.
- Pirate on a fish shoal with a haul removes the haul.

## Scenario 2: Pirate Lairs (mission: Greatest Pirate Scourge)
- Gold fields are occupied by lairs. No roads/settlements on lair edges/corners until captured.
- Discovering a gold field: +2 gold, place a lair token (unturned).
- Capture: 3 crews on a lair (any owners, max 3). Crews are placed from a loaded ship whose end points at the lair. Resolved at end of movement phase:
  - Flip token; each participant gets 2 gold and +1 marker.
  - Hero: each participant rolls 1 die + crews on lair. Highest wins +1 marker and returns 1 crew to their supply. Ties: more crews wins, then reroll. Solo capture: +1 marker, lose 1 crew.
- Gold field then produces 2 gold per adjacent settlement/harbor on its number.
- Mission VP: marker position; the VP card (1 VP) goes to the marker furthest along (ties: bottom marker).
- Win: 12 VP on your turn.

## Scenario 3: Fish for Catan (mission: Best Fisher)
- Council of Catan: sea hex east of starting island with 2 docks; no roads on its sea edges.
- Fish placement: once per movement phase, roll 1 die; if it matches a discovered shoal's number, place a haul there (not if a haul or pirate is present; not if none left).
- Catch: ship end points at shoal with a haul -> load it (hold is full until delivered).
- Deliver: ship end points at a Council dock -> unload; +1 marker.
- Win: 15 VP on your turn.

## Scenario 4: Spices for Catan (mission: Best Spice Merchant)
- Uses the fish and spice missions on the scenario 3 setup; the board has no gold fields or lairs and there is no lairs track. The pirate ship is still in play.
- Discovering a spice hex: +2 gold; place sacks on village = number of players.
- Taking a sack: a ship end at the spice hex leaves 1 of its crews there for the rest of the game and loads 1 sack. Each player may do this once per spice hex, so a hex can hold one crew per player. A player's crew on the hex grants that hex's advantage to them.
- Advantages (2 villages each, one per unexplored area): Swift Voyage (+1 movement; both villages +2; wool bonus still applies); Pirate Bonus (see above); Fast Gold (see above).
- Deliver sacks to Council docks: +1 marker step per sack.
- Win: 15 VP on your turn.

## Scenario 5: Explorers & Pirates
- All three missions and all rules. Win: 17 VP on your turn.

- A captured lair's surviving crews stay on the hex and can be picked up by a ship pointing at it on a later turn.

## Victory points
- Settlement 1, harbor settlement 2.
- Mission bonus card: 1 VP to the player furthest along each mission; ties keep it with whoever was there first (bottom of the stack).
- Marker VP by track step (steps 1..): lairs and fish 1,1,2,2,2,3,3; spices 1,1,2,2,3,3. Start space is 0.
- Win thresholds as listed per scenario; checked on your turn.

## 5-6 player extension
- Paired players replace the old special building phase. Player 1 (the roller) takes a normal turn; if they have not won, player 2 (seated three places to the left) takes an Action and a Movement phase, with no trading with other players (supply trades allowed). Either wins the moment they reach the target. Dice and markers then pass left.
- Extra pieces for 5-6: more land and unexplored hexes, 2 more fish hauls, a bigger board; win targets are the same as the normal scenarios.
- NOT MODELED: the paired-player turn (the engine has no such turn structure yet); the game just uses the larger board.
