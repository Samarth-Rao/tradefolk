// Bot moves for the server's tables. The Classic bots answer at once, here. SamBot can think for seconds, so it lives in
// one worker thread: other tables and pages don't wait for it. The thread starts with the first SamBot move and ends when
// none was asked for a while, so a quiet server holds no memory for it. If it fails or is stuck, or with SAMBOT=off
// in the environment, SamBot's seats play as the Classic hard bot.
import { Worker } from 'node:worker_threads';
import { boardText } from './board-text.js';

const IDLE_MS = 5 * 60e3, SLOW_MS = 12e3, REST_MS = 30e3;
const MEMORY = { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 }; // small new space: the thread makes much short-lived data, and without a limit it keeps some 50 MB more

export function createBots({ botStart, think, isSam, off = process.env.SAMBOT === 'off', idleMs = IDLE_MS, slowMs = SLOW_MS, memory = MEMORY, limitMs, file = new URL('./bot-worker.js', import.meta.url), log = console.error }) {
  let worker = null, nextId = 1, idle = null, restUntil = 0;
  let stuck = null; // runs while questions are open, and starts again with every sign of life from the thread
  const open = new Map(); // id -> the question
  const stats = { asked: 0, failed: 0, cut: 0, ms: 0, max: 0 }; // cut: moves that ran out of time (bot-worker.js LIMIT_MS)

  const classic = ({ view, text, board, p, level, opts, alive, then, gone }) => {
    if (!alive()) return gone();
    if (!view) { view = JSON.parse(text); view.board = JSON.parse(board); }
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
    worker = new Worker(file, { resourceLimits: memory, workerData: { limitMs } });
    worker.unref(); // it never keeps the server from stopping
    worker.on('message', ({ id, act, cut, error, beat }) => {
      if (beat) for (const [i, q] of [...open]) if (!q.alive()) { worker.postMessage({ cancel: i }); take(i); q.gone(); } // no thinking for nothing
      const q = take(id); watch(); if (!q) return;
      const ms = Date.now() - q.at; stats.ms += ms; stats.max = Math.max(stats.max, ms);
      if (cut) stats.cut++;
      if (error) { log('bot', error); return classic(q); }
      if (q.alive()) q.then(act); else q.gone();
    });
    worker.on('error', (e) => drop(e?.stack || e));
    worker.on('exit', (code) => drop(`exit ${code}`));
  }
  return {
    /**
     * Asks for seat p's move. Then calls then(act), or gone() when alive() says that the game has moved on.
     * look(raw): the seat's view; raw may share objects with the game. For the thread it is written out at once: as JSON
     * that is twice as fast as a copy, and the board goes as its own text, which both sides keep.
     */
    ask(look, p, level, opts, alive, then, gone) {
      const q = { p, level, opts, alive, then, gone, at: Date.now() };
      if (!isSam(level) || off || Date.now() < restUntil) return classic({ ...q, view: look(false) });
      const v = look(true);
      q.text = JSON.stringify({ ...v, board: 0 }); q.board = boardText(v);
      try {
        if (!worker) start();
        const id = nextId++;
        worker.postMessage({ id, text: q.text, board: q.board, p, level, opts });
        stats.asked++;
        open.set(id, q); if (open.size === 1) watch();
        rest();
      } catch (e) { log('bot', e); classic(q); }
    },
    stats: () => ({ running: !!worker, waiting: open.size, ...stats }),
    stop: () => drop(),
  };
}
