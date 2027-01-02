// The board is most of a game's JSON (23 KB of 31, 73 of 82 on the islands map) and hardly ever changes: its text is
// kept until boardV does, and put in where the game or a view is written out.
const kept = new WeakMap(); // board -> { v, text }
export function boardText(g) {
  let k = kept.get(g.board);
  if (!k || k.v !== g.boardV) kept.set(g.board, k = { v: g.boardV, text: JSON.stringify(g.board) });
  return k.text;
}
const HERE = '@board', MARK = `"board":"${HERE}"`; // text that people write can't hold the mark: its quotes are escaped
/** The same as JSON.stringify(room). */
export function roomText(room) {
  const g = room.game;
  if (!g || !g.board) return JSON.stringify(room);
  const [a, b] = JSON.stringify({ ...room, game: { ...g, board: HERE } }).split(MARK);
  return `${a}"board":${boardText(g)}${b}`;
}
