// The page around the game (public/js/app.js, local.js) with a small stand-in for the browser: rooms, polling, practice.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createGame, viewFor } from '../shared/engine.js';

registerHooks({ resolve: (s, c, next) => next(s.startsWith('/shared/') ? new URL('..' + s, import.meta.url).href : s, c) });

const observers = [];
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase(); this.cls = new Set(); this.dataset = {}; this.style = { setProperty() {} }; this.listeners = {}; this.q = {}; this.kids = []; this.childNodes = []; this.html = ''; this.isConnected = true;
    this.classList = { add: (...c) => c.forEach((x) => this.cls.add(x)), remove: (...c) => c.forEach((x) => this.cls.delete(x)), contains: (c) => this.cls.has(c),
      toggle: (c, on = !this.cls.has(c)) => { if (on) this.cls.add(c); else this.cls.delete(c); return on; } };
  }
  get innerHTML() { return this.html; } set innerHTML(v) { this.html = v; this.made = null; }
  get children() { return (this.made ||= Array.from({ length: 100 }, () => new El())); }
  get firstElementChild() { return this.children[0]; }
  get firstChild() { return this.children[0]; } get lastChild() { return this.children[0]; }
  get hidden() { return !!this.isHidden; } set hidden(v) { this.isHidden = v; for (const o of observers) if (o.target === this) queueMicrotask(() => o.target && o.cb()); }
  querySelector(s) { if (!this.q[s]) { this.q[s] = new El(); this.q[s].parent = this; } return this.q[s]; }
  querySelectorAll() { return []; }
  append(...k) { for (const x of k) if (x instanceof El) { x.parent = this; this.kids.push(x); } }
  appendChild(x) { this.append(x); return x; }
  replaceChildren(...k) { for (const x of [...this.kids, ...Object.values(this.q)]) x.parent = null; this.kids = []; this.q = {}; this.append(...k); }
  replaceWith(x) { const p = this.parent; x.parent = p; p.kids[p.kids.indexOf(this)] = x; this.parent = null; }
  contains(e) { for (; e; e = e.parent) if (e === this) return true; return false; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener() {}
  fire(t) { for (const f of this.listeners[t] || []) f({ target: this, preventDefault() {} }); }
  setAttribute(k, v) { this[k] = v; } getAttribute(k) { return this[k] ?? null; } removeAttribute() {}
  insertAdjacentHTML() {} remove() {} focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
  // every element under this one, and the text of them all
  all() { return this.kids.flatMap((k) => [k, ...(k.all ? k.all() : [])]); }
  get textContent() { return this.text ?? this.kids.map((k) => k.textContent).join(''); } set textContent(v) { this.text = String(v); }
}
const store = {}, ticks = [], posts = [], streams = [], windowOn = {};
let answer = () => ({}); // what the server says to a GET of a room's state
const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
Object.assign(globalThis, {
  window: globalThis, Node: El, location: { pathname: '/r/ABCD', search: '', origin: 'http://x', hostname: 'x', href: 'http://x/r/ABCD' },
  history: { pushState() {}, replaceState() {} }, matchMedia: () => ({ matches: false }),
  addEventListener: (t, f) => { windowOn[t] = f; }, removeEventListener() {},
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
  sessionStorage: { getItem: () => null, removeItem() {} },
  requestAnimationFrame: (f) => setTimeout(f, 0),
  setInterval: (f, ms) => ticks.push({ f, ms }), clearInterval: (i) => { if (ticks[i - 1]) ticks[i - 1].off = true; },
  MutationObserver: class { constructor(cb) { this.o = { cb }; } observe(t) { this.o.target = t; observers.push(this.o); } disconnect() { this.o.target = null; } },
  EventSource: class { constructor() { this.on = {}; streams.push(this); } addEventListener(t, f) { this.on[t] = f; } close() {} },
  fetch: async (url, opts) => {
    if (opts?.method === 'POST') { posts.push({ url, body: JSON.parse(opts.body) }); return new Promise(() => {}); }
    return url.includes('/state') ? answer() : reply({});
  },
});
const made = {};
globalThis.document = Object.assign(new El(), {
  createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), createTextNode: (s) => { const n = new El('#text'); n.textContent = s; return n; },
  querySelector: (s) => (made[s] ||= new El()), getElementById: () => null, head: new El(), body: new El(), documentElement: new El(),
});
store.hx_token_ABCD = 'tok';
await import('../public/js/app.js');

const sleep = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (ok) => { for (let i = 0; !ok(); i++) { assert.ok(i < 500, 'timed out'); await sleep(10); } };
const $ = (s) => document.querySelector(s);
const open = (path) => { location.pathname = path; windowOn.popstate(); };
const lobby = (name, config = {}) => ({ you: 0, room: { id: 'ABCD', hostSeat: 0, config, started: false, chat: [], seats: [{ seat: 0, name, color: '#c0392b', connected: true }] } });
const frame = (p) => streams.at(-1).on.state({ data: JSON.stringify(p) });
const poll = () => ticks.filter((t) => t.ms === 2000 && !t.off).at(-1).f();
let checks = 0;
const ok = (what) => { checks++; console.log('     ' + what); };

{ // while the stream is down the page polls: one request at a time, and no answer older than the stream
  frame(lobby('Ann'));
  await until(() => $('#lobby').textContent.includes('Ann'));
  let asked = 0, land;
  answer = () => { asked++; return new Promise((r) => { land = r; }); };
  streams.at(-1).onerror();
  poll(); poll(); await sleep();
  assert.equal(asked, 1);
  frame(lobby('Newer'));
  land(reply(lobby('Older'))); await sleep();
  assert.ok($('#lobby').textContent.includes('Newer') && !$('#lobby').textContent.includes('Older'));
  streams.at(-1).onerror(); poll(); await sleep();
  land(reply(lobby('Polled'))); await sleep();
  assert.ok($('#lobby').textContent.includes('Polled'), 'polling still draws');
  ok('a late poll answer is dropped');
}
{ // the room is gone while a game is on screen: the message takes its place
  open('/r/ABCD');
  const s = createGame({}, ['Ann', 'Bob'].map((name) => ({ name, color: '#c0392b' })));
  frame({ you: 0, room: { ...lobby('Ann').room, started: true }, view: viewFor(s, 0) });
  await until(() => !$('#game').hidden && document.body.cls.has('in-game'));
  answer = () => reply({}, 404);
  streams.at(-1).onerror(); poll(); await sleep();
  assert.ok($('#game').hidden && !$('#lobby').hidden);
  assert.match($('#lobby').textContent, /Room not found/);
  assert.ok(!document.body.cls.has('in-game'));
  ok('a room that is gone says so in place of the board');
}
{ // an old server that goes silent without hanging up: the page connects again, and asks at once
  open('/r/ABCD'); frame(lobby('Ann')); await until(() => $('#lobby').textContent.includes('Ann'));
  const n = streams.length, now = Date.now, tick = ticks.filter((t) => t.ms === 3000).at(-1).f; let asked = 0; answer = () => { asked++; return reply(lobby('Ann')); };
  tick(); assert.equal(streams.length, n);
  streams.at(-1).on.beat(); let later = 15e3; Date.now = () => now() + later;
  tick(); assert.equal(streams.length, n, 'a short silence is nothing');
  streams.at(-1).on.beat(); later = 30e3; tick(); assert.equal(streams.length, n, 'it beat in between');
  later = 55e3; tick(); await sleep(); Date.now = now;
  assert.equal(streams.length, n + 1); assert.equal(asked, 1);
  ok('a silent connection is replaced');
  // A click that gets no answer does the same after three seconds.
  const box = $('#lobby').all().find((x) => x.type === 'checkbox' && x.parent.className?.startsWith('vchk')); box.fire('change'); await sleep(3200);
  assert.equal(streams.length, n + 2);
  ok('a click without an answer connects again');
}
{ // a broken frame is ignored, but an error while drawing is not swallowed
  open('/r/ABCD');
  assert.doesNotThrow(() => streams.at(-1).on.state({ data: '{"cut' }));
  assert.throws(() => frame({ you: 0, room: null }), TypeError);
  ok('draw errors are not hidden');
}
{ // a resumed practice game keeps the strength it was started with
  const { startPractice } = await import('../public/js/local.js');
  const start = (opts) => startPractice(new El(), { name: 'Me', bots: 1, config: {}, toast() {}, ...opts }).stop();
  start({ level: 'easy' });
  assert.equal(window.__hx.botLevel, 'easy');
  store.hx_practice = JSON.stringify(window.__hx);
  start({ resume: true }); // the page's picker is back at its default
  assert.equal(window.__hx.botLevel, 'easy');
  ok('practice keeps the bot level');
}
{ // two quick lobby changes: the second keeps the first, though the server hasn't echoed it yet
  open('/r/ABCD');
  frame(lobby('Ann'));
  await until(() => $('#lobby').all().some((n) => n.type === 'checkbox'));
  const boxes = $('#lobby').all().filter((n) => n.type === 'checkbox' && n.parent.className?.startsWith('vchk'));
  posts.length = 0;
  boxes[0].fire('change'); boxes[1].fire('change');
  const on = (i) => Object.values(posts[i].body.action.config.variants).filter(Boolean).length;
  assert.deepEqual([on(0), on(1)], [1, 2]);
  ok('quick lobby changes add up');
}

{ // practice: typing the points and clicking Start straight away keeps both
  open('/practice');
  const find = (ok) => $('#home').all().find(ok);
  await until(() => find((n) => n.id === 'in-vp'));
  const start = find((n) => n.tagName === 'BUTTON' && n.textContent === 'Start practice'), field = find((n) => n.id === 'in-vp');
  field.value = '12'; field.fire('change'); // the click on Start blurs the field first
  assert.ok($('#home').contains(start), 'the button being clicked is not replaced');
  assert.equal(String(find((n) => n.id === 'in-vp').value), '12');
  start.fire('click');
  assert.equal(window.__hx.config.vpTarget, 12);
  ok('practice points field leaves Start in place');
}
console.log(`client page OK (${checks} checks)`);
process.exit(0);
