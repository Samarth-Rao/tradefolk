// Chat: nothing is hidden, but extreme messages are recorded for the admin app (server/admin.js). A slur or a threat
// also mutes its sender at once, longer each time; a mere mention (level 1) is only recorded. Permanent mutes are
// given by an admin, never automatically. Kept per person in DATA_DIR/chat.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { severeWord } from './name-filter.js';

const DAY = 864e5;
export const KEEP_DAYS = 90, STEPS = [1, 3, 7, 30]; // offences count for 90 days; days muted for the 1st, 2nd... (also on the privacy page)
const WEIGHT = { 1: 1, 2: 3, 3: 4 }, MAX_PEOPLE = 2000, MAX_EACH = 50;
const newId = () => crypto.randomBytes(6).toString('hex');

export function createChatWatch({ dir, now = () => Date.now() }) {
  const file = path.join(dir, 'chat.json');
  let people = []; // { id, name, ids, offences: [{ id, ts, room, name, word, level, text, before, days }], mute: { until, by, ts, offence } | null, reviewed }
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); people = Array.isArray(d.people) ? d.people : fromFlags(d); } catch (e) {
    if (e.code !== 'ENOENT') { console.error('chat.json could not be read; kept as chat.json.bad', e.message); try { fs.renameSync(file, file + '.bad'); } catch {} }
  }
  // The first version kept loose flags and mutes.
  function fromFlags(d) {
    const list = (ids) => Object.entries(ids || {}).map(([k, v]) => `${k}:${v}`);
    return [...(d.flags || []).map((f) => ({ id: newId(), name: f.name, ids: list(f.ids), offences: [{ id: f.id, ts: f.ts, room: f.room, name: f.name, word: f.word, level: severeWord(f.text)?.level || 1, text: f.text, before: f.before, days: 0 }], mute: null, reviewed: 0 })),
      ...(d.mutes || []).map((m) => ({ id: newId(), name: m.name, ids: list(m.ids), offences: [], mute: { until: m.until, by: 'admin', ts: m.ts }, reviewed: m.ts }))];
  }
  const muted = (p) => !!p.mute && (p.mute.until == null || p.mute.until > now());
  function tidy() {
    const before = JSON.stringify(people).length;
    for (const p of people) { p.offences = p.offences.filter((o) => now() - o.ts < KEEP_DAYS * DAY).slice(-MAX_EACH); if (!muted(p)) p.mute = null; }
    people = people.filter((p) => p.mute || p.offences.length);
    if (people.length > MAX_PEOPLE) { // forget those quiet the longest, but nobody who is muted
      const last = (p) => (p.mute ? Infinity : p.offences.at(-1).ts);
      people = people.sort((a, b) => last(b) - last(a)).filter((p, i) => i < MAX_PEOPLE || p.mute);
    }
    return JSON.stringify(people).length !== before;
  }
  function save() {
    tidy();
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify({ people }), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('chat save', e); }
  }
  setInterval(() => { if (tidy()) save(); }, 36e5).unref();

  // Who someone is: their player profile and account, which follow them to other rooms, and always this seat.
  const seatKey = (seat) => crypto.createHash('sha256').update(String(seat.token)).digest('base64url').slice(0, 16);
  const idsOf = (seat) => [`seat:${seatKey(seat)}`, seat.profileId && `profile:${seat.profileId}`, seat.acct && `acct:${seat.acct}`].filter(Boolean);
  const recordsOf = (ids) => people.filter((p) => p.ids.some((x) => ids.includes(x)));

  /** What a muted player is told, or null. */
  function refusal(seat) {
    const mutes = recordsOf(idsOf(seat)).filter(muted).map((p) => p.mute);
    if (!mutes.length) return null;
    if (mutes.some((m) => m.until == null)) return 'You are permanently muted in chat for offensive messages.';
    return `You are muted in chat for offensive messages. Hours left: ${Math.ceil((Math.max(...mutes.map((m) => m.until)) - now()) / 36e5)}.`;
  }
  /** Call after a message is in room.chat. Returns what to tell the sender when it muted them, else null. */
  function look(room, seat, text) {
    const hit = severeWord(text); if (!hit) return null;
    tidy();
    const ids = idsOf(seat), known = recordsOf(ids);
    let p = known[0];
    if (!p) people.push(p = { id: newId(), name: seat.name, ids: [], offences: [], mute: null, reviewed: 0 });
    for (const q of known.slice(1)) { // a guest who signs in turns out to be someone we know: one record from here on
      p.ids.push(...q.ids); p.offences.push(...q.offences); p.mute ||= q.mute; people.splice(people.indexOf(q), 1);
    }
    p.offences.sort((a, b) => a.ts - b.ts);
    p.ids = [...new Set([...p.ids, ...ids])]; p.name = seat.name; p.reviewed = 0;
    const o = { id: newId(), ts: now(), room: room.id, name: seat.name, word: hit.word, level: hit.level, text, before: room.chat.slice(-4, -1).map((m) => `${m.name}: ${m.text}`), days: 0 };
    if (hit.level > 1) {
      o.days = STEPS[Math.min(p.offences.filter((x) => x.level > 1).length, STEPS.length - 1)];
      p.mute = { until: now() + o.days * DAY, by: 'auto', ts: now(), offence: o.id };
    }
    p.offences.push(o); save();
    return o.days ? refusal(seat) : null;
  }

  // Admin side. Worst first: every offence adds its weight, and the sum counts once more for each repeat.
  const score = (p) => p.offences.reduce((s, o) => s + WEIGHT[o.level], 0) * Math.max(1, p.offences.filter((o) => o.level > 1).length);
  function report() {
    tidy();
    return people.map((p) => ({ id: p.id, name: p.name, profiles: p.ids.filter((x) => x.startsWith('profile:')).map((x) => x.slice(8)), signedIn: p.ids.some((x) => x.startsWith('acct:')),
      offences: [...p.offences].reverse(), mute: p.mute, reviewed: !!p.reviewed, score: score(p) }))
      .sort((a, b) => a.reviewed - b.reviewed || b.score - a.score || (b.offences[0]?.ts || 0) - (a.offences[0]?.ts || 0));
  }
  /** mute { id, days | null }, unmute { id }, reviewed { id }, forgive { id, offence }: { ok } or { error }. */
  function admin(op, b) {
    const p = people.find((x) => x.id === b.id);
    if (!p) return { error: 'Unknown player' };
    if (op === 'mute') {
      const days = b.days === null ? null : Number(b.days);
      if (days !== null && !(days > 0 && days <= 3650)) return { error: 'Days: 1 to 3650' };
      p.mute = { until: days === null ? null : now() + days * DAY, by: 'admin', ts: now() }; p.reviewed = now();
    } else if (op === 'unmute') p.mute = null;
    else if (op === 'reviewed') p.reviewed = now();
    else if (op === 'forgive') { // a mistake: it no longer counts, and the mute it caused ends
      if (!p.offences.some((o) => o.id === b.offence)) return { error: 'Unknown message' };
      p.offences = p.offences.filter((o) => o.id !== b.offence);
      if (p.mute?.offence === b.offence) p.mute = null;
    } else return { error: 'Unknown admin action' };
    save(); return { ok: true };
  }
  if (tidy()) save();
  return { refusal, look, report, admin };
}
