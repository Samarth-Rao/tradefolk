// Knights: SamBot judges an offer with paper, cloth or coin in it. It used to refuse every one unread.
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { samAction, samReset } from '../shared/sambot/index.js';
import { RES, COMMODITIES } from '../shared/constants.js';
import { mulberry } from './helpers.js';

const real = Math.random;
function play(mode) {
  const n = { good: 0, goodYes: 0, bad: 0, badYes: 0 };
  for (let g = 0; g < 4; g++) {
    Math.random = mulberry(g + 77); samReset();
    const s = createGame({ modules: { knights: true } }, ['A', 'B', 'C', 'D'].map((name, i) => ({ name, isBot: i > 0 })), Math.random);
    for (let k = 0, asked = -1, count = 0; s.phase !== 'over' && s.turn < 60 && k < 4000; k++) {
      const who = whoMustAct(s), p = who.length > 1 ? who[1] : who[0];
      const act = (q, a) => { if (!a || a.type === 'wait' || applyAction(s, q, a).error) applyAction(s, q, fallbackAction(s, q)); };
      const mine = s.players[0].hand;
      if (p === 0 && s.current === 0 && s.phase === 'main' && s.turn !== asked && !s.trades?.length) { // the person asks: a commodity for a card, once a turn
        asked = s.turn;
        const c = COMMODITIES.find((x) => mine[x] > 0), r = RES.find((x) => !(mine[x] > 0)), two = c && RES.find((x) => mine[x] > 0 && x !== r);
        const good = count++ % 2 === 0;
        const offer = c && r && (good ? two && { give: { [c]: 1, [two]: 1 }, get: { [r]: 1 } } : { give: { [r]: 0, [RES.find((x) => mine[x] > 0) || c]: 1 }, get: { [c]: 3 } });
        if (offer) {
          for (const k2 of Object.keys(offer.give)) if (!offer.give[k2]) delete offer.give[k2];
          if (!Object.keys(offer.give).some((x) => offer.get[x]) && !applyAction(s, 0, { type: 'offerTrade', ...offer }).error) {
            for (const q of whoMustAct(s).filter((x) => x !== 0)) {
              const v = viewFor(s, q); v.gameId = 'c' + g;
              const a = samAction(v, q, { level: 10, mode }), yes = a?.type === 'respondTrade' && a.accept;
              n[good ? 'good' : 'bad']++; if (yes) n[good ? 'goodYes' : 'badYes']++;
              act(q, a);
            }
            applyAction(s, 0, { type: 'cancelTrade' });
            continue;
          }
        }
      }
      const v = viewFor(s, p); v.gameId = 'c' + g;
      act(p, samAction(v, p, { level: 10, mode }));
    }
  }
  return n;
}
try {
  for (const mode of [undefined, 'max']) {
    const n = play(mode);
    console.log(`  ${mode || 'level 10'}: yes to ${n.goodYes} of ${n.good} good offers and ${n.badYes} of ${n.bad} bad ones`);
    assert.ok(n.good >= 5 && n.goodYes > 0, 'a good offer with a commodity in it finds a taker');
    assert.ok(n.badYes <= n.bad * 0.1, 'a bad one does not');
  }
} finally { Math.random = real; }
console.log('sambot commodities OK');
