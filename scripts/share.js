import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const kids = [];
const PUBLIC_FILE = path.join(root, 'data', 'public-url.txt');
const bye = () => { try { fs.rmSync(PUBLIC_FILE, { force: true }); } catch {} for (const k of kids) try { k.kill(); } catch {} };
process.on('exit', bye);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { bye(); process.exit(0); });

const listening = await new Promise(r => { const c = net.connect(PORT, '127.0.0.1'); c.on('connect', () => { c.destroy(); r(true); }); c.on('error', () => r(false)); });
if (!listening) {
  const s = spawn(process.execPath, ['server.js'], { cwd: root, stdio: 'inherit', env: { ...process.env, PORT: String(PORT) } });
  kids.push(s); await new Promise(r => setTimeout(r, 800));
}
const cf = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${PORT}`, '--no-autoupdate'], { stdio: ['ignore', 'pipe', 'pipe'] });
kids.push(cf);
cf.on('error', e => {
  if (e.code === 'ENOENT') console.log('cloudflared not found. Install it with:\n  brew install cloudflared');
  else console.error(e);
  bye(); process.exit(1);
});
let shown = false;
const onData = d => {
  const m = !shown && String(d).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (!m) return; shown = true;
  const line = ` Send this link to your friends: ${m[0]} `;
  const bar = '─'.repeat(line.length);
  console.log(`\n┌${bar}┐\n│${line}│\n└${bar}┘\n`);
  console.log('Create a game there (or at http://localhost:' + PORT + ') and paste the room link into your group chat.');
  console.log('Keep this window open while you play. Ctrl+C stops sharing.\n');
  try { fs.mkdirSync(path.dirname(PUBLIC_FILE), { recursive: true }); fs.writeFileSync(PUBLIC_FILE, m[0]); } catch {}
  // Give the tunnel a moment to become reachable, then open it for the host.
  if (process.platform === 'darwin' && !process.env.NO_OPEN) setTimeout(() => spawn('open', [m[0]], { stdio: 'ignore' }), 5000);
};
cf.stdout.on('data', onData); cf.stderr.on('data', onData);
cf.on('exit', () => { bye(); process.exit(0); });
