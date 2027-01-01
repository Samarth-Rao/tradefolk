// Offline practice: the whole engine + bots run in the browser. Saved to localStorage so you can resume.
import { createGame, drawFirst, applyAction, viewFor, whoMustAct, fallbackAction } from '/shared/engine.js';
import { botStart, DEFAULT_BOT, isSam, samReady } from '/shared/bot-classic.js';
import { think } from '/shared/think.js';
import { PLAYER_COLORS } from '/shared/constants.js';
import { decisionKey, timeLimit, deadline } from '/shared/timers.js';
import { tradeTick, holdCancel, holdConfirm, secondOffer } from '/shared/trade-clock.js';
import { mountGame } from './game.js';
import { mountSandbox } from './sandbox.js';

const PRACTICE = 'hx_practice', SANDBOX = 'hx_sandbox'; // the sandbox has its own save, so it never replaces a practice game
const BOT_NAMES = ['Ada', 'Brom', 'Cass', 'Dov', 'Eli', 'Fen', 'Gus'];

export const hasSavedPractice = () => { try { const s = JSON.parse(localStorage.getItem(PRACTICE)); return !!(s && s.phase !== 'over'); } catch { return false; } };

export function startPractice(root, { name, bots, config, resume, toast, level = DEFAULT_BOT, sandbox = false }) {
  const KEY = sandbox ? SANDBOX : PRACTICE;
  let s = null;
  if (resume) { try { s = JSON.parse(localStorage.getItem(KEY)); } catch { s = null; } }
  if (!s) {
    const me = String(name || 'Player').trim().replace(/\s+/g, '\u00a0'); // no-break spaces keep a name whole when SamBot reads the log
    const players = [{ name: me, color: PLAYER_COLORS[0].hex }];
    const names = BOT_NAMES.filter((n) => `bot ${n}`.toLowerCase() !== me.replace(/\s/g, ' ').toLowerCase()); for (let i = names.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [names[i], names[j]] = [names[j], names[i]]; }
    for (let i = 0; i < bots; i++) players.push({ name: 'Bot ' + (names[i] || 'Hal'), color: PLAYER_COLORS[i + 1].hex, isBot: true });
    s = createGame(config, players, Math.random, { first: sandbox ? 0 : drawFirst(players.length) });
    s.botLevel = level;
    if (sandbox) { // straight to my turn: the opening pieces are placed, and nothing runs out of time
      for (let i = 0; s.phase === 'setup' && i < 99; i++) { const p = whoMustAct(s)[0]; if (applyAction(s, p, fallbackAction(s, p)).error) break; }
      s.config.timer = 'off'; s.botsWait = true;
    }
  }
  level = s.botLevel || level; // a resumed game keeps its bots' strength (older saves don't have it)
  window.__hx = s; // handy for debugging in the console
  const gameId = 'practice:' + Date.now().toString(36); // keeps SamBot's per-game memory apart
  const chat = [];
  let bankCounts = false;
  let dead = false, timer = null, thinking = false;
  // SamBot comes with the first game that needs it. If it can't be fetched, its level plays as the Classic hard bot.
  let samComing = isSam(level) && !samReady() ? import('/shared/bot.js').catch((e) => console.error('SamBot did not load', e)).then(() => { samComing = null; schedule(); }) : null;
  const room = () => ({ id: 'PRACTICE', hostSeat: 0, config: s.config, started: true, bankCounts, chat,
    seats: s.players.map((p, i) => ({ seat: i, name: p.name, color: p.color, isBot: i > 0, connected: true })) });
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* quota */ } };
  let clk = { key: null, start: Date.now() };
  const timerInfo = () => {
    const key = decisionKey(s); if (key !== clk.key) clk = { key, start: Date.now() };
    const total = timeLimit(s, s.config.timer ?? 'normal');
    return total ? { endsAt: clk.start + total, total, now: Date.now() } : null;
  };
  const render = () => { if (!dead) api.update({ room: room(), you: 0, view: viewFor(s, 0), timer: timerInfo() }); };
  const tclock = {};
  let reading = false; // the slides on the expansions are open: my placement time waits
  const expiry = setInterval(() => {
    if (dead) return clearInterval(expiry);
    if (s.phase === 'over') return;
    let moved = false;
    // Trade offers: silent players are declined, and an offer nobody wants is withdrawn after a grace period.
    for (const [p, a] of tradeTick(tclock, s)) if (!applyAction(s, p, a).error) moved = true;
    // The game never waits forever: your default move when time runs out (or after the safety net with timers off).
    timerInfo();
    if (reading && s.phase === 'setup') clk.start = Date.now();
    const lim = deadline(s, s.config.timer ?? 'normal');
    if (!sandbox && lim && Date.now() >= clk.start + lim && whoMustAct(s).includes(0)) {
      const fb = fallbackAction(s, 0); if (fb && !applyAction(s, 0, fb).error) moved = true;
    }
    if (moved) { save(); render(); schedule(); }
  }, 1000);
  const send = (a) => {
    if (a.type === 'host.bankCounts') { bankCounts = !!a.on; render(); return; }
    if (a.type === 'chat') { chat.push({ seat: 0, name: s.players[0].name, text: String(a.text).slice(0, 300), ts: Date.now() }); render(); return; }
    if (a.type === 'lobby.reset') { localStorage.removeItem(KEY); location.href = sandbox ? '/practice?sandbox' : '/practice'; return; }
    if (a.type === 'seat.reading') { reading = a.on; clk.start = Date.now(); render(); return; }
    if (a.type.startsWith('host.') || a.type.startsWith('lobby.')) return;
    const r = applyAction(s, 0, a);
    if (r.error) toast(r.error);
    save(); render(); schedule();
  };
  const api = mountGame(root, { send, toast });
  const panel = sandbox ? mountSandbox({ state: () => s, toast, restart: () => send({ type: 'lobby.reset' }), changed: () => { s.v++; save(); render(); schedule(); } }) : null;
  function schedule() {
    if (timer || thinking || dead || samComing) return;
    timer = setTimeout(() => { timer = null; step(); }, 550);
  }
  function step() {
    if (dead || s.phase === 'over') return;
    if (sandbox && s.botsWait) { passBots(); return; }
    // With trade offers open, bots that still owe an answer go before the player who made them.
    const who = whoMustAct(s), from = s.phase === 'main' && s.trades?.length ? s.current : null;
    const p = (from != null ? who.filter((i) => i !== from).concat(who.includes(from) ? [from] : []) : who).find((i) => i !== 0);
    if (p === undefined) return;
    const v0 = s.v, ask = () => botStart(viewFor(s, p), p, level, { gameId });
    let job = { act: null, done: true };
    try { job = ask(); } catch (e) { console.error(e); }
    thinking = true; // the strongest bot takes a second or so for a close move; the page stays alive meanwhile
    think(job, () => !dead && s.v === v0, (a) => { thinking = false; play(p, a, ask); }, () => { thinking = false; schedule(); });
  }
  // Sandbox with bots that only watch: they answer no to offers, do what they must and hand the turn on.
  function passBots() {
    const p = whoMustAct(s).find((i) => i !== 0);
    if (p === undefined) return;
    const a = fallbackAction(s, p);
    if (!a || applyAction(s, p, a).error) return;
    save(); render(); schedule();
  }
  function play(p, a, ask) {
    let r = { error: 'none' };
    try {
      const held = a && a.type === 'cancelTrade' && holdCancel(tclock, s, p, Date.now(), undefined, a.id ?? null, !!a.now) // I can still answer
        || a && a.type === 'confirmTrade' && holdConfirm(tclock, s, p); // I am reading it or writing a counteroffer
      if (a && (a.type === 'wait' || held)) { timer = setTimeout(() => { timer = null; step(); }, 500); return; } // waiting on answers to its offer
      if (a) r = applyAction(s, p, a);
      secondOffer(a, r, () => ask().act, (b) => applyAction(s, p, b));
    } catch (e) { console.error(e); }
    if (r.error) { const fb = fallbackAction(s, p); if (fb) applyAction(s, p, fb); }
    save(); render(); schedule();
  }
  render(); schedule();
  return { stop() { dead = true; panel?.remove(); clearTimeout(timer); clearInterval(expiry); } };
}
