// The thread SamBot thinks in (started by server/bots.js). Gets positions, sends back moves; keeps SamBot's memory of
// each game. Several positions take turns, a few ms each (shared/think.js), and each is answered within its limit.
import { parentPort } from 'node:worker_threads';
import { botStart } from '../shared/bot.js';
import { think } from '../shared/think.js';

parentPort.on('message', ({ id, view, p, level, opts }) => {
  try { think(botStart(view, p, level, opts), () => true, (act) => parentPort.postMessage({ id, act: act ?? null })); } catch (e) { parentPort.postMessage({ id, error: String(e?.stack || e) }); }
});
