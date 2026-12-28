// Scripts and styles have addresses that change with their contents: the browser may keep those for good, and no module is loaded twice.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = await new Promise((r) => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'versions-')), NO_OPEN: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
const at = `http://127.0.0.1:${port}`;
const KEEP = /immutable/;
try {
  await new Promise((ok, no) => { proc.stdout.on('data', (d) => /running on/.test(d) && ok()); proc.on('exit', (c) => no(new Error('server exited ' + c))); });
  const html = await (await fetch(at + '/')).text();
  const linked = [...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);
  const v = /^\/v\/([\w-]{12})\//.exec(linked[0])?.[1];
  assert.ok(v && linked.length > 10);
  // Every module, found the way a browser finds them.
  const seen = new Set(linked), queue = [...seen];
  while (queue.length) {
    const url = queue.pop();
    assert.ok(url.startsWith(`/v/${v}/`), `${url} has no version`);
    const r = await fetch(at + url), body = await r.text();
    assert.equal(r.status, 200, url);
    assert.match(r.headers.get('cache-control'), KEEP, url);
    if (!url.endsWith('.js')) continue;
    assert.ok(!/['"`]\/(js|shared|css)\//.test(body), `${url} names a file without its version`);
    const code = body.replace(/\/\*[^]*?\*\//g, '');
    for (const [, spec] of [...code.matchAll(/^\s*(?:import|export)\s+(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"]+)['"]/gm), ...code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)]) {
      if (!/^[./]/.test(spec)) continue;
      const next = new URL(spec, at + url).pathname;
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  assert.ok(seen.size > 40, `${seen.size} files`);
  // The map generator opens without the game.
  const map = await (await fetch(at + '/map-generator')).text(), mods = [...map.matchAll(/(?:href|src)="\/v\/[\w-]+(\/[^"]+\.js)"/g)].map((m) => m[1]);
  assert.ok(mods.includes('/js/map-page.js') && mods.includes('/shared/mapgen.js') && mods.length < 25, mods.join(' '));
  for (const f of ['/js/app.js', '/js/game.js', '/js/local.js', '/shared/engine.js', '/shared/bot.js']) assert.ok(!mods.includes(f), `the map generator loads ${f}`);
  // Another version's address, and the plain one, work but are not kept.
  for (const p of ['/v/AAAAAAAAAAAA/js/app.js', '/js/app.js', '/shared/names.js']) { const r = await fetch(at + p); assert.equal(r.status, 200, p); assert.equal(r.headers.get('cache-control'), 'no-cache', p); }
  assert.ok((await (await fetch(at + '/js/app.js')).text()).includes("'/shared/"), 'the plain address gives the plain file');
  // Nothing else gets out this way.
  for (const p of ['/server.js', '/server/store.js', '/shared/../server.js', '/shared/%2e%2e/server.js', '/js/..%2f..%2fserver.js', '/index.html', '/fonts/OFL.txt', '/shared/none.js']) assert.equal((await fetch(at + `/v/${v}` + p)).status, 404, p);
} finally { proc.kill(); }
console.log('versions: all passed');
