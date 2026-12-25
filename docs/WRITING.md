# Writing player-facing text

Goal: text that reads as if a careful person wrote it. Formal and explanatory is fine; generated-sounding is not.
This is about readers, not AI detectors. `test/writing.test.js` checks the mechanical items below on every
string a player can see; the rest needs a read-through.

## Do
- Lead with the rule. "Draw 2 cards." not "Here's how drawing works: ..."
- Use "is" and "has". "The Castle is the trade hex." not "serves as".
- Imperatives for actions, conditions after: "Discard half if you hold more than 7 cards."
- One name per thing, always from `shared/names.js` via `{key}`. No synonyms for variety.
- Keep real conditions and exceptions; drop hedges that add nothing ("generally", "potentially").
- Short and long sentences mix on their own in rules. Don't force either.
- Numbers instead of adjectives: "3 Gold", not "a little gold".

## Don't
- Em or en dashes. Use a comma, a period, or parentheses.
- Stock words: delve, robust, pivotal, landscape, realm, crucial, seamless, leverage, elevate, utilize,
  comprehensive, vibrant, essentially, certainly, simply, truly, testament, tapestry, journey (as metaphor).
- Wrappers: "in order to", "due to the fact that", "has the ability to", "it is important to note", "note that".
- Transitions as padding: Moreover, Furthermore, Additionally, In addition, In conclusion, Overall, Ultimately.
- "Not just X, but Y" / "It's not X, it's Y" unless it corrects a real mistake.
- Run-ups: "Here's", "Let's", "The rule is:", "The table below shows". Say the thing.
- -ing tails that add commentary: "..., making it a key choice." / "..., ensuring balance."
- Fragment strings for drama: "No luck. No tricks. Just skill."
- Closing verdicts and summaries: "That's the trick." / "In short, ..."
- Restating the heading in the first line: under "Scoring", "Scoring works like this."
- Chat residue: "Great question", "I hope this helps", "Let me know", "Feel free".
- Curly quotes, emoji, bold on ordinary words.

## Fine in a rulebook
- Repeating a defined term exactly (that's clarity, not repetition).
- Sparing semicolons and colons after a complete clause or before a list.
- Passive voice when nobody in particular acts: "The ship returns to the start."
