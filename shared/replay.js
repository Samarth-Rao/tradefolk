// Plays a recorded game again (server/game-log.js writes the record), on the server and in the browser.

/** One recorded move: [seat, seconds, action, random numbers or 0, who?]. The engine draws the same numbers as it did then. */
export function playMove(s, m, applyAction) {
  const real = Math.random, left = m[3] ? m[3].slice() : [];
  Math.random = () => { if (!left.length) throw new Error('more random numbers than were drawn'); return left.shift(); };
  let r; try { r = applyAction(s, m[0], structuredClone(m[2])); } finally { Math.random = real; }
  if (r?.error || left.length) throw new Error(`does not replay: ${r?.error || 'fewer random numbers'} at ${JSON.stringify(m)}`);
}

const QUIET = new Set(['respondTrade', 'wait']), EVERY = 25; // answers to offers are no step of their own
/**
 * The steps of a recorded game. at(i) is the position at step i; turnAt(i, d) the step where the next (d = 1) or this or
 * the previous (d = -1) turn starts. broken: the rules have changed since, and the game goes on only as far as they agree.
 */
export function createReplay(start, moves, applyAction) {
  const s = structuredClone(start), kept = [JSON.stringify(s)], steps = [{ m: 0, turn: s.turn, by: s.current }];
  let broken = false, n = 0;
  try {
    for (const m of moves) {
      playMove(s, m, applyAction); n++;
      if (n % EVERY === 0) kept.push(JSON.stringify(s));
      const step = { m: n, turn: s.turn, by: s.current };
      if (QUIET.has(m[2]?.type) && steps.length > 1) steps[steps.length - 1] = step; else steps.push(step);
    }
  } catch { broken = true; if (steps[steps.length - 1].m !== n) steps.push({ m: n, turn: steps[steps.length - 1].turn, by: steps[steps.length - 1].by }); }
  let now = { m: 0, s: JSON.parse(kept[0]) };
  const same = (a, b) => a.turn === b.turn && a.by === b.by, last = steps.length - 1;
  return {
    steps, last, broken, turns: steps[last].turn,
    at(i) {
      const { m } = steps[i];
      if (now.m > m || m - now.m > EVERY) { const k = Math.min(Math.floor(m / EVERY), kept.length - 1); now = { m: k * EVERY, s: JSON.parse(kept[k]) }; }
      while (now.m < m) { playMove(now.s, moves[now.m], applyAction); now.m++; }
      return now.s;
    },
    turnAt(i, d) {
      if (d > 0) { let k = i; while (k < last && same(steps[k], steps[i])) k++; return k; }
      let k = Math.max(0, i - 1); while (k > 0 && same(steps[k - 1], steps[k])) k--; return k;
    },
  };
}
