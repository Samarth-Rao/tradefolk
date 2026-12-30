// The record of moves (server/game-log.js): a game goes through the same positions again, and nothing in it says who played.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { botAction } from '../shared/bot-classic.js';
import { createGameLog, replay, unpack } from '../server/game-log.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gamelog-')), file = path.join(dir, 'ranked', 'moves.jsonl'), log = createGameLog({ file });
const lines = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const bare = (s) => { const { log: _, v, ...r } = s; return JSON.parse(JSON.stringify({ ...r, players: r.players.map((p) => ({ ...p, name: '' })) }).replaceAll('Zelda Quux', 'P0').replaceAll('Yorick Vane', 'P1')); };
const configs = { base: {}, seafarers: { modules: { seafarers: true } }, knights: { modules: { knights: true } }, events: { modules: { events: true } }, rivers: { modules: { rivers: true } }, raids: { modules: { raids: true } }, wagons: { modules: { wagons: true } }, explorers: { modules: { explorers: true } }, fishing: { modules: { fishing: true } }, caravans: { modules: { caravans: true } } };
let n = 0;
for (const [name, config] of Object.entries(configs)) {
  const seats = [{ name: 'Zelda Quux', isBot: false }, { name: 'Yorick Vane', isBot: false }, { name: 'Bot Brom', isBot: true, level: 'sam10max' }];
  const room = { id: 'QQXX', seats, game: null, chat: [{ text: 'plugh xyzzy' }] };
  room.game = createGame(config, seats.map((x) => ({ name: x.name, color: '#111111', isBot: x.isBot })));
  log.start(room);
  const play = log.wrap(room, applyAction), s = room.game;
  for (let i = 0; i < 1500 && s.phase !== 'over'; i++) {
    const p = whoMustAct(s)[0]; let a; try { a = botAction(viewFor(s, p), p, 'normal', {}); } catch { a = null; }
    if (a) a = { ...a, note: 'my name is Zelda Quux' };
    if (!a || a.type === 'wait' || play(s, p, a).error) play(s, p, fallbackAction(s, p));
  }
  if (s.phase !== 'over') log.finish(room);
  assert.equal(room.moves, undefined);
  const line = lines()[n++]; assert.ok(line, name + ' is recorded');
  let seen = 0; const end = replay(line, applyAction, () => { seen++; });
  assert.ok(seen > 40, name); assert.deepEqual(bare(end), bare(s), name + ' ends in the same position');
  const all = JSON.stringify({ ...line, start: 0, moves: 0 }) + JSON.stringify(unpack(line.start)) + JSON.stringify(unpack(line.moves));
  assert.equal(all.match(/Zelda|Quux|Yorick|QQXX|plugh|xyzzy/)?.[0], undefined, 'nothing says who played'); // unpacked: packed text can hold any letters by chance
  assert.deepEqual(line.seats, [{ name: 'P0' }, { name: 'P1' }, { name: 'Bot Brom', bot: 'sam10max' }]);
  assert.ok(unpack(line.moves).every((m) => (m[0] === 2) === (m[4] === 'sam10max')), 'who is a bot can be told');
  console.log(`  ok ${name}: ${seen} moves, ${Math.round(JSON.stringify(line).length / 1000)} KB`);
}
fs.rmSync(dir, { recursive: true });
console.log(`game log OK (${n} games)`);
process.exit(0);
