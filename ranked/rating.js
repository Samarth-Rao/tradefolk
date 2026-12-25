// Multiplayer skill ratings for ranked games (server-side, no dependencies).
//
// Model: Weng & Lin (2011), "A Bayesian Approximation Method for Online
// Ranking", Plackett-Luce variant, the method behind OpenSkill. Each player has
// a skill estimate mu and an uncertainty sigma. After a game, everyone's mu
// moves by how much better or worse they finished than their ratings
// predicted, and sigma shrinks. Ties are allowed.
//
// Units are Elo-like (mu starts at 1500), chosen so that a 4-player table of
// well-known players matches the Plackett-Luce scale used by the bot lab
// (catanai/src/arena.py: 400/ln10 per natural unit, AlphaBeta = 1500).
//
// Bots can be anchors: their rating is fixed and they are never updated, so
// human ratings land on the same scale as the bots' calibrated strengths.

export const DEFAULTS = {
  mu: 1500,
  sigma: 350, // a new player could be anywhere from beginner to expert
  beta: 87, // performance noise per player; 2*beta = 400/ln10 for 4 players
  tau: 4, // sigma regrowth per game, so ratings keep adapting
  kappa: 1e-4,
  provisionalSigma: 150, // shown as provisional above this
};

export const newRating = (o = {}) => ({ mu: o.mu ?? DEFAULTS.mu, sigma: o.sigma ?? DEFAULTS.sigma });

/**
 * One game's update.
 * players: [{ mu, sigma, fixed? }]   (fixed = anchor, not updated)
 * ranks:   [number]                  lower is better; equal = tie (e.g. 1,2,2,4)
 * returns new [{ mu, sigma }] in the same order.
 */
export function updateRatings(players, ranks, opts = {}) {
  const { beta, tau, kappa } = { ...DEFAULTS, ...opts };
  const n = players.length;
  if (n < 2) return players.map((p) => ({ mu: p.mu, sigma: p.sigma }));
  const sig = players.map((p) => (p.fixed ? p.sigma : Math.sqrt(p.sigma ** 2 + tau ** 2)));
  const c = Math.sqrt(sig.reduce((t, s) => t + s * s + beta * beta, 0));
  const e = players.map((p) => Math.exp(p.mu / c));
  // sumQ[q]: total strength of everyone who finished at or below q's rank
  const sumQ = ranks.map((rq) => e.reduce((t, ei, i) => t + (ranks[i] >= rq ? ei : 0), 0));
  const A = ranks.map((rq) => ranks.filter((r) => r === rq).length);
  return players.map((p, i) => {
    if (p.fixed) return { mu: p.mu, sigma: p.sigma };
    let omega = 0;
    let delta = 0;
    for (let q = 0; q < n; q++) {
      if (ranks[q] > ranks[i]) continue;
      const quot = e[i] / sumQ[q];
      omega += (q === i ? 1 - quot : -quot) / A[q];
      delta += (quot * (1 - quot)) / A[q];
    }
    const s2 = sig[i] ** 2;
    const gamma = sig[i] / c;
    return {
      mu: p.mu + (s2 / c) * omega,
      sigma: sig[i] * Math.sqrt(Math.max(1 - (gamma * s2 * delta) / (c * c), kappa)),
    };
  });
}

/** Ranks from final points: winner first, then by VP (ties share a rank). */
export function ranksFromVp(vps, winner) {
  const key = vps.map((v, i) => (i === winner ? Infinity : v));
  return key.map((k) => 1 + key.filter((x) => x > k).length);
}

/** Chance that a beats b head to head, from two ratings. */
export function beats(a, b, opts = {}) {
  const { beta } = { ...DEFAULTS, ...opts };
  const c = Math.sqrt(a.sigma ** 2 + b.sigma ** 2 + 2 * beta * beta);
  return 1 / (1 + Math.exp((b.mu - a.mu) / c));
}

/** Expected and actual share of opponents beaten, for one player in one game. */
export function surprise(players, ranks, i, opts) {
  let expected = 0;
  let actual = 0;
  let variance = 0;
  for (let j = 0; j < players.length; j++) {
    if (j === i) continue;
    const p = beats(players[i], players[j], opts);
    expected += p;
    variance += p * (1 - p);
    actual += ranks[i] < ranks[j] ? 1 : ranks[i] === ranks[j] ? 0.5 : 0;
  }
  return { expected, actual, variance };
}

/** Least-squares slope of ys per step (rating change per game). */
export function slope(ys) {
  const n = ys.length;
  if (n < 2) return 0;
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  ys.forEach((y, x) => { num += (x - mx) * (y - my); den += (x - mx) ** 2; });
  return num / den;
}

export const conservative = (r) => r.mu - 2 * r.sigma;
export const isProvisional = (r, games) => r.sigma > DEFAULTS.provisionalSigma || games < 5;
