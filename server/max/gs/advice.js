// Good Settler's opinion of SamBot's moves: the network (net.js), what it sees (see.js) and what it remembers of each game and seat.
// A position equal to the last one does not move the memory; a knight and the hex its robber goes to are one question, as where it was taught.
import { Net, OBS, ACT, HID } from './net.js';
import { observeView, mapOf, KIND } from './see.js';
const one = (c) => KIND[Object.keys(c).find((r) => c[r] > 0)];
/** The network's logit for one of SamBot's moves (samAction's adv), from where our corners and edges are in its numbers. */
function teller(L, map) {
  const at = (v) => map.node[v], way = (e) => 108 + map.edge[e];
  return (a) => {
    switch (a.type) {
      case 'placeSettlement': return L[at(a.vertex)];
      case 'build': return a.kind === 'road' ? L[way(a.at)] : L[(a.kind === 'city' ? 54 : 0) + at(a.at)];
      case 'buyDev': return L[235];
      case 'bankTrade': return L[210 + 5 * one(a.give) + one(a.get)];
      case 'endTurn': return L[181];
      case 'respondTrade': return L[279] - L[280];
      case 'playDev': {
        if (a.card === 'soldier') return L[236];
        if (a.card === 'roadBuilding') return L[237];
        if (a.card === 'monopoly') return L[263 + KIND[a.res]];
        const r = Object.entries(a.cards).flatMap(([x, n]) => Array(n).fill(KIND[x])); return Math.max(L[238 + 5 * r[0] + r[1]], L[238 + 5 * r[1] + r[0]]);
      }
      default: return -99;
    }
  };
}
export const fits = (view) => view.players.length === 4 && mapOf(view.board) !== null;
export class Advice {
  /** read(): the bytes of its weights, asked for at the first question and again after rest(). games: how many games' memories are kept. counts: it also sees my offers left and opened this turn. */
  constructor(read, { how, games = 64, counts = false } = {}) { Object.assign(this, { read, how, games, counts, net: null, mem: new Map(), obs: new Float32Array(OBS) }); }
  /** Lets go of the weights (18 MB); the games' memories stay. */
  rest() { this.net = null; }
  of(game, seat) {
    const k = `${game}|${seat}`, m = this.mem.get(k) || { h: new Float32Array(HID), last: null, L: new Float32Array(ACT), soldiers: null };
    this.mem.delete(k); this.mem.set(k, m); while (this.mem.size > 4 * this.games) this.mem.delete(this.mem.keys().next().value);
    return m;
  }
  say(m, ports) {
    const o = this.obs; if (m.last && m.last.every((x, i) => x === o[i])) return m.L;
    this.net ||= new Net(this.read(), this.how);
    this.net.forward(o, m.h, m.L, ports ? { ports } : undefined); (m.last ||= new Float32Array(OBS)).set(o);
    if (!Number.isFinite(m.L[181])) throw new Error('no number from the network');
    return m.L;
  }
  /** samAction's options with the network's opinion of this view in them, or without the prior where it has none. played: progress cards played so far. */
  see(view, p, { network, ...opts }, played) {
    const map = mapOf(view.board), m = map && this.of(opts.gameId ?? view.gameId, p), n = view.players[p].soldiers || 0; if (!m) return { ...opts, prior: null };
    const mid = view.phase === 'robber' && m.soldiers !== null && n > m.soldiers; m.soldiers = n; if (mid) return { ...opts, prior: null };
    observeView(view, p, map, played, this.obs);
    if (this.counts) { this.obs[1014] = opts.noOffers ? 0 : 1; this.obs[1015] = view.current === p ? Math.min(4, view.turnFlags?.offers || 0) / 4 : 0; } // our tables have no limit for the game
    return { ...opts, adv: teller(this.say(m, map.ports), map) };
  }
}
