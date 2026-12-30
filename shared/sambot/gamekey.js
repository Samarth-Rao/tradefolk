// Which game a view belongs to, for SamBot's per-game memory (card tracker,
// dice counts, opponent reads, offers made this turn).
//
// The caller can pass a game id (samAction(view, p, { gameId })) and that is
// used as-is. Without one, games are told apart by a fingerprint: player
// names and colours, harbours, and every hex's position, terrain and number.
// Fog tiles change when they're revealed, so a fogged hex matches anything
// and is filled in once it's seen; a game keeps the same key all the way
// through. Two games on the same fixed map with the same names and colours
// can only be told apart by a game id.

// The bot's memories hold a limited number of games. A full one drops the entries unused for longest, never
// all of them: until 12/26 they were emptied, and games being played lost their card counts and refused offers.
/** map's entry for key, now the most recently used; undefined if there is none. */
export function recall(map, key) {
  const v = map.get(key);
  if (v !== undefined) { map.delete(key); map.set(key, v); }
  return v;
}
/** Make room for one more entry. */
export function makeRoom(map, max) { while (map.size >= max) map.delete(map.keys().next().value); }

const coarse = new Map(); // names|colours|geometry|harbours -> [{ id, sigs }]
let nextId = 1;

const hexSig = (h) => (h.terrain === 'fog' ? '?' : `${h.terrain}${h.number || ''}`);

const seen = new WeakMap(); // board object -> key (one view's calls share it)

export function gameKey(view) {
  if (view.gameId != null) return `g:${view.gameId}`;
  const b = view.board;
  const hit = seen.get(b);
  if (hit) return hit;
  const k = fingerprint(view, b);
  seen.set(b, k);
  return k;
}

function fingerprint(view, b) {
  const head = [
    view.players.map((p) => `${p.name}/${p.color}`).join(','),
    b.hexes.map((h) => `${h.q},${h.r}`).join(';'),
    (b.harbors || []).map((h) => `${h.type}${h.ratio}@${h.edge}`).join(';'),
  ].join('|');
  let list = recall(coarse, head);
  if (!list) {
    makeRoom(coarse, 300);
    coarse.set(head, (list = []));
  }
  const sigs = b.hexes.map(hexSig);
  for (const g of list) {
    let ok = true;
    for (let i = 0; i < sigs.length && ok; i++) ok = g.sigs[i] === '?' || sigs[i] === '?' || g.sigs[i] === sigs[i];
    if (!ok) continue;
    for (let i = 0; i < sigs.length; i++) if (g.sigs[i] === '?') g.sigs[i] = sigs[i];
    return `f:${g.id}`;
  }
  if (list.length > 50) list.shift();
  const g = { id: nextId++, sigs };
  list.push(g);
  return `f:${g.id}`;
}

export function resetGameKeys() { coarse.clear(); }
