// Lets a helper program on the owner's computer do SamBot's thinking (scripts/bot-helper.js). The game stays here: the
// helper only answers "what would this bot play?". It calls us, never the other way: one open stream brings it questions,
// and each answer is a POST. Off unless BOT_HELPER_KEY (32 characters or more) or its fingerprint is set.
//
// It is only a bonus. Nobody connected, an answer that is late, lost, broken or illegal: server/bots.js asks the server's
// own SamBot, as it does without a helper. After such a failure the helper rests for a while, so it can't slow a table again and again.
// What it is told: the seat's view as the server's own thread gets it, with P0, P1 ... for names and a random id for the game.
import crypto from 'node:crypto';
import { clean } from './game-log.js';
import { allow } from './security.js';
import { boardText } from './board-text.js';

const MAX_UNSENT = 1 << 20, MAX_BOARDS = 500, MAX_ANSWER = 16384, MAX_ACT = 4096, MAX_NOTES = 12000, MIN_KEY = 32;
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A seat's view without anybody's name. The bot reads the log, so the names there become P0, P1 ... in the places where the game writes them.
 *  With notes (bots.js): those instead, their log the same way. */
export function nameless(view, notes) {
  const names = view.players.map((pl) => pl.name), P = new Map(names.map((n, i) => [n, 'P' + i]));
  const any = names.slice().sort((a, b) => b.length - a.length).map(esc).join('|'); // the longest first: Al is not Al B
  const first = new RegExp(`^(🏆 |Stalemate: )?(${any})(?=[ ']|$)`), later = new RegExp(`( (?:with|from|to|of|by) )(${any})(?=[ .,!']|$)`, 'g'), list = new RegExp(`(, )(${any})(?=[,!])`, 'g');
  const swap = (_, before, n) => (before || '') + P.get(n);
  const line = (e) => {
    const text = String(e.text), m = e.p == null ? null : first.exec(text), at = m ? m[0].length : 0;
    const rest = text.slice(at).replace(later, swap);
    return { ...e, text: (m ? swap(...m) : '') + (e.p == null ? rest.replace(list, swap) : rest) };
  };
  // Choices that are a player are labelled with the name; the bot needs the labels' numbers, never the sentences.
  const plain = (v, k) => (typeof v === 'string' ? (k === 'text' ? '' : k === 'label' && P.has(v) ? P.get(v) : v) : Array.isArray(v) ? v.map((x) => plain(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([i, x]) => [i, plain(x, i)])) : v);
  const lines = (l) => (l || []).map(line);
  if (notes) return { ...notes, then: { ...notes.then, log: lines(notes.then.log) } };
  return { ...view, panels: [], ui: plain(view.ui), log: lines(view.log), players: view.players.map((pl, i) => ({ ...pl, name: 'P' + i })) };
}

/** The action in an answer, or null when it isn't shaped like one. */
export function readAct(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.type !== 'string' || !/^[\w.]{1,40}$/.test(a.type) || JSON.stringify(a).length > MAX_ACT) return null;
  return clean(a);
}

// The site knows the owner's key by its SHA-256 only (BOT_HELPER_KEY_SHA256; empty: no helper). On other sites nothing is set.
const PRINT = () => process.env.BOT_HELPER_KEY_SHA256 ?? (/^https:\/\/(www\.)?tradefolk\.io\/?$/.test(process.env.PUBLIC_URL || '') ? 'da0dd610ca2de5d3c96ac1474ed2d84d160a17fcac161b9120ee1115c1b36586' : '');

export function createHelper({ key = process.env.BOT_HELPER_KEY, print = PRINT(), ackMs = 2000, graceMs = 1500, restMs = 30e3, idleMs = 30 * 60e3, beatMs = 15e3, lookMs = 500, log = console.error } = {}) {
  const want = String(key || '').length >= MIN_KEY ? digest(key) : /^[0-9a-f]{64}$/.test(print) ? Buffer.from(print, 'hex') : null;
  if (key && !want) log(`BOT_HELPER_KEY is not used: it must have at least ${MIN_KEY} characters`);
  const secret = crypto.randomBytes(32), open = new Map(); // open: question id -> the question
  let line = null, visits = 0, answered = 0, fails = 0, restUntil = 0, look = null;
  const send = (text) => line.res.write(`data: ${text}\n\n`), write = (x) => send(JSON.stringify(x));

  function take(id) {
    const q = open.get(id); if (!q) return null;
    open.delete(id); clearTimeout(q.timer);
    if (!open.size) { clearInterval(look); look = null; }
    return q;
  }
  const giveUp = (id) => { const q = take(id); if (q) q.fail(); };
  /** It failed a question: no more of them for a while, longer each time in a row. */
  function rest(why) { restUntil = Date.now() + restMs * 2 ** Math.min(fails++, 4); log(`bot helper: ${why}, the server's own bot plays`); }
  function hangUp(bye) {
    const l = line; if (!l) return;
    line = null; clearInterval(l.beat);
    try { if (bye) l.res.end(`data: ${JSON.stringify({ bye })}\n\n`); else l.res.destroy(); } catch {}
    for (const id of [...open.keys()]) giveUp(id);
  }
  const ready = () => !!line && Date.now() >= restUntil;
  const keyOk = (k) => typeof k === 'string' && crypto.timingSafeEqual(digest(k), want);
  return {
    /** /api/bot-helper/questions and /answer. False: not ours, so it is answered like any address that does not exist. */
    async http(req, res, what, ip, { send: reply, body, tooMany }) {
      if (!want) return false;
      if (!keyOk(req.headers['x-helper-key'])) { if (allow('helperKey', ip)) return false; tooMany(res, 'helperKey', ip); return true; }
      if (what === 'questions' && req.method === 'GET') { this.connect(res); return true; }
      if (what !== 'answer' || req.method !== 'POST') return false;
      this.answer(await body(req, MAX_ANSWER)); reply(res, 200, { ok: true });
      return true;
    },
    stats: () => (want ? { connected: !!line, answered } : undefined),
    stop: () => hangUp('the site stops'),
    /** The helper's stream. A new one takes the place of the one before. */
    connect(res) {
      hangUp('another helper has come');
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write(':hello\n\n');
      visits++;
      const l = line = { res, boards: new Map(), asked: Date.now() };
      l.beat = setInterval(() => {
        // An open connection keeps the host from putting the site to sleep, so one that nobody needs is closed.
        if (Date.now() - l.asked > idleMs) hangUp('no questions for a long time'); else res.write(':hb\n\n');
      }, beatMs);
      l.beat.unref?.();
      res.on('error', () => {});
      res.on('close', () => { if (line === l) hangUp(); });
    },
    on: !!want,
    ready,
    visit: () => visits, // how many times a helper has come: each may be another program, which remembers nothing
    /** True when the helper was asked. Then one of these is called, once: q.then(act), q.gone() when the game has moved on, or q.fail(). */
    ask(q) {
      if (!ready()) return false;
      const id = crypto.randomBytes(9).toString('base64url'), at = Date.now(), limit = q.opts?.limitMs ?? 5000;
      try {
        if (line.res.writableLength > MAX_UNSENT) { hangUp(); return false; } // it has stopped reading
        const game = crypto.createHmac('sha256', secret).update(String(q.opts?.gameId)).digest('base64url').slice(0, 16);
        const { board, ...view } = nameless(q.view), known = line.boards.get(game) === view.boardV; // the board is most of a view and rarely changes
        const text = JSON.stringify({ id, game, view, p: q.p, level: q.level, opts: { ...q.opts, gameId: game }, ...(q.notes && { notes: nameless(q.view, q.notes) }) });
        send(known ? text : `${text.slice(0, -1)},"board":${boardText(q.view)}}`);
        line.boards.delete(game); line.boards.set(game, view.boardV);
        if (line.boards.size > MAX_BOARDS) line.boards.delete(line.boards.keys().next().value);
        line.asked = at;
      } catch (e) { log('bot helper', e); return false; }
      open.set(id, { ...q, view: null, at, limit }); // the view shares objects with the game: it was for writing out
      open.get(id).timer = setTimeout(() => { if (open.has(id)) { rest('no sign of life'); hangUp(); } }, ackMs);
      look ??= setInterval(() => { for (const [i, o] of [...open]) if (!o.alive()) { take(i); if (line) write({ cancel: i }); o.gone(); } }, lookMs); // no thinking for nothing
      return true;
    },
    /** What the helper sent: { id, ack: true } "I am on it", or { id, act } and at the end of a turn mem, its notes of the game. Nobody waits for it any more: ignored. */
    answer(b) {
      const q = typeof b?.id === 'string' ? open.get(b.id) : null; if (!q) return;
      if (b.ack === true) {
        clearTimeout(q.timer);
        q.timer = setTimeout(() => { if (line && open.has(b.id)) write({ cancel: b.id }); rest('too slow'); giveUp(b.id); }, Math.max(0, q.at + q.limit + graceMs - Date.now()));
        return;
      }
      take(b.id);
      if (!q.alive()) return q.gone();
      const act = readAct(b.act); let bad = act ? null : 'no usable answer';
      if (act) try { bad = q.check?.(act) ? 'an illegal move' : null; } catch { bad = 'an illegal move'; }
      if (bad) { rest(bad); return q.fail(); }
      answered++; fails = 0;
      const mem = b.mem && typeof b.mem === 'object' && JSON.stringify(b.mem).length <= MAX_NOTES ? b.mem : null; // only the bot reads it, and checks it
      q.then(act, mem);
    },
  };
}
