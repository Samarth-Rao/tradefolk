// The sandbox panel: hands out cards and picks the next roll, to try the rules and the screen out.
// It changes the game in this browser only. Games with other people run on the server, which knows none of this.
import { DEV_CARDS } from '/shared/constants.js';
import { viewFor } from '/shared/engine.js';
import { N } from '/shared/names.js';
import { L } from './i18n.js';

const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };

export function mountSandbox({ state, toast, restart, changed }) {
  const say = (text) => toast(text);
  const btn = (label, onclick, on) => { const b = el('button', { className: 'btn small' + (on ? ' on' : ''), type: 'button', onclick }, label); if (on != null) b.setAttribute('aria-pressed', String(!!on)); return b; };
  const then = (f) => () => { f(state()); changed(); draw(); };
  const me = (s) => s.players[0];

  const giveRes = (r) => then((s) => { if ((s.bank[r] || 0) < 1) return say(L('The {bank} has none left.')); s.bank[r]--; me(s).hand[r] = (me(s).hand[r] || 0) + 1; });
  // Dated a turn back, so the card can be played at once. It leaves the deck when the deck has one.
  const giveDev = (k) => then((s) => { const i = s.devDeck.indexOf(k); if (i >= 0) s.devDeck.splice(i, 1); me(s).dev.push({ type: k, turn: s.turn - 1 }); s.turnFlags.devPlayed = 0; });
  const empty = then((s) => { const h = me(s).hand; for (const r in h) { s.bank[r] = (s.bank[r] || 0) + h[r]; h[r] = 0; } });
  const nextRoll = (n) => then((s) => { const a = Math.max(1, n - 6); if (s.nextDice && s.nextDice[0] + s.nextDice[1] === n) delete s.nextDice; else s.nextDice = [a, n - a]; });
  const group = (title, ...kids) => el('div', { className: 'sb-g' }, el('b', {}, title), el('div', { className: 'sb-r' }, ...kids));

  const body = el('div', { className: 'sb-b' });
  const box = el('details', { className: 'g-sandbox panel', open: innerWidth > 900 }, el('summary', {}, L('Sandbox')), body);
  function draw() {
    const s = state(), next = s.nextDice ? s.nextDice[0] + s.nextDice[1] : 0;
    body.replaceChildren(
      group(L('Take a card'), ...s.res.map((r) => btn(N(r), giveRes(r)))),
      viewFor(s, 0).devEnabled ? group(N('devCard'), ...DEV_CARDS.map((k) => btn(N(k), giveDev(k)))) : '',
      group(L('Next roll'), ...Array.from({ length: 11 }, (_, i) => btn(String(i + 2), nextRoll(i + 2), next === i + 2))),
      el('div', { className: 'sb-r' },
        btn(L('Bots only watch'), then((x) => { x.botsWait = !x.botsWait; }), !!s.botsWait),
        btn(L('Empty my hand'), empty), btn(L('Start over'), restart)));
  }
  draw();
  document.body.append(box);
  return box;
}
