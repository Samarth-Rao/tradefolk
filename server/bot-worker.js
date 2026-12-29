// The thread SamBot thinks in (started by server/bots.js). Gets positions, sends back moves; keeps SamBot's memory of
// each game. Several positions take turns, a few ms each (shared/think.js): on a busy server every move gets the same
// thinking and only takes longer. LIMIT_MS is there for when that would be too long for the game: whoever does not move
// gets a default move at the earliest 40 s after a decision came up (server.js timeout, shared/timers.js).
// (Close choices one after the other instead of in turns: measured, the longest waits were no shorter.)
import { parentPort } from 'node:worker_threads';
import { botStart } from '../shared/bot.js';
import { think } from '../shared/think.js';

const LIMIT_MS = 25e3, BEAT_MS = 1000;
const open = new Set();
setInterval(() => { if (open.size) parentPort.postMessage({ beat: true }); }, BEAT_MS); // busy, not stuck

parentPort.on('message', ({ id, view, p, level, opts, cancel }) => {
  if (cancel) return void open.delete(cancel); // its game has moved on
  open.add(id);
  try {
    const job = botStart(view, p, level, opts);
    think(job, () => open.has(id), (act) => { open.delete(id); parentPort.postMessage({ id, act: act ?? null, cut: !job.done }); }, () => {}, LIMIT_MS);
  } catch (e) { open.delete(id); parentPort.postMessage({ id, error: String(e?.stack || e) }); }
});
