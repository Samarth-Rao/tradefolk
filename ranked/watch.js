// Watchlist: patterns in ranked games that deserve a human look.
// Flags never punish anyone by themselves; an admin decides (ban, void, dismiss).
//
// scan(games, ctx) -> [{ id, type, severity, profiles, games, text }]
// games: finished ranked game records (see index.js finish()), oldest first,
//        voided games already removed.
// ctx:   { names: {pid: name} }

// engine-match flag: share of scored decisions (placements, robber, steal, discards) that match SamBot
// level 10 max, over a profile's last games. Calibrated in catanai/research/enginematch (calib2):
// copying SamBot 91% (level 7-9: 82-88%); Tradefolk's bots 39-45%; human-like bots 35-37%. Over 10 games
// (~130 decisions) an honest player near 45% has a spread of about 4 points, so 75% is far outside it.
export const MATCH = { games: 10, minDecisions: 100, flag: 0.75, high: 0.85, typical: 0.45 };

const HUMAN = (pid) => typeof pid === 'string' && !pid.startsWith('bot:');
const sum = (o) => Object.values(o || {}).reduce((t, x) => t + (x || 0), 0);
const worth = (cards, values) => Object.entries(cards || {}).reduce((t, [r, n]) => t + (n || 0) * (values?.[r] ?? 1), 0);

function flag(type, severity, profiles, games, text) {
  const id = `${type}:${[...profiles].sort().join(',')}:${games.length ? games[games.length - 1] : ''}`;
  return { id, type, severity, profiles, games, text };
}

/** Net value one completed trade moved from `from` to `to` (positive: `to` came out ahead). */
export function tradeGain(tr, values) {
  return worth(tr.give, values) - worth(tr.get, values);
}

export function scan(games, ctx = {}) {
  const name = (pid) => ctx.names?.[pid] || pid;
  const out = [];
  const pairs = new Map(); // "a|b" (sorted) -> { games:[], wins:{a,b}, flow: net value a->b, lopsided:{a->b count} }
  const pairOf = (a, b) => {
    const k = [a, b].sort().join('|');
    if (!pairs.has(k)) pairs.set(k, { a: [a, b].sort()[0], b: [a, b].sort()[1], games: [], wins: {}, flow: 0, lopsidedTo: {}, steals: {}, stealsTotal: {} });
    return pairs.get(k);
  };
  const perProfile = new Map(); // pid -> { games, wins, abandons:[], surprise:[], fastGames }
  const prof = (pid) => {
    if (!perProfile.has(pid)) perProfile.set(pid, { games: 0, wins: 0, abandons: [], surprise: [], recent: [], match: [] });
    return perProfile.get(pid);
  };

  for (const g of games) {
    const humans = g.players.filter(HUMAN);
    const target = g.vpTarget || 10;
    // --- same device at one table
    const byDevice = {};
    g.players.forEach((pid, i) => {
      const d = g.devices?.[i];
      if (d && HUMAN(pid)) (byDevice[d] ||= new Set()).add(pid);
    });
    for (const set of Object.values(byDevice)) {
      if (set.size > 1) out.push(flag('same-device', 'high', [...set], [g.id], `${[...set].map(name).join(' and ')} played at the same table from one device.`));
    }
    // --- per-player tallies
    g.players.forEach((pid, i) => {
      if (!HUMAN(pid)) return;
      const p = prof(pid);
      p.games++;
      if (g.winner === i) p.wins++;
      p.recent.push(g.id);
      if (g.surprise?.[i]) p.surprise.push({ game: g.id, ...g.surprise[i] });
      if (g.match?.[i]?.n) p.match.push({ game: g.id, n: g.match[i].n, hit: g.match[i].hit });
      const ms = g.medianMs?.[i];
      if (ms != null && (g.decisions?.[i] || 0) >= 40 && ms < 700) {
        out.push(flag('fast-play', 'low', [pid], [g.id], `${name(pid)} took ${ms} ms per decision on average over ${g.decisions[i]} decisions.`));
      }
    });
    for (const ab of g.abandons || []) {
      const pid = g.players[ab.seat];
      if (!HUMAN(pid)) continue;
      prof(pid).abandons.push({ game: g.id, last: ab.last });
    }
    // --- pairs: wins together, trades, steals
    for (let i = 0; i < humans.length; i++) {
      for (let j = i + 1; j < humans.length; j++) {
        const pr = pairOf(humans[i], humans[j]);
        pr.games.push(g.id);
        const w = g.players[g.winner];
        if (w === humans[i] || w === humans[j]) pr.wins[w] = (pr.wins[w] || 0) + 1;
      }
    }
    for (const tr of g.trades || []) {
      const from = g.players[tr.from];
      const to = g.players[tr.to];
      const gain = tradeGain(tr, g.values); // positive: `to` got more than it gave
      const gift = sum(tr.get) === 0 || sum(tr.give) === 0;
      const ratio = worth(tr.give, g.values) / Math.max(0.5, worth(tr.get, g.values));
      const receiver = gain > 0 ? to : from;
      const giver = gain > 0 ? from : to;
      if (HUMAN(from) && HUMAN(to)) {
        const pr = pairOf(from, to);
        pr.flow += pr.a === giver ? Math.abs(gain) : -Math.abs(gain);
        if (gift || ratio >= 3 || ratio <= 1 / 3) pr.lopsidedTo[receiver] = (pr.lopsidedTo[receiver] || 0) + 1;
      }
      // feeding someone about to win (the trade helped the near-winner)
      const recvIdx = gain > 0 ? tr.to : tr.from;
      const recvVp = gain > 0 ? tr.vpTo : tr.vpFrom;
      const giverIdx = gain > 0 ? tr.from : tr.to;
      if (recvVp >= target - 2 && Math.abs(gain) >= 1 && HUMAN(g.players[giverIdx]) && (tr.maxOtherVp ?? 0) <= recvVp) {
        out.push(flag('kingmaking', 'medium', [g.players[giverIdx], g.players[recvIdx]], [g.id],
          `${name(g.players[giverIdx])} gave ${name(g.players[recvIdx])} a favorable trade at ${recvVp} points (turn ${tr.turn}).`));
      }
      if (HUMAN(giver) && (gift || ratio >= 4 || ratio <= 1 / 4)) {
        out.push(flag('gift-trade', 'medium', [giver, receiver], [g.id],
          `${name(giver)} traded away much more than they got from ${name(receiver)} (turn ${tr.turn}).`));
      }
    }
    for (const st of g.steals || []) {
      const thief = g.players[st.thief];
      const victim = g.players[st.victim];
      if (!HUMAN(thief)) continue;
      for (const other of humans) {
        if (other === thief) continue;
        const pr = pairOf(thief, other);
        pr.stealsTotal[thief] = (pr.stealsTotal[thief] || 0) + 1;
        if (other === victim) pr.steals[thief] = (pr.steals[thief] || 0) + 1;
      }
    }
  }

  // --- pair patterns across games
  for (const pr of pairs.values()) {
    const n = pr.games.length;
    for (const [recv, count] of Object.entries(pr.lopsidedTo)) {
      if (count >= 3) {
        const giver = recv === pr.a ? pr.b : pr.a;
        out.push(flag('feeding', 'high', [giver, recv], pr.games.slice(-10),
          `${count} lopsided trades from ${name(giver)} to ${name(recv)} over ${n} games together.`));
      }
    }
    if (n >= 4) {
      for (const p of [pr.a, pr.b]) {
        const other = p === pr.a ? pr.b : pr.a;
        const wins = pr.wins[p] || 0;
        const flowToP = p === pr.b ? pr.flow : -pr.flow;
        if (wins / n >= 0.75 && flowToP >= n) {
          out.push(flag('win-trading', 'high', [other, p], pr.games.slice(-10),
            `${name(p)} won ${wins} of ${n} games with ${name(other)}, and trade value kept flowing to ${name(p)}.`));
        }
      }
      for (const thief of [pr.a, pr.b]) {
        const other = thief === pr.a ? pr.b : pr.a;
        const total = pr.stealsTotal[thief] || 0;
        if (total >= 8 && !(pr.steals[thief] > 0)) {
          out.push(flag('never-robs', 'medium', [thief, other], pr.games.slice(-10),
            `${name(thief)} stole ${total} times in ${n} games with ${name(other)} and never from ${name(other)}.`));
        }
      }
    }
  }

  // --- per-profile patterns
  for (const [pid, p] of perProfile) {
    const recentAb = p.abandons.filter((a) => p.recent.slice(-10).includes(a.game));
    if (recentAb.length >= 2) {
      const lastPlace = recentAb.filter((a) => a.last).length;
      out.push(flag('abandons', lastPlace >= 2 ? 'medium' : 'low', [pid], recentAb.map((a) => a.game),
        `${name(pid)} left ${recentAb.length} of their last ${Math.min(10, p.games)} ranked games${lastPlace ? `, ${lastPlace} while in last place` : ''}.`));
    }
    if (p.games >= 5 && p.games < 15 && p.wins / p.games >= 0.6) {
      out.push(flag('strong-new-profile', 'medium', [pid], p.recent.slice(-5),
        `${name(pid)} won ${p.wins} of their first ${p.games} ranked games (a second account, or simply strong).`));
    }
    const last = p.surprise.slice(-10);
    if (last.length >= 6) {
      const diff = last.reduce((t, s) => t + s.actual - s.expected, 0);
      const sd = Math.sqrt(last.reduce((t, s) => t + s.variance, 0)) || 1;
      const z = diff / sd;
      if (z >= 3) out.push(flag('above-rating', 'low', [pid], last.map((s) => s.game), `${name(pid)} has finished far above their rating for ${last.length} games (z = ${z.toFixed(1)}). Fast improvement or a stronger player on the account.`));
      if (z <= -3) out.push(flag('below-rating', 'low', [pid], last.map((s) => s.game), `${name(pid)} has finished far below their rating for ${last.length} games (z = ${z.toFixed(1)}). Possibly throwing games.`));
    }
    // --- engine match (engine-match.js): agrees with SamBot far more than people do, over many decisions
    const lastM = p.match.slice(-MATCH.games);
    const mn = lastM.reduce((t, m) => t + m.n, 0), mh = lastM.reduce((t, m) => t + m.hit, 0);
    if (mn >= MATCH.minDecisions && mh / mn >= MATCH.flag) {
      out.push(flag('engine-match', mh / mn >= MATCH.high ? 'high' : 'medium', [pid], lastM.map((m) => m.game),
        `${name(pid)} made SamBot's choice in ${Math.round((100 * mh) / mn)}% of ${mn} decisions over ${lastM.length} games (hard bots: about ${Math.round(100 * MATCH.typical)}%).`));
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
}
