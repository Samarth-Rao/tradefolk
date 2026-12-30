// Trade offer timing, shared by the server and practice mode (the engine itself has no clock).
//
// Every offer goes to the whole table, and the player on turn can have several open at once; each
// keeps its own clock. Each player accepts, declines or counters. Anyone who hasn't answered after
// TRADE_ANSWER_MS is declined for them. Answers can change while the offer is up. Once everyone has
// declined, the offer stays up TRADE_GRACE_MS longer (so a decline can still become an accept), then
// it is withdrawn. If anyone accepted or countered, the offer stays until the player who made it picks
// a partner or cancels.
// A player who starts a counteroffer (holdTrade) gets TRADE_COUNTER_MS from then to finish it. A bot's offer
// stays up until every person has answered or run out of time, even when another bot has said yes.

export const TRADE_ANSWER_MS = 10000;
export const TRADE_GRACE_MS = 3000;
export const TRADE_COUNTER_MS = 30000;

const answered = (r) => r === 'accept' || r === 'counter';

/** Every open offer (older states keep a single one in s.trade). */
export const openTrades = (s) => (s && s.phase === 'main' ? (Array.isArray(s.trades) ? s.trades : s.trade ? [s.trade] : []) : []);

// One entry per open offer: { tr, c: its clock, pending, yes }. Clocks of closed offers are forgotten.
function sync(clock, s, now) {
  const list = openTrades(s);
  const seen = clock.offers || (clock.offers = {});
  const live = new Set(list.map((tr) => String(tr.id)));
  for (const id of Object.keys(seen)) if (!live.has(id)) delete seen[id];
  return list.map((tr) => {
    const c = seen[tr.id] || (seen[tr.id] = { opened: now, doneAt: null, hand: JSON.stringify(s.players[tr.from]?.hand) });
    const held = c.held || (c.held = {}); // when each began a counteroffer: once per offer, so stopping and starting gives no more time
    for (const i in tr.holds || {}) held[i] ??= now;
    const others = s.players.map((_, i) => i).filter((i) => i !== tr.from);
    const pending = others.filter((i) => !tr.responses[i]);
    const yes = others.some((i) => answered(tr.responses[i]));
    if (pending.length || yes) c.doneAt = null;
    else if (c.doneAt == null) c.doneAt = now;
    return { tr, c, pending, yes, empty: (i) => (s.players[i].handCount ?? Object.values(s.players[i].hand).reduce((x, n) => x + n, 0)) === 0 };
  });
}
// Without a card in hand (everyone can see that) there is nothing to accept or counter with: no at once.
const due = (st, i) => (st.empty(i) ? st.c.opened : st.tr.holds?.[i] ? Math.max(st.c.held[i] + TRADE_COUNTER_MS, st.c.opened + TRADE_ANSWER_MS) : st.c.opened + TRADE_ANSWER_MS);
const pick = (sts, id, p) => (id != null ? sts.find((x) => x.tr.id === id) : sts.find((x) => p == null || x.tr.from === p)) || null;

/** The moves the clock makes now: [[seat, action], ...]. clock is a plain object kept per game. */
export function tradeTick(clock, s, now = Date.now()) {
  const out = [];
  for (const st of sync(clock, s, now)) {
    const { tr, c, pending, yes } = st;
    if (pending.length) { for (const i of pending) if (now >= due(st, i)) out.push([i, { type: 'respondTrade', accept: false, id: tr.id }]); }
    else if (!yes && now - c.doneAt >= TRADE_GRACE_MS) out.push([tr.from, { type: 'cancelTrade', id: tr.id }]);
  }
  return out;
}

/** True when a bot withdrawing its own offer should wait: nobody has said yes, but answers can still change.
 *  isBot(seat) says who is a bot (the server passes its seats; the default reads the game's players).
 *  id names the offer; without it, the bot's oldest.
 *  useless: the bot says there is nothing left to wait for. That only counts once its cards have changed since it
 *  offered (it made another deal): an offer is not taken back under the eyes of people still reading it. */
export function holdCancel(clock, s, p, now = Date.now(), isBot = (i) => !!s.players[i]?.isBot, id = null, useless = false) {
  const st = pick(sync(clock, s, now), id, p);
  if (!st || st.tr.from !== p) return false;
  if (useless && st.c.hand !== JSON.stringify(s.players[p]?.hand)) return false;
  if (st.pending.some((i) => !isBot(i))) return true;
  if (st.yes) return false;
  if (st.pending.length) return true;
  // The grace period lets a person turn a decline into an accept. Bots never change an answer,
  // so when everyone else is a bot there is nothing to wait for.
  const people = s.players.some((_, i) => i !== p && !isBot(i));
  return people && now - st.c.doneAt < TRADE_GRACE_MS;
}

/** True when a bot closing a deal should wait: a person can still answer one of its offers. */
export function holdConfirm(clock, s, p, now = Date.now(), isBot = (i) => !!s.players[i]?.isBot) {
  return sync(clock, s, now).some((st) => st.tr.from === p && st.pending.some((i) => !isBot(i) && now < due(st, i)));
}

/** A bot's second offer, made in the same step as its first: bots at the table answer the first within a
 *  moment, so on the next step it would come too late. ask() is the bot's next move, apply(action) makes it.
 *  Asks once, and only after an offer that went through; any other move is dropped (the bot is asked again
 *  on its next step). */
export function secondOffer(a, r, ask, apply) {
  if (!a || a.type !== 'offerTrade' || !r || r.error) return;
  try { const b = ask(); if (b && b.type === 'offerTrade') apply(b); } catch (e) { console.error('second offer', e); }
}

/** For the screen: which window is running for an offer (id, or the first) and how much is left, in ms. */
export function tradeWindow(clock, s, now = Date.now(), id = null) {
  const st = pick(sync(clock, s, now), id, null);
  if (!st) return null;
  if (st.pending.length) { // the longest anyone still has
    const last = st.pending.reduce((a, b) => (due(st, b) > due(st, a) ? b : a)), end = due(st, last);
    return { kind: 'answer', left: Math.max(0, end - now), total: end - st.c.opened > TRADE_ANSWER_MS ? TRADE_COUNTER_MS : TRADE_ANSWER_MS };
  }
  if (!st.yes) return { kind: 'grace', left: Math.max(0, TRADE_GRACE_MS - (now - st.c.doneAt)), total: TRADE_GRACE_MS };
  return { kind: 'pick', left: null, total: null };
}
