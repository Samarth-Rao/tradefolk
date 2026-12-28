// Page shell: routing, home page, join form, room connection (SSE with polling fallback), lobby
// and practice setup.
import { PLAYER_COLORS, VARIANTS } from '/shared/constants.js';
import { N, t, SITE } from '/shared/names.js';
import { resourceIcon, TERRAIN_COLOR } from './art.js';
import { hexCenter } from '/shared/hex.js';
import { uiIcon } from './icons.js';
import { timeLimit } from '/shared/timers.js';
import { ensureProfile, leaderboardView, profileView } from './ranked.js';
import { L, langMenu, langReady } from './i18n.js';
import { say } from './say.js';
import './tooltip.js';

// The engine, expansions, bots and game screen are only needed in a room, in practice and in the map
// maker. They load on first use, so the home page, join form and leaderboard show without them
// (index.html still preloads them in the background).
let normalizeConfig, defaultVpTarget, MODULE_LIST, decodeMap, mapStats, mountGame, startPractice, hasSavedPractice,
  BOT_LEVELS, BOT_PRESETS, DEFAULT_BOT, botLabel;
let roomUi = null, roomUiReady = false;
const loadRoomUi = () => (roomUi ||= Promise.all([import('/shared/engine.js'), import('/shared/mods/index.js'), import('/shared/mapgen.js'),
  import('./game.js'), import('./local.js'), import('/shared/bot.js')]).then(([engine, mods, mapgen, game, local, bot]) => {
  ({ normalizeConfig, defaultVpTarget } = engine);
  ({ MODULE_LIST } = mods);
  ({ decodeMap, mapStats } = mapgen);
  ({ mountGame } = game);
  ({ startPractice, hasSavedPractice } = local);
  ({ BOT_LEVELS, BOT_PRESETS, DEFAULT_BOT, botLabel } = bot);
  roomUiReady = true;
}, (e) => { roomUi = null; throw e; }));
const loadMaps = () => import('./maps.js');
const loadPrivacy = () => import('./privacy.js');
import { initAccount, drawAccount, account, accountReady } from './account.js';
import { openChatRules, beforeChat } from './chat-rules.js';

const $ = (sel) => document.querySelector(sel);
const HEX = Object.fromEntries(PLAYER_COLORS.map((c) => [c.id, c.hex]));
const seatHex = (c) => HEX[c] || (/^#[0-9a-f]{6}$/i.test(c) ? c : '#888888');   // never raw text into a style
const tokenKey = (id) => `hx_token_${id}`;
const savedName = () => localStorage.getItem('hx_name') || account()?.name || '';

let conn = null;      // { id, token, es, poll, retry, dead }
let gameApi = null;   // mountGame() result, mounted once per room
let last = null;      // latest payload
let chatDraft = '';
let passDraft = '';   // the host's half-typed room password, kept across lobby redraws
let cfgSent = null;   // lobby settings sent and not yet answered: the next change builds on them

// Small DOM builder: h(tag, props, ...children). Props starting with "on" are listeners.
function h(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k === 'style') n.style.cssText = v;
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

const ic = (n, s = 18) => { try { return uiIcon(n, s) || ''; } catch { return ''; } };
const iconEl = (n, s) => h('span', { class: 'ico', innerHTML: ic(n, s) });

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = L.has(String(msg)) ? L(String(msg), {}) : say(msg);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

async function post(path, body) {
  try {
    const r = await fetch(path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok && !data.error, data, status: r.status };
  } catch {
    return { ok: false, data: { error: 'Network error. Check your connection.' } };
  }
}

async function send(action) {
  if (!conn) return;
  const res = await post(`/api/rooms/${conn.id}/action`, { token: conn.token, action });
  if (!res.ok) toast(res.data.error || `Request failed (${res.status})`);
  else if (res.data.notice) toast(res.data.notice);
}

// ---- Routing -------------------------------------------------------------
function go(path) {
  history.pushState({}, '', path);
  route();
}

let practice = null;
let routeId = 0; // a lazy view only draws if no other route started while it loaded
function resetViews() {
  routeId++;
  teardownConn();
  last = null;
  cfgSent = null;
  if (practice) { practice.stop(); practice = null; }
  gameApi = null;
  $('#home').classList.remove('landing');
  for (const id of ['#home', '#lobby', '#game']) {
    const n = $(id);
    n.replaceChildren();
    n.hidden = true;
  }
}
const loadFailed = () => toast('Network error. Check your connection.');

// Tab title: "Page | Game", or just the game's name at home. The game adds "Your turn" while it is.
function setTitle(page) {
  document.body.dataset.title = page ? `${L(page, {})} | ${N('game')}` : SITE.homeTitle.replace(/\{game\}/g, N('game'));
  document.title = document.body.dataset.title;
}
const PAGE_TITLES = { maps: 'Map maker', leaderboard: 'Leaderboard', practice: 'Practice', privacy: 'Privacy' };
function route() {
  resetViews();
  const seg = location.pathname.split('/')[1] || '';
  const room = /^\/r\/([A-Za-z0-9]{1,12})\/?$/.exec(location.pathname)?.[1];
  setTitle(room ? L('Room {code}', { code: room.toUpperCase() }) : seg === 'profile' ? 'Player' : PAGE_TITLES[seg] || '');
  const id0 = routeId;
  const later = (load, draw) => load().then((m) => { if (id0 === routeId) draw(m); }, loadFailed);
  if (/^\/maps\/?$/.test(location.pathname)) return later(loadMaps, (m) => m.mapsView());
  if (/^\/leaderboard\/?$/.test(location.pathname)) return leaderboardView();
  if (/^\/privacy\/?$/.test(location.pathname)) return later(loadPrivacy, (m) => m.privacyView(go));
  const pm = location.pathname.match(/^\/profile\/([A-Za-z0-9_-]+)\/?$/);
  if (pm) return profileView(pm[1]);
  if (/^\/practice\/?$/.test(location.pathname)) return later(loadRoomUi, () => practiceView());
  const m = location.pathname.match(/^\/r\/([A-Za-z0-9]{1,12})\/?$/);
  if (!m) return homeView();
  const id = m[1].toUpperCase(); // codes are capitals; a link typed in lower case is the same room (and the same saved seat)
  const token = localStorage.getItem(tokenKey(id));
  $('#lobby').hidden = false;
  if (!token) return joinForm(id);
  $('#lobby').replaceChildren(h('p', { class: 'muted' }, 'Connecting...'));
  connect(id, token);
}

function homeView() {
  const home = $('#home');
  home.hidden = false;
  home.classList.add('landing');
  const nameErr = h('p', { class: 'home-err', id: 'name-err', role: 'alert' });
  const nameIn = h('input', {
    id: 'in-name', maxLength: 20, autocomplete: 'nickname', value: savedName(), 'aria-describedby': 'name-err',
    oninput: (e) => { localStorage.setItem('hx_name', e.target.value); nameErr.textContent = ''; },
  });
  // The room code goes in four letter tiles, like the code a friend reads out.
  const codeErr = h('p', { class: 'home-err', role: 'alert' });
  const tiles = [0, 1, 2, 3].map((i) => h('input', {
    class: 'code-tile', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, 'aria-label': L('Room code, letter {n} of 4', { n: i + 1 }),
    oninput: (e) => {
      const v = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (v.length > 1) return fillCode(v, i);
      e.target.value = v; codeErr.textContent = '';
      if (v && i < 3) tiles[i + 1].focus();
    },
    onkeydown: (e) => {
      if (e.key === 'Backspace' && !e.target.value && i > 0) { tiles[i - 1].value = ''; tiles[i - 1].focus(); e.preventDefault(); }
      else if (e.key === 'ArrowLeft' && i > 0) tiles[i - 1].focus();
      else if (e.key === 'ArrowRight' && i < 3) tiles[i + 1].focus();
      else if (e.key === 'Enter') joinCode();
    },
    onpaste: (e) => { e.preventDefault(); fillCode((e.clipboardData.getData('text') || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), 0); },
    onfocus: (e) => e.target.select(),
  }));
  function fillCode(v, from) {
    v = v.slice(0, 4 - from);
    [...v].forEach((c, k) => { tiles[from + k].value = c; });
    tiles[Math.min(3, from + v.length)].focus();
  }
  function joinCode() {
    const code = tiles.map((t) => t.value).join('');
    if (code.length === 4) return go(`/r/${code}`);
    codeErr.textContent = L('A room code has 4 letters.');
    (tiles.find((t) => !t.value) || tiles[0]).focus();
  }
  // A signpost: one sign per way in. The name is asked once, on a slip under the first sign.
  const nameSlip = h('form', { class: 'post-slip name-slip', hidden: true, onsubmit: (e) => { e.preventDefault(); createGame(nameIn.value); } },
    h('label', { class: 'field', for: 'in-name' }, L('Your name')),
    h('div', { class: 'slip-row' }, nameIn, h('button', { class: 'btn primary', type: 'submit' }, L('Create'))), nameErr);
  const host = () => { const n = savedName().trim(); if (n) return createGame(n); nameSlip.hidden = false; nameIn.focus(); };
  const sign = (cls, label, sub, onclick) => h('div', { class: 'sign-w ' + cls },
    h('button', { class: 'plank post-sign' + (cls === 'main' ? ' painted' : ''), type: 'button', onclick }, h('span', { class: 'nail' }), h('span', {}, label, sub ? h('small', {}, sub) : null)));
  const link = (icon, label, onclick) => h('button', { type: 'button', onclick }, iconEl(icon, 22), label);
  const hero = h('div', { class: 'home-board', 'aria-hidden': 'true' });
  home.replaceChildren(h('div', { class: 'home-grid' },
    hero,
    h('div', { class: 'home-post' },
      h('h1', { class: 'post-note' }, L(SITE.tagline)),
      sign('main', L('Play with friends'), L('Get a link for your group chat'), host),
      nameSlip,
      sign('s2', L('Practice against bots'), null, () => go('/practice')),
      sign('s3', L('Make a map'), null, () => go('/maps')),
      h('div', { class: 'post-slip code-slip' },
        h('label', { id: 'code-l' }, L('Got a code?')),
        h('div', { class: 'code-row' }, h('div', { class: 'code-tiles', role: 'group', 'aria-labelledby': 'code-l' }, ...tiles), h('button', { class: 'btn', type: 'button', onclick: joinCode }, L('Join'))),
        codeErr),
      h('nav', { class: 'post-links', 'aria-label': L('More') }, link('book', L('Rules'), () => openHomeRules()), link('crown', L('Leaderboard'), () => go('/leaderboard'))),
      h('p', { class: 'post-fine' }, L(SITE.disclaimer, { game: N('game') }) + ' ', h('a', { href: '/privacy', onclick: (e) => { e.preventDefault(); go('/privacy'); } }, L('Privacy')), ' ', h('button', { class: 'linkish', type: 'button', onclick: openChatRules }, L('Chat rules'))))));
  drawHeroBoard(hero);
}

// A fresh island drawn by the game's own board renderer, with the opening pieces placed.
// The tiles are laid one by one on first paint (skipped with reduced motion).
async function drawHeroBoard(el) {
  const id0 = routeId, tok = (el.heroTok = (el.heroTok || 0) + 1);   // a newer draw wins if clicks come fast
  el.heroAt = Date.now(); el.heroReplay = null;
  let engine, boardMod;
  try { [engine, boardMod] = await Promise.all([import('/shared/engine.js'), import('./board.js')]); } catch { return; }
  if (id0 !== routeId || !el.isConnected || tok !== el.heroTok) return;
  el.replaceChildren();
  const players = PLAYER_COLORS.slice(0, 4).map((c, i) => ({ name: 'P' + i, color: c.hex, isBot: true }));
  const s = engine.createGame({}, players);
  for (let g = 0; s.phase === 'setup' && g < 60; g++) { const p = engine.whoMustAct(s)[0]; engine.applyAction(s, p, engine.fallbackAction(s, p)); }
  const board = boardMod.createBoard(el, { onClick() {}, frame: true });
  board.render(engine.viewFor(s, null), {});
  const svg = el.querySelector('svg');
  if (!svg) return;
  svg.removeAttribute('role'); svg.setAttribute('aria-hidden', 'true');
  boardMod.layTiles(svg);
  el.heroReplay = () => boardMod.layTiles(svg);
}

async function openHomeRules() {
  const [{ openRules }, { MODULE_LIST: mods }] = await Promise.all([import('./modals.js'), import('/shared/mods/index.js')]).catch(() => [{}, {}]);
  if (!openRules) return loadFailed();
  const config = { modules: Object.fromEntries(mods.map((m) => [m.id, true])), variants: {} };
  openRules({ config, players: [{}, {}, {}, {}], vpTarget: 10, devEnabled: true });
}

// ---- Room and practice settings -------------------------------------------
// Map row: the current map (or a new one every game), a map code box and a link to the map maker.
function mapRow(cfg, can, change) {
  const off = !!(cfg.modules && cfg.modules.explorers);
  let M = null;
  if (cfg.map) { try { M = decodeMap(cfg.map); } catch { M = null; } }
  const st = M ? mapStats(M) : null;
  const dis = !can || off;
  const btn = (label, fn) => h('button', { class: 'btn small', disabled: dis, onclick: fn }, label);
  const code = h('input', { class: 'map-code', placeholder: L('Paste a map code'), maxLength: 1500, disabled: dis, 'aria-label': L('Map code'), onkeydown: (e) => { if (e.key === 'Enter') use(); } });
  function use() {
    const c = code.value.trim();
    if (!c) return;
    let ok = false;
    try { ok = !!decodeMap(c) && c.length <= 1500; } catch { ok = false; }
    if (!ok) return toast('That map code is not valid.');
    change((x) => { x.map = c; });
  }
  const info = off ? L('{explorers} builds its own map.')
    : st ? L('Land tiles: {land}. Islands: {islands}. Players: {players}.', { land: st.land, islands: st.islands, players: M.players })
      : L('A new map every game');
  return h('div', { class: 'map-row' },
    h('div', { class: 'map-head' }, M && !off ? miniMap(M, 64) : null,
      h('div', {}, h('b', {}, M && !off ? L('Custom map') : L('Map')), h('small', { class: 'muted' }, info))),
    h('div', { class: 'map-acts' },
      btn(M ? L('Edit') : L('Map maker'), () => go('/maps' + (cfg.map ? '?code=' + encodeURIComponent(cfg.map) : ''))),
      code, btn(L('Use'), use),
      M ? btn(L('Clear'), () => change((x) => { delete x.map; })) : null));
}

// Small terrain-colored thumbnail of a layout.
function miniMap(L, size) {
  const land = L.tiles.filter((x) => x.t !== 'sea');
  const pts = land.map((x) => hexCenter(x.q, x.r));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs) - 1, y0 = Math.min(...ys) - 1, w = Math.max(...xs) + 1 - x0, hh = Math.max(...ys) + 1 - y0;
  const hex = (c) => [0, 1, 2, 3, 4, 5].map((i) => { const a = Math.PI / 180 * (60 * i - 30); return `${(c.x + 0.97 * Math.cos(a)).toFixed(2)},${(c.y + 0.97 * Math.sin(a)).toFixed(2)}`; }).join(' ');
  const wrap = h('span', { class: 'mini-map', 'aria-hidden': 'true' });
  wrap.innerHTML = `<svg viewBox="${x0.toFixed(2)} ${y0.toFixed(2)} ${w.toFixed(2)} ${hh.toFixed(2)}" width="${size}" height="${size}">` +
    land.map((x, i) => `<polygon points="${hex(pts[i])}" fill="${TERRAIN_COLOR[x.t] || '#d9c49a'}" stroke="rgba(40,28,16,.5)" stroke-width="0.06"/>`).join('') + '</svg>';
  return wrap;
}

// Offline practice game against bots, run entirely in this browser.
function practiceView(cfg0, botsVal, levelVal) {
  const home = $('#home');
  home.hidden = false;
  const cfg = cfg0 || { modules: {}, variants: {}, vpTarget: null };
  if (!cfg0) { const mc = new URLSearchParams(location.search).get('map'); if (mc) cfg.map = mc; }
  const st = { bots: botsVal || 3, level: levelVal || DEFAULT_BOT };
  const launch = (opts) => {
    home.hidden = true; home.replaceChildren();
    const game = $('#game'); game.hidden = false;
    practice = startPractice(game, { name: savedName() || 'Player', toast, level: st.level, ...opts });
  };
  const rerender = () => { const back = keepFocus(home); practiceView(cfg, st.bots, st.level); back(); };
  const seg = (opts, cur, pick, lab) => h('div', { class: 'seg', role: 'radiogroup', 'aria-label': lab }, opts.map(([v, l]) => h('button', { class: 'seg-b' + (v === cur ? ' on' : ''), role: 'radio', 'aria-checked': String(v === cur), onclick: () => pick(v) }, l)));
  const start = () => launch({ bots: +st.bots, config: normalizeConfig(cfg) });
  const mut = (f) => { f(cfg); rerender(); };
  const nb = +st.bots;
  // Points to win redraws only itself: it changes as the field loses focus to a click on Start, which must stay put.
  const points = () => vpField(cfg, true, (f) => { f(cfg); const back = keepFocus(home), now = points(); vp.replaceWith(now); vp = now; back(); }, nb + 1);
  let vp = points();
  home.replaceChildren(h('div', { class: 'lobby-grid practice' },
    h('section', { class: 'panel col' },
      h('h2', {}, L('Practice against bots')),
      h('p', { class: 'muted lead' }, L('You against {n}. Plays in this browser, no connection needed.', { n: nb })),
      h('div', { class: 'field' }, L('Bots'), seg([1, 2, 3, 4, 5, 6, 7].map((n) => [n, String(n)]), nb, (v) => { st.bots = v; rerender(); }, L('Bots'))),
      h('div', { class: 'field' }, L('Strength'), botPick(st.level, (v) => { st.level = v; rerender(); })),
      h('div', { class: 'cta' },
        h('button', { class: 'btn primary big', onclick: start }, L('Start practice')),
        hasSavedPractice() ? h('button', { class: 'btn big', onclick: () => launch({ resume: true }) }, L('Resume saved game')) : null),
      h('button', { class: 'linkish', onclick: () => go('/') }, L('Back to home'))),
    h('section', { class: 'panel col wide' },
      h('h2', {}, L('Game settings')),
      h('h3', {}, L('Expansions')),
      ...tiles(cfg, true, mut),
      mapRow(cfg, true, mut),
      h('h3', {}, L('House rules')),
      h('div', { class: 'vrow' }, ...variantRows(cfg, true, mut)),
      vp,
      timerField(cfg, true, mut))));
}

async function createGame(nameArg) {
  const name = String(nameArg ?? '').trim();
  if (!name) { const e = $('#name-err'); if (e) e.textContent = L('Add your name so friends know who you are.'); const f = $('#in-name'); if (f) f.focus(); return; }
  localStorage.setItem('hx_name', name);
  const profile = await ensureProfile(name);
  const res = await post('/api/rooms', { name, profile });
  const slip = $('.name-slip');
  if (res.status === 400 && slip) { // the name was refused: show where to change it, even when it was a saved one
    slip.hidden = false; $('#name-err').textContent = L(res.data.error, {}); $('#in-name').focus(); return;
  }
  if (!res.ok) return toast(res.data.error || 'Could not create a room.');
  localStorage.setItem(tokenKey(res.data.roomId), res.data.token);
  go(`/r/${res.data.roomId}`);
}

// What a friend sees after opening an invite link: whose table it is, who is there, what is on.
async function joinForm(id) {
  const box = $('#lobby');
  const id0 = routeId;
  const res = await fetch(`/api/rooms/${encodeURIComponent(id)}/state`).then((r) => (r.ok ? r.json() : null), () => null);
  if (id0 !== routeId) return;
  const home = () => go('/');
  const dead = (title, text) => box.replaceChildren(h('div', { class: 'home-sheet join-sheet' },
    h('h2', {}, title), h('p', {}, text), h('button', { class: 'btn primary big', onclick: home }, L('Go to the home page'))));
  if (!res || !res.room) return dead(L('No room {code}', { code: id }), L('The code may have a typo, or the room has closed. Rooms close after a week without play.'));
  const room = res.room;
  const locked = !!res.locked; // a locked room tells outsiders nothing but that it exists
  const seats = room.seats || [];
  // Signed in with a seat at this table (taken on another device): sit back down instead of turning them away.
  // Only asked when no new seat can be taken, so it never joins anyone by surprise.
  if (res.view || room.started || (locked ? room.players : seats.length) >= 8) {
    await accountReady;
    const back = account() ? await post(`/api/rooms/${id}/join`, {}) : null;
    if (id0 !== routeId) return;
    if (back && back.ok && back.data.token) { localStorage.setItem(tokenKey(id), back.data.token); return route(); }
  }
  if (res.view || room.started) return dead(L('This game has started'), L('Ask the host to invite you to the next one.'));
  if ((locked ? room.players : seats.length) >= 8) return dead(L('This table is full'), L('A game seats up to 8 players.'));
  const hostSeat = seats.find((st) => st.seat === room.hostSeat) || seats[0] || {};
  const on = Object.entries((room.config && room.config.modules) || {}).filter(([, v]) => v === true).map(([k]) => k);
  const err = h('p', { class: 'home-err', role: 'alert' });
  const pass = locked ? h('input', { id: 'in-join-pass', type: 'password', maxLength: 64, autocomplete: 'off', oninput: () => { err.textContent = ''; } }) : null;
  const input = h('input', { id: 'in-join-name', maxLength: 20, autocomplete: 'nickname', value: savedName(), oninput: () => { err.textContent = ''; } });
  const btn = h('button', { class: 'btn primary big', type: 'submit' }, L('Join the game'));
  const doJoin = async (e) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) { err.textContent = L('Add your name so the table knows who you are.'); input.focus(); return; }
    if (pass && !pass.value) { err.textContent = L('Enter the password the host gave you.'); pass.focus(); return; }
    localStorage.setItem('hx_name', name);
    btn.disabled = true;
    const profile = await ensureProfile(name);
    const r = await post(`/api/rooms/${id}/join`, { name, profile, password: pass ? pass.value : undefined });
    if (!r.ok || !r.data.token) {
      err.textContent = L(r.data.error || 'Could not join this room.', {}); btn.disabled = false;
      if (r.data.locked && pass) { pass.focus(); pass.select(); }
      return;
    }
    localStorage.setItem(tokenKey(id), r.data.token);
    route();
  };
  box.replaceChildren(h('form', { class: 'home-sheet join-sheet', onsubmit: doJoin },
    h('h2', {}, hostSeat.name ? L('Join {name}\u2019s table', { name: hostSeat.name }) : L('Join the table')),
    locked ? h('p', { class: 'join-lock' }, iconEl('lock', 20), L('This table has a password. Ask the host for it.')) : [
      h('ul', { class: 'join-seats', 'aria-label': L('At the table') }, seats.map((st) => h('li', {},
        h('span', { class: 'avatar sm', style: `background:${seatHex(st.color)}` }, st.isBot ? iconEl('robot', 14) : (st.name || '?').slice(0, 1).toUpperCase()),
        st.name))),
      h('p', { class: 'join-mods' }, on.length ? on.map((k) => h('span', {}, iconEl(TILE_ICO[k] || 'star', 18), L(N(k)))) : L('Base game'))],
    h('label', { class: 'field', for: 'in-join-name' }, L('Your name')), input,
    pass ? [h('label', { class: 'field', for: 'in-join-pass' }, L('Password')), pass] : null, err,
    btn));
  input.focus();
}

// ---- Connection: SSE primary, polling fallback, SSE retry every 10s -------
function connect(id, token) {
  const c = { id, token, es: null, poll: null, retry: null, dead: false, polling: false, frames: 0 };
  conn = c;
  const open = () => {
    if (c.dead) return;
    const es = new EventSource(`/api/rooms/${id}/stream?chat=new&token=${encodeURIComponent(token)}`); // chat=new: the chat comes only when it has grown
    c.es = es;
    es.addEventListener('state', (e) => {
      stopPoll(c);
      c.frames++;
      let p;
      try { p = JSON.parse(e.data); } catch { return; /* ignore malformed frame */ }
      if (p.room.chat) c.chat = p.room.chat; else p.room.chat = c.chat || [];
      apply(c, p); // an error in drawing shows in the console
    });
    es.onerror = () => {
      es.close();
      c.es = null;
      if (!c.poll) c.poll = setInterval(() => pollOnce(c), 2000);
      clearTimeout(c.retry);
      c.retry = setTimeout(open, 10000);
    };
  };
  open();
}

function stopPoll(c) {
  clearInterval(c.poll);
  c.poll = null;
}

function teardownConn() {
  if (!conn) return;
  conn.dead = true;
  conn.es?.close();
  stopPoll(conn);
  clearTimeout(conn.retry);
  conn = null;
}

async function pollOnce(c) {
  if (c.polling) return; // one at a time, so an older answer can't overtake a newer one
  c.polling = true;
  const frames = c.frames, late = () => c.dead || c.frames !== frames; // the stream is back and has newer news
  let p = null;
  try {
    const r = await fetch(`/api/rooms/${c.id}/state?token=${encodeURIComponent(c.token)}`, { signal: AbortSignal.timeout?.(10000) });
    if (late()) return;
    if (r.status === 401 || r.status === 403 || r.status === 404) {
      teardownConn();
      gameApi = null; $('#game').replaceChildren(); $('#game').hidden = true; // mid-game too: the board would look alive
      $('#lobby').hidden = false;
      $('#lobby').replaceChildren(h('p', { class: 'err' }, 'Room not found, or your seat was removed.'));
      return;
    }
    if (!r.ok) return;
    p = await r.json();
  } catch { /* offline: next tick tries again */ }
  finally { c.polling = false; }
  if (p && !late()) apply(c, p);
}

let publicBase = null; // tunnel / hosting URL so invite links work for friends even if the host is on localhost
fetch('/api/info').then((r) => r.json()).then((j) => { publicBase = j.publicUrl || null; if (conn && roomUiReady && last && !last.room.started) renderLobby(last); }).catch(() => {});
let boardCache = null; // server omits the static board when it hasn't changed
function apply(c, p) {
  if (c.dead) return;
  if (p.you == null) { // our key opens no seat here any more: removed by the host, or an old room's code in use again
    localStorage.removeItem(tokenKey(c.id));
    toast('You no longer have a seat in this room.');
    return route();
  }
  if (p.view) { if (p.view.board) boardCache = p.view.board; else p.view.board = boardCache; }
  last = p;
  // First payload in a room: draw once the room modules are in (only the latest payload, if several came).
  if (!roomUiReady) { loadRoomUi().then(() => { if (!c.dead && last === p) show(p); }, loadFailed); return; }
  show(p);
}
function show(p) {
  const lobby = $('#lobby');
  const game = $('#game');
  if (p.room.started) {
    lobby.hidden = true;
    game.hidden = false;
    if (!gameApi) gameApi = mountGame(game, { send, toast });
    gameApi.update(p);
  } else {
    if (gameApi) { gameApi = null; game.replaceChildren(); } // rematch: next game mounts fresh
    game.hidden = true;
    lobby.hidden = false;
    renderLobby(p);
  }
}

// ---- Lobby ---------------------------------------------------------------
const normalize = (c) => normalizeConfig(c || {});

// "Level 7" is one phrase with a number, so a language needs only the one line.
const lvlName = (l) => (/^Level \d+$/.test(l.label) ? L('Level {n}', { n: l.label.slice(6) }) : L(l.label));
// Bot strength: Easy / Medium / Hard / Expert, plus a labelled menu with every level.
function botPick(cur, onPick) {
  return h('div', { class: 'botpick' },
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': L('Bot strength') }, BOT_PRESETS.map((l) => h('button', { class: 'seg-b' + (l.id === cur ? ' on' : ''), role: 'radio', 'aria-checked': String(l.id === cur), onclick: () => onPick(l.id) }, lvlName(l)))),
    h('label', { class: 'lvl-l' }, L('Exact level'), h('select', { class: 'lvl-sel', onchange: (e) => onPick(e.target.value) },
      BOT_LEVELS.map((l) => h('option', { value: l.id, selected: l.id === cur }, lvlName(l))))));
}
// One menu per bot seat in the lobby: the quick picks first, then every level.
function botSelect(cur, onPick, nm) {
  const opt = (l) => h('option', { value: l.id, selected: l.id === cur }, lvlName(l));
  const quick = BOT_PRESETS.find((l) => l.id === cur);
  return h('select', { class: 'lvl-sel sm', 'aria-label': L('Strength of {name}', { name: nm }), onchange: (e) => onPick(e.target.value) },
    h('optgroup', { label: L('Quick picks') }, BOT_PRESETS.map(opt)),
    h('optgroup', { label: L('Every level') }, BOT_LEVELS.map((l) => (quick && l.id === cur ? h('option', { value: l.id }, lvlName(l)) : opt(l)))));
}

// One line per expansion for the lobby tiles (the rulebook has the full rules).
const MOD_BLURB = {
  seafarers: '{ship+s}, islands, the {pirate} and {gold+s}.',
  knights: '{knight+s}, {wall+s}, {commodity+s} and {barbarian} attacks.',
  fishing: '{fishingGround+s} and a {lake} pay out {fish}.',
  rivers: '{river+s} cut the land; cross them with {bridge+s}.',
  caravans: '{camel+s} line the roads out of the {oasis}.',
  raids: '{barbarian+s} land on the coast; {knight+s} drive them off.',
  wagons: 'Haul goods by {wagon} to the {castle} and {quarry+s}.',
  events: '{eventCard+s} replace the dice.',
  explorers: 'Sail out with {settler+s} and explore the {fog}.',
};
// Expansion tiles (toggle + option selects) built from MODULE_LIST. Clashing combos are disabled.
const TILE_ICO = { seafarers: 'ship', knights: 'knight', fishing: 'fish', rivers: 'river', caravans: 'camel', raids: 'barbarian', wagons: 'wagon', events: 'eventCard', explorers: 'compass' };
function tiles(cfg, enabled, change) {
  const norm = normalizeConfig(cfg), m = norm.modules;
  return [h('div', { class: 'xtiles' }, MODULE_LIST.map((info) => {
    const on = !!m[info.id];
    const clash = MODULE_LIST.find((o) => m[o.id] && o.id !== info.id && ((info.excludes || []).includes(o.id) || (o.excludes || []).includes(info.id)));
    const missing = (info.requires || []).find((r) => !m[r]);
    const off = !on && (clash || missing);
    const why = clash ? L('Not with {name}', { name: L(N(clash.id)) }) : missing ? L('Needs {name}', { name: L(N(missing)) }) : '';
    const vp = typeof info.vp === 'function' ? info.vp(m) : info.vp;
    const tile = h('div', { class: 'xtile' + (on ? ' on' : '') + (off ? ' off' : ''), title: off ? why : t(info.text || '') },
      h('button', { class: 'tile-main', 'aria-pressed': String(on), disabled: !enabled || !!off, onclick: () => change((c) => { c.modules = { ...(c.modules || {}), [info.id]: !on }; }) },
        h('span', { class: 'tile-ico', innerHTML: ic(TILE_ICO[info.id] || 'star', 26) }),
        h('span', { class: 'tile-txt' },
          h('span', { class: 'tile-name' }, L(N(info.id))),
          h('span', { class: 'tile-blurb' }, off ? why : L(MOD_BLURB[info.id] || '')),
          vp && !off ? h('span', { class: 'tile-vp' }, L('+{n} points to win', { n: vp })) : null),
        h('span', { class: 'tile-sw', 'aria-hidden': 'true' })));
    if (on) for (const [k, o] of Object.entries(info.options || {})) {
      tile.append(h('select', { title: L(o.label), disabled: !enabled, onchange: (e) => change((c) => { c.modules = { ...(c.modules || {}), [k]: e.target.value }; }) },
        Object.entries(o.choices).map(([v, l]) => h('option', { value: v, selected: m[k] === v }, L(l)))));
    }
    return tile;
  }))];
}
const VARIANT_BLURB = {
  friendlyRobber: 'The {robber} leaves players with 2 or fewer points alone.',
  harbormaster: '+2 {vp} for the most {harbor} points; play to one more.',
  specialBuild: 'Everyone may build after each turn.',
};
function variantRows(cfg, enabled, change) {
  const v = normalizeConfig(cfg).variants, off = (k) => k === 'harbormaster' && normalizeConfig(cfg).modules.explorers; // no harbors there
  return Object.entries(VARIANTS).filter(([k]) => !off(k)).map(([k, x]) => h('label', { class: 'vchk' + (v[k] ? ' on' : ''), title: t(x.text) },
    h('input', { type: 'checkbox', checked: !!v[k], disabled: !enabled, onchange: () => change((c) => { c.variants = { ...(c.variants || {}), [k]: !v[k] }; }) }),
    h('span', {}, h('b', {}, L(x.label)), VARIANT_BLURB[k] ? h('small', { class: 'hint' }, L(VARIANT_BLURB[k])) : null)));
}
function timerField(cfg, enabled, change) {
  const cur = normalizeConfig(cfg).timer;
  const secs = (phase) => timeLimit({ phase }, cur) / 1000;
  const fmt = (x) => (x >= 60 ? L('{n} min', { n: x / 60 }) : L('{n} s', { n: x }));
  const hint = cur === 'off' ? L('No time limit.') : L('Rolling the dice: {a}. The rest of your turn: {b}. When time runs out, the game makes a default move for you.', { a: fmt(secs('roll')), b: fmt(secs('main')) });
  return h('div', { class: 'field' }, h('span', { id: 'lb-timer' }, L('Timer')), h('div', { class: 'seg', role: 'radiogroup', 'aria-labelledby': 'lb-timer' }, [['off', 'Off'], ['relaxed', 'Relaxed'], ['normal', 'Normal'], ['fast', 'Fast']].map(([v, l]) =>
    h('button', { class: 'seg-b' + (v === cur ? ' on' : ''), role: 'radio', 'aria-checked': String(v === cur), disabled: !enabled, onclick: () => change((c) => { c.timer = v; }) }, L(l)))),
    h('small', { class: 'hint' }, hint));
}
function vpField(cfg, enabled, change, players = 4) {
  const def = defaultVpTarget(normalizeConfig(cfg), players);
  return h('label', { class: 'field vp' }, L('Points to win'), h('input', {
    id: 'in-vp', type: 'number', inputmode: 'numeric', min: 5, max: 30, value: cfg.vpTarget ?? '', disabled: !enabled, placeholder: String(def),
    onchange: (e) => change((c) => { c.vpTarget = e.target.value === '' ? null : Math.max(5, Math.min(30, Math.floor(Number(e.target.value)) || 5)); }),
  }), h('small', { class: 'hint' }, cfg.vpTarget != null ? L('Custom. The default here is {n}.', { n: def })
    : L('First to {n} wins with these settings.', { n: def }) + (players >= 7 && def !== defaultVpTarget(normalizeConfig(cfg), 6) ? ' ' + L('That is {n} fewer, as there are {players} players.', { n: defaultVpTarget(normalizeConfig(cfg), 6) - def, players }) : '')));
}

function copyLink(link) {
  if (navigator.share) { navigator.share({ title: N('game'), url: link }).catch(() => {}); return; }
  const ok = () => toast('Link copied. Paste it in your chat.');
  if (navigator.clipboard) navigator.clipboard.writeText(link).then(ok, () => toast(link));
  else toast(link);
}

// The lobby and practice pages are redrawn whole. This remembers which control had the focus (and what was
// half typed in it) and returns a function that puts it back on the new copy of that control.
function keepFocus(box) {
  const a = document.activeElement;
  if (!a || !box.contains(a)) return () => {};
  const all = () => [...box.querySelectorAll('button,input,select,a[href]')];
  const sig = (n) => [n.tagName, n.id, n.type, n.getAttribute('aria-label') || (n.tagName === 'BUTTON' ? n.textContent : '')].join('|');
  const text = a.tagName === 'INPUT' && a.type !== 'checkbox';
  const at = all().indexOf(a), key = sig(a), value = a.value, caret = text ? a.selectionStart : null;
  return () => {
    const now = all();
    const n = now[at] && sig(now[at]) === key ? now[at] : now.find((x) => sig(x) === key);
    if (!n || n.disabled) return;
    n.focus({ preventScroll: true });
    if (!text) return;
    if (n.value !== value) { // typed but not sent yet: keep it, and still send it when they leave the field
      n.value = value;
      n.addEventListener('blur', () => { if (n.isConnected) n.dispatchEvent(new Event('change')); }, { once: true });
    }
    try { n.setSelectionRange(caret, caret); } catch { /* a number field has no caret */ }
  };
}

function renderLobby(p) {
  const box = $('#lobby');
  const back = keepFocus(box);

  const { room, you: me } = p;
  const host = me === room.hostSeat;
  const cfg = normalize(room.config);
  const mine = room.seats.find((s) => s.seat === me) || {};
  const taken = new Set(room.seats.filter((s) => s.seat !== me).map((s) => s.color));
  const n = room.seats.length;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const link = `${(local && publicBase) || location.origin}/r/${room.id}`;
  const pend = host ? sessionStorage.getItem('hx_pending_map') : null;
  if (pend) { sessionStorage.removeItem('hx_pending_map'); setTimeout(() => change((x) => { x.map = pend; }), 0); }
  const change = (mut) => {
    const c = normalize(cfgSent || last.room.config);
    mut(c);
    cfgSent = c;
    send({ type: 'lobby.config', config: c }).finally(() => { if (cfgSent === c) cfgSent = null; });
  };

  const seats = h('section', { class: 'panel col' },
    h('h2', {}, L('Players ({n}/8)', { n })),
    h('ul', { class: 'seat-list' }, room.seats.map((s) => {
      const lvl = s.level || 'normal';
      const isMe = s.seat === me;
      const rk = room.ranked && room.ranked.seats && room.ranked.seats[room.seats.indexOf(s)];
      return h('li', { class: 'seat' + (isMe ? ' me' : '') },
        h('span', { class: 'avatar', style: `background:${seatHex(s.color)}` }, s.isBot ? iconEl('robot', 16) : (s.name || '?').slice(0, 1).toUpperCase()),
        h('div', { class: 'sinfo' },
          h('span', { class: 'sname' }, s.name + (isMe ? ` (${L('You')})` : '')),
          s.isBot && !host ? h('small', {}, lvlName({ label: botLabel(lvl) })) : null,
          s.isBot && host ? botSelect(lvl, (level) => send({ type: 'lobby.botLevel', seat: s.seat, level }), s.name) : null),
        rk && rk.mu != null ? h(rk.id ? 'a' : 'span', { class: 'rk-badge' + (rk.provisional ? ' prov' : ''), title: rk.provisional ? L('Provisional') : L('Rating'), href: rk.id ? '/profile/' + rk.id : null, onclick: rk.id ? (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go('/profile/' + rk.id); } : null }, rk.mu, rk.provisional ? '?' : '') : null,
        s.seat === room.hostSeat ? h('span', { class: 'crown', title: L('Host') }, iconEl('crown', 18)) : null,
        !s.isBot ? h('span', { class: 'dot ' + (s.connected ? 'on' : 'off'), title: s.connected ? L('Connected') : L('Away') }) : null,
        host && !isMe ? h('button', { class: 'icon-x', title: L('Remove {name}', { name: s.name }), 'aria-label': L('Remove {name}', { name: s.name }), innerHTML: ic('close', 16), onclick: () => send({ type: 'lobby.kick', seat: s.seat }) }) : null);
    })),
    host && n < 8 ? h('button', { class: 'seat-add', onclick: () => send({ type: 'lobby.addBot' }) }, iconEl('robot', 20), L('Add a bot')) : null,
    h('div', { class: 'invite' },
      h('div', { class: 'inv-h' }, h('b', {}, L('Invite friends')), h('span', { class: 'hint' }, L('Room code {code}', { code: room.id }))),
      h('div', { class: 'inv-row' },
        h('span', { class: 'link', tabindex: 0 }, link),
        h('button', { class: 'btn', onclick: () => copyLink(link) }, navigator.share ? L('Share link') : L('Copy link'))),
      host ? passRow(room.locked) : room.locked ? h('p', { class: 'pass-row muted' }, iconEl('lock', 18), L('New players need the password.')) : null),
    host
      ? h('div', { class: 'cta' }, h('button', { class: 'btn primary big', disabled: n < 2 || n > 8, onclick: () => send({ type: 'lobby.start' }) }, L('Start game')),
        n < 2 ? h('small', { class: 'hint' }, L('Add a bot or invite a friend to start.')) : null)
      : h('p', { class: 'muted' }, L('Waiting for the host to start the game.')),
    isMeEditable(mine));

  // Optional password: only the host sets it, and the server keeps only a hash, so it can't be shown again.
  function passRow(locked) {
    if (locked) return h('div', { class: 'pass-row' }, iconEl('lock', 18), h('span', {}, L('Locked with a password')),
      h('button', { class: 'btn small', onclick: () => send({ type: 'lobby.password', password: '' }) }, L('Unlock')));
    const lock = () => { if (passDraft) { send({ type: 'lobby.password', password: passDraft }); passDraft = ''; } };
    return h('div', { class: 'pass-row' },
      h('input', { id: 'in-pass', maxLength: 64, autocomplete: 'off', placeholder: L('Password (optional)'), 'aria-label': L('Room password'), value: passDraft,
        oninput: (e) => { passDraft = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') lock(); } }),
      h('button', { class: 'btn small', onclick: lock }, L('Lock')));
  }

  function isMeEditable(me0) {
    const cname = (c) => L(c.id[0].toUpperCase() + c.id.slice(1));
    return h('div', { class: 'you' },
      h('label', { class: 'field' }, L('Your name'),
        h('input', { id: 'in-name', maxLength: 20, value: me0.name || '', autocomplete: 'nickname', onfocus: (e) => e.target.select(), onchange: (e) => { const v = e.target.value.trim(); if (v) send({ type: 'lobby.name', name: v }); } })),
      h('div', { class: 'field' }, h('span', { id: 'lb-color' }, L('Your color')),
        h('div', { class: 'picks', role: 'radiogroup', 'aria-labelledby': 'lb-color' }, PLAYER_COLORS.filter((c) => !taken.has(c.hex)).map((c) => h('button', {
          class: 'swatch pick' + (c.hex === me0.color ? ' sel' : ''), style: `background:${c.hex}`, title: cname(c), 'aria-label': cname(c), role: 'radio', 'aria-checked': String(c.hex === me0.color),
          onclick: () => send({ type: 'lobby.color', color: c.hex }) })))));
  }

  const settings = h('section', { class: 'panel col wide' },
    h('h2', {}, L('Game settings')),
    host ? null : h('p', { class: 'muted' }, L('The host picks these.')),
    h('h3', {}, L('Expansions')),
    ...tiles(cfg, host, change),
    mapRow(cfg, host, change),
    host || room.ranked ? h('label', { class: 'rk-switch' }, h('input', { type: 'checkbox', checked: !!room.ranked, disabled: !host, onchange: (e) => send({ type: 'lobby.ranked', on: e.target.checked }) }),
      h('span', {}, h('b', {}, L('Ranked')), h('small', { class: 'hint' }, L('Results change everyone\u2019s rating on the leaderboard.')))) : null,
    h('h3', {}, L('House rules')),
    h('div', { class: 'vrow' }, ...variantRows(cfg, host, change)),
    vpField(cfg, host, change, n),
    timerField(cfg, host, change));

  const chatDraftInput = h('input', {
    id: 'in-chat', maxLength: 300, 'aria-label': L('Chat message'), placeholder: L('Message'), autocomplete: 'off', value: chatDraft,
    oninput: (e) => { chatDraft = e.target.value; },
  });
  const log = h('div', { class: 'chat-log' + (room.chat.length ? '' : ' empty') },
    room.chat.length ? room.chat.map((m) => h('div', { class: 'chat-msg' }, h('b', {}, m.name + ': '), m.text)) : h('p', { class: 'hint' }, L('No messages yet.')));
  const chat = h('section', { class: 'panel col chat' },
    h('div', { class: 'chat-head' }, h('h2', {}, L('Chat')), h('button', { class: 'btn small', type: 'button', onclick: openChatRules }, L('Chat rules'))), log,
    h('form', {
      class: 'chat-form',
      onsubmit: (e) => {
        e.preventDefault();
        const t = chatDraft.trim();
        if (!t) return;
        beforeChat(() => {
          chatDraft = '';
          const box = document.getElementById('in-chat'); if (box) box.value = ''; // the lobby may have been drawn again meanwhile
          send({ type: 'chat', text: t });
        });
      },
    }, chatDraftInput, h('button', { class: 'btn small', type: 'submit' }, L('Send'))));

  box.replaceChildren(h('div', { class: 'lobby-grid' }, seats, settings, chat));
  log.scrollTop = log.scrollHeight;
  back();
}

// ---- Boot ----------------------------------------------------------------
await langReady; // before anything is drawn
initAccount($('#acct'), toast);
langMenu($('#lang'), () => {
  drawAccount();
  // A lobby is redrawn where it is; other pages start over.
  if (conn && last && !last.room.started) { setTitle(L('Room {code}', { code: conn.id })); renderLobby(last); } else route();
}, loadFailed);
[...$('.brand').childNodes].filter((n) => n.nodeType === 3).forEach((n) => n.remove());
$('.brand').append(N('game'));
// Home without a page reload (a new tab or window still works as a normal link).
$('.brand').addEventListener('click', (e) => {
  if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  // On the home page, lay a fresh island so the click always does something.
  // At most one new island a second: a click sooner than that replays the same one.
  const hero = location.pathname === '/' && $('#home .home-board');
  if (!hero) go('/');
  else if (Date.now() - hero.heroAt < 1000) { if (hero.heroReplay) hero.heroReplay(); }
  else drawHeroBoard(hero);
});
$('#hdr-vp').innerHTML = resourceIcon('vp', 30);
addEventListener('popstate', route);
route();
