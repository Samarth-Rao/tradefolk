// Chat: extreme messages are flagged for the admin page, and an admin can mute a player for a while or for good.
// Nothing is blocked or punished automatically. Stored in DATA_DIR/chat.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { severeWord } from './name-filter.js';

const KEEP = 90 * 864e5, MAX_FLAGS = 500; // also on the privacy page
export function createChatWatch({ dir, adminToken, now = () => Date.now() }) {
  const file = path.join(dir, 'chat.json');
  let d = { flags: [], mutes: [] };
  try { d = { ...d, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch (e) { if (e.code !== 'ENOENT') { console.error('chat.json could not be read; kept as chat.json.bad', e.message); try { fs.renameSync(file, file + '.bad'); } catch {} } }
  function tidy() {
    const t = now(), n = d.flags.length + d.mutes.length;
    d.flags = d.flags.filter((f) => t - f.ts < KEEP).slice(-MAX_FLAGS);
    d.mutes = d.mutes.filter((m) => m.until == null || m.until > t);
    return d.flags.length + d.mutes.length !== n;
  }
  function save() {
    tidy();
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(d), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch (e) { console.error('chat save', e); }
  }
  const sweep = setInterval(() => { if (tidy()) save(); }, 36e5); sweep.unref();
  if (tidy()) save();
  // Who someone is: their player profile and account, which follow them to other rooms, and always this seat.
  const seatKey = (seat) => crypto.createHash('sha256').update(String(seat.token)).digest('base64url').slice(0, 16);
  const idsOf = (seat) => ({ seat: seatKey(seat), ...(seat.profileId && { profile: seat.profileId }), ...(seat.acct && { acct: seat.acct }) });
  const same = (a, b) => ['seat', 'profile', 'acct'].some((k) => a[k] && a[k] === b[k]);
  /** The refusal for a muted player, or null. */
  function refusal(seat) {
    const ids = idsOf(seat), mine = d.mutes.filter((m) => same(m.ids, ids) && (m.until == null || m.until > now()));
    if (!mine.length) return null;
    if (mine.some((m) => m.until == null)) return 'You are permanently muted in chat for offensive messages.';
    return `You are muted in chat for offensive messages. Hours left: ${Math.ceil((Math.max(...mine.map((m) => m.until)) - now()) / 36e5)}.`;
  }
  /** Call after a message is in room.chat. */
  function look(room, seat, text) {
    const word = severeWord(text); if (!word) return;
    d.flags.push({ id: crypto.randomBytes(6).toString('hex'), ts: now(), room: room.id, name: seat.name, ids: idsOf(seat), word, text, before: room.chat.slice(-4, -1).map((m) => `${m.name}: ${m.text}`) });
    save();
  }
  const isAdmin = (req) => { const a = Buffer.from(String(req.headers['x-admin-token'] || '')), b = Buffer.from(adminToken()); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  /** Admin calls: [status, answer]. */
  function admin(req, op, b) {
    if (!isAdmin(req)) return [403, { error: 'Admin token required' }];
    if (req.method === 'GET' && op === 'report') { tidy(); return [200, { flags: [...d.flags].reverse(), mutes: d.mutes }]; }
    if (req.method !== 'POST') return [404, { error: 'not found' }];
    const f = d.flags.find((x) => x.id === b.flagId);
    if (op === 'mute') {
      const days = b.days == null ? null : Number(b.days);
      if (!f) return [400, { error: 'Unknown message' }];
      if (days != null && !(days > 0 && days <= 3650)) return [400, { error: 'Days: 1 to 3650' }];
      d.mutes = d.mutes.filter((m) => !same(m.ids, f.ids));
      d.mutes.push({ id: crypto.randomBytes(6).toString('hex'), name: f.name, ids: f.ids, text: f.text, ts: now(), until: days == null ? null : now() + days * 864e5 });
      d.flags = d.flags.filter((x) => !same(x.ids, f.ids));
    } else if (op === 'unmute') d.mutes = d.mutes.filter((m) => m.id !== b.id);
    else if (op === 'dismiss') d.flags = d.flags.filter((x) => x.id !== b.flagId);
    else return [404, { error: 'not found' }];
    save(); return [200, { ok: true }];
  }
  return { refusal, look, admin };
}
