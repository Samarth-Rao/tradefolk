// In-game UI. mountGame(rootEl,{send,toast}) -> {update(payload)}
// Every player-visible term comes from /shared/names.js (N / t). Module UI is generic (see docs/MODULES.md).
import { createBoard } from './board.js';
import { gicon } from './gicons.js';
import { resourceIcon } from './art.js';
import { card, miniCard } from './cards.js';
import { legalSettlements, legalRoads, legalShips, legalCities, movableShips, legalRobberHexes, shipTargets, canAfford } from '/shared/rules.js';
import { RES, DEV_TEXT, VARIANTS, OPEN_OFFER_CAP } from '/shared/constants.js';
import { N as EN, t } from '/shared/names.js';
import { L } from './i18n.js';
import { N, say, rule, low, logParts, goodsOf, part, term } from './say.js';
import { uiIcon, iconFor } from './icons.js';
import { renderPanel } from './panels.js';
import { openRules, openIntro, togglePoints, openMenu, openText } from './modals.js';
import { openChatRules, beforeChat } from './chat-rules.js';
import { overHtml, confetti, partLines } from './winscreen.js';
import { dieFace, eventFace, TRACK_COLOR } from './glyph.js';
import { tradeWindow } from '/shared/trade-clock.js';
import { pickOptions, nextPick } from '/shared/picks.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = o => Object.values(o || {}).reduce((a, b) => a + b, 0);
const ROLL = /\brolls (\d+)/;
const diceFaces = (a, b) => dieFace(a, 'red') + dieFace(b, 'yel');
// Set innerHTML only when it changed: most updates touch one or two sections.
const put = (node, html) => { if (node.__h === html) return false; node.__h = html; node.innerHTML = html; return true; };
// Same for a list of sibling elements (player cards, tiles): only the changed ones are replaced.
// full: the markup to use when the list changes length (the elements plus any text between them).
function putList(node, list, full) {
  const kids = node.children, old = node.__l;
  if (!old || old.length !== list.length || kids.length !== list.length) { node.__l = list; node.__h = null; node.innerHTML = full ?? list.join(''); return true; }
  let changed = false;
  for (let i = 0; i < list.length; i++) if (old[i] !== list[i]) { kids[i].outerHTML = list[i]; changed = true; }
  node.__l = list; return changed;
}
// Smallest number of old entries to drop so the rest lines up with the start of the new list (log is capped).
function overlap(old, now) {
  for (let k = 0; k < old.length; k++) {
    if (old.length - k > now.length) continue;
    let ok = true;
    for (let j = 0; j < old.length - k && ok; j++) ok = old[k + j] === now[j];
    if (ok) return k;
  }
  return old.length;
}
// art.js icon names predate the renames
const ICON_ALIAS = { devCard: 'card' };
function icon(name, size = 18) {
  const svg = resourceIcon(ICON_ALIAS[name] || name, size);
  if (!/<svg[^>]*><\/svg>/.test(svg)) return svg;
  return `<i class="gl" style="font-size:${Math.max(9, size - 8)}px">${esc(N(name)[0] || '?')}</i>`;
}
const chip = (r, n, cls = '') => `<span class="chip ${cls}" title="${esc(N(r))}">${icon(r, 18)}<b>${n}</b></span>`;
const costHtml = c => Object.entries(c || {}).filter(([, n]) => n).map(([r, n]) => chip(r, n)).join('');
const costText = c => Object.entries(c || {}).filter(([, n]) => n).map(([r, n]) => L('{n} {what}', { n, what: N(r, n) })).join(' + ');
const oid = o => (o !== null && typeof o === 'object' ? o.value : o);
const olabel = o => (o !== null && typeof o === 'object' ? o.label : String(o));
const BUILD_KINDS = ['road', 'ship', 'settlement', 'city'];
// Module stats on player cards: improvement tracks become 5-step bars, progress cards a card back, the rest chips.
const IMP = { tradeTrack: '#e0a91c', politics: '#3b6fd1', science: '#3c9a4a' };

const NUDGE_MS = 20e3, NUDGE_SETUP_MS = 45e3, NUDGE_SHOWN_MS = 3e3, ROB_SHOWN_MS = 10e3, GAIN_SHOWN_MS = 3500, PLAYED_SHOWN_MS = 4500, PLAYS = / plays (.+)\.$/;
const AWARDS = ['longestRoad', 'largestArmy', 'harbormaster'], awardIcon = (k, size) => k === 'largestArmy' ? gicon('swords', { size }) : uiIcon(k === 'harbormaster' ? 'anchor' : k, size);
/** The award a line of the log is about: [which, 'takes' or 'loses'], or null. */
const awardOf = (text) => { for (const k of AWARDS) for (const w of ['takes', 'loses']) if (text.endsWith(` ${w} ${EN(k)}.`)) return [k, w]; return null; };
export function mountGame(rootEl, { send: post, toast }) {
  const send = a => { if (a.type !== 'chat') nudged = nudgeKey; hideNudge(); return post(a); };
  rootEl.classList.add('hx-game');
  const grip = k => `<div class="g-hdl g-hdl-${k}" data-h="${k}" role="separator" aria-orientation="horizontal" tabindex="0" title="${L('Drag to resize, double-click to reset')}" aria-label="${L('Drag to resize, double-click to reset')}"></div>`;
  rootEl.innerHTML = `<main class="g-center"><div class="g-boardwrap"><div class="g-board"></div><div class="g-tools"><button class="rb" data-a="gear" title="${L('Menu')}" aria-label="${L('Menu')}">${uiIcon('gear', 22)}</button><button class="rb" data-a="book" title="${L('Rules')}" aria-label="${L('Rules')}">${uiIcon('book', 22)}</button><button class="rb" data-a="info" title="${L('Points')}" aria-label="${L('Points')}">${uiIcon('info', 22)}</button></div><div class="g-prompt"></div><div class="g-robbed" role="status"></div><div class="g-away" role="alert" hidden></div><div class="g-float"></div><span class="sr g-say" role="status" aria-live="polite"></span><button class="rb g-undo" data-a="undo" hidden><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 4 10l5 5M4 10h9a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${L('Undo')}</span></button><div class="g-dice"></div><div class="g-stat"></div></div></main>
  <aside class="g-right"><div class="g-exp" role="region" aria-label="${L('Expansions')}" hidden></div>${grip('exp')}<div class="g-tabbody panel" role="region" aria-label="${L('Log')}"></div>${grip('chat')}<section class="g-chat"><button class="g-chath" data-a="chatfold" aria-label="${L('Chat')}">${uiIcon('chat', 16)}<span>${L('Chat')}</span><em class="cbadge" hidden></em></button><div class="g-chatbody"><div class="g-msgs"></div><form class="g-chatform"><input maxlength="300" placeholder="${L('Message')}" aria-label="${L('Chat message')}"><button aria-label="${L('Send')}">${uiIcon('chat', 14)}</button></form></div></section><div class="g-bank"></div><div class="g-rolls" hidden></div><div class="g-players"></div>${grip('pl')}${grip('bk')}${grip('rl')}</aside>
  <footer class="g-bar"></footer><div class="g-over"></div>
  <button class="g-drawer dr" data-a="drawer" data-d="right" aria-label="${L('Players and log')}" aria-expanded="false">${uiIcon('cards', 18)}<span>${L('Players and log')}</span>${uiIcon('close', 18)}</button>`;
  const $ = s => rootEl.querySelector(s);
  const el = { right: $('.g-right'), players: $('.g-players'), bank: $('.g-bank'), rolls: $('.g-rolls'), robbed: $('.g-robbed'), away: $('.g-away'), msgs: $('.g-msgs'), chatbox: $('.g-chat'), cbadge: $('.cbadge'), dice: $('.g-dice'), stat: $('.g-stat'), undo: $('.g-undo'), board: $('.g-board'), float: $('.g-float'), over: $('.g-over'), say: $('.g-say'), prompt: $('.g-prompt'), exp: $('.g-exp'), body: $('.g-tabbody'), bar: $('.g-bar'), drawer: $('.g-drawer'), form: $('.g-chatform') };
  // The app reuses rootEl for the next game (rematch): listeners of this instance stop once its nodes are gone.
  const alive = () => rootEl.contains(el.bar);
  let P = null, V = null, me = null, mode = null, chatOpen = false, chatSeen = null, tradeOpen = false, turnSeen = null, sideSig = null;
  const syncBody = () => { document.body.classList.toggle('in-game', !rootEl.hidden); sideSig = null; if (V && !rootEl.hidden) fitSide(); };
  const seen = new MutationObserver(() => { if (alive()) return syncBody(); seen.disconnect(); document.body.classList.toggle('in-game', !rootEl.hidden); }); // left the game: the header and scrolling come back
  seen.observe(rootEl, { attributes: true, attributeFilter: ['hidden'] }); syncBody();

  // In a narrow window the side panel is a drawer over the board. It closes by itself when the game needs you on the
  // board (your roll, a prompt, a tray, a new offer), unless you are typing in it.
  let needed = false;
  const drawerOpen = () => rootEl.classList.contains('open-right') && getComputedStyle(el.drawer).display !== 'none';
  const setDrawer = on => { rootEl.classList.toggle('open-right', on); el.drawer.setAttribute('aria-expanded', on); };
  setDrawer(false);
  function clearBoard() {
    const need = me != null && (el.prompt.classList.contains('on') || !!trayH || tradeOpen || (V.phase === 'roll' && myTurn()) || openOffers().some(x => x.from !== me && !x.responses?.[me]));
    if (need && !needed && drawerOpen() && !el.form.contains(document.activeElement)) setDrawer(false);
    needed = need;
  }

  let rsel = null, esel = null; // the robber's hex to confirm; an edge that takes a road or a ship, until that is picked
  let popK = null, pick = { key: '', sel: {} }, pickFrom = null, pickTotal = null, pickTypes = null, trayH = '', pk = null, descs = [];
  let pt = { give: {}, get: {} };
  let counterFor = null; // id of the offer being countered in the trade panel
  const heard = new Set(); // incoming offers already announced, so each arrival cue plays once
  const openOffers = () => V.trades || (V.trade ? [V.trade] : []);
  const tclock = {}; // this screen's copy of the trade clock, for the countdown bars
  const board = createBoard(el.board, { onClick: c => onBoard(c) });

  const myTurn = () => V && me != null && V.current === me;
  const builder = () => V.phase === 'window' && V.pending ? V.pending.order[V.pending.idx] : null;
  const canBuildNow = () => V && me != null && ((V.phase === 'main' && myTurn()) || (V.phase === 'window' && builder() === me));
  const canPlayCard = () => myTurn() && me != null && (V.phase === 'main' || V.phase === 'roll'); // a card may be played before the roll
  const nm = p => V.players[p] ? V.players[p].name : '?';
  const pcol = p => { const c = V.players[p]?.color; return /^#[0-9a-f]{6}$/i.test(c) ? c : '#999999'; };
  const paleCol = c => { const m = /^#?([0-9a-f]{6})$/i.exec(c || ''); if (!m) return false; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 190; };
  const hand = () => V.hand || {};
  const resTypes = () => V.res || RES;
  const costOf = k => (V.costs && V.costs[k]) || {};

  // ---------- generic pick state machine ----------
  const regDesc = d => { descs.push(d); return descs.length - 1; };
  function startDesc(d) {
    if (!d || d.enabled === false) return;
    if (!d.picks || !d.picks.length) { pk = null; return send(d.action); }
    pk = { d, i: 0, vals: {}, at: moment() }; pick = { key: '', sel: {} }; render();
  }
  const curPick = () => { const p = pk ? pk.d.picks[pk.i] : null; return p && (p.by || p.not) ? { ...p, options: pickOptions(p, pk.vals) } : p; };
  const moment = () => `${V.phase} ${V.turn} ${V.current}`; // a pick left open goes when the game moves on
  function advance(val) {
    const p = curPick(); pk.vals[p.key] = val; pk.i = nextPick(pk.d.picks, pk.i + 1, pk.vals);
    if (pk.i >= pk.d.picks.length) { const a = { ...pk.d.action, ...pk.vals }; pk = null; pick = { key: '', sel: {} }; send(a); }
    render();
  }
  const dropCounter = () => { if (counterFor != null) send({ type: 'holdTrade', id: counterFor, off: true }); }; // closed without sending it
  const cancelAll = () => { pk = null; mode = null; esel = null; pick = { key: '', sel: {} }; };

  // ---------- board context ----------
  function legalFor(kind) {
    const f = { road: legalRoads, ship: legalShips, settlement: legalSettlements, city: legalCities }[kind];
    return f ? f(V, me) : [];
  }
  const kindType = k => (k === 'road' || k === 'ship') ? 'edges' : 'vertices';
  // Setup and Road Building take a road or a ship: on an edge that takes either, the player picks which.
  const eitherEdge = (r, s, act) => ({ hl: { vertices: [], hexes: [], edges: esel != null ? [esel] : [...r, ...s] }, on: c => {
    if (c.type !== 'edge' || esel != null) return;
    if (r.includes(c.id) && s.includes(c.id)) { esel = c.id; render(); } else act(s.includes(c.id) ? 'ship' : 'road', c.id);
  } });
  const placeFirst = (kind, edge) => send({ type: kind === 'ship' ? 'placeShip' : 'placeRoad', edge });
  const buildFree = (kind, at) => send({ type: 'build', kind, at });
  function ctx() {
    const hl = { vertices: [], edges: [], hexes: [] };
    if (!V || me == null || V.phase === 'over') return { hl };
    const ph = V.phase, sea = V.config.modules.seafarers;
    const cp = curPick();
    if (cp && ['vertex', 'edge', 'hex'].includes(cp.kind)) {
      const ids = (cp.options || []).map(oid);
      hl[cp.kind === 'vertex' ? 'vertices' : cp.kind === 'edge' ? 'edges' : 'hexes'] = ids;
      return { hl, on: c => { if (c.type === cp.kind && ids.includes(c.id)) advance(c.id); } };
    }
    if (ph === 'setup' && myTurn()) {
      if (V.pending.step === 'settlement') { hl.vertices = legalSettlements(V, me); return { hl, on: c => c.type === 'vertex' && send({ type: 'placeSettlement', vertex: c.id }) }; }
      return eitherEdge(legalRoads(V, me), sea ? legalShips(V, me) : [], placeFirst);
    }
    if (ph === 'robber' && myTurn()) { const lg = legalRobberHexes(V, me); if (rsel != null && !lg.includes(rsel)) rsel = null; hl.hexes = lg; hl.picked = rsel; return { hl, on: c => { if (c.type === 'hex' && rsel !== c.id && lg.includes(c.id)) { rsel = c.id; render(); } } }; }
    if (ph === 'roadBuilding' && myTurn()) return eitherEdge(legalRoads(V, me), sea ? legalShips(V, me) : [], buildFree);
    if (mode && canBuildNow()) {
      if (mode.kind === 'move') {
        if (mode.from == null) { hl.edges = movableShips(V, me); return { hl, on: c => { if (c.type === 'edge' && hl.edges.includes(c.id)) { mode = { kind: 'move', from: c.id }; render(); } } }; }
        hl.edges = shipTargets(V, me, mode.from);
        return { hl, on: c => { if (c.type !== 'edge') return; if (hl.edges.includes(c.id)) { send({ type: 'moveShip', from: mode.from, to: c.id }); mode = null; render(); } else if (movableShips(V, me).includes(c.id)) { mode = { kind: 'move', from: c.id }; render(); } } };
      }
      if (BUILD_KINDS.includes(mode.kind)) {
        const ids = legalFor(mode.kind); hl[kindType(mode.kind)] = ids;
        return { hl, on: c => { if (c.type === (kindType(mode.kind) === 'edges' ? 'edge' : 'vertex') && ids.includes(c.id)) { send({ type: 'build', kind: mode.kind, at: c.id }); mode = null; render(); } } };
      }
    }
    // The movement phase of Exploration: a click on one of my ships is its "Sail" button.
    const sail = V.ui?.prompt && myTurn() && !pk ? (V.ui.prompt.actions || []).filter(d => d.row && d.picks) : [];
    if (sail.length) { hl.edges = [...new Set(sail.map(d => d.row.at))]; return { hl, on: c => { const d = c.type === 'edge' && sail.find(x => x.row.at === c.id); if (d) startDesc(d); } }; }
    return { hl };
  }
  function onBoard(c) { const x = ctx(); x.on && x.on(c); }

  // ---------- log ----------
  // Names, resource amounts and pieces in log lines become colored names, card chips and piece icons.
  let logFmt = null;
  function logFormatter() {
    const sig = V.players.map(p => p.name).join('\u0001') + '\u0002' + resTypes().join();
    if (logFmt && logFmt.sig === sig) return logFmt;
    const rl = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const resName = {}; resTypes().forEach(r => { resName[EN(r).toLowerCase()] = r; resName[EN(r, 2).toLowerCase()] = r; });
    const rn = Object.keys(resName).sort((a, b) => b.length - a.length).map(rl).join('|');
    const pieces = {}; ['road', 'ship', 'settlement', 'city'].forEach(k => { pieces[EN(k).toLowerCase()] = k; pieces[EN(k, 2).toLowerCase()] = k; });
    const pw = Object.keys(pieces).sort((a, b) => b.length - a.length).map(rl).join('|');
    const names = V.players.map((pl, i) => ({ i, n: pl.name })).filter(x => x.n).sort((a, b) => b.n.length - a.n.length);
    const tok = new RegExp(`(?<![\\w])(${names.map(x => rl(x.n)).join('|') || '(?!)'})(?![\\w])|(\\d+ (?:${rn})\\b)|\\b(${pw})\\b`, 'gi');
    return (logFmt = { sig, resName, pieces, names, tok });
  }
  // dk: '' (no roll), '#' (older roll: plain number) or 'a,b' (the current roll: dice faces).
  function logLine(l, dk, fresh, starts) {
    const { resName, pieces, names, tok } = logFormatter();
    const chip = (r, n) => { const k = Math.min(n, 5); return `<span class="lchips">${miniCard(r, undefined, { w: 18, h: 25 }).repeat(k)}${n > 5 ? `<b>×${n}</b>` : ''}</span>`; };
    const hasP = l.p != null && l.p >= 0 && V.players[l.p];
    const col = hasP ? pcol(l.p) : '';
    let text = l.text, pre = '';
    if (hasP && V.players[l.p].name && text.startsWith(V.players[l.p].name)) {
      const pl = V.players[l.p];
      pre = `${(pl.isBot || (P.room.seats || [])[l.p]?.isBot) ? `<span class="lbot">${uiIcon('robot', 14)}</span>` : ''}<b class="pn" style="--pc:${esc(col)}">${esc(pl.name)}</b>`;
      text = text.slice(pl.name.length);
    }
    let body = '', last = 0, m;
    const own = logParts(l.text); // another language: the sentence is put together from its parts
    if (own) {
      const name = (n) => { const i = V.players.findIndex((p) => p.name === n); return i < 0 ? esc(n) : `<b class="pn" style="--pc:${esc(pcol(i))}">${esc(n)}</b>`; };
      const show = { who: pre || name(own.vals.who ?? ''), other: name(own.vals.other ?? '') };
      for (const k of ['cards', 'cards2']) if (own.vals[k]) show[k] = goodsOf(own.vals[k]).map(([r, n]) => chip(r, n)).join(' ') || '0';
      for (const k in own.vals) if (!(k in show)) show[k] = esc(part(k, own.vals[k]));
      if (own.vals.names) show.names = own.vals.names.split(', ').map(name).join(', ');
      body = L(own.key, { game: EN('game'), ...show }).replace(/>([.,;:!?\u3002\uff0c\uff01])/g, '>\u2060$1'); // no line break before the period
      pre = ''; text = '';
    }
    const pl = hasP && PLAYS.exec(l.text); // a played card shows as a card: its name may hold a piece's ("Road Building"), which is not one
    if (pl) {
      const k = Object.keys(DEV_TEXT).find(x => EN(x) === pl[1]), name = `<span class="lcard">${k ? miniCard(k, undefined, { w: 18, h: 25 }) : ''}<b>${esc(k ? N(k) : own?.vals.card ? part('card', own.vals.card) : pl[1])}</b></span>`;
      if (own) body = L(own.key, { game: EN('game'), who: `<b class="pn" style="--pc:${esc(col)}">${esc(V.players[l.p].name)}</b>`, card: name });
      else { body = ` plays ${name.replace(/<\/b><\/span>$/, '.</b></span>')}`; text = ''; }
    }
    tok.lastIndex = 0;
    while ((m = tok.exec(text))) {
      body += esc(text.slice(last, m.index)); last = tok.lastIndex;
      if (m[1]) { const x = names.find(q => q.n === m[1]); body += x ? `<b class="pn" style="--pc:${esc(pcol(x.i))}">${esc(m[1])}</b>` : esc(m[1]); }
      else if (m[2]) {
        const [n, ...w] = m[2].split(' ');
        const punct = /^[.,;:!?]/.exec(text.slice(last)); // keep the comma or period on the chip's line
        if (punct) last += 1;
        body += punct ? `<span class="nw">${chip(resName[w.join(' ').toLowerCase()], +n)}${punct[0]}</span>` : chip(resName[w.join(' ').toLowerCase()], +n);
      }
      else body += `${esc(m[3])}<span class="lpiece" style="color:${esc(col || 'inherit')}">${uiIcon(pieces[m[3].toLowerCase()], 18)}</span>`;
    }
    body += esc(text.slice(last));
    const aw = hasP && !l.plain && awardOf(l.text); // +2 or -2 points: not a line like the others
    let dice = '';
    if (dk) dice = dk !== '#' ? `<span class="dice lsm">${diceFaces(...dk.split(',').map(Number))}</span>` : `<span class="ldie">${ROLL.exec(l.text)[1]}</span>`;
    return `<div class="ll${aw ? ` laward ${aw[1]}` : ''}${starts ? ' lturn' : ''}${fresh ? ' fresh' : ''}"${hasP ? ` style="border-left-color:${esc(col)}"` : ''}>${aw ? `<span class="law">${awardIcon(aw[0], 20)}</span>` : ''}${pre}${body}${aw ? ` <b class="lvp">${aw[1] === 'takes' ? '+2' : '\u22122'}</b>` : ''}${dice}</div>`;
  }
  // The log only grows (and drops its oldest lines past 80): append new lines, restyle the previous roll.
  // It follows new lines while scrolled to the bottom; scroll events keep that flag, so no layout is read here.
  let logKeys = [], logDk = [], logSig = null, seenKeys = null, scrollLog = false, logPinned = true;
  const atBottom = () => el.body.scrollTop + el.body.clientHeight >= el.body.scrollHeight - 30;
  el.body.addEventListener('scroll', () => { if (!scrollLog) logPinned = atBottom(); }, { passive: true });
  const pinLog = () => { if (scrollLog) return; scrollLog = true; requestAnimationFrame(() => { scrollLog = false; logPinned = true; el.body.scrollTop = el.body.scrollHeight; }); };
  const PAIRED = /takes the paired Action phase/;
  const logKey = l => l.turn + '|' + l.p + '|' + l.text;
  function renderLog(force) {
    const log = V.log, keys = log.map(logKey), body = el.body;
    let lastRoll = -1;
    for (let i = log.length - 1; i >= 0 && lastRoll < 0; i--) if (ROLL.test(log[i].text)) lastRoll = i;
    const dk = log.map((l, i) => { const m = ROLL.exec(l.text); return !m ? '' : i === lastRoll && V.dice && +m[1] === V.dice[0] + V.dice[1] ? V.dice.join() : '#'; });
    // The line between turns: above the first thing done in a turn, which may be a card played before the roll.
    const starts = log.map((l, i) => i > 0 && (l.turn !== log[i - 1].turn || PAIRED.test(l.text)));
    const sig = logFormatter().sig + V.players.map((p, i) => p.color + (p.isBot || (P.room.seats || [])[i]?.isBot ? 1 : 0)).join();
    const n = logKeys.length, k = sig === logSig ? overlap(logKeys, keys) : n, kept = n - k;
    const changed = k > 0 || keys.length > kept || dk.some((d, j) => j < kept && d !== logDk[k + j]);
    if (!changed && !force) return;
    if (k === n) body.innerHTML = log.map((l, i) => logLine(l, dk[i], n === 0 && i === log.length - 1, starts[i])).join('');
    else {
      for (let i = 0; i < k; i++) body.firstElementChild.remove();
      for (let j = 0; j < kept; j++) if (dk[j] !== logDk[k + j]) body.children[j].outerHTML = logLine(log[j], dk[j], false, starts[j]);
      if (log.length > kept) body.insertAdjacentHTML('beforeend', log.slice(kept).map((l, j) => logLine(l, dk[kept + j], true, starts[kept + j])).join(''));
    }
    logKeys = keys; logDk = dk; logSig = sig;
    if (logPinned || force) pinLog();
  }
  // Your own refusals in the log ("can't ...") also pop up as a toast.
  function toastNew() {
    const keys = V.log.map(logKey);
    if (seenKeys) V.log.slice(seenKeys.length - overlap(seenKeys, keys)).forEach(l => { if (l.p === me && /can't|cannot|illegal|not enough|must leave/i.test(l.text)) toast(l.text); });
    seenKeys = keys;
  }

  // More cards than a player may keep on a 7 (city walls raise it).
  const overLimit = p => p.handCount > (p.handLimit ?? 7);
  const riskText = p => L('{n} cards: a 7 takes {what}', { n: p.handCount, what: Math.floor(p.handCount / 2) });
  function renderRisk() {
    const p = me != null && V.phase !== 'discard' && V.phase !== 'over' ? V.players[me] : null, on = !!p && overLimit(p);
    el.hand?.classList.toggle('risk', on);
    if (el.risk) { el.risk.hidden = !on; put(el.risk, on ? esc(riskText(p)) : ''); }
  }

  // ---------- players ----------
  /** Player i's points, source by source: the label of the trophy on the card, also shown on a click (phones). */
  function pointsText(i) {
    const p = V.players[i], all = i === me ? V.vpTotal : p.vpTotal ?? p.vp, secret = i === me && V.phase !== 'over' ? Math.max(0, all - p.vp) : 0;
    return [`${p.name}: ${all} ${N('vp')}`, ...partLines(p.vpParts || []), ...(secret ? [L('The others see {n}. Your hidden cards add {what}.', { n: all - secret, what: secret })] : [])];
  }
  function renderPlayers() {
    const seats = P.room.seats || [], host = P.room.hostSeat === me && me != null, aw = V.awards || {};
    const pcard = i => {
      const p = V.players[i], s = seats[i] || {}, bot = p.isBot || s.isBot, vp = i === me ? V.vpTotal : p.vp;
      const secret = i === me && V.phase !== 'over' ? Math.max(0, vp - p.vp) : 0; // my victory point cards: the others don't see these points
      const hasA = k => aw[k] === i;
      const st = (ic, val, tip, cls = '') => `<span class="st ${cls}" title="${esc(tip)}">${ic}<b>${esc(val)}</b></span>`;
      const tg = p.tags || [], imp = tg.filter(g => IMP[g.icon]), prog = tg.find(g => g.icon === 'progress');
      const impHtml = imp.length ? `<span class="imp" title="${esc(imp.map(g => `${term(g.hint)}: ${g.value}`).join(', '))}" aria-label="${esc(imp.map(g => `${term(g.hint)} ${g.value}`).join(', '))}">${imp.map(g => `<i style="--c:${IMP[g.icon]}">${[1, 2, 3, 4, 5].map(k => `<u class="${k <= g.value ? 'on' : ''}"></u>`).join('')}</i>`).join('')}</span>` : '';
      const chipTag = g => {
        if (g.icon === 'knight' && /\//.test(String(g.value))) { const [a, b] = String(g.value).split('/'); return st(iconFor('knight', 16), a, `${say(g.hint || '')} (${a}/${b})`); }
        return st(iconFor(g.icon, 16), g.value, say(g.hint || ''));
      };
      const tags = tg.filter(g => !IMP[g.icon] && g !== prog).map(chipTag).join('');
      const progHtml = (w, h) => prog ? `<span class="pcd prog" title="${esc(say(prog.hint || ''))}">${card(null, { w, h, back: 'action', count: prog.value })}</span>` : '';
      const aria = `${p.name}: ${L('Cards in hand')} ${p.handCount}${V.devEnabled ? `, ${low(N('devCard', 2))} ${p.devCount}, ${low(N('largestArmy'))} ${p.soldiers}` : ''}, ${low(N('longestRoad'))} ${p.roadLen || 0}, ${vp} ${N('vp')}`;
      const two = V.players.length > 4, cw = two ? 30 : 34, ch = two ? 42 : 46;
      const chips_base = `<span class="pc-chips">${V.devEnabled ? st(gicon('swords', { size: 20 }), p.soldiers, N('soldier', 2), hasA('largestArmy') ? 'gold' : '') : ''}${st(uiIcon('longestRoad', 20), p.roadLen || 0, N('longestRoad'), hasA('longestRoad') ? 'gold' : '')}${V.config.variants?.harbormaster && hasA('harbormaster') ? `<span class="aw on" title="${esc(N('harbormaster'))}">${uiIcon('anchor', 15)}</span>` : ''}</span>`;
      return `<div class="pc ${V.current === i ? 'turn' : ''} ${i === me ? 'me' : ''} ${paleCol(pcol(i)) ? 'pale' : ''}" style="--pc:${esc(pcol(i))}" data-seat="${i}" role="group" aria-label="${esc(aria)}">
        <div class="pc-av"><span class="av ${s.connected === false && !s.isBot ? 'off' : ''}">${bot ? uiIcon('robot', 22) : esc((p.name || '?')[0].toUpperCase())}</span><span class="vpb" data-a="vp" data-d="${i}" title="${esc(pointsText(i).join('\n'))}" aria-label="${esc(N('victoryPoint', 2))}: ${vp}">${uiIcon('trophy', 18)}<b>${vp - secret}</b>${secret ? `<i>+${secret}</i>` : ''}</span></div>
        <div class="pc-main"><div class="pc-top"><b class="pn" style="--pc:${esc(pcol(i))}">${esc(p.name)}</b>${V.current === i ? `<span class="tt">${L('turn')}</span>` : ''}${s.botFor ? `<span class="tt bot" title="${esc(L('{who} is away. A bot plays until they are back.', { who: p.name }))}">${L('Bot playing')}</span>` : ''}</div>
        <div class="pc-st"><span class="pcd${overLimit(p) ? ' risk' : ''}" title="${esc(overLimit(p) ? riskText(p) : L('Cards in hand'))}">${card(null, { w: cw, h: ch, back: true, count: p.handCount })}</span>${V.devEnabled ? `<span class="pcd" title="${esc(N('devCard', 2))}">${card(null, { w: cw, h: ch, back: 'action', count: p.devCount })}</span>` : ''}${chips_base}</div>${prog || imp.length || tags ? `<div class="pc-st pc-st2">${progHtml(cw, ch)}${impHtml}${tags}</div>` : ''}</div></div>`;
    };
    const cards = V.players.map((_, i) => pcard(((V.first || 0) + i) % V.players.length)); // in the order of play, whoever began on top
    const changed = putList(el.players, cards);
    // Bank: up to 3 stacked cards per pile, one fewer each time a third of the starting supply is gone,
    // so you get a rough read like at a real table. Exact numbers only if the host turns them on for the whole table (gear menu).
    const bk = V.bank || {}, showCounts = !!P.room.bankCounts;
    const fallbackMax = V.players.length <= 4 ? 19 : V.players.length <= 6 ? 24 : 29;
    const pile = (n, max, face, tip, res = '') => {
      const k = n <= 0 ? 0 : Math.max(1, Math.min(3, Math.ceil((3 * n) / Math.max(max || 0, n, 1))));
      const cards = Array.from({ length: Math.max(k, 1) }, (_, x) => `<span class="bp" style="left:${x * 4}px;top:${(2 - x) * 3}px">${face(showCounts && x === k - 1 ? n : undefined)}</span>`).join('');
      return `<span class="mc pile${k ? '' : ' empty'}"${res ? ` data-res="${res}"` : ''} style="--k:${Math.max(k, 1)}" title="${esc(tip)}${n ? '' : ': ' + L('none left')}">${cards}</span>`;
    };
    // Row 1: base resources + action deck. Row 2: the expansion's own goods (commodities, fish, ...).
    const BASE_RES = ['wood', 'brick', 'wool', 'grain', 'stone'];
    const resPile = r => pile(bk[r] ?? 0, V.bankMax?.[r] ?? fallbackMax, c => miniCard(r, c, { w: 34, h: 48 }), N(r), r);
    const row1 = resTypes().filter(r => BASE_RES.includes(r)).map(resPile).join('') +
      (V.devEnabled ? pile(V.deckCount, V.deckMax ?? V.deckCount, c => card(null, { w: 34, h: 48, back: 'action', count: c }), N('devCard', 2)).replace('<span ', `<span data-a="devbook" role="button" tabindex="0" aria-label="${esc(N('devCard', 2))}: ${L('Rules')}" `) : ''); // a click opens the book at these cards
    // Goods sit under the resource they come from (paper under wood, ...); others fill from the left.
    const base = resTypes().filter(r => BASE_RES.includes(r)), cols = base.length + (V.devEnabled ? 1 : 0);
    const SRC = { paper: 'wood', cloth: 'wool', coin: 'stone' };
    let free = 1;
    const row2 = resTypes().filter(r => !BASE_RES.includes(r)).map(r => {
      const c = SRC[r] && base.includes(SRC[r]) ? base.indexOf(SRC[r]) + 1 : free++;
      return resPile(r).replace('style="', `style="grid-column:${c};`);
    }).join('');
    return put(el.bank, `<span class="bk-i" title="${esc(N('bank'))}">${uiIcon('bank', 22)}</span><div class="bk-rows" style="--cols:${Math.max(cols, 1)}"><div class="bk-row">${row1}</div>${row2 ? `<div class="bk-row">${row2}</div>` : ''}</div>`) || changed;
  }

  // Fall back to compact sizes when the roomy cards would squeeze the log under its minimum, then to two columns of players.
  // Measured again only when the column's content or the window changes.
  // The side column's sections: the bar under each one (above the chat) is dragged, or moved with the arrow keys, within that
  // section's limits; the log takes what is left. Kept in this browser.
  //   pl: the player cards: 0 one line each, 1 two columns, 2 full cards. bk: the size of the bank's piles. rl: the rolls, more than one line.
  //   exp, chat: shares of the column. The expansions are never taller than what is in them, and the barbarians' track stays in view.
  const PANES = { exp: () => el.exp, chat: () => el.msgs }, PANE_MIN = { exp: 100, chat: 56 }, LOG_MIN = 64, BANK_MIN = 0.6, ROLLS_MIN = 34;
  let panes = {}; try { panes = JSON.parse(localStorage.getItem('hx_panes')) || {}; } catch { /* as they come */ }
  const wide = () => getComputedStyle(el.right.querySelector('.g-hdl-chat')).display !== 'none'; // no bars, no sizes (the drawer on phones)
  const layPlayers = lv => { el.players.classList.toggle('two', lv < 2); el.players.classList.toggle('slim', lv === 0); };
  const high = x => x.getBoundingClientRect().height;
  function sizePanes() {
    const H = el.right.clientHeight, w = H > 0 && wide();
    for (const k in PANES) {
      const on = panes[k] > 0 && w, st = PANES[k]().style;
      PANES[k]().classList.toggle('sized', on);
      st.height = on ? `${Math.max(PANE_MIN[k], Math.round(panes[k] * H))}px` : '';
    }
    layPlayers(w && panes.pl != null ? panes.pl : V.players.length > 4 ? 1 : 2);
    el.bank.style.zoom = w && panes.bk ? panes.bk : '';
    el.rolls.classList.toggle('tall', !!(w && panes.rl)); el.rolls.style.height = w && panes.rl ? `${panes.rl}px` : '';
  }
  function paneNow(k) { // where a drag starts from
    const from = { px: high({ pl: el.players, bk: el.bank, rl: el.rolls }[k] || PANES[k]()), log: high(el.body) };
    from.room = Math.max(0, from.log - LOG_MIN) + (k !== 'exp' && el.right.classList.contains('has-exp') ? Math.max(0, high(el.exp) - PANE_MIN.exp) : 0);
    if (k === 'pl') {
      const lv = el.players.classList.contains('slim') ? 0 : el.players.classList.contains('two') ? 1 : 2;
      from.lv = lv; from.hs = [0, 1, 2].map(l => { layPlayers(l); return high(el.players); });
      const r = el.right, was = r.classList.contains('compact'); r.classList.add('compact'); // what fits once the column is compact
      from.fits = [0, 1, 2].filter(l => { layPlayers(l); return l === 0 || r.scrollHeight <= r.clientHeight + 1; });
      r.classList.toggle('compact', was); layPlayers(lv);
    }
    if (k === 'bk') from.full = from.px / (+getComputedStyle(el.bank).zoom || 1);
    if (k === 'rl') { const was = el.rolls.classList.contains('tall'); el.rolls.classList.add('tall'); from.max = (el.rolls.querySelector('.rl-l')?.scrollHeight || 0) + 14; el.rolls.classList.toggle('tall', was); }
    return from;
  }
  function movePane(k, from, by, key) { // by: pixels down; key: one step of the arrow keys
    const H = el.right.clientHeight; if (!H) return;
    const to = from.px + (k === 'chat' ? -by : by), want = Math.min(from.px + from.room, to);
    if (k === 'pl') {
      const { fits, hs } = from, was = panes.pl;
      panes.pl = key ? Math.max(0, Math.min(fits.at(-1), from.lv + Math.sign(by))) : fits.reduce((a, l) => (Math.abs(hs[l] - to) < Math.abs(hs[a] - to) ? l : a));
      if (panes.pl !== was) return fitSide();
    } else if (k === 'bk') panes.bk = +Math.max(BANK_MIN, Math.min(1, want / from.full)).toFixed(3);
    else if (k === 'rl') { const px = Math.round(Math.min(from.max, want)); if (px > ROLLS_MIN + 8) panes.rl = px; else delete panes.rl; }
    else panes[k] = Math.max(PANE_MIN[k], Math.min(want, k === 'exp' ? el.exp.scrollHeight : H)) / H;
    sizePanes(); if (logPinned) el.body.scrollTop = el.body.scrollHeight;
  }
  const keepPanes = () => { try { localStorage.setItem('hx_panes', JSON.stringify(panes)); } catch { /* not kept */ } fitSide(); };
  el.right.addEventListener('pointerdown', e => {
    const h = e.target.closest?.('.g-hdl'); if (!h || e.button > 0) return;
    e.preventDefault(); const k = h.dataset.h;
    if (k === 'chat' && !chatOpen) { chatOpen = true; render(); }
    const from = paneNow(k), y0 = e.clientY, move = m => movePane(k, from, m.clientY - y0);
    const end = () => { for (const t of ['pointerup', 'pointercancel']) document.removeEventListener(t, end); document.removeEventListener('pointermove', move); h.classList.remove('on'); keepPanes(); };
    h.classList.add('on'); document.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, end);
  });
  el.right.addEventListener('dblclick', e => { const h = e.target.closest?.('.g-hdl'); if (h) { delete panes[h.dataset.h]; sizePanes(); keepPanes(); } });
  el.right.addEventListener('keydown', e => {
    const h = e.target.closest?.('.g-hdl'), by = { ArrowUp: -16, ArrowDown: 16 }[e.key]; if (!h || !by) return;
    e.preventDefault(); movePane(h.dataset.h, paneNow(h.dataset.h), by, true); keepPanes();
  });

  function fitSide() {
    sizePanes();
    const r = el.right, body = el.body, was = r.classList.contains('compact');
    r.classList.remove('compact'); // sizePanes has put the players as chosen, or as they come
    r.classList.remove('tight');
    requestAnimationFrame(() => {
      if (body.offsetParent && (r.scrollHeight > r.clientHeight + 1 || (panes.pl == null && body.scrollHeight > body.clientHeight + 1 && body.clientHeight < 90))) r.classList.add('compact');
      const over = () => body.offsetParent && r.scrollHeight > r.clientHeight + 1;
      // Two expansions share their section: the players make room for it before it shrinks to a slot.
      const slot = panes.pl == null && panes.exp == null && el.exp.children.length > 1 && el.exp.clientHeight < 0.6 * el.exp.scrollHeight && wide();
      if (over() || slot) el.players.classList.add('two');
      if (slot && panes.bk == null) el.bank.style.zoom = BANK_MIN; // and the bank gives up size, and its second row
      r.classList.toggle('tight', slot);
      if (over() && panes.pl == null) layPlayers(0); // and then to a line each: nothing may be pushed out of the column
      if (over()) { el.rolls.classList.remove('tall'); el.rolls.style.height = ''; } // sizes chosen in a taller window, or before the chat was open
      if (over()) el.bank.style.zoom = BANK_MIN;
      if (over() && panes.chat > 0) el.msgs.style.height = `${Math.max(24, high(el.msgs) - (r.scrollHeight - r.clientHeight))}px`;
      if (r.classList.contains('compact') !== was && logPinned) body.scrollTop = body.scrollHeight;
    });
  }
  const onResize = () => { if (!alive()) return window.removeEventListener('resize', onResize); if (V) { fitSide(); fitHand(); } };
  window.addEventListener('resize', onResize);

  // ---------- banner ----------
  // Third person for others ("Ada is placing a Road"), imperative for you ("Place a Road").
  function waitText(forMe) {
    const ph = V.phase, pd = V.pending || {}, who = nm(V.current);
    const names = o => Object.keys(o || {}).map(k => nm(+k)).join(', ');
    switch (ph) {
      case 'setup': return pd.step === 'road' ? (forMe ? L('Place {a:road}') : L('{who} is placing {a:road}', { who })) : pd.kind === 'city' ? (forMe ? L('Place {a:city}') : L('{who} is placing {a:city}', { who })) : forMe ? L('Place {a:settlement}') : L('{who} is placing {a:settlement}', { who });
      case 'roll': return forMe ? L('Roll the dice') : L('{who} is rolling', { who });
      case 'discard': return forMe ? L('Discard {n} cards', { n: pd.need[me] }) : L('Discarding: {names}', { names: names(pd.need) });
      case 'robber': return forMe ? (pd.allowSea ? L('Move the {robber} or {pirate}') : L('Move the {robber}')) : L('{who} is moving the {robber}', { who });
      case 'steal': return forMe ? L('Pick whom to rob') : L('{who} is choosing whom to rob', { who });
      case 'gold': return `${N('gold')}: ${names(pd.need)}`;
      case 'main': if (V.paired) return forMe ? L('Paired turn (with {who})', { who: nm(V.paired.from) }) : L('Paired turn: {who}', { who });
        return forMe ? L('Your turn') : L('{who}\u2019s turn', { who });
      case 'roadBuilding': return forMe ? L('Free {road+s} to place: {n}', { n: pd.left }) : L('{who} is placing free {road+s}', { who });
      case 'window': return `${N('specialBuild')}: ${nm(builder())}`;
      case 'over': return L('{who} wins!', { who: nm(V.winner) });
    }
    if (V.ui && V.ui.prompt) return V.ui.prompt.text ? say(V.ui.prompt.text) : ph;
    return forMe ? L('Your turn') : L('{who}\u2019s turn', { who });
  }
  // ---------- "Your turn", large, for a player who has not noticed ----------
  // Shown once a turn, after 20 seconds (45 while placing at the start) without a click, a key, a scroll or the mouse moving, and only if they have done nothing in it yet.
  // It waits until the page is in view, and goes after 3 seconds or at a click anywhere (which does nothing else).
  let nudgeKey = null, nudged = null, nudgeAt = 0, nudgeTimer = null, nudgeEl = null;
  function hideNudge() { if (nudgeEl) { clearTimeout(nudgeEl.timer); nudgeEl.remove(); nudgeEl = null; } }
  const nudgeWait = () => (V.phase === 'setup' ? NUDGE_SETUP_MS : NUDGE_MS);
  function armNudge() { // after every change: a new moment of mine starts the wait
    const mine = me != null && V.phase !== 'over' && !V.players[me]?.isBot && !P.room.seats?.[me]?.botFor && (myTurn() || !!(V.phase === 'discard' && V.pending?.need?.[me]) || builder() === me);
    const key = mine ? [V.turn, V.current, V.paired ? 'paired' : '', V.phase === 'discard' || V.phase === 'window' ? V.phase : ''].join(' ') : null;
    if (key === nudgeKey) return;
    nudgeKey = key; hideNudge(); clearTimeout(nudgeTimer);
    if (key != null) { nudgeAt = Date.now() + nudgeWait(); waitNudge(); }
  }
  function waitNudge() {
    nudgeTimer = setTimeout(() => {
      if (!alive() || rootEl.hidden || nudgeKey == null || nudged === nudgeKey) return;
      if (introOpen) return waitNudge(); // still reading how the expansions work
      if (document.hidden || Date.now() < nudgeAt) return waitNudge();
      nudged = nudgeKey; showNudge();
    }, Math.max(300, nudgeAt - Date.now()));
    nudgeTimer.unref?.(); // Node (the tests) need not wait for it
  }
  function showNudge() {
    const more = V.paired ? `<span>${esc(waitText(true))}</span><small>${esc(L('Paired turn: {bank} and {harbor} trades only.'))}</small>` : `${V.phase === 'main' ? '' : `<span>${esc(waitText(true))}</span>`}${V.pairedOn && V.phase !== 'discard' && V.phase !== 'window' ? `<small>${esc(L('A normal turn, not a paired one.'))}</small>` : ''}`;
    nudgeEl = document.createElement('div'); nudgeEl.className = V.paired ? 'g-nudge paired' : 'g-nudge'; nudgeEl.setAttribute('aria-hidden', 'true'); // the status line says it to screen readers
    nudgeEl.innerHTML = `<div class="g-nudge-b"><b>${esc(V.paired ? L('Your paired turn') : L('Your turn'))}</b>${more}</div>`;
    nudgeEl.addEventListener('click', e => { e.stopPropagation(); hideNudge(); });
    rootEl.appendChild(nudgeEl);
    nudgeEl.timer = setTimeout(hideNudge, NUDGE_SHOWN_MS); nudgeEl.timer.unref?.();
  }
  const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel'];
  const touched = e => { if (!alive()) return TOUCHES.forEach(t => document.removeEventListener(t, touched)); nudgeAt = Date.now() + nudgeWait(); if (e.type === 'keydown') hideNudge(); };
  for (const t of TOUCHES) document.addEventListener(t, touched, { passive: true });

  // ---------- a card someone else played, large, for a moment ----------
  let playsWas = null, playEl = null, overOff = false, cheered = false;
  function renderPlayed() {
    const now = V.log.map(logKey), was = playsWas; playsWas = now;
    if (!was || !was.length || !now.length || V.phase === 'over') return; // just opened: nothing is news
    const from = was.length - overlap(was, now); // the lines after these are new
    if (!from) return; // another game, or too much missed
    renderAward(V.log.slice(from));
    const l = V.log.slice(from).filter(x => x.p != null && x.p !== me && x.p >= 0 && PLAYS.test(x.text)).at(-1);
    if (!l) return;
    const what = PLAYS.exec(l.text)[1], k = Object.keys(DEV_TEXT).find(x => EN(x) === what);
    if (playEl) { clearTimeout(playEl.timer); playEl.remove(); }
    const mine = playEl = document.createElement('div'); playEl.className = 'g-played'; playEl.setAttribute('aria-hidden', 'true'); // the log has it for screen readers
    playEl.style.setProperty('--pc', pcol(l.p));
    playEl.innerHTML = `${k ? card(k, { w: 66, h: 92 }) : ''}<div>${logLine(l, '', false)}${k ? `<small>${esc(L(DEV_TEXT[k]))}</small>` : ''}</div>`;
    (el.board.parentNode || rootEl).appendChild(playEl);
    playEl.timer = setTimeout(() => { mine.remove(); if (playEl === mine) playEl = null; }, PLAYED_SHOWN_MS); playEl.timer.unref?.();
  }

  // ---------- an award that changed hands, large, for everyone: who has it now and who lost it ----------
  let awardEl = null;
  function renderAward(lines) {
    const all = lines.filter(x => x.p != null && x.p >= 0).map(x => ({ p: x.p, l: x, a: awardOf(x.text) })).filter(x => x.a);
    const now = all.filter(x => x.a[1] === 'takes').at(-1) || all.at(-1);
    if (!now) return;
    const k = now.a[0], lost = now.a[1] === 'takes' ? all.filter(x => x.a[0] === k && x.a[1] === 'loses' && x.p !== now.p).at(-1) : null;
    if (awardEl) { clearTimeout(awardEl.timer); awardEl.remove(); }
    const mine = awardEl = document.createElement('div'); awardEl.className = `g-played g-award ${now.a[1]}`; awardEl.setAttribute('aria-hidden', 'true'); // the log has it for screen readers
    awardEl.style.setProperty('--pc', pcol(now.p));
    const pts = (i, n) => `<span><b class="pn" style="--pc:${esc(pcol(i))}">${esc(nm(i))}</b> ${n} ${esc(N('vp', 2))}</span>`;
    awardEl.innerHTML = `<span class="aw-i">${awardIcon(k, 64)}</span><div>${logLine({ ...now.l, plain: true }, '', false)}<small>${now.a[1] === 'takes' ? pts(now.p, '+2') : pts(now.p, '\u22122')}${lost ? pts(lost.p, '\u22122') : ''}</small></div>`;
    (el.board.parentNode || rootEl).appendChild(awardEl);
    awardEl.timer = setTimeout(() => { mine.remove(); if (awardEl === mine) awardEl = null; }, PLAYED_SHOWN_MS); awardEl.timer.unref?.();
  }

  // ---------- the cards I just got, above my hand for a moment; they fly there from the bank or the player who gave them ----------
  let handWas = null, gainEl = null;
  function renderGain() {
    const now = me != null && V.hand ? { of: `${P.room?.id} ${me}`, turn: V.turn, h: { ...V.hand }, bank: { ...V.bank }, counts: V.players.map(p => p.handCount) } : null, was = handWas;
    handWas = now;
    if (!now || !was || was.of !== now.of || now.turn < was.turn || V.phase === 'over') return;
    const got = Object.entries(now.h).map(([r, n]) => [r, n - (was.h[r] || 0)]).filter(([, n]) => n > 0);
    if (!got.length) return;
    if (gainEl) { clearTimeout(gainEl.timer); gainEl.remove(); }
    gainEl = document.createElement('div'); gainEl.className = 'g-gain'; gainEl.setAttribute('role', 'status');
    gainEl.setAttribute('aria-label', `${L('You get')}: ${got.map(([r, n]) => `${n} ${N(r, n)}`).join(', ')}`);
    gainEl.innerHTML = `<b>${esc(L('You get'))}</b>${got.map(([r, n]) => `<span class="gn-c">${card(r, { w: 46, h: 64 })}<i>+${n}</i></span>`).join('')}`;
    (el.board.parentNode || rootEl).appendChild(gainEl); // its foot is the top of the hand's bar
    placeGain(); flyCards(got, was, now);
    const mine = gainEl; gainEl.timer = setTimeout(() => { mine.remove(); if (gainEl === mine) gainEl = null; }, GAIN_SHOWN_MS); gainEl.timer.unref?.();
  }

  // Over the first card of my hand, wherever the hand is in this layout; above the trade offers if they are there.
  function placeGain() {
    const w = gainEl.parentNode, first = el.hand?.firstElementChild;
    if (!w?.getBoundingClientRect || !first?.getBoundingClientRect) return;
    const W = w.getBoundingClientRect(), gw = gainEl.offsetWidth, gh = gainEl.offsetHeight;
    const x = Math.max(8, Math.min(W.width - gw - 8, first.getBoundingClientRect().left - W.left));
    gainEl.style.left = `${x}px`;
    const F = el.float?.children?.length ? el.float.getBoundingClientRect() : null;
    if (F && F.height && F.left - W.left < x + gw && F.right - W.left > x) gainEl.style.bottom = `${Math.max(8, Math.min(W.height - gh - 8, W.bottom - F.top + 8))}px`;
  }
  const fly = { get on() { try { return localStorage.getItem('hx_fly') !== '0'; } catch { return true; } }, set on(v) { try { localStorage.setItem('hx_fly', v ? '1' : '0'); } catch { /* not kept */ } } };
  function flyCards(got, was, now) {
    if (!fly.on || reduced() || document.hidden || typeof requestAnimationFrame !== 'function') return;
    const gave = now.counts.map((n, i) => (i !== me && n < was.counts[i] ? i : -1)).filter(i => i >= 0);
    requestAnimationFrame(() => { // the hand is drawn by then
      if (!alive() || !el.hand) return;
      const seen = b => b && b.width > 0 && b.right > 0 && b.left < innerWidth && b.bottom > 0 && b.top < innerHeight;
      let k = 0;
      for (const [r, n] of got) {
        const pile = el.bank.querySelector(`[data-res="${r}"]`), seat = gave.length === 1 ? el.players.querySelector(`[data-seat="${gave[0]}"]`) : null;
        const a = (now.bank[r] < was.bank[r] ? pile : seat)?.getBoundingClientRect(), b = el.hand.querySelector(`[data-res="${r}"]`)?.getBoundingClientRect();
        if (!seen(a) || !seen(b)) continue; // the bank is in the closed drawer on a phone: the notice is enough
        for (let i = 0; i < Math.min(n, 5); i++, k++) {
          const c = document.createElement('div'); c.className = 'g-fly'; c.setAttribute('aria-hidden', 'true'); c.innerHTML = card(r, { w: 56, h: 80 });
          rootEl.appendChild(c);
          const at = (q, z) => `translate(${Math.round(q.left + q.width / 2 - 28)}px,${Math.round(q.top + q.height / 2 - 40)}px) scale(${z})`;
          const mid = { left: (a.left + b.left) / 2, width: (a.width + b.width) / 2, top: Math.min(a.top, b.top) - 40, height: 80 };
          const go = c.animate([{ transform: at(a, .6), opacity: 0 }, { transform: at(a, .75), opacity: 1, offset: .12 }, { transform: at(mid, 1.15), opacity: 1, offset: .55 }, { transform: at(b, 1), opacity: 1, offset: .92 }, { transform: at(b, 1), opacity: 0 }], { duration: 950, delay: k * 110, easing: 'ease-in-out', fill: 'both' });
          go.onfinish = go.oncancel = () => c.remove();
        }
      }
    });
  }

  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let lastDice = null, tumbling = false;
  const evFace = f => {
    const lab = f ? (f === 'ship' ? `${N('barbarian')} ${N('ship')}` : N(f)) : L('Not rolled yet');
    return eventFace(f || 'ship').replace('<span class="die ev', `<span title="${L('Event die')}: ${esc(lab)}" aria-label="${L('Event die')}: ${esc(lab)}" class="die ev`);
  };
  const dieHtml = (a, b, ef) => `${diceFaces(a, b)}${V.mod && V.mod.knights ? evFace(ef === undefined ? V.mod.knights.event : ef) : ''}`;
  function renderStatus() {
    const mine = me != null && V.phase !== 'over' && (myTurn() || (V.phase === 'discard' && V.pending?.need?.[me]));
    const txt = mine ? waitText(true) : waitText();
    const who = V.phase === 'over' ? V.winner : V.current;
    el.stat.classList.toggle('mine', !!mine);
    const base = document.body.dataset.title || document.title;
    document.title = mine ? `${L('Your turn')} | ${EN('game')}` : base; // seen from other tabs
    put(el.stat, `<div class="s-box" style="--pc:${esc(pcol(who))}"><span class="av s-av">${esc((nm(who) || '?')[0].toUpperCase())}</span><span class="b-txt" role="status" aria-live="polite">${esc(txt)}</span></div><div class="s-tm b-tm" hidden title="${L('Time left')}">${uiIcon('hourglass', 20)}<b></b><i><u></u></i></div>`);
  }
  let diceAttr = null;
  function renderDice() {
    const d = V.dice, can = me != null && V.phase === 'roll' && myTurn();
    el.dice.classList.toggle('setup', V.phase === 'setup'); el.dice.classList.toggle('sm', V.board.hexes.length > 45);
    const attr = can ? 'can' : d ? L('Last roll: {n}', { n: d[0] + d[1] }) : L('Not rolled yet');
    if (attr !== diceAttr) {
      diceAttr = attr;
      el.dice.classList.toggle('can', can);
      if (can) { el.dice.dataset.a = 'roll'; el.dice.tabIndex = 0; el.dice.setAttribute('role', 'button'); el.dice.setAttribute('aria-label', L('Roll the dice')); el.dice.title = L('Roll the dice'); }
      else { delete el.dice.dataset.a; el.dice.removeAttribute('tabindex'); el.dice.removeAttribute('role'); el.dice.removeAttribute('aria-label'); el.dice.title = attr; }
    }
    const key = d ? d.join() + ':' + V.turn + ':' + // one roll a turn (the log drops old lines, so counting rolls there won't do)
      (V.mod && V.mod.knights ? V.mod.knights.event : '') : '';
    if (key && key !== lastDice && lastDice !== null && !reduced()) {
      lastDice = key; tumbling = true; el.dice.classList.add('tumble');
      const t0 = Date.now(), iv = setInterval(() => {
        if (Date.now() - t0 > 700) { clearInterval(iv); tumbling = false; el.dice.classList.remove('tumble'); if (V) renderDice(); return; }
        put(el.dice, dieHtml(1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6), ['ship', 'science', 'trade', 'politics'][Math.floor(Math.random() * 4)]));
      }, 90);
      return;
    }
    lastDice = key || lastDice || '';
    if (tumbling) return;
    put(el.dice, dieHtml(d ? d[0] : 6, d ? d[1] : 6) + (d ? `<span class="sr" aria-live="polite">${L('Last roll: {n}', { n: d[0] + d[1] })}</span>` : ''));
  }

  function tick() {
    const tm = P && P.timer, box = el.stat.querySelector('.b-tm');
    if (!box) return;
    if (!tm || !V || V.phase === 'over') { box.hidden = true; return; }
    const ms = Math.max(0, tm.endsAt - tm.now - (Date.now() - P.__rx));
    const s = Math.ceil(ms / 1000);
    box.hidden = false; box.classList.toggle('low', s <= 10);
    // The bar shrinks with a transform: the compositor animates it, no layout or paint per frame.
    const txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, w = `scaleX(${Math.min(1, ms / tm.total).toFixed(4)})`, u = box.lastChild.firstChild, bt = box.querySelector('b');
    if (bt.textContent !== txt) bt.textContent = txt;
    if (u.style.transform !== w) u.style.transform = w;
  }
  const clock = setInterval(() => { if (!alive()) return clearInterval(clock); if (rootEl.isConnected) tick(); }, 250);

  // ---------- prompts ----------
  // total null = any amount (>0). from = 'hand' | 'bank' caps each type.
  // Hand picks: click cards in your hand; chosen cards sit in the tray above it and go back on click.
  // Bank picks: click the cards shown in the tray. Either way the tray HTML lands in trayH.
  const fanS = (type, n) => { const k = Math.min(n, 10); return Array.from({ length: k }, (_, x) => `<span class="fc1" style="left:${x * 5}px">${card(type, { w: 42, h: 60, count: x === k - 1 ? n : undefined })}</span>`).join(''); };
  const selRow = (sel, k) => {
    const rs = resTypes().filter(r => sel[r] > 0);
    return rs.length ? rs.map(r => `<button class="stk sm" style="width:${42 + 5 * (Math.min(sel[r], 10) - 1)}px" data-a="hun" data-k="${k}" data-d="${r}" title="${L('Put back')}" aria-label="${L('Put back')}: ${esc(N(r))}">${fanS(r, sel[r])}</button>`).join('') : `<span class="tr-hint">${L('Click your cards below')}</span>`;
  };
  const bankCard = (r, n, add, sub, extra = '') => `<span class="tr-c ${n ? 'on' : ''}"><button class="tr-b" data-a="${add}" data-d="${r}" ${extra} title="${esc(N(r))}" aria-label="${esc(N(r))}">${card(r, { w: 40, h: 56, count: n || undefined })}</button>${n ? `<button class="mini tr-m" data-a="${sub}" data-d="${r}" ${extra} aria-label="${esc(L('Remove {name}', { name: N(r) }))}">-</button>` : ''}</span>`;
  const handSel = () => (pick.key && pickFrom === 'hand') ? { sel: pick.sel, total: pickTotal, types: pickTypes, k: 'pick' }
    : (tradeOpen && me != null && !pick.key) ? { sel: pt.give, total: null, types: null, k: 'give' } : null;
  // total null = any amount (>0). from = 'hand' | 'bank' caps each type.
  function picker(key, total, items, label, confirmAttr, from, force) {
    if (pick.key !== key) pick = { key, sel: {} };
    pickFrom = from || null; pickTotal = total; pickTypes = from === 'hand' && !force ? items : null;
    const n = sum(pick.sel), ok = total == null ? n > 0 : n === total;
    const body = from === 'hand' ? `<div class="tr-sel">${selRow(pick.sel, 'pick')}</div>`
      : `<div class="tr-row">${items.map(r => bankCard(r, pick.sel[r] || 0, 'pp', 'pm', `data-t="${total ?? 99}"`)).join('')}</div>`;
    trayH = `<div class="tbox panel tray"><div class="tr-h"><b>${esc(label)}</b><span class="tr-n">${n}${total == null ? '' : '/' + total}</span></div>${body}
      <div class="tr-go"><button class="btn pri" data-a="${confirmAttr}" ${ok ? '' : 'disabled'}>${force ? L('Discard') : L('Confirm')}</button>${force ? '' : ` <button class="btn" data-a="cancel">${L('Cancel')}</button>`}</div></div>`;
    return '';
  }
  function descBtn(d, cls = '') {
    const ok = d.enabled !== false && (!d.cost || canAfford(hand(), d.cost));
    return `<button class="btn ${cls}" data-a="desc" data-d="${regDesc(d)}" ${ok ? '' : 'disabled'} title="${esc(say(d.hint || ''))}">${esc(say(d.label))}${d.cost ? ' ' + costHtml(d.cost) : ''}</button>`;
  }
  function pickPrompt() {
    const cp = curPick(), lab = esc(say(cp.label || cp.key)), cancel = ` <button class="btn" data-a="cancel">${L('Cancel')} (Esc)</button>`;
    if (['vertex', 'edge', 'hex'].includes(cp.kind)) return `<b>${esc(say(pk.d.label))}: ${lab}</b> <span class="dim">(${L('click a highlighted spot')})</span>${cancel}`;
    if (cp.kind === 'player' || cp.kind === 'choice') {
      const opts = cp.options || (cp.kind === 'player' ? V.players.map((_, i) => i).filter(i => i !== me) : []);
      return `<b>${lab}</b> ${opts.map((o, i) => `<button class="btn" data-a="pkopt" data-d="${i}" ${cp.kind === 'player' ? `style="border-left:6px solid ${esc(pcol(oid(o)))}"` : ''}>${esc(cp.kind === 'player' && typeof o !== 'object' ? nm(o) : say(olabel(o)))}</button>`).join('')}${cancel}`;
    }
    if (cp.kind === 'cards') {
      const types = cp.types || resTypes(), from = cp.from === 'bank' ? 'bank' : 'hand';
      const src = from === 'bank' ? V.bank : hand();
      return picker('pk' + pk.i + cp.key, cp.count ?? null, types.filter(r => from === 'bank' || (src[r] || 0) > 0), say(cp.label || cp.key), 'pkcards', from);
    }
    return cancel;
  }
  function renderPrompt() {
    let h = '', picking = false;
    trayH = '';
    const ph = V.phase, pd = V.pending || {};
    if (me != null) {
      if (pk) { h = pickPrompt(); picking = true; }
      else if (esel != null) h = `${['road', 'ship'].map(k => `<button class="btn pri" data-a="edge" data-d="${k}">${esc(N(k))}</button>`).join(' ')} <button class="btn" data-a="cancel">${L('Cancel')} (Esc)</button>`;
      else if (ph === 'discard' && pd.need?.[me]) { h = picker('discard' + pd.need[me], pd.need[me], resTypes().filter(r => hand()[r] > 0), L('Discard {n} cards', { n: pd.need[me] }), 'discard', 'hand', true); picking = true; }
      else if (ph === 'gold' && pd.need?.[me]) { h = picker('gold' + pd.need[me], pd.need[me], RES, `${N('gold')}: ${L('take {n}', { n: pd.need[me] })}`, 'gold', 'bank'); picking = true; }
      else if (ph === 'steal' && myTurn()) h = `<b>${L('Rob whom?')}</b> ${(pd.victims || []).map(v => `<button class="btn" data-a="steal" data-d="${v}" style="border-left:6px solid ${esc(pcol(v))}">${esc(nm(v))}</button>`).join('')}`;
      else if (ph === 'robber' && myTurn()) h = rsel != null ? `<b class="sr">${esc(L('Move the {robber} here?'))}</b><button class="btn pri" data-a="rconfirm">${L('Confirm')}</button> <button class="btn" data-a="rcancel">${L('Cancel')}</button>` : `<b>${esc(pd.allowSea ? L('Click a highlighted hex to move the {robber} or {pirate}.') : L('Click a highlighted hex to move the {robber}.'))}</b>`;
      else if (ph === 'setup' && myTurn()) h = `<b>${esc(waitText(true))}${V.pending.kind === 'city' && V.pending.step !== 'road' ? ` (${esc(L('your second placement is {a:city} here'))})` : ''}</b>`;
      else if (ph === 'roadBuilding' && myTurn()) h = `<b>${esc(V.config.modules.seafarers ? L('Free {road+s} or {ship+s} to place: {n}', { n: pd.left }) : L('Free {road+s} to place: {n}', { n: pd.left }))}</b> <button class="btn" data-a="skip">${L('Skip')}</button>`;
      else if (ph === 'window' && builder() === me) h = `<b>${esc(N('specialBuild'))}:</b> ${L('build if you wish.')} <button class="btn pri" data-a="wdone">${L('Done')}</button>`;
      else if (mode?.kind === 'yop' && canPlayCard()) { h = picker('yop', Math.min(2, sum(Object.fromEntries(RES.map(r => [r, V.bank[r] || 0])))), RES.filter(r => (V.bank[r] || 0) > 0), `${N('yearOfPlenty')}: ${L('take {n}', { n: 2 })}`, 'yop', 'bank'); picking = true; }
      else if (mode?.kind === 'monopoly' && canPlayCard()) h = `<b>${esc(N('monopoly'))}: ${L('name a resource')}</b> ${RES.map(r => `<button class="btn" data-a="mono" data-d="${r}">${icon(r, 18)}${esc(N(r))}</button>`).join('')} <button class="btn" data-a="cancel">${L('Cancel')} (Esc)</button>`;
      else if (mode && canBuildNow()) h = `<b>${mode.kind === 'move' ? (mode.from == null ? esc(L('Pick {a:ship} to move')) : L('Pick where it goes')) : esc({ road: L('Place {a:road}'), ship: L('Place {a:ship}'), settlement: L('Place {a:settlement}'), city: L('Place {a:city}') }[mode.kind])}</b> <button class="btn" data-a="cancel">${L('Cancel')} (Esc)</button>`;
      else if (V.ui && V.ui.prompt) {
        const up = V.ui.prompt;
        const acts = up.actions || [], rows = new Map();
        for (const d of acts) if (d.row) rows.set(d.row.n, [...(rows.get(d.row.n) || []), d]);
        const ships = [...rows.values()].map(ds => `<div class="pr-row"><b>${esc(N('ship'))} ${ds[0].row.n}</b>${ds[0].row.cargo.length ? `<i>${esc(ds[0].row.cargo.map(k => N(k)).join(', '))}</i>` : ''}<span>${ds.map(d => descBtn({ ...d, label: d.short }, d.picks ? 'small pri' : 'small')).join('')}</span></div>`).join('');
        const late = { random: L('If your time runs out, this is done at random.'), vote: L('If your time runs out, you vote for a random spot and bid nothing.'), end: L('If your time runs out, your {ship+s} stay where they are.') }[up.late];
        const forced = up.late && up.late !== 'end' ? L('You have to choose.') : '';
        h = `<b>${esc(say(up.text || ''))}</b> ${ships}${acts.filter(d => !d.row).map(d => descBtn(d, 'pri')).join(' ')}${up.late ? `<small class="pr-late">${esc([forced, V.config.timer === 'off' ? '' : late].filter(Boolean).join(' '))}</small>` : ''}`;
      }
    }
    if (!picking) pick = { key: '', sel: {} };
    put(el.prompt, h); el.prompt.classList.toggle('on', !!h);
    placePrompt();
  }
  // The robber's questions sit right above the hex they are about (below it when there is no room).
  function placePrompt() {
    const id = !V || !myTurn() || pk || esel != null ? null : V.phase === 'robber' ? rsel : V.phase === 'steal' && el.prompt.classList.contains('on') ? V.robber : null;
    const at = id != null ? board.hexAt(V.board, id) : null, st = el.prompt.style, w = at && el.prompt.parentNode?.getBoundingClientRect?.();
    el.prompt.classList.toggle('at', !!w);
    if (!w) { st.left = st.top = ''; return; }
    const pw = el.prompt.offsetWidth, ph = el.prompt.offsetHeight, x = at.x - w.left - pw / 2, y = at.top - w.top - ph - 4;
    st.left = `${Math.max(6, Math.min(w.width - pw - 6, x))}px`;
    st.top = `${Math.max(6, Math.min(w.height - ph - 6, y >= 6 ? y : at.bottom - w.top + 4))}px`;
  }
  for (const t of ['wheel', 'pointermove', 'pointerup']) el.board.addEventListener(t, () => { if (el.prompt.classList.contains('at')) requestAnimationFrame(placePrompt); }, { passive: true }); // the board moved under it

  // ---------- bottom bar ----------
  const chev = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5l7 7-7 7M12 5l7 7-7 7"/></svg>';
  const fan = (type, n, opts) => {
    const k = Math.min(n, 10);
    return Array.from({ length: k }, (_, x) => `<span class="fc1" style="left:${x * 6}px">${card(type, { w: 56, h: 80, ...opts, count: x === k - 1 ? n : undefined })}</span>`).join('');
  };
  function costCards(ck) {
    const hd = hand(); let h = '';
    for (const [r, n] of Object.entries(ck || {})) for (let x = 0; x < n; x++) h += `<span class="${x < (hd[r] || 0) ? '' : 'miss'}">${card(r, { w: 34, h: 48 })}</span>`;
    return h;
  }
  // Cards shrink (down to 70%) until the whole hand shows beside the action tiles, then overlap, each keeping STRIP px that
  // can be clicked. A hand too big for that goes in two rows of small cards, and where those don't fit either, it scrolls.
  const STRIP = 24;
  let tiles = 0;
  function fitHand() {
    const h = el.hand; if (!h) return;
    h.classList.remove('two'); h.style.setProperty('--hz', 1); h.style.setProperty('--ov', '0px');
    const w = h.scrollWidth, c = h.clientWidth;
    if (c && w > c) {
      const z = Math.max(0.7, Math.floor(98 * (c - 18) / (w - 18)) / 100), n = h.querySelectorAll(':scope>:not(.sep)').length - 1;
      h.style.setProperty('--hz', z);
      const over = h.scrollWidth - h.clientWidth; // still too wide: the cards overlap
      if (over > 0 && n > 0) {
        const ov = Math.ceil((over + 4) / n / z), most = Math.floor(56 + 14 - STRIP / z); // a card is 56 wide, the gap 14
        if (ov <= most || !twoRows(h)) { h.style.setProperty('--hz', z); h.style.setProperty('--ov', `${Math.min(most, ov)}px`); }
      }
    }
    handMore();
  }
  function twoRows(h) {
    h.classList.add('two'); h.style.setProperty('--hz', 0.52);
    const fits = h.scrollWidth <= h.clientWidth + 1 && h.offsetHeight <= 100; // the bar is 110 high where it has one row
    if (!fits) h.classList.remove('two');
    return fits;
  }
  const handMore = () => el.hand.classList.toggle('more', el.hand.scrollLeft + el.hand.clientWidth < el.hand.scrollWidth - 6);
  function renderBar() {
    if (me == null) { el.hand = null; put(el.bar, `<span class="spec">${uiIcon('book', 18)}</span>`); return; }
    if (!el.hand) {
      put(el.bar, '<div class="b-hand"></div>\n      <div class="b-acts "></div><div class="b-risk" role="status" hidden></div>');
      [el.hand, el.acts, el.risk] = el.bar.children;
      el.hand.addEventListener('scroll', handMore, { passive: true });
      el.hand.addEventListener('wheel', e => { const h = el.hand; if (h.scrollWidth > h.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { h.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    }
    const hd = hand(), tf = V.turnFlags || {}, m = V.config.modules;
    const groups = {};
    (V.dev || []).forEach(c => { (groups[c.type] ||= { n: 0, ok: 0 }).n++; if (c.turn < V.turn) groups[c.type].ok++; });
    const main = V.phase === 'main';
    const pl = V.players[me].piecesLeft || {};
    const hs = handSel(), full = hs && hs.total != null && sum(hs.sel) >= hs.total, rates = V.rates || {};
    const handList = resTypes().filter(r => hd[r] > 0).map(r => {
      if (!hs) return V.phase !== 'over' ? `<button class="stk hs can" data-a="handgive" data-d="${r}" data-res="${r}" style="width:${56 + 6 * (Math.min(hd[r], 10) - 1)}px" title="${esc(N(r))}: ${hd[r]}" aria-label="${esc(N(r))}: ${hd[r]}">${fan(r, hd[r])}</button>` : `<div class="stk" data-res="${r}" style="width:${56 + 6 * (Math.min(hd[r], 10) - 1)}px" title="${esc(N(r))}: ${hd[r]}" aria-label="${esc(N(r))}: ${hd[r]}">${fan(r, hd[r])}</div>`;
      const left = hd[r] - (hs.sel[r] || 0), can = left > 0 && !full && (!hs.types || hs.types.includes(r));
      return `<button class="stk hs ${can ? 'can' : ''}" data-res="${r}" style="width:${56 + 6 * (Math.max(1, Math.min(left, 10)) - 1)}px" data-a="hsel" data-d="${r}" ${can ? '' : 'disabled'} title="${esc(N(r))}: ${left}" aria-label="${esc(N(r))}: ${left}">${left > 0 ? fan(r, left) : '<span class="slot"></span>'}${hs.k === 'give' && rates[r] ? `<em class="rate">${rates[r]}:1</em>` : ''}</button>`;
    });
    const cardList = Object.entries(groups).map(([k, g]) => {
      const playable = k !== 'victoryPoint';
      const can = playable && myTurn() && g.ok > 0 && !(tf.devPlayed >= 1) && (main || V.phase === 'roll') && !pk;
      const w = `style="width:${56 + 6 * (Math.min(g.n, 10) - 1)}px"`, f = fan(k, g.n, { label: N(k) });
      if (!playable) return `<div class="stk" ${w} title="${esc(L('{victoryPoint} card: hidden until you win'))}">${f}</div>`;
      // A card that can't be played now looks it, and says why when clicked.
      const why = can ? '' : !myTurn() ? L('You can play this on your own turn.') : tf.devPlayed >= 1 ? L('Only one {devCard} per turn')
        : !g.ok ? L('You bought this card this turn. You can play it from your next turn on.') : L('Finish what you are doing first.');
      const does = `${N(k)}: ${L(DEV_TEXT[k] || '')}`; // always what it does, then why not now
      return `<button class="stk ac ${can ? 'can' : 'no'}" ${w} data-a="${can ? 'play' : 'cantplay'}" data-d="${k}" ${can ? '' : `aria-disabled="true" data-why="${esc(`${does} ${why}`)}"`} title="${esc(why ? `${does}\n${why}` : does)}">${f}</button>`;
    });
    const bn = canBuildNow();
    // short: the visible label when the full name (title, aria-label) doesn't fit the tile.
    const tile = (a, d, ic, label, { on = true, badge = null, act = false, pri = false, cost = null, why = '', short = '', info = '' } = {}) =>
      `<button class="tile ${act ? 'act' : ''} ${pri ? 'pri' : ''}" data-a="${a}" ${d !== '' ? `data-d="${d}"` : ''} ${on || act ? '' : 'disabled'} title="${esc((on ? label : (why ? label + ': ' + why : label)) + (info ? '\n' + info : ''))}" aria-label="${esc(label)}${cost ? ': ' + esc(costText(cost)) : ''}"><span class="ti">${ic}</span><span class="tl">${esc(short || label)}</span>${badge != null ? `<b class="cnt" title="${L('{n} left', { n: badge })}">${badge}</b>` : ''}${cost && Object.keys(cost).length ? `<div class="tip">${costCards(cost)}</div>` : ''}</button>`;
    const later = V.phase !== 'window' && !myTurn() ? L('not your turn') : L('not now');
    const why = (k, ck, spots = true) => !bn ? later : !canAfford(hd, ck) ? L('missing resources') : spots && legalFor(k).length === 0 ? L('no legal spot') : '';
    // Piece icons are the board pieces, in this player's colour.
    const PIECE_ICONS = new Set(['road', 'ship', 'settlement', 'city', 'knight', 'wall']);
    const mine = (k) => PIECE_ICONS.has(k) ? `<span class="tpc" style="color:${esc(pcol(me))}">${uiIcon(k, 34)}</span>` : uiIcon(k, 34);
    const kinds = ['road', ...(m.seafarers ? ['ship'] : []), 'settlement', ...(m.explorers ? [] : ['city'])]; // Exploration has no cities
    const bb = kinds.map(k => {
      const ck = costOf(k), w = why(k, ck);
      return tile('build', k, mine(k), N(k), { on: !w, act: mode?.kind === k, badge: pl[k], cost: ck, why: w, info: k === 'ship' ? `${rule('{ship+s} never sail. They are {road+s} on water: you build a line of them.')}\n${rule('Your first {ship} must touch your {settlement} or {city} on the shore. {A:road} there is not enough.')}` : '' });
    });
    const mv = m.seafarers && bn && !tf.shipMoved && movableShips(V, me).length > 0;
    const dc = costOf('devCard');
    const dw = !bn ? later : !canAfford(hd, dc) ? L('missing resources') : V.deckCount <= 0 ? L('no cards left') : '';
    const endOk = main && myTurn();
    const nn = (k, f) => { let v; try { v = N(k); } catch (e) { } return v && v !== k ? v : f; };
    const G = n => gicon(n, { size: 34 }), U = n => mine(n);
    const TILE = {
      'knights.recruit': ['knight', nn('knight', 'Knight'), () => U('knight')], 'knights.promote': ['knight'], 'knights.activate': ['knight'], 'knights.move': ['knight'], 'knights.chase': ['knight'], 'knights.displace': ['knight'],
      'raids.move': ['knight'], 'knights.wall': ['wall', nn('wall', 'Wall'), () => U('wall')], 'knights.improve': ['improve', L('Improve'), () => U('improve')],
      'rivers.bridge': ['bridge', nn('bridge', 'Bridge'), () => G('bridge')],
      'rivers.buyGold': ['gold', nn('goldCoin', 'Gold'), () => G('coins')], 'rivers.exchange': ['gold'], 'raids.sell': ['gold'], 'raids.gold': ['gold'], 'wagons.goldRes': ['gold'], 'explorers.buy': ['gold'], 'explorers.sell': ['gold'],
      'raids.buy': ['acard', nn('devCardShort', 'Action card'), () => uiIcon('devCard', 34)], 'wagons.buy': ['acard'],
      'wagons.move': ['wagon', nn('wagon', 'Wagon'), () => G('wagon')], 'wagons.upgrade': ['upgrade', L('Upgrade'), () => G('tools')], 'wagons.drive': ['drive', L('Drive off'), () => G('barbarian')],
      'explorers.buildShip': ['eship', nn('ship', 'Ship'), () => U('ship')], 'explorers.buildSettler': ['settler', nn('settler', 'Settler'), () => U('settler')], 'explorers.buildCrew': ['crew', nn('crew', 'Crew'), () => U('crew')], 'explorers.harbor': ['harbor', nn('harbor', 'Harbor'), () => U('anchor')],
      'events.repair': ['repair', L('Repair'), () => U('road')], 'fishing.use': ['fish', nn('fish', 'Fish'), () => G('fish')], 'fishing.boot': ['fish'],
    };
    // Name and icon per tile key, whichever action type of the group shows up first.
    const meta = {}, tg = {}, cardDescs = [];
    for (const e of Object.values(TILE)) if (e.length > 1) meta[e[0]] = e;
    // Many of my pieces with the same button (Raids: each knight moves): one button, and the piece is picked on the board.
    const acts = (V.ui?.actions || []).filter(d => d.action?.type !== 'raids.move'), movers = (V.ui?.actions || []).filter(d => d.action?.type === 'raids.move' && d.enabled !== false);
    if (movers.length) acts.push({ ...movers[0], action: { type: 'raids.move' }, picks: [{ key: 'from', kind: 'edge', label: 'Pick one of your {raidKnight+s}', options: movers.map(d => d.action.from) }, { ...movers[0].picks[0], by: { key: 'from', of: Object.fromEntries(movers.map(d => [d.action.from, d.picks[0].options])) } }] });
    for (const d of [...acts, ...(V.ui?.off || []).map(x => ({ ...x, enabled: false }))]) { // off: what can't be had now, with the reason
      const ty = d.action && d.action.type || '';
      if (d.group === 'cards' || /\.play$/.test(ty)) { cardDescs.push(d); continue; }
      const m = TILE[ty] || [ty];
      (tg[m[0]] ||= { k: m[0], list: [] }).list.push(d);
    }
    // What an expansion sells keeps its tile all the time, greyed while it can't be had, like the roads and houses.
    const STAND = { knights: [['knight', { wool: 1, stone: 1 }], ['wall', { brick: 2 }], ['improve']], rivers: [['bridge', { brick: 2, wood: 1 }], ['gold']],
      explorers: [['eship', { wood: 1, wool: 1 }], ['settler', costOf('settlement')], ['crew', { stone: 1, wool: 1 }], ['harbor', { grain: 2, stone: 2 }], ['gold']],
      wagons: [['acard', dc], ['wagon'], ['upgrade', V.mod?.wagons?.next], ['drive'], ['gold']], raids: [['acard', dc], ['knight'], ['gold']], fishing: [['fish']], events: [['repair', { wood: 1, brick: 1 }]] };
    const stand = Object.keys(STAND).filter(k => m[k]).flatMap(k => STAND[k]), shown = {};
    for (const [k, cost] of stand) shown[k] ||= tg[k] || { k, list: [], cost };
    Object.assign(shown, tg);
    // The sentences of the rulebook, where it has one.
    const INFO = { bridge: rule(t('It counts as {a:road} for every rule, including {longestRoad}.')), repair: rule('Pay on your turn to fix one damaged {road}.'), fish: rule('{fish} cannot be traded. No change is given when you spend them.'),
      gold: m.wagons ? rule('Pay 2 {goldCoin} for any 1 resource card. Up to 2 times a turn.') : L('Turn cards into {goldCoin}, and {goldCoin} into cards.'),
      acard: m.wagons ? L('You can play it from your next turn on, one card a turn.') : m.raids ? L('Play it at once: an unplayed card is lost when your turn ends.') : '',
      wagon: rule('Reach a trade hex with an empty {wagon} to load a good from its stack. Carry it to the hex that takes it.'), upgrade: m.wagons ? rule('Your {baggage} starts at card 1. Upgrade one card at a time. Card 5 gives +1 {vp}.') : '', drive: L('Roll a die to move {a:barbarian} next to your {wagon} somewhere else.'),
      eship: rule('Build next to your {harborSettlement}. A route holds at most 2 {ship+s}.'), settler: rule('Ship one to new land. It becomes a free {settlement} where the {ship} points.'), crew: rule('{crew+s} capture {pirateLair+s} and settle {spiceVillage+s}.'), harbor: rule('Ships load and unload here.'),
      knight: m.raids ? rule('Each {raidKnight} moves once per turn, up to 3 paths.') : m.knights ? L('Active {knight+s} defend against the {barbarians}, and can move, push others out or chase the {robber}.') : '', wall: L('Hold 2 more cards before a 7 makes you discard. One per {city}.'), improve: L('Each level draws {progressCard+s} more often. Level 3 adds an ability, level 4 the {metropolis}: +2 {vp}.') }; // one line on what it does, under the name
    const mini = d => [].concat(d.text || []).map(say).join(' ');
    const picks = g => !!pk && g.list.some(d => d.action.type === pk.d.action.type && d.label === pk.d.label); // its spot is being picked
    const dok = d => d.enabled !== false && (!d.cost || canAfford(hd, d.cost));
    const modList = Object.values(shown).map(g => {
      const m = meta[g.k] || [g.k, say(g.list[0].group || g.list[0].label), () => gicon('card', { size: 34 })];
      const okL = g.list.filter(dok), bad = g.list.find(d => !dok(d));
      const why = okL.length ? '' : V.phase !== 'window' && !myTurn() ? L('not your turn') : g.list.length > 1 && !g.list.some(d => /^knights/.test(d.action.type)) ? g.list.map(d => `\n${say(d.label)}: ${d.hint ? say(d.hint) : L('not now')}`).join('') : (bad && bad.hint ? say(bad.hint) : L('not now'));
      const ic = m[2]();
      if (!g.list.length) return tile('desc', '', ic, m[1], { on: false, cost: g.cost, info: INFO[g.k], why: V.phase !== 'window' && !myTurn() ? L('not your turn') : g.cost && !canAfford(hd, g.cost) ? L('missing resources') : L('not now') });
      if (g.list.length === 1) {
        const d = g.list[0];
        return tile('desc', regDesc(d), ic, m[1], { on: dok(d), act: picks(g), cost: d.cost, info: /^(knight|wall|improve)$/.test(g.k) ? INFO[g.k] || mini(d) : [mini(d), INFO[g.k]].filter(Boolean).join('\n'), why });
      }
      const open = popK === g.k;
      const items = g.list.map(d => `<button class="po ${dok(d) ? '' : 'off'}" data-a="desc" data-d="${regDesc(d)}" ${dok(d) ? '' : 'disabled'} title="${esc(say(d.hint || ''))}"><span>${esc(say(d.label))}${d.text ? `<small>${esc(mini(d))}</small>` : ''}${!dok(d) && d.hint && !/^knights/.test(d.action.type) ? `<small class="po-why">${esc(say(d.hint))}</small>` : ''}</span>${d.tokens ? `<span class="pcost pt">${Object.entries(d.tokens).map(([k, n]) => `<b>${n}</b>${uiIcon(k, 20)}`).join('')}</span>` : ''}${d.cost ? `<span class="pcost">${costCards(d.cost)}</span>` : ''}</button>`).join('');
      return `<span class="tw">${tile('pop', g.k, ic, m[1], { on: okL.length > 0, act: open || picks(g), info: INFO[g.k], why })}${open ? `<div class="pop">${items}</div>` : ''}</span>`;
    });
    const nT = modList.length + 4 + (V.devEnabled ? 1 : 0) + kinds.length;
    // The expansions' cards: every one I hold, in the colour of its deck. One that can't be played now is dimmed and says why when clicked.
    const DECKS = { science: 'science', trade: 'tradeTrack', politics: 'politics' };
    const held = (V.panels || []).flatMap(x => x.cards || []);
    const progCard = (c, d) => {
      if (c?.type === 'victoryPoint') return `<div class="stk" style="width:56px" title="${esc(L('{victoryPoint} card: hidden until you win'))}">${card(c.type, { w: 56, h: 80, count: c.count > 1 ? c.count : undefined, label: N(c.type) })}</div>`;
      const name = say(c ? c.name : d.label), text = say((c ? c.text : d.hint) || ''), ok = !!d && dok(d) && !pk;
      const why = ok ? '' : d && pk ? L('Finish what you are doing first.') : c?.why ? say(c.why) : myTurn() ? L('Nothing to use it on right now.') : L('You can play this on your own turn.');
      const face = c?.deck ? `<span class="rc deck" style="width:56px;height:80px;background:${TRACK_COLOR[c.deck]}"><i>${uiIcon(DECKS[c.deck], 32)}</i>${c.count > 1 ? `<b class="rc-n">${c.count}</b>` : ''}</span>` : c?.type ? card(c.type, { w: 56, h: 80, label: name, count: c.count > 1 ? c.count : undefined }) : card(null, { w: 56, h: 80, back: 'action', count: c?.count > 1 ? c.count : undefined });
      return `<button class="stk pcard ac ${ok ? 'can' : 'no'}" style="width:56px" data-a="${ok ? 'desc' : 'cantplay'}" ${ok ? `data-d="${regDesc(d)}"` : `aria-disabled="true" data-why="${esc(`${name}: ${text} ${why}`)}"`} title="${esc(`${name}: ${text}${why ? `\n${why}` : ''}`)}" aria-label="${esc(name)}">${face}${c?.type ? '' : `<span class="pl">${esc(name)}</span>`}</button>`;
    };
    const same = (c, d) => (c.type ? d.action.card === c.type : d.label === c.name);
    const progList = [...held.map(c => progCard(c, cardDescs.find(d => same(c, d)))), ...cardDescs.filter(d => !held.some(c => same(c, d))).map(d => progCard(null, d))];
    // Hand and tiles are diffed one element at a time: a turn usually changes a card count or a tile's state.
    const dealt = putList(el.hand, [...handList, ...(cardList.length || progList.length ? ['<i class="sep"></i>', ...cardList, ...progList] : [])]);
    const trade = tile('trade', '', uiIcon('trade', 34), L('Trade'), { on: V.phase !== 'over', act: tradeOpen });
    const dev = V.devEnabled ? tile('buydev', '', uiIcon('devCard', 34), N('devCard'), { on: !dw, badge: V.deckCount, cost: dc, why: dw, short: N('devCardShort') }) : '';
    const move = m.seafarers ? tile('moveship', '', uiIcon('ship', 34), L('Move {ship}'), { on: mv, act: mode?.kind === 'move', why: V.phase !== 'window' && !myTurn() ? L('not your turn') : tf.shipMoved ? L('already moved one this turn') : L('no {ship} can move'), info: rule('You do not need this to travel. Once per turn you may pick up {a:ship} at the open end of a line and place it on another legal edge.') }) : '';
    const end = tile('end', '', chev, L('End turn'), { on: endOk, pri: endOk, why: L('not your turn') });
    const cls = `b-acts ${nT > 9 ? 'sm' : ''}`;
    if (el.acts.className !== cls) el.acts.className = cls;
    putList(el.acts, [...modList, trade, dev, ...bb, move, end].filter(Boolean), `${modList.join('')}${trade}\n      ${dev}\n      ${bb.join('')}${move}\n      ${end}`);
    renderRisk();
    if (dealt || tiles !== nT) { tiles = nT; fitHand(); }
    const menu = el.bar.querySelector('.pop'), at = menu?.getBoundingClientRect?.(); // over the first or last button: not past the window's edge
    if (at) menu.style.marginLeft = `${Math.max(0, 6 - at.left) - Math.max(0, at.right - rootEl.getBoundingClientRect().right + 6)}px`;
  }

  // ---------- letting a bot play for me, or (the host) for someone else: in the gear menu ----------
  // In a ranked game it costs last place, so there only the host can, and only for someone who is gone.
  function botItems(b) {
    const seats = P.room.seats || [], on = me != null && V.phase !== 'over' && P.room.id !== 'PRACTICE', rk = !!P.room.ranked;
    const others = on && P.room.hostSeat === me ? seats.filter(s => s.seat !== me && !s.isBot && (!rk || s.left)) : [];
    return [...(on && !rk && !seats[me]?.isBot ? [{ label: L('Let a bot play for me'), onClick: () => send({ type: 'seat.away' }) }] : []),
      ...(others.length ? [{ label: L('Let a bot play for someone else'), onClick: () => setTimeout(() => openMenu(b, others.map(s => ({ label: s.name, onClick: () => send({ type: 'host.bot', seat: s.seat }) }))), 0) }] : [])];
  }

  // Slides on how this game's expansions work, as the game opens; my placement time waits meanwhile (server: seat.reading).
  let introAsked = false, introOpen = false;
  function intro(all) {
    introAsked = true;
    if (openIntro(V, rootEl, { all, onClose: () => { introOpen = false; send({ type: 'seat.reading', on: false }); } })) { introOpen = true; send({ type: 'seat.reading', on: true }); }
  }
  // The host can end a running game: everyone is back in the room with the same seats. Asked once more, because there is no way back.
  const endItem = (b) => (me != null && P.room.hostSeat === me && V.phase !== 'over' && !P.room.ranked ? [{ label: L('End the game, back to the room'), onClick: () => setTimeout(() => openMenu(b, [
    { label: L('Yes, end it for everyone'), onClick: () => send({ type: 'lobby.reset', stop: true }) }, { label: L('Keep playing'), onClick: () => {} }]), 0) }] : []);

  // ---------- a bot has my seat: I was away ----------
  function renderAway() {
    const on = me != null && !!P.room.seats?.[me]?.botFor && V.phase !== 'over';
    el.away.hidden = !on;
    put(el.away, on ? `<div><b>${L('A bot is playing for you.')}</b><button class="btn pri" data-a="back">${L('I\u2019m back')}</button></div>` : '');
  }

  // ---------- the cards stolen from me: they stay in a corner of the board until I roll again ----------
  // It goes with the turn it happened in, but stays at least ROB_SHOWN_MS: a bot's turn can be over in a moment.
  let robSeen = new Map(), robTimer = null;
  function renderRobbed() {
    const now = Date.now(), all = V.robbed || [], was = robSeen; robSeen = new Map();
    clearTimeout(robTimer);
    const list = all.filter(({ p, r, turn, n }, i) => {
      const k = `${i}|${turn}|${p}|${r}|${n || 1}`, at = was.get(k) ?? now; robSeen.set(k, at);
      return turn == null || turn === V.turn || now - at < ROB_SHOWN_MS;
    });
    if (list.some(x => x.turn != null && x.turn !== V.turn)) robTimer = setTimeout(() => { if (alive() && V) renderRobbed(); }, 1000);
    put(el.robbed, list.slice(-3).map(({ p, r, n, by }) => `<div class="rob">${by ? miniCard(r, n || 1, { w: 34, h: 48 }) : card(r, { w: 34, h: 48 })}<span>${esc(by ? L('{who} took this from you with {card}.', { who: nm(p), card: N(by) }) : L('{who} stole this from you.', { who: nm(p) }))}</span></div>`).join(''));
  }

  // ---------- every roll so far, newest first: evidence for complaints about the dice ----------
  // The row scrolls sideways (wheel, drag or swipe). The button opens a table: how often each number came, how often it should have, and how long ago.
  let rollsOpen = false;
  function renderRolls() {
    const list = V.rolls || [], at = el.rolls.querySelector('.rl-l')?.scrollLeft || 0;
    el.rolls.hidden = !list.length;
    if (put(el.rolls, `<button class="rl-b" data-a="rolls" aria-expanded="${rollsOpen}" title="${L('Dice statistics')}"><b>${L('Dice rolls:')}</b><i aria-hidden="true"></i></button><div class="rl-l" tabindex="0">${list.map(([p, n]) => `<span title="${esc(L('{who} rolls {n}.', { who: nm(p), n }))}">${n}</span>`).reverse().join(' ')}</div>${rollsOpen && list.length ? rollTable(list) : ''}`)) {
      const row = el.rolls.querySelector('.rl-l'); if (row && at > 0) row.scrollLeft = at;
      const t = rollsOpen && el.rolls.querySelector('.rl-t'), H = window.innerHeight && el.bar.getBoundingClientRect().top; // what is above my hand's bar
      if (t && H) { const b = el.rolls.getBoundingClientRect(); t.classList.toggle('up', b.bottom + t.offsetHeight > H && b.top > H - b.bottom); }
    }
  }
  function rollTable(list) {
    const rows = Array.from({ length: 11 }, (_, i) => i + 2).map(n => {
      const c = list.filter(x => x[1] === n).length, want = list.length * (6 - Math.abs(7 - n)) / 36, ago = c ? list.length - 1 - list.findLastIndex(x => x[1] === n) : null;
      return `<tr><th scope="row"${n === 6 || n === 8 ? ' class="hot"' : ''}>${n}</th><td><b>${c}</b></td><td>${want.toFixed(1)}</td><td>${ago ?? '\u2013'}</td></tr>`;
    });
    return `<div class="rl-t"><table><thead><tr><th scope="col">${L('Number')}</th><th scope="col">${L('Times rolled')}</th><th scope="col">${L('Expected')}</th><th scope="col">${L('Rolls since')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  }
  el.rolls.addEventListener('wheel', e => {
    const row = e.target.closest('.rl-l'); if (!row || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); row.scrollLeft += e.deltaY;
  }, { passive: false });
  el.rolls.addEventListener('pointerdown', e => {
    const row = e.pointerType === 'mouse' && e.button === 0 && e.target.closest('.rl-l'); if (!row) return; // a finger scrolls it by itself
    const x0 = e.clientX + row.scrollLeft, move = m => { const r = el.rolls.querySelector('.rl-l'); if (r) r.scrollLeft = x0 - m.clientX; };
    const end = () => { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); };
    document.addEventListener('pointermove', move); document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end);
  });

  // ---------- side tabs ----------
  let chatShown = null;
  function renderSide(force) {
    const exp = (V.panels || []).filter(x => !x.cards || me == null).map(x => renderPanel(x, V.players)).join('');
    let changed = put(el.exp, exp);
    if (el.exp.hidden !== !exp) { el.exp.hidden = !exp; el.right.classList.toggle('has-exp', !!exp); changed = true; }
    const chat = P.room.chat || [], opened = chatOpen && chatShown === false;
    if (chatOpen !== chatShown) { chatShown = chatOpen; el.chatbox.classList.toggle('shut', !chatOpen); changed = true; }
    // Unread: the messages after the last one seen. (Counting them won't do: the chat drops old ones past 100.)
    const msgKey = c => `${c.ts} ${c.seat} ${c.text}`;
    let at = chat.length - 1;
    while (at >= 0 && msgKey(chat[at]) !== chatSeen) at--;
    if (chatOpen && chat.length) { at = chat.length - 1; chatSeen = msgKey(chat[at]); }
    const un = chat.length - 1 - at;
    el.cbadge.hidden = un <= 0; if (el.cbadge.textContent !== String(un)) el.cbadge.textContent = un;
    if (put(el.msgs, chat.map(c => `<div class="ll"><b class="pn" style="--pc:${esc(pcol(c.seat))}">${esc(c.name)}</b> ${esc(c.text)}</div>`).join('')) || opened) el.msgs.scrollTop = el.msgs.scrollHeight;
    renderLog(force);
    toastNew();
    return changed;
  }

  // ---------- trade ----------
  const CLOCK = (id) => `\u0000clock${id}\u0000`;
  function renderTrade() {
    const offers = openOffers(), f = [];
    const mineOut = offers.filter(x => x.from === me), incoming = offers.filter(x => x.from !== me);
    const rs = resTypes();
    if (trayH) f.push(trayH);
    if (tradeOpen && me != null && !trayH) {
      const rates = V.rates || {}, hd = hand(), give = pt.give, get = pt.get;
      const myT = myTurn() && V.phase === 'main';
      const gT = rs.filter(r => give[r] > 0), xT = rs.filter(r => get[r] > 0);
      let credit = 0, bankOk = myT && gT.length > 0 && xT.length > 0;
      for (const r of gT) { const rt = rates[r] || 4; if (give[r] % rt) bankOk = false; credit += give[r] / rt; }
      if (credit !== sum(get) || rs.some(r => give[r] && get[r]) || (V.bank && xT.some(r => (V.bank[r] || 0) < get[r]))) bankOk = false;
      const pairedMe = !!(V.paired && V.paired.to === me);
      const fair = sum(give) && sum(get) && !rs.some(r => give[r] && get[r]) && rs.every(r => (give[r] || 0) <= (hd[r] || 0));
      const same = (a, b) => rs.every(r => (a[r] || 0) === (b[r] || 0));
      const dup = mineOut.some(x => same(x.give, give) && same(x.get, get));
      const full = mineOut.length >= OPEN_OFFER_CAP;
      const canOffer = myT && !pairedMe && fair && !dup && !full;
      const countering = counterFor != null && offers.some(x => x.id === counterFor);
      const note = countering ? '' : !myT ? L('Only on your turn.') : pairedMe ? L('Paired turn: {bank} and {harbor} trades only.')
        : full ? L('Offers at once: {n} at most.', { n: OPEN_OFFER_CAP }) : dup && fair ? L('You already offered that') : '';
      const go = countering ? `<button class="btn pri" data-a="docounter" ${fair ? '' : 'disabled'}>${L('Send counter-offer')}</button>`
        : `<button class="btn" data-a="dobank3" ${bankOk ? '' : 'disabled'}>${esc(N('bank'))}${gT.length === 1 ? ` ${rates[gT[0]] || 4}:1` : ''}</button>
          <button class="btn pri" data-a="dooffer" ${canOffer ? '' : 'disabled'} title="${L('Offer to everyone')}">${L('Offer')}</button>`;
      f.push(`<div class="tbox panel trade tray"><div class="tr-h"><b>${countering ? L('Counter-offer') : L('Trade')}</b><button class="mini" data-a="tclose" aria-label="${L('Close')}">x</button></div>
        <div class="tr-body"><div class="tr-rows">
          <div class="tr-row"><b class="tr-l">${L('You get')}</b>${rs.map(r => bankCard(r, get[r] || 0, 'tp', 'tm', 'data-k="get"')).join('')}</div>
          <div class="tr-row"><b class="tr-l">${L('You give')}</b><div class="tr-sel">${selRow(give, 'give')}</div></div>
        </div><div class="tr-go col">
          ${go}
        </div></div>${note ? `<p class="dim">${esc(note)}</p>` : ''}</div>`);
    }
    // Trade offers go to everyone, and the player on turn can have several open. Each player accepts, declines
    // or counters each one (and can change it while it is up); the offerer picks a partner from those who said
    // yes. Each offer has its own bar for the answer window and grace.
    const delays = {};
    const clockOf = (tr) => {
      const tw = tradeWindow(tclock, V, Date.now(), tr.id);
      if (!tw || tw.left == null) return '';
      delays[tr.id] = `-${((tw.total - tw.left) / 1000).toFixed(2)}s`;
      return `<div class="tr-clock ${tw.kind}" style="animation-duration:${tw.total}ms;animation-delay:${CLOCK(tr.id)}"></div>`;
    };
    const cost = o => Object.entries(o || {}).filter(([, n]) => n).map(([r, n]) => miniCard(r, n, { w: 34, h: 48 })).join('');
    const small = o => Object.entries(o || {}).filter(([, n]) => n).map(([r, n]) => miniCard(r, n, { w: 22, h: 31 })).join('');
    // Every deal reads the same everywhere, from my side and as in the trade menu: first what I get, then what I give.
    const deal = (get, give, cards) => `<span class="deal"><span class="dl"><small>${L('You get')}</small><span>${cards(get)}</span></span><span class="dl"><small>${L('You give')}</small><span>${cards(give)}</span></span></span>`;
    // Every row of my offer has its place and size from the start: an answer must not move another one under the pointer.
    if (me != null) for (const tr of mineOut) {
      const rows = V.players.map((_, i) => i).filter(i => i !== me).map(i => {
        const r = tr.responses?.[i], c = r === 'counter' && tr.counters?.[i];
        const st = r === 'accept' ? 'yes' : r === 'decline' ? 'no' : c ? 'ctr' : 'wait';
        const lab = { yes: L('Yes'), no: L('No'), ctr: L('Counter-offer'), wait: '\u2026' }[st];
        const can = st === 'yes' || st === 'ctr';
        return `<button class="who st-${st}" data-a="confirm" data-d="${i}" data-id="${tr.id}" data-deal="${can ? esc(JSON.stringify(c ? { give: c.give, get: c.get } : { give: tr.give, get: tr.get })) : ''}" ${can ? '' : 'disabled'} title="${can ? esc(L('Trade with {who}', { who: nm(i) })) : esc(nm(i))}"><span class="b-dot" style="background:${esc(pcol(i))}"></span><b>${esc(nm(i))}</b>${c ? `<span class="ctr" aria-label="${L('Counter-offer')}">${deal(c.get, c.give, small)}</span>` : `<span class="st">${lab}</span>`}<span class="go"${can ? '' : ' hidden'}>${L('Trade')}</span></button>`;
      }).join('');
      const anyYes = Object.values(tr.responses || {}).some(r => r === 'accept' || r === 'counter');
      f.push(`<div class="tbox panel offer-out"><div class="oh"><b>${L('Your offer')}</b><div class="row">${deal(tr.get, tr.give, cost)}</div><button class="btn small" data-a="tcancel" data-id="${tr.id}">${L('Cancel')}</button></div>${clockOf(tr)}
        <div class="who-list">${rows}</div>${`<p class="lock${anyYes ? '' : ' off'}">${L('Press “{what}” to make the deal.', { what: L('Trade') })}</p>`}</div>`);
    }
    if (!incoming.length) heard.clear();
    const said = [];
    if (me != null) for (const tr of incoming) {
      const r = tr.responses?.[me], mine = r === 'counter' && tr.counters?.[me];
      const canPay = rs.every(x => (hand()[x] || 0) >= (tr.get[x] || 0));
      // A new offer slides in with a short lantern glow (once per offer) and is read out to screen readers.
      const fresh = !heard.has(tr.id);
      if (fresh) {
        heard.add(tr.id);
        const words = o => Object.entries(o || {}).filter(([, n]) => n).map(([x, n]) => L('{n} {what}', { n, what: N(x, n) })).join(', ');
        said.push(L('{who} offers {cards} for {cards2}.', { who: nm(tr.from), cards: words(tr.give), cards2: words(tr.get) }));
      }
      const id = `data-id="${tr.id}"`;
      f.push(`<div class="tbox panel offer-in${fresh ? ' arrive' : ''}"><div class="oh"><b>${esc(L('{who} offers', { who: nm(tr.from) }))}</b><div class="row">${deal(tr.give, tr.get, cost)}</div></div>${clockOf(tr)}
        <div class="row ans"><button class="btn pri${r === 'accept' ? ' on' : ''}" data-a="accept" ${id} ${canPay ? '' : 'disabled'}>${L('Accept')}</button><button class="btn${r === 'decline' ? ' on' : ''}" data-a="decline" ${id}>${L('Decline')}</button><button class="btn${mine ? ' on' : ''}" data-a="counter" ${id}>${L('Counter-offer')}</button></div>
        ${mine ? `<div class="row dim">${L('Your counter-offer:')} ${deal(mine.give, mine.get, small)}</div>` : incoming.length === 1 ? `<p class="dim${r ? '' : ' off'}">${L('You can change your answer while the offer is up.')}</p>` : ''}</div>`);
    }
    if (said.length) el.say.textContent = said.join(' ');
    let over = '';
    if (V.phase === 'over') {
      const res = P.room.ranked && P.room.ranked.result;
      const rkDelta = i => { const x = res && res[i]; if (!x) return ''; const d = x.after - x.before; return ` <a class="rk-d ${d >= 0 ? 'up' : 'down'}" href="/profile/${encodeURIComponent(x.pid)}" title="${L('Rating')}">${x.after} <small>${d >= 0 ? '+' : '−'}${Math.abs(d)}</small></a>`; };
      over = overHtml(V, me, { nm, pcol, icon, delta: rkDelta, host: P.room.hostSeat === me, off: overOff });
      if (!cheered && me != null && V.winner === me && !reduced()) confetti(rootEl);
      cheered = true;
    }
    put(el.over, over); // above everything, the bar too
    // The clock's delay changes every update; the panel is rebuilt (and the delay recomputed) only when something else changed.
    const h = f.join('');
    if (el.float.__k !== h) { const was = tradeSpots(); el.float.__k = h; put(el.float, h.replace(/\u0000clock(\d+)\u0000/g, (_, id) => delays[id] || '0s')); noteMoved(was); }
  }
  // A trade button that has just moved, that stands for other cards now (a yes became a counteroffer), or that came up where another one was, takes no click for a moment: the click was meant for what was there before.
  const MOVED_MS = 600, moved = new Map();
  const spotKey = b => `${b.dataset.a}|${b.dataset.id}|${b.dataset.d}`;
  function tradeSpots() {
    const m = new Map();
    for (const b of el.float.querySelectorAll('.offer-out [data-a],.offer-in [data-a]')) { const r = b.getBoundingClientRect(); m.set(spotKey(b), { l: r.left, t: r.top, r: r.right, b: r.bottom, live: !b.disabled, deal: b.dataset.deal }); }
    return m;
  }
  function noteMoved(was) {
    const now = Date.now();
    for (const [k, t] of moved) if (now - t > MOVED_MS) moved.delete(k);
    for (const [k, p] of tradeSpots()) for (const [o, q] of was) {
      if ((o !== k || q.deal !== p.deal) && q.live && p.l < q.r - 1 && q.l < p.r - 1 && p.t < q.b - 1 && q.t < p.b - 1) { moved.set(k, now); break; }
    }
  }

  // ---------- events ----------
  const adj = (o, r, d, max) => { o[r] = Math.max(0, Math.min(max ?? 99, (o[r] || 0) + d)); };
  rootEl.addEventListener('click', e => {
    if (!alive()) return;
    if (popK != null && !e.target.closest('.pop,[data-a="pop"]')) { popK = null; render(); }
    if (e.target.classList.contains('g-center') && drawerOpen()) return setDrawer(false);
    const b = e.target.closest('[data-a]'); if (!b || b.disabled || !V) return;
    if (Date.now() - (moved.get(spotKey(b)) || 0) < MOVED_MS) return;
    const a = b.dataset.a, d = b.dataset.d, keep = render, tid = b.dataset.id != null ? +b.dataset.id : undefined;
    switch (a) {
      case 'drawer': return setDrawer(!drawerOpen());
      case 'back': return send({ type: 'seat.back' });
      case 'gear': {
        const on = !!P.room.bankCounts, host = me != null && P.room.hostSeat === me;
        return openMenu(b, [{ label: L('Points'), onClick: () => togglePoints(b, V) }, ...(host ? [{ label: `${on ? L('Hide {bank} counts') : L('Show {bank} counts')} ${L('(for everyone)')}`, onClick: () => send({ type: 'host.bankCounts', on: !on }) }] : []), ...(me != null ? [{ label: fly.on ? L('Turn off flying cards') : L('Turn on flying cards'), onClick: () => { fly.on = !fly.on; } }] : []), ...(Object.values(V.config.modules).some(Boolean) ? [{ label: L('How the expansions work'), onClick: () => intro(true) }] : []), ...botItems(b), ...endItem(b), { label: L('Chat rules'), onClick: openChatRules }, { label: L('Home'), onClick: () => { location.href = '/'; } }]);
      }
      case 'book': return openRules(V);
      case 'devbook': return openRules(V, 'base', '{devCard+s}');
      case 'info': return togglePoints(b, V);
      case 'vp': return openText(b, pointsText(+d));
      case 'overhide': overOff = !overOff; return render();
      case 'rolls': rollsOpen = !rollsOpen; return renderRolls();
      case 'chatfold': chatOpen = !chatOpen; return render();
      case 'rematch': return send({ type: 'lobby.reset' });
      case 'roll': return send({ type: 'roll' });
      case 'end': cancelAll(); return send({ type: 'endTurn' });
      case 'build': mode = mode?.kind === d ? null : { kind: d }; return keep();
      case 'moveship': mode = mode?.kind === 'move' ? null : { kind: 'move', from: null }; return keep();
      case 'rconfirm': { const hx = rsel; rsel = null; return hx == null ? keep() : send({ type: 'moveRobber', hex: hx }); }
      case 'rcancel': rsel = null; return keep();
      case 'undo': return undo();
      case 'edge': { const at = esel; esel = null; if (at != null) (V.phase === 'setup' ? placeFirst : buildFree)(d, at); return keep(); }
      case 'cancel': cancelAll(); return keep();
      case 'buydev': return send({ type: 'buyDev' });
      case 'cantplay': return toast(b.dataset.why);
      case 'play':
        if (d === 'yearOfPlenty' || d === 'monopoly') { mode = { kind: d === 'yearOfPlenty' ? 'yop' : 'monopoly' }; pick = { key: '', sel: {} }; return keep(); }
        return send({ type: 'playDev', card: d });
      case 'pp': case 'pm': {
        const tot = +b.dataset.t;
        const cap = pickFrom === 'hand' ? hand()[d] : pickFrom === 'bank' ? V.bank[d] : 99;
        if (a === 'pp' && sum(pick.sel) >= tot) return; adj(pick.sel, d, a === 'pp' ? 1 : -1, cap); return keep();
      }
      case 'discard': return send({ type: 'discard', cards: { ...pick.sel } });
      case 'gold': return send({ type: 'chooseGold', cards: { ...pick.sel } });
      case 'yop': { const c = { ...pick.sel }; mode = null; return send({ type: 'playDev', card: 'yearOfPlenty', cards: c }); }
      case 'mono': mode = null; return send({ type: 'playDev', card: 'monopoly', res: d });
      case 'pkcards': return advance(Object.fromEntries(Object.entries(pick.sel).filter(([, n]) => n > 0)));
      case 'pkopt': { const cp = curPick(), opts = cp.options || V.players.map((_, i) => i).filter(i => i !== me); return advance(oid(opts[+d])); }
      case 'pop': popK = popK === d ? null : d; return keep();
      case 'desc': popK = null; return startDesc(descs[+d]);
      case 'steal': return send({ type: 'steal', victim: +d });
      case 'skip': return send({ type: 'skip' });
      case 'wdone': mode = null; return send({ type: 'windowDone' });
      case 'trade': tradeOpen = true; return keep();
      case 'tclose': dropCounter(); tradeOpen = false; counterFor = null; pt = { give: {}, get: {} }; return keep();
      case 'handgive': tradeOpen = true; if ((hand()[d] || 0) > (pt.give[d] || 0)) pt.give[d] = (pt.give[d] || 0) + 1; return keep(); // a card in hand opens the trade with it on my side
      case 'hsel': {
        const hs = handSel(); if (!hs) return;
        const left = (hand()[d] || 0) - (hs.sel[d] || 0);
        if (left <= 0 || (hs.types && !hs.types.includes(d)) || (hs.total != null && sum(hs.sel) >= hs.total)) return;
        hs.sel[d] = (hs.sel[d] || 0) + 1; return keep();
      }
      case 'hun': { const o = b.dataset.k === 'give' ? pt.give : pick.sel; if (o[d] > 0) o[d]--; return keep(); }
      case 'dobank3': {
        const clean = o => Object.fromEntries(Object.entries(o).filter(([, n]) => n > 0));
        send({ type: 'bankTrade', give: clean(pt.give), get: clean(pt.get) }); pt = { give: {}, get: {} }; return keep();
      }
      case 'tp': case 'tm': { const o = pt[b.dataset.k]; adj(o, d, a === 'tp' ? 1 : -1, b.dataset.k === 'give' ? hand()[d] : 9); return keep(); }
      case 'dooffer': { // the panel stays open with the same cards to give, ready for another offer
        const clean = o => Object.fromEntries(Object.entries(o).filter(([, n]) => n > 0));
        send({ type: 'offerTrade', give: clean(pt.give), get: clean(pt.get) });
        pt = { give: { ...pt.give }, get: {} }; return keep();
      }
      case 'counter': { // open the trade panel with the offer turned around, ready to edit
        const tr = openOffers().find(x => x.id === tid) || V.trade; if (!tr) return;
        const hd = hand();
        counterFor = tr.id; tradeOpen = true; send({ type: 'holdTrade', id: tr.id }); // more time to write it
        pt = { give: Object.fromEntries(Object.entries(tr.get).map(([r, n]) => [r, Math.min(n, hd[r] || 0)])), get: { ...tr.give } };
        keep(); el.float.querySelector('.trade')?.scrollIntoView({ block: 'nearest' }); return; // small screens: bring the form into view
      }
      case 'docounter': {
        const clean = o => Object.fromEntries(Object.entries(o).filter(([, n]) => n > 0));
        send({ type: 'counterTrade', id: counterFor, give: clean(pt.give), get: clean(pt.get) });
        pt = { give: {}, get: {} }; tradeOpen = false; counterFor = null; return keep();
      }
      case 'accept': return send({ type: 'respondTrade', accept: true, id: tid });
      case 'decline': return send({ type: 'respondTrade', accept: false, id: tid });
      case 'confirm': return send({ type: 'confirmTrade', with: +d, id: tid, ...JSON.parse(b.dataset.deal || '{}') }); // with the cards I see: nothing else may change hands
      case 'tcancel': return send({ type: 'cancelTrade', id: tid });
    }
  });
  let lp = null;
  rootEl.addEventListener('touchstart', e => { const t = e.target.closest('.tile'); if (t) lp = setTimeout(() => { t.classList.add('lp'); setTimeout(() => t.classList.remove('lp'), 2500); }, 450); }, { passive: true });
  rootEl.addEventListener('touchend', () => clearTimeout(lp));
  rootEl.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el.dice && el.dice.dataset.a) { e.preventDefault(); send({ type: 'roll' }); } else if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.a === 'devbook') { e.preventDefault(); openRules(V, 'base', '{devCard+s}'); } });
  el.form.addEventListener('submit', e => {
    e.preventDefault(); const i = el.form.querySelector('input'), v = i.value.trim();
    const go = () => { send({ type: 'chat', text: v }); i.value = ''; };
    if (v) { if (location.pathname.startsWith('/practice')) go(); else beforeChat(go); } // in practice nobody else reads it
  });
  document.addEventListener('keydown', function onKey(e) {
    if (!alive()) return document.removeEventListener('keydown', onKey);
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && V?.canUndo && !e.target.closest?.('input,textarea')) { e.preventDefault(); return undo(); }
    if (!rootEl.isConnected || e.key !== 'Escape') return;
    if (popK != null) popK = null; else if (drawerOpen()) setDrawer(false); else if (tradeOpen) { dropCounter(); tradeOpen = false; counterFor = null; pt = { give: {}, get: {} }; } else cancelAll();
    if (V) render();
  });

  function undo() { if (!V?.canUndo) return; mode = null; esel = null; send({ type: 'undo' }); }

  function render(force) {
    if (!V) return;
    me = V.you ?? P.you ?? null;
    if (mode && !(mode.kind === 'yop' || mode.kind === 'monopoly' ? canPlayCard() : canBuildNow())) mode = null;
    if (pk && (me == null || pk.at !== moment())) pk = null;
    // The choice goes when its edge no longer takes both (the clock moved for you, or the turn ended).
    if (esel != null && !(myTurn() && (V.phase === 'roadBuilding' || (V.phase === 'setup' && V.pending.step === 'road')) && legalRoads(V, me).includes(esel) && legalShips(V, me).includes(esel))) esel = null;
    descs = [];
    const hd0 = hand();
    for (const r in pt.give) pt.give[r] = Math.min(pt.give[r], hd0[r] || 0);
    if (counterFor != null && !openOffers().some(x => x.id === counterFor)) { counterFor = null; tradeOpen = false; pt = { give: {}, get: {} }; }
    // My turn is over: the trade menu goes with my offers. Opened in somebody else's turn, to get ready, it stays.
    const turnNow = myTurn() ? `${V.turn} ${me}` : null;
    if (turnSeen != null && turnNow !== turnSeen && tradeOpen && counterFor == null) { tradeOpen = false; pt = { give: {}, get: {} }; }
    turnSeen = turnNow;
    const back = keepFocus();
    // Side first: the log reads its scroll position before anything else is written.
    const side = renderSide(force);
    if (renderPlayers() || side || sideSig === null) { sideSig = 1; fitSide(); }
    el.undo.hidden = !V.canUndo;
    renderStatus(); armNudge(); renderAway(); renderRisk(); renderRobbed(); renderRolls(); renderPlayed(); renderDice(); tick(); renderPrompt(); renderBar(); renderTrade(); renderGain(); clearBoard();
    board.render(V, ctx().hl);
    back();
  }
  // Redrawing replaces buttons. If the focused one was replaced, the focus moves to its new copy, so playing
  // with the keyboard doesn't start over from the top of the page after every move.
  function keepFocus() {
    const a = document.activeElement;
    if (!a || a === document.body || !rootEl.contains(a)) return () => {};
    const keys = ['a', 'd', 'k', 'id', 'hl'].filter(k => a.dataset[k] != null);
    if (!keys.length) return () => {};
    const sel = keys.map(k => `[data-${k}="${CSS.escape(a.dataset[k])}"]`).join('');
    const text = a.dataset.a === 'desc' ? a.textContent : null; // these are numbered by position, which shifts
    return () => {
      if (a.isConnected) return;
      const n = rootEl.querySelector(sel);
      if (n && (text == null || n.textContent === text)) n.focus({ preventScroll: true });
    };
  }
  return { update(payload) { P = payload; P.__rx = Date.now(); if (payload.view && payload.view.phase !== 'robber') rsel = null; V = payload.view; if (V) render(); if (V && !introAsked) { introAsked = true; if (me != null && V.phase === 'setup') intro(false); } } };
}
