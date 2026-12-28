// Watchlist: patterns in ranked games that deserve a human look.
// Flags never punish anyone by themselves; an admin decides (ban, void, dismiss).
//
// scan(games, ctx) -> [{ id, type, severity, profiles, games, text }]
// games: finished ranked game records (see index.js finish()), oldest first,
//        voided games already removed.
// ctx:   { names: {pid: name}, config: overrides of DEFAULTS (index.js reads them from server settings) }
//
// Catan is played loosely: odd openings, trade sprees and mood swings between games are normal. So every
// check here looks at long runs of games; one game or one burst never flags anyone; and erratic play only
// lowers a player's agreement with the bot, so it can never raise an engine flag.
//
// DEFAULTS are deliberately lenient. The server runs with its own values (data/ranked/watch.json or the
// RANKED_WATCH environment variable; see README.md), which are not published.

export const DEFAULTS = {
  // Agreement with SamBot (engine-match.js) over the last `games` games, counting only clear decisions
  // (placements, robber, steals, discards where SamBot's best choice leads the next by minGap in win
  // probability). Calibration (catanai/research/enginematch, 20-game windows): copying SamBot level 9-10
  // agrees 86-99%; the site's bots and human-like bots 23-63%. About 3.5 clear decisions a game.
  match: { games: 20, minDecisions: 60, flag: 0.85, high: 0.92, minGap: 0.01 },
  // A sustained rise toward SamBot: the last `recent` games agree far more than this profile's own earlier
  // games did (z test on the two rates), and end up high. Only a rise counts; a drop is never flagged.
  rise: { early: 15, recent: 15, minDecisions: 45, z: 4, minRise: 0.25, minRate: 0.8 },
  // Trades and steals between two people: only repeated, across several games, with the same partner.
  feeding: { lopsided: 5, games: 4, ratio: 3 }, // lopsided trades (value ratio 3:1, or a gift) to one partner
  gift: { ratio: 4, games: 4 }, // 4:1 or gift trades from one giver to one receiver, in this many games
  kingmaking: { within: 2, games: 4 }, // favorable trades to a leader near the win, same pair, this many games
  winTrading: { games: 8, winShare: 0.8 },
  neverRobs: { steals: 12, games: 6 },
  // One profile
  newProfile: { minGames: 8, maxGames: 20, winShare: 0.7 },
  aboveRating: { games: 12, z: 3.5 },
  fastPlay: { ms: 600, decisions: 60, games: 3 }, // bot-fast (median ms per decision) in this many of the last 10 games
  abandons: { window: 10, count: 3 },
};

const HUMAN = (pid) => typeof pid === 'string' && !pid.startsWith('bot:');
const sum = (o) => Object.values(o || {}).reduce((t, x) => t + (x || 0), 0);
const worth = (cards, values) => Object.entries(cards || {}).reduce((t, [r, n]) => t + (n || 0) * (values?.[r] ?? 1), 0);

function flag(type, severity, profiles, games, text) {
  const id = `${type}:${[...profiles].sort().join(',')}:${games.length ? games[games.length - 1] : ''}`;
  return { id, type, severity, profiles, games, text };
}

/** DEFAULTS with overrides, one level deep ({ match: { flag: 0.9 } } changes only that value). */
export function watchConfig(over = {}) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = { ...DEFAULTS[k], ...(over && typeof over[k] === 'object' ? over[k] : {}) };
  return out;
}

/** The seat whose player won: nobody (null) when they had left and the bot in their seat won. */
export const wonBy = (g) => ((g.abandons || []).some((a) => a.seat === g.winner) ? null : g.winner);

export function tradeGain(tr, values) {
  return worth(tr.give, values) - worth(tr.get, values);
}

const rate = (ms) => { const n = ms.reduce((t, m) => t + m.n, 0), h = ms.reduce((t, m) => t + m.hit, 0); return { n, h, r: n ? h / n : 0 }; };

export function scan(games, ctx = {}) {
  const C = watchConfig(ctx.config);
  const name = (pid) => ctx.names?.[pid] || pid;
  const out = [];
  const pairs = new Map(); // "a|b" (sorted) -> games together, wins, trade flow, repeated patterns (sets of game ids)
  const pairOf = (a, b) => {
    const k = [a, b].sort().join('|');
    if (!pairs.has(k)) pairs.set(k, { a: [a, b].sort()[0], b: [a, b].sort()[1], games: [], wins: {}, flow: 0, lopsided: {}, lopGames: {}, gifts: {}, kings: {}, steals: {}, stealsTotal: {}, stealGames: {} });
    return pairs.get(k);
  };
  const addGame = (m, key, gid) => (m[key] || (m[key] = new Set())).add(gid);
  const perProfile = new Map();
  const prof = (pid) => {
    if (!perProfile.has(pid)) perProfile.set(pid, { games: 0, wins: 0, abandons: [], surprise: [], recent: [], match: [], fast: [] });
    return perProfile.get(pid);
  };

  for (const g of games) {
    const humans = g.players.filter(HUMAN);
    const target = g.vpTarget || 10;
    // --- same device at one table (a fact, not a pattern)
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
      if (wonBy(g) === i) p.wins++;
      p.recent.push(g.id);
      if (g.surprise?.[i]) p.surprise.push({ game: g.id, ...g.surprise[i] });
      if (g.match?.[i]?.n) p.match.push({ game: g.id, n: g.match[i].n, hit: g.match[i].hit });
      const ms = g.medianMs?.[i];
      if (ms != null && (g.decisions?.[i] || 0) >= C.fastPlay.decisions && ms < C.fastPlay.ms) p.fast.push({ game: g.id, ms });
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
        const w = g.players[wonBy(g)];
        if (w === humans[i] || w === humans[j]) pr.wins[w] = (pr.wins[w] || 0) + 1;
      }
    }
    for (const tr of g.trades || []) {
      const from = g.players[tr.from];
      const to = g.players[tr.to];
      if (!HUMAN(from) || !HUMAN(to)) continue; // trades with bots are never evidence
      const gain = tradeGain(tr, g.values); // positive: `to` got more than it gave
      const gift = sum(tr.get) === 0 || sum(tr.give) === 0;
      const ratio = worth(tr.give, g.values) / Math.max(0.5, worth(tr.get, g.values));
      const receiver = gain > 0 ? to : from;
      const giver = gain > 0 ? from : to;
      const pr = pairOf(from, to);
      pr.flow += pr.a === giver ? Math.abs(gain) : -Math.abs(gain);
      if (gift || ratio >= C.feeding.ratio || ratio <= 1 / C.feeding.ratio) { pr.lopsided[receiver] = (pr.lopsided[receiver] || 0) + 1; addGame(pr.lopGames, receiver, g.id); }
      if (gift || ratio >= C.gift.ratio || ratio <= 1 / C.gift.ratio) addGame(pr.gifts, receiver, g.id);
      const recvVp = gain > 0 ? tr.vpTo : tr.vpFrom;
      if (recvVp >= target - C.kingmaking.within && Math.abs(gain) >= 1 && (tr.maxOtherVp ?? 0) <= recvVp) addGame(pr.kings, receiver, g.id);
    }
    for (const st of g.steals || []) {
      const thief = g.players[st.thief];
      const victim = g.players[st.victim];
      if (!HUMAN(thief)) continue;
      for (const other of humans) {
        if (other === thief) continue;
        const pr = pairOf(thief, other);
        pr.stealsTotal[thief] = (pr.stealsTotal[thief] || 0) + 1;
        addGame(pr.stealGames, thief, g.id);
        if (other === victim) pr.steals[thief] = (pr.steals[thief] || 0) + 1;
      }
    }
  }

  // --- pair patterns: the same partner, over several games
  for (const pr of pairs.values()) {
    const n = pr.games.length;
    const other = (p) => (p === pr.a ? pr.b : pr.a);
    for (const recv of [pr.a, pr.b]) {
      const giver = other(recv);
      const lop = pr.lopsided[recv] || 0, lopGames = pr.lopGames[recv]?.size || 0;
      if (lop >= C.feeding.lopsided && lopGames >= C.feeding.games) {
        out.push(flag('feeding', 'high', [giver, recv], [...pr.lopGames[recv]].slice(-10), `${lop} lopsided trades from ${name(giver)} to ${name(recv)}, in ${lopGames} of their ${n} games together.`));
      } else if ((pr.gifts[recv]?.size || 0) >= C.gift.games) {
        out.push(flag('gift-trade', 'medium', [giver, recv], [...pr.gifts[recv]].slice(-10), `${name(giver)} gave ${name(recv)} far more than they got, in ${pr.gifts[recv].size} different games.`));
      }
      if ((pr.kings[recv]?.size || 0) >= C.kingmaking.games) {
        out.push(flag('kingmaking', 'medium', [giver, recv], [...pr.kings[recv]].slice(-10), `${name(giver)} gave ${name(recv)} favorable trades while ${name(recv)} led near the win, in ${pr.kings[recv].size} different games.`));
      }
    }
    if (n >= C.winTrading.games) {
      for (const p of [pr.a, pr.b]) {
        const wins = pr.wins[p] || 0;
        const flowToP = p === pr.b ? pr.flow : -pr.flow;
        if (wins / n >= C.winTrading.winShare && flowToP >= n) {
          out.push(flag('win-trading', 'high', [other(p), p], pr.games.slice(-10), `${name(p)} won ${wins} of ${n} games with ${name(other(p))}, and trade value kept flowing to ${name(p)}.`));
        }
      }
    }
    for (const thief of [pr.a, pr.b]) {
      const total = pr.stealsTotal[thief] || 0, inGames = pr.stealGames[thief]?.size || 0;
      if (total >= C.neverRobs.steals && inGames >= C.neverRobs.games && !(pr.steals[thief] > 0)) {
        out.push(flag('never-robs', 'medium', [thief, other(thief)], pr.games.slice(-10), `${name(thief)} stole ${total} times over ${inGames} games with ${name(other(thief))} and never from ${name(other(thief))}.`));
      }
    }
  }

  // --- per-profile patterns (long runs only)
  for (const [pid, p] of perProfile) {
    const win = p.recent.slice(-C.abandons.window);
    const recentAb = p.abandons.filter((a) => win.includes(a.game));
    if (recentAb.length >= C.abandons.count) {
      const lastPlace = recentAb.filter((a) => a.last).length;
      out.push(flag('abandons', lastPlace >= 2 ? 'medium' : 'low', [pid], recentAb.map((a) => a.game),
        `${name(pid)} left ${recentAb.length} of their last ${Math.min(C.abandons.window, p.games)} ranked games${lastPlace ? `, ${lastPlace} while in last place` : ''}.`));
    }
    if (p.games >= C.newProfile.minGames && p.games <= C.newProfile.maxGames && p.wins / p.games >= C.newProfile.winShare) {
      out.push(flag('strong-new-profile', 'low', [pid], p.recent.slice(-5),
        `${name(pid)} won ${p.wins} of their first ${p.games} ranked games (a second account, or simply strong).`));
    }
    const last = p.surprise.slice(-C.aboveRating.games);
    if (last.length >= C.aboveRating.games) {
      const diff = last.reduce((t, s) => t + s.actual - s.expected, 0);
      const sd = Math.sqrt(last.reduce((t, s) => t + s.variance, 0)) || 1;
      const z = diff / sd;
      // Only finishing far above the rating. Finishing below it (goofing around) is never flagged.
      if (z >= C.aboveRating.z) out.push(flag('above-rating', 'low', [pid], last.map((s) => s.game), `${name(pid)} has finished far above their rating for ${last.length} games (z = ${z.toFixed(1)}). Fast improvement or a stronger player on the account.`));
    }
    const last10 = new Set(p.recent.slice(-10));
    const fast = p.fast.filter((f) => last10.has(f.game));
    if (fast.length >= C.fastPlay.games) {
      out.push(flag('fast-play', 'low', [pid], fast.map((f) => f.game), `${name(pid)} played bot-fast (median under ${C.fastPlay.ms} ms per decision) in ${fast.length} of their last 10 games.`));
    }
    // --- engine match (engine-match.js): agrees with SamBot far more than people do, over many games
    const lastM = p.match.slice(-C.match.games);
    const m = rate(lastM);
    if (lastM.length >= C.match.games && m.n >= C.match.minDecisions && m.r >= C.match.flag) {
      out.push(flag('engine-match', m.r >= C.match.high ? 'high' : 'medium', [pid], lastM.map((x) => x.game),
        `${name(pid)} made SamBot's choice in ${Math.round(100 * m.r)}% of ${m.n} clear decisions over ${lastM.length} games.`));
    }
    // --- a sustained rise toward SamBot, against the profile's own earlier games (upward only)
    const R = C.rise;
    if (p.match.length >= R.early + R.recent) {
      const before = rate(p.match.slice(0, -R.recent)), now = rate(p.match.slice(-R.recent));
      if (before.n >= R.minDecisions && now.n >= R.minDecisions && now.r >= R.minRate && now.r - before.r >= R.minRise) {
        const pool = (before.h + now.h) / (before.n + now.n);
        const z = (now.r - before.r) / (Math.sqrt(pool * (1 - pool) * (1 / before.n + 1 / now.n)) || 1);
        if (z >= R.z) out.push(flag('match-rise', 'medium', [pid], p.match.slice(-R.recent).map((x) => x.game),
          `${name(pid)} agrees with SamBot in ${Math.round(100 * now.r)}% of clear decisions over their last ${R.recent} games, up from ${Math.round(100 * before.r)}% before (z = ${z.toFixed(1)}).`));
      }
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((x, y) => rank[x.severity] - rank[y.severity]);
}
