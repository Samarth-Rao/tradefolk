// The sandbox: its tools live in the browser only. A game on the server can't be handed cards or a roll.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGame, applyAction, whoMustAct, fallbackAction, viewFor } from '../shared/engine.js';
import { PLAYER_COLORS } from '../shared/constants.js';

const players = PLAYER_COLORS.slice(0, 3).map((c, i) => ({ name: 'P' + i, color: c.hex }));
const s = createGame({}, players);
while (s.phase === 'setup') { const p = whoMustAct(s)[0]; applyAction(s, p, fallbackAction(s, p)); }
const me = s.current;
s.nextDice = [2, 3];
assert.ok(!('nextDice' in viewFor(s, me)), 'a view never shows it');
assert.ok(!applyAction(s, me, { type: 'roll' }).error); assert.deepEqual(s.dice, [2, 3]); assert.ok(!('nextDice' in s), 'one roll only');
console.log('  ok the next roll can be picked, once');

// What a player sends can't pick it: many rolls that ask for a 2 don't all give one.
let twos = 0;
for (let i = 0; i < 60; i++) { const g = structuredClone(s); g.phase = 'roll'; g.current = me; g.dice = null; applyAction(g, me, { type: 'roll', nextDice: [1, 1], dice: [1, 1] }); if (g.dice[0] + g.dice[1] === 2) twos++; }
assert.ok(twos < 20, 'an action cannot choose the dice');
for (const f of ['server.js', ...fs.readdirSync('server').map((x) => 'server/' + x)]) if (f.endsWith('.js')) assert.ok(!/nextDice|botsWait|sandbox\.js/.test(fs.readFileSync(f, 'utf8')), f + ' knows nothing of the sandbox');
console.log('  ok nothing a player sends, and nothing on the server, can');
console.log('SANDBOX OK');
