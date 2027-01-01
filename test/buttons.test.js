// Every button the page lights up must work: bots play whole games, and now and then every button anyone is offered is pressed on a
// copy of the game, with a random pick for each choice. The engine may not refuse it, lose cards over it, or get stuck.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction, totalVp } from '../shared/engine.js';
import { pickOptions, nextPick } from '../shared/picks.js';
import { botAction, resetBot } from '../shared/bot-classic.js';
import { MODULE_LIST } from '../shared/mods/index.js';
import { mulberry } from './helpers.js';

const real = Math.random, totals = (s) => JSON.stringify(s.res.map((r) => s.players.reduce((t, p) => t + (p.hand[r] || 0), s.bank[r] || 0)));
const any = (a) => a[Math.floor(Math.random() * a.length)], idOf = (o) => (o && typeof o === 'object' ? o.value : o);
/** The move a player would send: the button's own, with its choices made one after another as the page does. */
export function press(d, v, p) {
  const picks = d.picks || [], got = {};
  for (let i = nextPick(picks, 0, got); i < picks.length; i = nextPick(picks, i + 1, got)) {
    const k = picks[i];
    if (k.kind === 'cards') {
      const from = { ...(k.from === 'bank' ? v.bank : v.hand) }, c = {};
      for (let n = 0; n < (k.count || 1); n++) { const r = any((k.types || Object.keys(from)).filter((x) => from[x] > 0)); from[r]--; c[r] = (c[r] || 0) + 1; }
      got[k.key] = c;
    } else {
      const o = pickOptions(k, got) || v.players.map((_, j) => j).filter((j) => j !== p);
      assert.ok(o.length, `nothing to pick for ${k.key} of ${JSON.stringify(d.action)}`);
      got[k.key] = idOf(any(o));
    }
  }
  return { ...d.action, ...got };
}
const configs = { base: {}, ...Object.fromEntries(MODULE_LIST.filter((m) => !m.disabled).map((m) => [m.id, { [m.id]: true }])),
  explorersFull: { explorers: true, exScenario: 'full' }, knightsRivers: { knights: true, rivers: true }, fishingEvents: { fishing: true, events: true }, islandEvents: { seafarers: true, events: true } };
let pressed = 0;
try {
  for (const [name, modules] of Object.entries(configs)) for (let g = 0; g < (name === 'knights' ? 6 : 2); g++) {
    Math.random = mulberry(g * 101 + name.length); resetBot();
    const s = createGame({ modules }, Array.from({ length: 4 }, (_, i) => ({ name: 'P' + i, isBot: true })), Math.random), all = totals(s);
    for (let k = 0; s.phase !== 'over' && k < 4000; k++) {
      if (k % 3 === 0) for (let p = 0; p < 4; p++) {
        const v = viewFor(s, p);
        // What can't be had now says why, and is not offered at the same time; and the sources of the points add up.
        const lit = new Set(v.ui.actions.filter((d) => d.enabled !== false).map((d) => `${d.action.type} ${d.label}`));
        for (const d of v.ui.off) assert.ok(d.hint && !lit.has(`${d.action.type} ${d.label}`), `${name}: ${d.hint ? 'grey and lit at once' : 'grey without a reason'}: ${JSON.stringify(d)}`);
        v.players.forEach((x, i) => assert.equal(x.vpParts.reduce((n, y) => n + y.vp, 0), i === p ? totalVp(s, i) : x.vp, `${name}: the points don't add up, or show a hidden card: ${JSON.stringify(x.vpParts)}`));
        for (const d of [...v.ui.actions, ...(v.ui.prompt?.actions || [])]) {
          if (d.enabled === false) { assert.ok(d.hint, `${name}: a grey button without a reason: ${JSON.stringify(d.action)}`); continue; }
          const a = press(d, v, p), c = structuredClone(s), r = applyAction(c, p, a); pressed++;
          assert.ok(!r.error, `${name}: ${JSON.stringify(a)} was on offer, but: ${r.error}`);
          assert.equal(totals(c), all, `${name}: cards lost or made by ${JSON.stringify(a)}`);
          assert.ok(c.phase === 'over' || whoMustAct(c).length, `${name}: nobody can move after ${JSON.stringify(a)}`);
        }
      }
      const p = whoMustAct(s)[0], a = botAction(viewFor(s, p), p, 'hard');
      if (!a || applyAction(s, p, a).error) assert.ok(!applyAction(s, p, fallbackAction(s, p)).error);
    }
  }
} finally { Math.random = real; }
assert.ok(pressed > 1000, `only ${pressed} pressed`);
console.log(`buttons OK (${pressed} pressed)`);
