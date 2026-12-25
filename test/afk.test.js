// Nobody at the table does anything: every move is the timeout's default (fallbackAction), the way
// the server plays for an idle person. The game must keep moving in every setup: whoever must act
// always gets a default move that the engine accepts, and turns keep passing.
import { createGame, applyAction, whoMustAct, fallbackAction, viewFor } from '../shared/engine.js';
import { MODULE_LIST } from '../shared/mods/index.js';
import { mulberry } from './helpers.js';
import { botAction, resetBot } from '../shared/bot.js';

const TURNS = 40;
const configs = {
  base: {},
  variants: { variants: { friendlyRobber: true, harbormaster: true, specialBuild: true } },
  'seafarers-islands': { modules: { seafarers: true, seaMap: 'islands' } },
  'seafarers-fog': { modules: { seafarers: true, seaMap: 'fog' } },
};
for (const info of MODULE_LIST) if (info.id !== 'seafarers' && !info.disabled) configs[info.id] = { modules: { [info.id]: true } };

const players = (n) => Array.from({ length: n }, (_, i) => ({ name: 'Away ' + (i + 1), color: ['crimson', 'cobalt', 'amber', 'ivory', 'jade', 'violet', 'teal', 'rose'][i], isBot: false }));
const fails = [];
let games = 0;
for (const [name, cfg] of Object.entries(configs)) {
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const s = createGame(cfg, players(n), mulberry(n * 31 + name.length));
    games++;
    let steps = 0, stuck = null;
    while (s.phase !== 'over' && s.turn < TURNS && steps < 40000 && !stuck) {
      const who = whoMustAct(s);
      if (!who.length) { stuck = `nobody must act in phase ${s.phase}`; break; }
      let moved = false;
      for (const p of who) {
        const a = fallbackAction(s, p);
        if (!a) continue;
        const r = applyAction(s, p, a);
        steps++;
        if (r && r.error) { stuck = `seat ${p} default ${JSON.stringify(a)} refused in ${s.phase}: ${r.error}`; break; }
        moved = true;
        break; // re-read who must act after every move
      }
      if (!moved && !stuck) stuck = `no default move for seats ${who.join(',')} in phase ${s.phase}`;
    }
    if (!stuck && s.phase !== 'over' && s.turn < TURNS) stuck = `only reached turn ${s.turn} in ${steps} moves (phase ${s.phase})`;
    if (stuck) fails.push(`${name} n=${n}: ${stuck}`);
  }
}
// Half away: bots build a real game (cities, cards, expansion choices) and each move is the timeout's
// default half the time, so every kind of decision gets timed out somewhere.
for (const [name, cfg] of Object.entries(configs)) {
  for (const n of [3, 5, 8]) {
    resetBot();
    const rng = mulberry(n * 7 + name.length * 13);
    const s = createGame(cfg, players(n), rng);
    games++;
    let steps = 0, stuck = null;
    while (s.phase !== 'over' && s.turn < 400 && steps < 60000 && !stuck) {
      const who = whoMustAct(s);
      if (!who.length) { stuck = `nobody must act in phase ${s.phase}`; break; }
      const p = who[0];
      let a = rng() < 0.5 ? fallbackAction(s, p) : null;
      const away = !!a;
      if (!a) { try { a = botAction(viewFor(s, p), p, 'normal'); } catch { a = null; } }
      if (!a) a = fallbackAction(s, p);
      if (!a) { stuck = `no default move for seat ${p} in phase ${s.phase}`; break; }
      const r = applyAction(s, p, a);
      steps++;
      if (r && r.error) {
        if (away) { stuck = `seat ${p} default ${JSON.stringify(a)} refused in ${s.phase}: ${r.error}`; break; }
        const fb = fallbackAction(s, p);
        const r2 = fb ? applyAction(s, p, fb) : { error: 'none' };
        if (r2 && r2.error) stuck = `seat ${p} default ${JSON.stringify(fb)} refused after a bot error in ${s.phase}: ${r2.error}`;
      }
    }
    // Reaching turn 400 counts as moving (with half the moves passed, nobody may get close to winning).
    if (!stuck && s.phase !== 'over' && s.turn < 400) stuck = `stuck at turn ${s.turn} after ${steps} moves (phase ${s.phase})`;
    if (stuck) fails.push(`half-away ${name} n=${n}: ${stuck}`);
  }
}
if (fails.length) { console.error(fails.join('\n')); console.error(`AFK FAILED (${fails.length}/${games})`); process.exit(1); }
console.log(`afk OK (${games} games: nobody playing, and half the moves timed out)`);
