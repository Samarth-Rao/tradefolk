// Decision timers: presets scale the base seconds per phase.
export const TIMER_PRESETS = { off: 0, relaxed: 2, normal: 1, fast: 0.5 };
export const TIMER_NAMES = Object.keys(TIMER_PRESETS);
const BASE = { roll: 10, main: 120, setup: 60, discard: 45, robber: 30, steal: 20, gold: 30, window: 20 };
export function decisionKey(s) {
  if (!s || s.phase === 'over') return 'over';
  if (s.phase === 'main') return `${s.turn}|main|${s.current}`;
  // Without the list of who still owes an answer: one player's discard or gold pick doesn't restart the others' time.
  const { need, ...rest } = s.pending || {};
  return `${s.turn}|${s.phase}|${s.current}|${JSON.stringify(rest)}`;
}
// With timers off, a safety net still moves a game nobody is playing: this long per decision.
// It is never shown; the screen only counts down for the timer presets.
export const AFK_MS = 5 * 60 * 1000;
/** When an idle player's default move is made: the timer, or the safety net when timers are off. */
export function deadline(s, preset = 'normal') {
  if (!s || s.phase === 'over') return null;
  return timeLimit(s, preset) ?? AFK_MS;
}
export function timeLimit(s, preset = 'normal') {
  const k = TIMER_PRESETS[preset];
  if (!k || !s || s.phase === 'over') return null;
  return Math.round((BASE[s.phase] ?? 45) * k * 1000);
}
/** Notes that player p's time ran out. True when a bot should take their seat (seat.missed is cleared by anything they do):
 *  the second turn of theirs in a row it happens on, or the first with timers off, where it takes AFK_MS. */
export function missedTurn(seat, s, p, preset = 'normal') {
  if (p !== s.current) return false; // a discard or an answer in someone else's turn
  if (!(seat.missed ||= []).includes(s.turn)) seat.missed.push(s.turn);
  return seat.missed.length >= (timeLimit(s, preset) ? 2 : 1);
}
