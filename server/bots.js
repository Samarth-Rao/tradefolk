// Bot moves for the server's tables. The Classic bots answer at once, here. SamBot can think for seconds, so it lives in
// one worker thread: other tables and pages don't wait for it. The thread starts with the first SamBot move and ends when
// none was asked for a while, so a quiet server holds no memory for it. If it fails or is stuck, or with SAMBOT=off
// in the environment, SamBot's seats play as the Classic hard bot. A helper on the owner's computer (server/helper.js) is
// asked first when one is connected; whatever it does not answer is answered here, as if it did not exist.
// With SAMBOT_MAX=3 in the environment Max plays the base game with four players in a stronger form (server/max), here and in the helper.
import { Worker } from 'node:worker_threads';
import { boardText } from './board-text.js';

const IDLE_MS = 5 * 60e3, SLOW_MS = 12e3, REST_MS = 30e3;
const HURRY_MS = 300; // at least this much is left for a move that the helper did not answer
const MAX_KEPT = 500, NOTES_TURNS = 3; // seats whose notes are kept; rounds after which notes are too old to help
const MEMORY = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 }; // small new space: the thread makes much short-lived data, and without a limit it keeps some 50 MB more

const MAX3 = (process.env.SAMBOT_MAX ?? (/^https:\/\/(www\.)?tradefolk\.io\/?$/.test(process.env.PUBLIC_URL || '') ? '3' : '')) === '3'; // on tradefolk.io unless SAMBOT_MAX says otherwise (2: the Max before it)
export function createBots({ botStart, think, isSam, off = process.env.SAMBOT === 'off', idleMs = IDLE_MS, slowMs = SLOW_MS, memory = MEMORY, limitMs, helper = null, own, keep = false, max3 = MAX3, file = new URL('./bot-worker.js', import.meta.url), log = console.error }) {
  let worker = null, threads = 0, nextId = 1, idle = null, restUntil = 0;
  let stuck = null; // runs while questions are open, and starts again with every sign of life from the thread
  const open = new Map(); // id -> the question
  const stats = { asked: 0, failed: 0, cut: 0, ms: 0, max: 0 }; // cut: moves that ran out of time (bot-worker.js LIMIT_MS)

  // With a helper, two bots can play a seat in turns, and each remembers only what it was asked. So at the end of its turn a bot
  // sends notes of what it remembers (samNotes in shared/sambot/index.js), and the other one gets the newest when it takes over.
  // They stay in memory here, unread; the bot that gets them checks them. who: 'here 2', this server's second thread, or 'helper 5', its fifth visit.
  const kept = new Map(); let clock = 0; // game and seat -> { asked: { here, helper }: who was asked last and when, note }
  const seatOf = (q) => {
    const k = `${q.opts?.gameId}|${q.p}`; let s = kept.get(k);
    if (!s) { if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value); kept.set(k, s = { asked: {} }); }
    return s;
  };
  function notesFor(q, v, side, n) {
    if (!helper?.on) return undefined;
    const s = seatOf(q), who = `${side} ${n}`, last = s.asked[side]?.who === who ? s.asked[side].at : 0, x = s.note;
    s.asked[side] = { who, at: ++clock };
    return x && x.who !== who && x.at > last && v.turn - x.then.turn <= NOTES_TURNS * v.players.length ? { mem: x.mem, then: x.then } : undefined;
  }
  function keepNotes(q, side, n, mem) {
    if (!mem || !helper?.on || !q.alive()) return;
    const { turn, log: lines, bank, buildings, roads, hand, players } = q.look(true); // the game has not moved since (alive)
    seatOf(q).note = { who: `${side} ${n}`, at: ++clock, mem, then: structuredClone({ turn, log: lines, bank, buildings, roads, hand, players: players.map(({ handCount, devCount, soldiers }) => ({ handCount, devCount, soldiers })) }) };
  }

  const classic = ({ look, text, board, p, level, opts, alive, then, gone }) => {
    if (!alive()) return gone();
    let view; if (!text) view = look(false); else { view = JSON.parse(text); view.board = JSON.parse(board); }
    let job = { act: null, done: true };
    try { job = botStart(view, p, isSam(level) ? 'hard' : level, opts); } catch (e) { log('bot', e); }
    think(job, alive, then, gone);
  };
  const take = (id) => { const q = open.get(id); open.delete(id); return q; };
  const watch = () => { clearTimeout(stuck); if (open.size) stuck = setTimeout(() => drop('no sign of life'), slowMs); };
  function drop(why) { // the thread is gone or stuck: what it still owed is answered here
    const w = worker; worker = null; clearTimeout(idle); clearTimeout(stuck);
    if (w) { w.removeAllListeners(); w.on('error', () => {}); w.terminate(); }
    if (why) { log(`SamBot's thread stopped: ${why}`); stats.failed++; restUntil = Date.now() + REST_MS; } // not again at once
    for (const id of [...open.keys()]) classic(take(id));
  }
  function rest() { clearTimeout(idle); idle = setTimeout(() => (open.size ? rest() : drop()), idleMs); idle.unref(); }
  function start() {
    threads++;
    worker = new Worker(file, { resourceLimits: memory, workerData: { limitMs, own, max: typeof max3 === 'object' ? max3 : undefined } });
    worker.unref(); // it never keeps the server from stopping
    worker.on('message', ({ id, act, cut, error, beat, mem }) => {
      if (beat) for (const [i, q] of [...open]) if (!q.alive()) { worker.postMessage({ cancel: i }); take(i); q.gone(); } // no thinking for nothing
      const q = take(id); watch(); if (!q) return;
      const ms = Date.now() - q.at; stats.ms += ms; stats.max = Math.max(stats.max, ms);
      if (cut) stats.cut++;
      if (error) { log('bot', error); return classic(q); }
      keepNotes(q, 'here', threads, mem);
      if (q.alive()) q.then(act, mem); else q.gone();
    });
    worker.on('error', (e) => drop(e?.stack || e));
    worker.on('exit', (code) => drop(`exit ${code}`));
  }
  function here(q) { // this server's own bots
    if (off || Date.now() < restUntil) return classic(q);
    const v = q.look(true);
    q.text = JSON.stringify({ ...v, board: 0 }); q.board = boardText(v);
    try {
      if (!worker) start();
      const id = nextId++, { text, board, p, level, opts } = q;
      worker.postMessage({ id, text, board, p, level, opts, keep: keep || !!helper?.on, notes: q.notes || notesFor(q, v, 'here', threads) });
      stats.asked++;
      open.set(id, q); if (open.size === 1) watch();
      rest();
    } catch (e) { log('bot', e); classic(q); }
  }
  return {
    /**
     * Asks for seat p's move. Then calls then(act), or gone() when alive() says that the game has moved on.
     * look(raw): the seat's view; raw may share objects with the game. For the thread it is written out at once: as JSON
     * that is twice as fast as a copy, and the board goes as its own text, which both sides keep.
     * check(act): what is wrong with a helper's move, or nothing. notes: in the helper program, what the site sent.
     */
    ask(look, p, level, opts, alive, then, gone, check, notes) {
      if (max3 && level === 'sam10max') opts = { ...opts, max3: true }; // for the thread that thinks, here or at the helper
      const at = Date.now(), q = { look, p, level, opts, alive, then, gone, at, notes };
      if (!isSam(level)) return classic(q);
      if (!helper?.ready()) return here(q);
      const fail = () => { // the time it took is gone from this move's
        if (!alive()) return gone();
        here({ ...q, at: Date.now(), opts: opts?.limitMs ? { ...opts, limitMs: Math.max(HURRY_MS, opts.limitMs - (Date.now() - at)) } : opts });
      };
      const visit = helper.visit(), view = look(true);
      if (!helper.ask({ ...q, view, check, fail, notes: notesFor(q, view, 'helper', visit), then(act, mem) { keepNotes(q, 'helper', visit, mem); then(act); } })) here(q);
    },
    /** The game is over: what was remembered of it goes. */
    forget(gameId) { for (let p = 0; p < 9; p++) kept.delete(`${gameId}|${p}`); },
    stats: () => ({ running: !!worker, waiting: open.size, ...stats, ...(helper?.stats() && { helper: helper.stats() }) }),
    stop: () => drop(),
  };
}
