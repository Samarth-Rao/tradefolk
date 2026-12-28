// Downloads everything the server keeps, or puts such a file back. The file holds sign-ins and seat keys: keep it private.
//   ADMIN_KEY=... node scripts/backup.js https://admin.example.com [folder]        (default folder: backups)
//   ADMIN_KEY=... node scripts/backup.js https://admin.example.com --restore FILE  (replaces ALL data on the server)
// ADMIN_KEY_FILE=path reads the key from a file. Keeps the newest 30 backups in the folder.
import fs from 'node:fs';
import path from 'node:path';

const [site, a, b] = process.argv.slice(2);
const key = (process.env.ADMIN_KEY || (process.env.ADMIN_KEY_FILE && fs.readFileSync(process.env.ADMIN_KEY_FILE, 'utf8')) || '').trim();
const fail = (m) => { console.error(m); process.exit(1); };
if (!site || !key) fail('Usage: ADMIN_KEY=... node scripts/backup.js <admin address> [folder | --restore file]');
if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)[:/]?/.test(site)) fail('Use https: the key would be readable on the way');
const call = async (p, opt = {}) => {
  const r = await fetch(new URL('/api/' + p, site), { ...opt, headers: { 'x-admin-token': key, 'content-type': 'application/json', ...opt.headers } });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) fail(`${r.status}: ${j?.error || 'no answer from the admin app at this address'}`);
  return j;
};
if (a === '--restore') {
  const text = fs.readFileSync(b, 'utf8');
  await call('restore', { method: 'POST', headers: { 'x-replace-everything': 'yes' }, body: text });
  console.log(`Restored the backup of ${JSON.parse(text).at}. The server stops now; the host starts it again with the restored data.`);
} else {
  const dir = a || 'backups', d = await call('backup');
  if (d.tradefolk !== 1 || !d.files?.['rooms.json']) fail('That is not a backup');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = path.join(dir, `tradefolk-${d.at.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(f, JSON.stringify(d), { mode: 0o600 });
  const old = fs.readdirSync(dir).filter((x) => /^tradefolk-\d{4}-.*\.json$/.test(x)).sort().slice(0, -30);
  for (const x of old) fs.rmSync(path.join(dir, x));
  console.log(`${f}: ${JSON.parse(d.files['rooms.json']).length} rooms, ${Object.keys(JSON.parse(d.files['auth/accounts.json'] || '{}')).length} accounts, ${(d.files['ranked/games.jsonl'] || '').split('\n').filter(Boolean).length} ranked games`);
}
