// Runs a bot's decision (bot.js botStart) a little at a time, so that a server's other games, or the page, go on meanwhile.
const SLICE_MS = 12; // work at a stretch
export const THINK_MS = 5000; // then the best move so far is played. The Expert needs about 1 s for a close choice, 2 at most, on a quiet laptop. For the practice page and the server.
const TURN_MS = 10e3, HURRY_MS = 300;
/** How long a bot may think about its next move, so that its turn never runs into the clock: thought = what it has
 *  thought in this turn, gone = how long the turn has lasted, total = the turn's time (null: no clock). */
export const thinkLimit = (thought, gone, total) => (thought >= TURN_MS || (total && gone > total / 2) ? HURRY_MS : Math.min(THINK_MS, TURN_MS - thought));
const later = typeof setImmediate === 'function' ? setImmediate : (f) => setTimeout(f, 0);

/** Calls then(act) once the decision is made or its time is up; or gone() when alive() says that the game has moved on. */
export function think(job, alive, then, gone, limit = THINK_MS) {
  const end = Date.now() + limit;
  const go = () => {
    if (!alive()) return gone();
    try { for (const t = Date.now() + SLICE_MS; !job.done && Date.now() < t;) job.step(1); } catch (e) { console.error('bot thinking', e); return then(job.act); }
    if (job.done || Date.now() >= end) then(job.act); else later(go);
  };
  if (job.done) then(job.act); else later(go);
}
