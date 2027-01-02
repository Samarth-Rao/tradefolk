// The replay of a finished game at this table: the game screen with nobody playing, and a bar to go through the moves.
// Everyone's cards are shown; the game is over.
import { applyAction, viewFor } from '/shared/engine.js';
import { createReplay } from '/shared/replay.js';
import { mountGame } from './game.js';
import { card } from './cards.js';
import { TRACK_COLOR } from './glyph.js';
import { say } from './say.js';
import { L } from './i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d) => `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="currentColor"/></svg>`;
const ICON = { first: 'M3 3h3v14H3zM17 3v14L7 10z', turnBack: 'M10 3v14L1 10zM19 3v14l-9-7z', back: 'M14 3v14L5 10z', play: 'M5 2v16l12-8z', pause: 'M4 3h4v14H4zM12 3h4v14h-4z', on: 'M6 3v14l9-7z', turnOn: 'M1 3v14l9-7zM10 3v14l9-7z', final: 'M14 3h3v14h-3zM3 3v14l10-7z' };
const STEP_MS = 800;

/** data: { start, moves }. Returns { close }, which also runs onClose. */
export function openReplay(data, { onClose }) {
  const root = document.createElement('div'); root.id = 'replay'; root.className = 'replaying';
  document.querySelector('#game').after(root);
  const game = mountGame(root, { send() {}, toast() {} }), play = createReplay(data.start, data.moves, applyAction);
  const names = data.start.players.map((p) => p.name), room = { id: 'REPLAY', hostSeat: -1, started: true, bankCounts: true, chat: [], config: data.start.config, seats: data.start.players.map((p, i) => ({ seat: i, name: p.name, color: p.color, isBot: p.isBot, connected: true })) };
  const bar = document.createElement('div'); bar.className = 'g-replay'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', L('Replay'));
  const btn = (k, label) => `<button class="btn small" type="button" data-r="${k}" title="${esc(label)}" aria-label="${esc(label)}">${svg(ICON[k])}</button>`;
  bar.innerHTML = `<div class="rp-c">${btn('first', L('To the start'))}${btn('turnBack', L('Previous turn'))}${btn('back', L('Previous move'))}<button class="btn small pri" type="button" data-r="play"></button>${btn('on', L('Next move'))}${btn('turnOn', L('Next turn'))}${btn('final', L('Final board'))}
    <input type="range" min="0" max="${play.last}" value="0" aria-label="${esc(L('Replay'))}"><span class="rp-t"></span><button class="btn small" type="button" data-r="close">${esc(L('Back to the table'))}</button></div>
    ${play.broken ? `<p class="rp-n">${esc(L('The rules have changed since this game, so it can only be shown up to here.'))}</p>` : ''}<div class="rp-h"></div>`;
  root.append(bar);
  const $ = (q) => bar.querySelector(q), range = $('input'), playBtn = $('[data-r=play]');
  let at = 0, timer = null;
  const count = (n) => (n > 1 ? n : undefined), mini = ([k, n]) => card(k, { w: 24, h: 33, count: count(n) });
  const hand = (v) => Object.entries(v.hand || {}).filter(([, n]) => n > 0).map(mini).join('')
    + Object.entries((v.dev || []).reduce((o, d) => ({ ...o, [d.type]: (o[d.type] || 0) + 1 }), {})).map(mini).join('')
    + (v.panels || []).flatMap((x) => x.cards || []).map((c) => (c.deck ? `<span class="rp-k" style="background:${TRACK_COLOR[c.deck]}" title="${esc(say(c.text || ''))}">${esc(say(c.name))}${c.count > 1 ? ` ${c.count}` : ''}</span>` : mini([c.type, c.count]))).join('');
  function show(i) {
    at = Math.max(0, Math.min(play.last, i));
    const s = play.at(at), { turn } = play.steps[at];
    game.update({ room, you: null, view: structuredClone(viewFor(s, null)), timer: null });
    range.value = at;
    $('.rp-t').textContent = s.phase === 'setup' ? L('Setup') : L('Turn {a} of {b}', { a: turn, b: play.turns });
    $('.rp-h').innerHTML = names.map((n, p) => `<span class="rp-p${p === s.current ? ' on' : ''}" style="--pc:${esc(data.start.players[p].color)}"><b>${esc(n)}</b>${hand(viewFor(s, p))}</span>`).join('');
    const h = $('.rp-h'); h.style.minHeight = `${Math.max(parseFloat(h.style.minHeight) || 0, h.offsetHeight)}px`; // it only grows, or the board would change size from move to move
    if (at === play.last) run(false);
  }
  function run(on) {
    clearInterval(timer); timer = on ? setInterval(() => show(at + 1), STEP_MS) : null;
    const label = on ? L('Pause') : L('Play the moves');
    playBtn.innerHTML = svg(ICON[on ? 'pause' : 'play']); playBtn.title = label; playBtn.setAttribute('aria-label', label);
  }
  const go = { first: () => show(0), turnBack: () => show(play.turnAt(at, -1)), back: () => show(at - 1), on: () => show(at + 1), turnOn: () => show(play.turnAt(at, 1)), final: () => show(play.last), close,
    play: () => { const on = !timer; if (on && at === play.last) show(0); run(on); } };
  bar.addEventListener('click', (e) => { const k = e.target.closest('[data-r]')?.dataset.r; if (!k) return; if (k !== 'play') run(false); go[k](); });
  range.addEventListener('input', () => { run(false); show(+range.value); });
  const keys = (e) => {
    if (e.target.closest?.('input, textarea, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = { ArrowLeft: 'back', ArrowRight: 'on' }[e.key]; if (k) { e.preventDefault(); run(false); go[k](); }
  };
  addEventListener('keydown', keys);
  let open = true;
  function close() {
    if (!open) return; open = false;
    run(false); removeEventListener('keydown', keys);
    root.hidden = true; setTimeout(() => root.remove()); // hidden first: the game screen hands the page back when it sees that
    onClose?.();
  }
  run(false); show(0);
  return { close };
}
