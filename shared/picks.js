// The choices a button asks for, one after another (ui.actions[].picks). What can be picked may hang on what was picked before:
//   by: { key, of: { value: options } }   only these, after that value for an earlier choice
//   not: [keys]                            nothing that was already picked for these
//   optional: true                         passed over when nothing is left to pick
// `options` stays the list of everything any earlier choice allows, for bots and for the first look.
const idOf = (o) => (o && typeof o === 'object' ? o.value : o);
export function pickOptions(pick, vals = {}) {
  let o = pick.by ? pick.by.of[vals[pick.by.key]] || [] : pick.options;
  if (o && pick.not) { const used = pick.not.map((k) => vals[k]); o = o.filter((x) => !used.includes(idOf(x))); }
  return o;
}
/** The number of the next choice to ask for, from i on (picks.length: none left). */
export function nextPick(picks, i, vals) {
  while (i < picks.length && picks[i].optional && !(pickOptions(picks[i], vals) || []).length) i++;
  return i;
}
