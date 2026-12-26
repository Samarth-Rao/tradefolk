// Trade offer timing, shared by the server and practice mode (the engine itself has no clock).
//
// Every offer goes to the whole table. Each player accepts, declines or counters. Anyone who hasn't
// answered after TRADE_ANSWER_MS is declined for them. Answers can change while the offer is up.
// Once everyone has declined, the offer stays up TRADE_GRACE_MS longer (so a decline can still
// become an accept), then it is withdrawn. If anyone accepted or countered, the offer stays until
// the player who made it picks a partner or cancels.

export const TRADE_ANSWER_MS = 10000;
export const TRADE_GRACE_MS = 3000;

const answered = (r) => r === 'accept' || r === 'counter';

function sync(clock, s, now) {
  const tr = s && s.phase === 'main' ? s.trade : null;
  if (!tr) { clock.id = null; return null; }
  if (clock.id !== tr.id) { clock.id = tr.id; clock.opened = now; clock.doneAt = null; }
  const others = s.players.map((_, i) => i).filter((i) => i !== tr.from);
  const pending = others.filter((i) => !tr.responses[i]);
  const yes = others.some((i) => answered(tr.responses[i]));
  if (pending.length || yes) clock.doneAt = null;
  else if (clock.doneAt == null) clock.doneAt = now;
  return { tr, pending, yes };
}

/** The moves the clock makes now: [[seat, action], ...]. clock is a plain object kept per game. */
export function tradeTick(clock, s, now = Date.now()) {
  const st = sync(clock, s, now);
  if (!st) return [];
  if (st.pending.length) return now - clock.opened >= TRADE_ANSWER_MS ? st.pending.map((i) => [i, { type: 'respondTrade', accept: false }]) : [];
  if (!st.yes && now - clock.doneAt >= TRADE_GRACE_MS) return [[st.tr.from, { type: 'cancelTrade' }]];
  return [];
}

/** True when a bot withdrawing its own offer should wait: nobody has said yes, but answers can still change.
 *  isBot(seat) says who is a bot (the server passes its seats; the default reads the game's players). */
export function holdCancel(clock, s, p, now = Date.now(), isBot = (i) => !!s.players[i]?.isBot) {
  const st = sync(clock, s, now);
  if (!st || st.tr.from !== p || st.yes) return false;
  if (st.pending.length) return true;
  // The grace period lets a person turn a decline into an accept. Bots never change an answer,
  // so when everyone else is a bot there is nothing to wait for.
  const people = s.players.some((_, i) => i !== p && !isBot(i));
  return people && now - clock.doneAt < TRADE_GRACE_MS;
}

/** For the screen: which window is running and how much of it is left, in ms. */
export function tradeWindow(clock, s, now = Date.now()) {
  const st = sync(clock, s, now);
  if (!st) return null;
  if (st.pending.length) return { kind: 'answer', left: Math.max(0, TRADE_ANSWER_MS - (now - clock.opened)), total: TRADE_ANSWER_MS };
  if (!st.yes) return { kind: 'grace', left: Math.max(0, TRADE_GRACE_MS - (now - clock.doneAt)), total: TRADE_GRACE_MS };
  return { kind: 'pick', left: null, total: null };
}
