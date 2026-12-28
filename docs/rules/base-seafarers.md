# Base game / Seafaring implementation spec (terse)

Sources: catan.com 5-6 extension PDF (binary, unreadable in fetch), officialgamerules.org Seafarers summary, colonist.io Seafarers summary, search snippets. Everything from memory or single third-party sources is marked (?).

## Part A: Base game

### Board and pieces
- 19 land hexes: 4 forest, 4 pasture, 4 fields, 3 hills, 3 mountains, 1 desert.
- 18 number tokens: one each 2 and 12; two each 3, 4, 5, 6, 8, 9, 10, 11. Desert gets no token.
- Robber starts on the desert.
- 9 harbors: 4 generic 3:1, 5 specific 2:1 (one per resource type).
- Resource cards: 19 each of brick, lumber, ore, grain, wool (95 total).
- Development deck: 25 cards: 14 Knight, 5 Victory Point, 2 Road Building, 2 Year of Plenty, 2 Monopoly.
- Per player: 5 settlements, 4 cities, 15 roads.

### Setup
- Distance rule: no settlement may sit on or adjacent to another settlement or city (intersections two steps apart minimum).
- Each player places 2 settlements and 2 roads, snake order (1-2-3-4, then 4-3-2-1).
- Second settlement grants one resource from each adjacent hex that produces.

### Turn structure
- Roll 2d6. Matching hexes produce for every adjacent settlement (1 card) or city (2 cards).
- Robber on 7 (and on a Knight card).

### Robber and discard
- Any player holding more than 7 cards when a 7 is rolled discards half, rounded down.
- Robber moves to any hex (must move; may not stay on the same hex).
- Steal one random card from an opponent with a settlement or city adjacent to the robber hex.

### Development cards
- A card bought this turn cannot be played that turn. Victory Point cards are exempt in the sense that they are only counted at win time, not played.
- Knight: move robber, steal, and counts toward Largest Army.
- Road Building: place 2 free roads.
- Year of Plenty: take any 2 resources from the bank.
- Monopoly: name a resource; all players give you all of it.
- One development card per turn: (?) (believed to be the official rule; confirm).

### Longest Road / Largest Army
- Longest Road: continuous road of at least 5, worth 2 VP. Opponent settlements/cities break a road.
- Largest Army: at least 3 played Knights, worth 2 VP.
- Ties: current holder keeps the bonus.
- Losing the bonus to another player transfers the 2 VP immediately.

### Win
- First to 10 VP wins.
- Win is checked on your own turn. Hidden VP cards are revealed at the moment of winning.

### 5-6 player extension
- 6 players; board is larger (about 30 hexes). Exact hex, number and harbor counts: (?).
- Resource and development card counts increase: (?) exact figures.
- Rules changed in a 2021 update: the old "special build phase" was replaced by paired-player rules (?). Details of the paired rules: (?).
- Piece limits and win threshold for 5-6: (?).

### 7-8 player extension
- Official 7-8 player extension: (?) whether it exists in the form of a published rulebook. Do not implement until confirmed.

## Part B: Seafarers

### Ships
- Cost: 1 lumber + 1 wool.
- Placed on an edge between sea and sea, or sea and coast (not land-land edges).
- Must connect to your own ship/road chain or your own coastal settlement/city.
- One piece per edge; cannot pass through opponent buildings.
- Ships produce no VP by themselves.
- A ship cannot be placed on an edge bordering the pirate's hex.

### Road/ship connection
- Roads and ships join into one continuous route only through your own settlement or city at the meeting intersection.

### Moving ships
- Once per turn, during the action phase, move one eligible ship.
- Ships built this turn cannot move this turn.
- Only "open" ships can move. A ship on a closed route (both ends at your own settlements/cities) cannot move.
- Destination must be a legal ship edge, not bordering the pirate.
- A ship line joining two of your own buildings is locked, even if an opponent's building splits it. A ship on a side branch off that line is not part of it and may move if its end is open.

### Pirate
- Activated by a rolled 7 or a Knight card, instead of the robber, unless the scenario says otherwise (?).
- Moves to a sea hex only. It cannot land on land.
- Stealing: take one random card from an opponent who has a ship bordering the pirate's hex. A settlement or city alone does not allow theft.
- Blocks ship placement and movement on its hex edges.
- Does not block land production, roads, settlements or cities adjacent to it.

### Gold fields
- Gold hex produces when its number is rolled.
- Settlement adjacent: 1 resource of the player's choice.
- City adjacent: 2 resources of the player's choice (may be the same).
- Gold is not a card type; no gold cards in the deck.

### Longest trade route
- Replaces Longest Road in Seafarers.
- Continuous chain of at least 5 road/ship segments, joined at your settlement/city.
- Worth 2 VP.
- Opponent buildings on the route break it.

### Scenario VP and chips
- Heading for New Shores: win at 14 VP (?). +2 VP for your first settlement on each qualifying small island.
- Four Islands: VP target (?). First settlement on each island: +2 VP (?).
- Fog Islands: VP target (?).
- Through the Desert: VP target (?). Building across the desert: +2 VP (?).
- Fog hexes: a new or moved road/ship touching a corner next to a fog space reveals it (settlements do not, setup pieces do). Reveal gives a random resource or sea hex and a free resource (?).
- Fog Islands discovery exact rules: (?).

### Development cards and ships/pirate
- Road Building: 2 free segments, each a road or a ship (or one of each).
- Knight: moves robber or pirate.
- Other cards: no ship/pirate interaction known (?).

### 5-6 Seafarers changes
- Seafarers 5-6 extension uses a different turn sequence (?) and requires the base 5-6 extension plus Seafarers 5-6 extension.
- Specific board, pirate count and VP changes: (?).

- Seafarers 5-6 (v6.25) replaces the Extra Build phase with paired players: player 2 (third seat left of player 1) takes an action phase right after player 1 (no player trading). Win checks happen in either half. Not implemented; engine still uses Extra Build.
- Targets confirmed from book: New Shores 14, Four Islands 13, Fog Islands 12. Pirate may also go back to the frame (off board); not implemented.
