// Practice mode: SamBot is fetched when a game needs it, plays there, and a failed fetch leaves the Classic hard bot.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MODE = process.argv[2];
if (!MODE) {
  for (const m of ['classic', 'sambot', 'broken']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), m], { encoding: 'utf8', timeout: 90e3 });
    assert.equal(r.status, 0, m + '\n' + r.stdout + r.stderr); process.stdout.write(r.stdout);
  }
  console.log('PRACTICE WITH SAMBOT OK'); process.exit(0);
}
const root = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..') + '/').href;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'practice-'));
fs.writeFileSync(path.join(tmp, 'game.js'), 'export const mountGame = (root, api) => { root.api = api; return { update: root.update }; };\n');
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.window = {};
let asked = 0;
registerHooks({ resolve: (s, c, next) => {
  if (s === '/shared/bot.js') { asked++; if (MODE === 'broken') throw new Error('offline'); }
  return next(s === './game.js' && c.parentURL.endsWith('/local.js') ? pathToFileURL(path.join(tmp, 'game.js')).href : s.startsWith('/shared/') ? root + s.slice(1) : s, c);
} });
const { startPractice } = await import('../public/js/local.js');
const { whoMustAct, fallbackAction } = await import('../shared/engine.js');
const { samReady } = await import('../shared/bot-classic.js');
assert.equal(asked, 0, 'not fetched with the page');
if (MODE === 'broken') console.error = () => {};
const el = { update() { if (whoMustAct(window.__hx).includes(0)) setTimeout(() => { const s = window.__hx, a = whoMustAct(s).includes(0) && fallbackAction(s, 0); if (a) el.api.send(a); }, 0); } };
const game = startPractice(el, { name: 'Me', bots: 2, config: {}, level: MODE === 'classic' ? 'hard' : 'sam10', toast: (m) => assert.fail(m) });
const t0 = Date.now();
while (!(window.__hx.phase === 'main' && window.__hx.turn >= 3)) { assert.ok(Date.now() - t0 < 80e3, 'the bots stopped'); await new Promise((r) => setTimeout(r, 100)); }
game.stop();
assert.equal(asked > 0, MODE !== 'classic'); assert.equal(samReady(), MODE === 'sambot');
console.log({ classic: '  ok a Classic bot: SamBot is never fetched', sambot: '  ok SamBot is fetched and plays', broken: '  ok SamBot cannot be fetched: the game goes on with the Classic hard bot' }[MODE]);
process.exit(0);
