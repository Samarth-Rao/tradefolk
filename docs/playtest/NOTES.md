# Playtest notes

Condensed findings from the 2026-12-23 playtests (accessibility, first-time, multiplayer). Names are current.

## Accessibility
- Board vertex, edge and hex targets are not focusable; placement needs a mouse.
- No visible focus style anywhere.
- Log, prompt bar, dice result and trade offers are not announced (only the toast has aria-live).
- Rules window lacks dialog role, focus trap, focus return and tab roles; close X is about 2:1 contrast.
- Color is the only cue for players and mostly for resources and ports (Lumber vs Sheep).
- Tiny text (about 9 to 11px): port ratios, pips, badges, stat rows.
- Disabled build buttons are under 3:1 contrast and give no reason.
- Hand cards, stat icons and the board SVG have no accessible names.
- Touch targets under 44px (chat bar, Join, Practice); setup toggles show state by color only.

## First-time players
- Bot Cass (white) name is invisible on cream in the log.
- Own Player card and VP are clipped by the bottom bar.
- Blue sea looks like Seafarers in a base game.
- Victory Point card button does nothing and says nothing.
- Disabled Settlement, City and Development Card buttons show no missing cost.
- Prompt bars (Road, discard, Robber) shift the board about 15px.
- Bot turns end in about 5 seconds with no highlight of what was built.
- Mandatory discard offers Cancel, tiny steppers, pale Confirm.
- Bank dialog: pale Players tab, no "need 4" hint, no trade confirmation.
- No +N feedback when resources arrive.
- Robber token hides the number; log says "Fields 6", "Pasture 8", names the board never shows.
- Steal log omits the resource taken.
- Development Card deck counter reads as a hand count.
- Bot panel icons unlabeled; active-player highlight and legal spots are faint.
- Home screen: no clear base-game or expansion selected state.
- Menu, Rules and Points icons unlabeled; ports show "?"; Chat button sits mid-sidebar; bank row unlabeled.
- Roll and End share a slot, so a double click ends the turn.

## Multiplayer
- Lobby bot Hard button gives toast "unknown action".
- Knights toggle greys out Barbarian Raids, Merchant Wagons, Event Cards, Exploration and changes VP target 10 to 13 silently.
- Knights panel jargon ("Strength vs defense 4 / 0", "Robber Locked", "Event die Politics"); disabled upgrades give no reason.
- Event die and Barbarian track have no icon or warning.
- Rolling 7 with Robber locked shows nothing.
- Setup round 2 says "Place a City" without explanation.
- Bot Brom log lines show a blank name.
- Incoming trade is a small icon-only card: no sound, flash or "to you" text. (2026-12-25: now slides in with a short glow and is read out to screen readers; still no sound.)
- Sender trade modal: greyed Bank tab, close X drawn as a tab, unnamed icons, no owned counts.
- Trade Confirm is tiny; the accepter gets no "waiting" note.
- Start Game disabled with no reason; below the fold with Knights options.
- Waiting players lose the instruction bar.
- Own card is below the fold; the turn pill is the only turn cue.
- Reload rejoins the seat; no reconnect or drop notice.
- Knights rules not linked from Expansions panel.
- "Bot takes over" icon unlabeled, no confirm.
