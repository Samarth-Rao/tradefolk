// The thread SamBot thinks in (started by server/bots.js). Gets positions, sends back moves; keeps SamBot's memory of
// each game. Several positions take turns, a few ms each (shared/think.js). After LIMIT_MS the best move so far is
// played: on the live server a close choice once took over 25 s, and the table could not tell what the bot was waiting for.
// (Close choices one after the other instead of in turns: measured, the longest waits were no shorter.)
import { parentPort, workerData } from 'node:worker_threads';
import { botStart, samNotes, samRecall } from '../shared/bot.js';
import { think, THINK_MS } from '../shared/think.js';

// A helper can be given a bot of its own for the Max seats (scripts/bot-helper.js): own = { bot: a module with botStart,
// opts: more options }. Not in ranked games (those come with ratings): there Max's rating must stay true.
const own = workerData?.own, ownStart = own?.bot ? (await import(own.bot)).botStart : botStart;
// The stronger Max (max/index.js), loaded when the server first asks for it. Two errors, and today's Max plays from then on.
let max = null, errors = 0;
async function strong(view, o) {
  try { max ||= (await import('./max/index.js')).createMax(workerData?.max); return max.of(view, o); } catch (e) { return wrong(e); }
}
function wrong(e) { errors++; console.error('SamBot (Max)', e); return null; }
const LIMIT_MS = workerData?.limitMs || THINK_MS, BEAT_MS = 1000;
const open = new Set();
// The boards of the last games, by their text: read once, and what SamBot works out about a board stays with the object.
const BOARDS = 12, boards = new Map();
function boardOf(text) {
  const b = boards.get(text) || JSON.parse(text);
  boards.delete(text); boards.set(text, b); // the newest last
  if (boards.size > BOARDS) boards.delete(boards.keys().next().value);
  return b;
}
setInterval(() => { if (open.size) parentPort.postMessage({ beat: true }); }, BEAT_MS); // busy, not stuck

parentPort.on('message', async ({ id, text, board, p, level, opts, cancel, keep, notes }) => {
  if (cancel) return void open.delete(cancel); // its game has moved on
  open.add(id);
  if (notes) samRecall(notes.then, p, notes.mem, opts?.gameId); // what the bot that played here until now remembers (bots.js)
  try {
    const { limitMs = LIMIT_MS, max3, ...o } = opts || {}; // the server gives less when much of the turn is gone
    const view = JSON.parse(text); view.board = boardOf(board);
    const mine = own && level === 'sam10max' && !o.ratings, form = !mine && max3 && errors < 2 ? await strong(view, o) : null; let job = null;
    if (!open.has(id)) return;
    if (form) try { job = botStart(view, p, level, { ...o, max: form }); } catch (e) { wrong(e); }
    job ||= mine ? ownStart(view, p, level, { ...o, ...own.opts }) : botStart(view, p, level, o);
    think(job, () => open.has(id), (act) => { open.delete(id); const mem = keep && act?.type === 'endTurn' ? samNotes(view, p, opts?.gameId) : null; parentPort.postMessage({ id, act: act ?? null, cut: !job.done, ...(mem && { mem }) }); }, () => {}, Math.min(limitMs, LIMIT_MS));
  } catch (e) { open.delete(id); parentPort.postMessage({ id, error: String(e?.stack || e) }); }
});
