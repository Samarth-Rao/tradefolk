// The game screen (public/js/game.js, board.js) with a small stand-in for the page: no browser, nothing drawn.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createGame, applyAction, viewFor, whoMustAct, fallbackAction } from '../shared/engine.js';
import { legalSettlements, legalRoads, legalShips } from '../shared/rules.js';

registerHooks({ resolve: (s, c, next) => next(s.startsWith('/shared/') ? new URL('..' + s, import.meta.url).href : s, c) });

const observers = [];
let svg = null; // the board drawn last
class El {
  constructor() {
    this.cls = new Set(); this.dataset = {}; this.style = { setProperty() {} }; this.listeners = {}; this.attrs = {}; this.q = {}; this.html = ''; this.kids = null; this.isConnected = true;
    this.classList = { add: (...c) => c.forEach((x) => this.cls.add(x)), remove: (...c) => c.forEach((x) => this.cls.delete(x)), contains: (c) => this.cls.has(c),
      toggle: (c, on = !this.cls.has(c)) => { if (on) this.cls.add(c); else this.cls.delete(c); return on; } };
  }
  get innerHTML() { return this.html; } set innerHTML(v) { this.html = v; this.kids = null; }
  get children() { return (this.kids ||= Array.from({ length: 100 }, () => new El())); }
  get firstElementChild() { return this.children[0]; }
  get hidden() { return !!this.isHidden; } set hidden(v) { this.isHidden = v; for (const o of observers) if (o.target === this) queueMicrotask(() => o.target && o.cb()); }
  querySelector(s) { if (!this.q[s]) { this.q[s] = new El(); this.q[s].parent = this; } return this.q[s]; }
  querySelectorAll() { return []; }
  replaceChildren() { for (const k in this.q) this.q[k].parent = null; this.q = {}; }
  contains(e) { for (; e; e = e.parent) if (e === this) return true; return false; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  fire(t, e) { for (const f of [...(this.listeners[t] || [])]) f(e); }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
  appendChild(e) { e.parent = this; return e; } insertAdjacentHTML(_, h) { this.html += h; } remove() {} scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
}
const store = { hx_known: '["knights","seafarers","explorers"]' }; // the slides on the expansions are not opened
Object.assign(globalThis, {
  window: globalThis, location: { pathname: '/r/ABCD' }, matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {},
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  requestAnimationFrame: (f) => setTimeout(f, 0),
  MutationObserver: class { constructor(cb) { this.o = { cb }; } observe(t) { this.o.target = t; observers.push(this.o); } disconnect() { this.o.target = null; } },
  document: Object.assign(new El(), { getElementById: () => null, createElement: () => new El(), createElementNS: (_, tag) => { const e = new El(); if (tag === 'svg') svg = e; return e; }, head: new El(), body: new El() }),
});
const { mountGame } = await import('../public/js/game.js');

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));
// A game past its setup, as the player on turn sees it.
function game(config = {}) {
  const s = createGame(config, ['Ann', 'Bob', 'Cy'].map((name, i) => ({ name, color: ['#c0392b', '#2980b9', '#27ae60'][i] })));
  while (s.phase === 'setup') { const p = whoMustAct(s)[0]; assert.ok(!applyAction(s, p, fallbackAction(s, p)).error); }
  return s;
}
function screen(s, me = s.current) {
  const root = new El(), sent = [], g = mountGame(root, { send: (a) => sent.push(a), toast() {} }), own = svg;
  const clickBoard = (hl, id) => own.fire('click', { target: { closest: () => ({ dataset: { hl, id: String(id) } }) } });
  const chat = [];
  const update = () => g.update({ room: { id: 'A', hostSeat: 0, seats: [], chat: [...chat], started: true }, you: me, view: structuredClone(viewFor(s, me)), timer: null });
  const click = (dataset) => root.fire('click', { target: { classList: new El().classList, closest: (q) => (q === '[data-a]' ? { dataset } : null) } });
  update();
  return { root, sent, chat, update, click, clickBoard, me, html: (q) => root.querySelector(q).innerHTML };
}
let checks = 0;
const ok = (what) => { checks++; console.log('     ' + what); };

{ // Year of Plenty and Monopoly can be played before the roll
  const s = game();
  s.turn = 5; s.players[s.current].dev = [{ type: 'yearOfPlenty', turn: 1 }, { type: 'monopoly', turn: 1 }];
  const u = screen(s);
  assert.equal(s.phase, 'roll');
  u.click({ a: 'play', d: 'yearOfPlenty' });
  assert.match(u.html('.g-float'), /data-a="yop"/);
  u.click({ a: 'cancel' }); u.click({ a: 'play', d: 'monopoly' });
  assert.match(u.html('.g-prompt'), /data-a="mono"/);
  ok('cards with a choice open before the roll');
}
{ // leaving the game (rematch, kick, Back) gives the page its header and scrolling back
  const u = screen(game());
  assert.ok(document.body.cls.has('in-game'));
  u.root.replaceChildren(); u.root.hidden = true; // as app.js does
  await sleep();
  assert.ok(!document.body.cls.has('in-game'));
  ok('in-game class goes with the game');
}
{ // Seafaring: an edge that takes a road or a ship asks which, in setup and with Road Building
  const s = createGame({ modules: { seafarers: true } }, ['Ann', 'Bob', 'Cy'].map((name, i) => ({ name, color: ['#c0392b', '#2980b9', '#27ae60'][i] })));
  const p = s.current;
  let t = null, edge = null;
  for (const v of legalSettlements(s, p)) {
    const c = structuredClone(s);
    if (applyAction(c, p, { type: 'placeSettlement', vertex: v }).error || c.pending?.step !== 'road') continue;
    edge = legalShips(c, p).find((e) => legalRoads(c, p).includes(e));
    if (edge != null) { t = c; break; }
  }
  assert.ok(t, 'a coastal corner');
  for (const [kind, type] of [['ship', 'placeShip'], ['road', 'placeRoad']]) {
    const u = screen(t);
    u.clickBoard('edge', edge);
    assert.equal(u.sent.length, 0, 'nothing is sent before the choice');
    assert.match(u.html('.g-prompt'), /data-d="road".*data-d="ship"/);
    u.click({ a: 'edge', d: kind });
    assert.deepEqual(u.sent, [{ type, edge }]);
    assert.ok(!applyAction(structuredClone(t), p, u.sent[0]).error, 'the engine takes it');
  }
  const free = structuredClone(t);
  Object.assign(free, { phase: 'roadBuilding', pending: { left: 2 }, turn: 5 });
  const u = screen(free);
  u.clickBoard('edge', edge); u.click({ a: 'edge', d: 'ship' });
  assert.deepEqual(u.sent, [{ type: 'build', kind: 'ship', at: edge }]);
  u.clickBoard('edge', edge); free.phase = 'main'; free.pending = null; u.update();
  assert.doesNotMatch(u.html('.g-prompt'), /data-a="edge"/, 'the choice goes with the phase');
  ok('road or ship is asked');
}
{ // a half-made pick of an expansion's action goes when the game moves on, so it can't hide a discard
  const s = game({ modules: { knights: true } });
  s.phase = 'main';
  for (const r of s.res) s.players[s.current].hand[r] = 5;
  const u = screen(s);
  for (let k = 0; k < 20 && !/data-a="cancel"/.test(u.html('.g-prompt')); k++) u.click({ a: 'desc', d: String(k) });
  assert.match(u.html('.g-prompt'), /data-a="cancel"/, 'a pick is open');
  u.update();
  assert.match(u.html('.g-prompt'), /data-a="cancel"/, 'and stays while nothing changes');
  Object.assign(s, { current: (u.me + 1) % 3, phase: 'discard', pending: { need: { [u.me]: 4 } } });
  u.update();
  assert.match(u.html('.g-float'), /data-a="discard"/);
  ok('an open pick goes when the game moves on');
}
{ // the dice tumble for a new roll, not when an old roll leaves the log
  const s = game();
  Object.assign(s, { phase: 'main', turn: 9, dice: [3, 4] });
  s.log = Array.from({ length: 80 }, (_, i) => ({ turn: i, p: 0, text: i ? 'Ann builds a road.' : 'Ann rolls 7.' }));
  const u = screen(s), dice = u.root.querySelector('.g-dice');
  s.log.shift(); s.log.push({ turn: 9, p: 0, text: 'Ann ends.' }); u.update();
  assert.ok(!dice.cls.has('tumble'));
  s.turn = 10; u.update(); // the same numbers, rolled again
  assert.ok(dice.cls.has('tumble'));
  ok('dice tumble once a roll');
}
{ // the unread badge still counts once the chat is full and drops old messages
  const u = screen(game()), badge = u.root.querySelector('.cbadge');
  const say = (i) => { u.chat.push({ seat: 0, name: 'Ann', text: 'm' + i, ts: i }); if (u.chat.length > 100) u.chat.shift(); };
  for (let i = 0; i < 99; i++) say(i);
  u.update();
  assert.equal(String(badge.textContent), '99');
  u.click({ a: 'chatfold' }); u.click({ a: 'chatfold' }); // read
  assert.ok(badge.hidden);
  say(99); say(100); u.update();
  assert.ok(!badge.hidden);
  assert.equal(String(badge.textContent), '2');
  ok('unread chat past 100 messages');
}
{ // a drag let go outside the board ends there
  const u = screen(game());
  const view = () => svg.attrs.viewBox, move = (clientX, buttons) => svg.fire('pointermove', { pointerId: 1, clientX, clientY: 50, buttons });
  svg.fire('pointerdown', { pointerId: 1, clientX: 50, clientY: 50 });
  move(70, 1);
  const panned = view();
  move(20, 0); move(80, 0); // back over the board with no button held
  assert.equal(view(), panned);
  ok('drag ends when the button is up');
}
{ // a player who does nothing for 20 seconds (45 at the start) is told once, large, that it is their turn; a paired turn says so
  const { mock } = await import('node:test');
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const run = (s, me) => {
    let shown = null, times = 0;
    const u = screen(s, me), add = u.root.appendChild;
    u.root.appendChild = (e) => { if (/^g-nudge/.test(e.className)) { shown = e; times++; e.remove = () => { shown = null; }; } return add.call(u.root, e); };
    return { ...u, get shown() { return shown; }, get times() { return times; }, wait: (sec) => { for (let i = 0; i < sec * 2; i++) mock.timers.tick(500); } };
  };
  const s = game(); s.turn = 5;
  let u = run(s);
  for (const type of ['pointerdown', 'pointermove']) {
    u.wait(19); assert.equal(u.shown, null, 'not yet');
    document.fire(type, { type });
  }
  u.wait(19); assert.equal(u.shown, null, 'a click or the mouse moving starts the wait again');
  u.wait(2); assert.match(u.shown.innerHTML, /Your turn/);
  u.wait(3); assert.equal(u.shown, null, 'gone after 3 seconds');
  u.wait(30); u.update(); u.wait(30); assert.equal(u.times, 1, 'once a turn');
  u = run(s); u.wait(21); u.shown.fire('click', { stopPropagation() {} }); assert.equal(u.shown, null, 'gone at a click');
  assert.equal(u.sent.length, 0, 'that click does nothing else');
  u = run(s); u.click({ a: 'roll' }); u.wait(30); assert.equal(u.times, 0, 'not after a move of mine');
  u = run(s, (s.current + 1) % 3); u.wait(30); assert.equal(u.times, 0, 'not for the others');
  document.hidden = true; u = run(s); u.wait(30); assert.equal(u.times, 0); document.hidden = false; u.wait(1); assert.equal(u.times, 1, 'it waits until the page is in view');
  const was = [s.phase, s.pending]; s.phase = 'setup'; s.pending = { step: 'settlement', round: 1, vertex: null, kind: 'settlement', noRoad: false };
  u = run(s); u.wait(44); assert.equal(u.times, 0, 'more time to choose a first place'); u.wait(2); assert.equal(u.times, 1); [s.phase, s.pending] = was;
  const from = s.current; s.phase = 'main'; s.pairedFrom = from; s.current = (from + 1) % 3;
  u = run(s); u.wait(21); assert.match(u.shown.innerHTML, /<b>Your paired turn<\/b>/); assert.match(u.shown.className, /paired/); u.wait(4);
  s.pairedFrom = null; s.turn++; u.update(); u.wait(21); assert.equal(u.times, 2, 'my own turn after it is told again'); assert.match(u.shown.innerHTML, /<b>Your turn<\/b>/); assert.equal(u.shown.className, 'g-nudge');
  mock.timers.reset();
  ok('your turn, large, after 20 idle seconds, 45 at the start');
}
{ // the cards I got and the cards others play are shown large, once
  const s = game(), me = (s.current + 1) % 3, u = screen(s, me), wrap = u.root.querySelector('.g-board').parentNode || u.root, shown = [], add = wrap.appendChild;
  wrap.appendChild = (e) => { shown.push(e); return add.call(wrap, e); };
  const of = (c) => shown.filter((e) => e.className === c);
  u.update(); assert.equal(shown.length, 0, 'nothing new');
  s.players[me].hand.wood += 2; s.players[me].hand.stone += 1; u.update(); u.update();
  assert.equal(of('g-gain').length, 1); assert.match(of('g-gain')[0].innerHTML, /\+2[\s\S]*\+1/); assert.match(of('g-gain')[0].attrs['aria-label'], /You get: 2 .*, 1 /);
  s.players[me].hand.wood -= 1; u.update(); assert.equal(of('g-gain').length, 1, 'cards I pay are not announced');
  s.turn = 5; s.players[s.current].dev = [{ type: 'roadBuilding', turn: 1 }]; s.phase = 'main';
  assert.ok(!applyAction(s, s.current, { type: 'playDev', card: 'roadBuilding' }).error); u.update(); u.update();
  assert.equal(of('g-played').length, 1, 'told once'); assert.match(of('g-played')[0].innerHTML.replace(/<[^>]*>/g, ''), /plays Road Building\./, 'the card by its name');
  assert.match(u.html('.g-tabbody').replace(/<[^>]*>/g, ''), /plays Road Building\./, 'in the log too');
  ok('cards I got, and cards others play');
}
{ // a yes to my offer comes with a Trade button, since nothing changes hands until I press it
  const s = game(), me = s.current, o = (me + 1) % 3; s.phase = 'main'; s.players.forEach((p) => { for (const r in p.hand) p.hand[r] = 2; });
  assert.ok(!applyAction(s, me, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }).error);
  const u = screen(s, me); u.update(); assert.doesNotMatch(u.html('.g-float'), /class="go">/); // its place is kept, unseen
  assert.equal(u.html('.g-float').match(/class="go" hidden>/g)?.length, s.players.length - 1);
  assert.ok(!applyAction(s, o, { type: 'respondTrade', accept: true, id: s.trades?.[0]?.id }).error); u.update();
  assert.equal(u.html('.g-float').match(/class="go">/g)?.length, 1); assert.match(u.html('.g-float'), /to make the deal/);
  const cards = { type: 'confirmTrade', with: o, id: s.trades[0].id, give: { wood: 1 }, get: { stone: 1 } }; // the yes I see becomes a counteroffer as I click
  assert.ok(!applyAction(s, o, { type: 'counterTrade', id: s.trades[0].id, give: { stone: 1 }, get: { wood: 2 } }).error);
  assert.match(applyAction(s, me, cards).error, /changed/, 'a click on a yes never takes a counteroffer'); assert.equal(s.trades.length, 1);
  assert.ok(!applyAction(s, me, { ...cards, give: { wood: 2 } }).error, 'the counteroffer itself can be taken'); assert.equal(s.players[me].hand.wood, 0);
  ok('a yes shows how to make the deal');
}
{ // the trade menu goes when my turn ends; opened while another plays, to get ready or to counter, it stays
  const s = game(), me = s.current, o = (me + 1) % 3, x = (me + 2) % 3; s.phase = 'main'; s.players.forEach((p) => { for (const r in p.hand) p.hand[r] = 1; });
  const u = screen(s, me), menu = () => /class="tbox panel trade tray"/.test(u.html('.g-float')), next = (p) => { s.phase = 'main'; s.pending = null; assert.ok(!applyAction(s, p, { type: 'endTurn' }).error); u.update(); };
  u.click({ a: 'trade' }); u.click({ a: 'handgive', d: 'wood' }); assert.ok(menu()); u.update(); assert.ok(menu(), 'open as long as it is my turn');
  next(me); assert.equal(s.current, o); assert.ok(!menu(), 'gone with my turn');
  u.click({ a: 'trade' }); assert.ok(menu()); s.phase = 'main'; u.update(); assert.ok(menu(), 'opened in their turn: stays'); u.click({ a: 'dooffer' }); assert.deepEqual(u.sent.at(-1).give, {}, 'nothing is left from my turn');
  next(o); assert.ok(menu(), 'their turn ends'); next(x); assert.equal(s.current, me); assert.ok(menu(), 'ready for my turn');
  next(me); assert.ok(!menu()); s.phase = 'main'; assert.ok(!applyAction(s, o, { type: 'offerTrade', give: { wood: 1 }, get: { stone: 1 } }).error); u.update();
  u.click({ a: 'counter', id: String(s.trades[0].id) }); assert.ok(menu(), 'a counteroffer'); u.update(); assert.ok(menu()); next(o); assert.ok(!menu(), 'its offer is gone');
  ok('the trade menu closes with my turn');
}
{ // the players stand in the order of play: whoever began on top, me in my own place, in every size of the list
  const seats = ['Ann', 'Bob', 'Cy', 'Di'].map((name, i) => ({ name, color: ['#c0392b', '#2980b9', '#27ae60', '#f39c12'][i] }));
  for (const first of [0, 1, 2, 3]) for (const me of [0, 1, 3]) {
    const s = createGame({}, seats, Math.random, { first }); while (s.phase === 'setup') applyAction(s, whoMustAct(s)[0], fallbackAction(s, whoMustAct(s)[0]));
    const shown = [...screen(s, me).root.querySelector('.g-players').innerHTML.matchAll(/class="pc [^>]*data-seat="(\d)"/g)].map((m) => +m[1]), played = [];
    for (let i = 0; i < 4; i++) { played.push(s.current); s.phase = 'main'; s.pending = null; s.stack = []; assert.ok(!applyAction(s, s.current, { type: 'endTurn' }).error); }
    assert.deepEqual(shown, played);
  }
  ok('the players in the order of play');
}
{ // the line between turns in the log stands above a card played before the roll, not under it
  const s = game(), a = s.current, b = (a + 1) % 3; s.turn = 5; s.phase = 'main'; s.players[b].dev = [{ type: 'yearOfPlenty', turn: 1 }];
  const u = screen(s, a), lines = () => (u.root.querySelector('.g-tabbody').innerHTML.match(/<div class="ll[^>]*>/g) || []);
  assert.ok(!applyAction(s, a, { type: 'endTurn' }).error); assert.equal(s.phase, 'roll');
  const was = s.log.length; assert.ok(!applyAction(s, b, { type: 'playDev', card: 'yearOfPlenty', cards: { wood: 1, brick: 1 } }).error); u.update();
  assert.ok(!applyAction(s, b, { type: 'roll' }).error); const u2 = screen(s, a), l = u2.root.querySelector('.g-tabbody').innerHTML.match(/<div class="ll[^>]*>/g);
  assert.match(s.log[was].text, /plays/); assert.match(l[was], /lturn/, 'above the card'); const roll = s.log.findIndex((x) => x.turn === 6 && /rolls/.test(x.text)); assert.ok(roll > was); assert.doesNotMatch(l[roll], /lturn/, 'not above the roll too');
  assert.equal(l.filter((x) => /lturn/.test(x)).length, new Set(s.log.map((x) => x.turn)).size - 1, 'one line a turn'); assert.ok(lines().some((x) => /lturn/.test(x)), 'also when lines are added one by one');
  ok('the line between turns is above what is played before the roll');
}
{ // the trophy on a card says where the points come from; a hidden card shows to its owner only
  const s = game(), me = s.current, o = (me + 1) % 3; s.players[me].dev.push({ type: 'victoryPoint', turn: 0 });
  const sum = (x) => x.reduce((n, y) => n + y.vp, 0), mine = viewFor(s, me), theirs = viewFor(s, o);
  assert.equal(sum(mine.players[me].vpParts), mine.vpTotal); assert.ok(mine.players[me].vpParts.some((x) => x.k === 'victoryPoint'));
  assert.equal(sum(theirs.players[me].vpParts), theirs.players[me].vp); assert.ok(!theirs.players[me].vpParts.some((x) => x.k === 'victoryPoint'), 'not told to the others');
  ok('points say where they come from');
}
{ // an expansion's own section: the barbarians and the improvements are in view next to the log, without a tab
  const s = game(), u = screen(s, 0); u.update(); assert.equal(u.root.querySelector('.g-exp').hidden, true);
  const k = createGame({ modules: { knights: true } }, [0, 1, 2].map((i) => ({ name: 'P' + i, color: '#aa0000' }))), v = screen(k, 0); v.update();
  assert.equal(v.root.querySelector('.g-exp').hidden, false);
  assert.match(v.html('.g-exp'), /hx-track[\s\S]*At risk|hx-track[\s\S]*Safe/); assert.equal(v.html('.g-exp').match(/class="hx-mr"/g).length, 3);
  // What they sell is there in everybody's turn, greyed when it can't be had.
  while (k.phase === 'setup') { const p = whoMustAct(k)[0]; applyAction(k, p, fallbackAction(k, p)); }
  for (const p of [0, 1, 2]) { const x = screen(k, p); x.update(); const t = x.html('.g-bar') + x.root.querySelector('.g-bar').children.map((c) => c.innerHTML).join('');
    for (const name of ['Knight', 'City Wall', 'Improve']) assert.match(t, new RegExp(`disabled title="${name}[^>]*>`), `${name} for player ${p}`); }
  // Every buy that can be had carries its number, the first one (0) too: without it a click did nothing.
  { const p = k.current; k.phase = 'main'; k.pending = null; for (const r of ['wool', 'stone', 'brick']) k.players[p].hand[r] = 3;
    const x = screen(k, p); x.update(); const t = x.html('.g-bar') + x.root.querySelector('.g-bar').children.map((c) => c.innerHTML).join('');
    const b = [...t.matchAll(/<button class="tile[^>]*data-a="desc"[^>]*>/g)].map((m) => m[0]).filter((h) => !/ disabled /.test(h));
    assert.ok(b.length >= 1 && b.some((h) => /title="Knight/.test(h)), 'a knight can be bought'); for (const h of b) assert.match(h, /data-d="\d+"/, h); }
  ok('the expansions have their own section');
}
{ // every roll stays listed, newest first, long after the log has dropped it
  const s = game(), u = screen(s, 0), rolled = [];
  delete s.rolls; u.update(); assert.equal(u.root.querySelector('.g-rolls').hidden, true, 'a game from before the list, or before its first roll');
  for (let i = 0; i < 90; i++) { s.phase = 'roll'; s.pending = null; s.stack = []; assert.ok(!applyAction(s, s.current, { type: 'roll' }).error); rolled.unshift(s.dice[0] + s.dice[1]); }
  u.update();
  const h = u.html('.g-rolls');
  assert.deepEqual([...h.matchAll(/>(\d+)<\/span>/g)].map((m) => +m[1]), rolled);
  u.click({ a: 'rolls' });
  const rows = [...u.html('.g-rolls').matchAll(/<th scope="row"[^>]*>(\d+)<\/th><td><b>(\d+)<\/b><\/td><td>([\d.]+)<\/td><td>(\d+|\u2013)<\/td>/g)].map((m) => m.slice(1));
  assert.deepEqual(rows, Array.from({ length: 11 }, (_, i) => i + 2).map((n) => [String(n), String(rolled.filter((x) => x === n).length), (90 * (6 - Math.abs(7 - n)) / 36).toFixed(1), rolled.includes(n) ? String(rolled.indexOf(n)) : '\u2013']));
  u.click({ a: 'rolls' }); assert.doesNotMatch(u.html('.g-rolls'), /<table/);
  ok('every roll, to complain about');
}
{ // the card stolen from me is shown to me alone, until I roll again
  const s = game(), thief = s.current, me = (thief + 1) % 3, other = (thief + 2) % 3;
  s.stolen = [{ p: thief, victim: me, r: 'grain' }];
  for (const [p, n] of [[me, 1], [other, 0], [thief, 0], [null, 0]]) assert.equal(viewFor(s, p).robbed.length, n);
  assert.doesNotMatch(JSON.stringify(viewFor(s, other)), /"stolen"/);
  const u = screen(s, me); u.update(); assert.match(u.html('.g-robbed'), /data-res="grain"[\s\S]*stole this from you/);
  { const real = Date.now; let t = real(); Date.now = () => t;
    s.stolen[0].turn = s.turn; u.update(); t += 60e3; u.update(); assert.match(u.html('.g-robbed'), /stole/, 'all of that turn');
    s.turn++; s.stolen[0].turn = s.turn; u.update(); s.turn++; t += 5e3; u.update(); assert.match(u.html('.g-robbed'), /stole/, 'ten seconds at least');
    t += 6e3; u.update(); assert.equal(u.html('.g-robbed'), '', 'then it goes');
    Date.now = real; }
  s.current = me; s.phase = 'roll'; s.pending = null; assert.ok(!applyAction(s, me, { type: 'roll' }).error); u.update(); assert.equal(u.html('.g-robbed'), '');
  ok('a card stolen from me');
}
{ // Monopoly says to each victim how many cards it took; who had none, and everyone else, hears nothing of it
  const s = game(), p = s.current, me = (p + 1) % 3, none = (p + 2) % 3; s.phase = 'main'; s.pending = null; s.turn = 5; s.stolen = [];
  s.players[p].dev = [{ type: 'monopoly', turn: 2 }]; s.players[me].hand.wood = 3; s.players[none].hand.wood = 0;
  assert.ok(!applyAction(s, p, { type: 'playDev', card: 'monopoly', res: 'wood' }).error); assert.equal(s.players[me].hand.wood, 0);
  const u = screen(s, me); u.update(); assert.match(u.html('.g-robbed'), /data-res="wood"[\s\S]*3[\s\S]*took this from you with Monopoly/);
  for (const q of [p, none]) assert.equal(viewFor(s, q).robbed.length, 0);
  ok('cards taken by Monopoly');
}
{ // an award that changes hands: in the log for both, and large on the board of everyone
  const s = game(), a = s.current, b = (a + 1) % 3; s.phase = 'main'; s.pending = null; s.turn = 5;
  s.awards.largestArmy = b; s.players[b].soldiers = 3; s.players[a].soldiers = 3; s.players[a].dev = [{ type: 'soldier', turn: 2 }];
  const u = screen(s, b), wrap = u.root.querySelector('.g-board').parentNode || u.root, shown = [], add = wrap.appendChild; wrap.appendChild = (e) => { shown.push(e); return add.call(wrap, e); }; u.update();
  assert.ok(!applyAction(s, a, { type: 'playDev', card: 'soldier' }).error); assert.equal(s.awards.largestArmy, a);
  const said = s.log.slice(-4).map((l) => l.text).join(' '); assert.match(said, /loses Largest Army\. .*takes Largest Army\./);
  u.update(); u.update(); const big = shown.filter((e) => /g-award takes/.test(e.className)); assert.equal(big.length, 1, 'told once');
  assert.match(big[0].innerHTML.replace(/<[^>]*>/g, ''), /takes Largest Army\..*\+2.*\u22122/); assert.match(u.html('.g-tabbody'), /laward loses[\s\S]*laward takes/);
  assert.match(u.html('.g-bank'), /data-a="devbook"/, 'the deck opens the book');
  ok('an award that changes hands');
}
{ // more cards than a 7 lets a player keep
  const s = game(), u = screen(s, 0), tag = u.root.querySelector('.g-bar').children[2], set = (p, n) => { for (const r in s.players[p].hand) s.players[p].hand[r] = 0; s.players[p].hand.wood = n; };
  s.phase = 'main'; s.players.forEach((_, p) => set(p, 7)); u.update();
  assert.doesNotMatch(u.html('.g-players'), /pcd risk/); assert.equal(tag.hidden, true);
  set(1, 8); u.update(); assert.equal(u.html('.g-players').match(/pcd risk/g).length, 1); assert.equal(tag.hidden, true, 'not my problem');
  set(0, 9); u.update(); assert.equal(u.html('.g-players').match(/pcd risk/g).length, 2); assert.equal(tag.hidden, false); assert.match(tag.innerHTML, /9 cards: a 7 takes 4/);
  ok('hands over the limit');
}
{ // my victory point cards show apart from the points everyone sees, and only to me
  const s = game(), plain = (u) => u.html('.g-players').replace(/<svg[\s\S]*?<\/svg>/g, '');
  s.players[0].dev = [{ type: 'victoryPoint', turn: 1 }];
  const seen = viewFor(s, 0).players[0].vp;
  assert.match(plain(screen(s, 0)), new RegExp(`<b>${seen}</b><i>\\+1</i>`)); assert.doesNotMatch(plain(screen(s, 1)), /<i>\+/);
  ok('hidden points');
}
{ // an action card that can't be played now says why
  const s = game(), me = s.current; s.phase = 'main'; s.turn = 5; s.players[me].dev = [{ type: 'yearOfPlenty', turn: 5 }];
  const hand = (u) => u.root.querySelector('.g-bar').children[0].innerHTML || u.root.querySelector('.g-bar').children[0].children.map((c) => c.outerHTML || '').join('');
  const why = (p = me) => /data-a="cantplay"[^>]*data-why="([^"]*)"/.exec(hand(screen(s, p)))?.[1];
  assert.match(why(), /bought this card this turn/); s.players[me].dev[0].turn = 2; assert.equal(why(), undefined, 'playable');
  s.turnFlags.devPlayed = 1; assert.match(why(), /Only one/); s.turnFlags.devPlayed = 0;
  s.phase = 'robber'; s.pending = { reason: 'seven' }; assert.match(why(), /Finish/);
  s.phase = 'main'; s.pending = null; s.current = (me + 1) % 3; assert.match(why(me), /your own turn/);
  s.players[me].dev = [{ type: 'monopoly', turn: 2 }]; assert.match(why(me), /Name a resource.*your own turn/, 'and what it does'); assert.match(hand(screen(s, me)), /title="Monopoly: Name a resource[^"]*\n[^"]*your own turn/);
  s.current = me; assert.match(hand(screen(s, me)), /title="Monopoly: Name a resource[^"\n]*"/);
  ok('a card says what it does, and why it cannot be played');
}
console.log(`client OK (${checks} checks)`);
process.exit(0);
