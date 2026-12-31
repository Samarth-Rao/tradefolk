// What search engines and link previews get: titles, descriptions, the rules text, the sitemap, and "not found" for pages that don't exist.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE } from '../shared/names.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fresh = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'rules-page.js'), '--check'], { encoding: 'utf8' });
assert.equal(fresh.status, 0, fresh.stderr);

const port = await new Promise((r) => { const s = http.createServer().listen(0, () => { const p = s.address().port; s.close(() => r(p)); }); });
const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ADMIN_PORT: '0', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'pages-')), NO_OPEN: '1', PUBLIC_URL: 'https://game.example' }, stdio: ['ignore', 'pipe', 'inherit'] });
const get = async (p) => { const r = await fetch(`http://127.0.0.1:${port}${p}`); return [r.status, await r.text()]; };
const tag = (html, re) => re.exec(html)?.[1];
try {
  await new Promise((ok, no) => { proc.stdout.on('data', (d) => /running on/.test(d) && ok()); proc.on('exit', (c) => no(new Error('server exited ' + c))); });
  const titles = new Set(), descs = new Set(), paths = ['', ...Object.keys(SITE.pages)];
  for (const p of paths) {
    const [code, html] = await get('/' + p);
    assert.equal(code, 200, p);
    const title = tag(html, /<title>([^<]+)<\/title>/), desc = tag(html, /name="description" content="([^"]+)"/);
    titles.add(title); descs.add(desc);
    assert.ok(title.length <= 65 && desc.length >= 50 && desc.length <= 170, `${p}: ${title.length} and ${desc.length} characters`);
    assert.equal(tag(html, /rel="canonical" href="([^"]+)"/), 'https://game.example/' + p);
    assert.equal(tag(html, /name="robots" content="([^"]+)"/), 'index, follow');
    assert.equal((html.match(/<h1\b/g) || []).length, 1, `${p}: one main heading`);
    assert.ok(!/\{\{|\{game\}/.test(html), `${p}: a placeholder is left`);
  }
  assert.deepEqual([titles.size, descs.size], [paths.length, paths.length], 'every page has its own title and description');
  const data = JSON.parse(tag((await get('/'))[1], /<script type="application\/ld\+json">([^]*?)<\/script>/));
  assert.equal(data.url, 'https://game.example/');
  const front = (await get('/'))[1];
  for (const [head, , [, href]] of SITE.homeAbout) assert.ok(front.includes(`<h2>${head}</h2>`) && front.includes(`href="${href}"`), `the home page says it as text: ${head}`);
  const rules = (await get('/rules'))[1];
  assert.ok(rules.includes('id="knights"') && rules.includes('1 Lumber, 1 Brick') && !rules.includes('<svg'), 'the rules are there as text');
  for (const p of ['/r/ABCD', '/profile/abc']) { const [code, html] = await get(p); assert.equal(code, 200); assert.match(html, /name="robots" content="noindex"/); }
  for (const p of ['/nothing/here', '/rules/nothing', '/.git/config', '/constructor']) { const [code, html] = await get(p); assert.equal(code, 404, p); assert.match(html, /content="noindex"/); }
  const old = await fetch(`http://127.0.0.1:${port}/maps?code=abc`, { redirect: 'manual' });
  assert.deepEqual([old.status, old.headers.get('location')], [301, '/map-generator?code=abc']);
  assert.match((await get('/map-generator'))[1], /What makes a board balanced/);
  const map = (await get('/sitemap.xml'))[1];
  assert.deepEqual([...map.matchAll(/<loc>([^<]+)</g)].map((m) => m[1]), paths.map((p) => 'https://game.example/' + p));
  const robots = (await get('/robots.txt'))[1];
  assert.ok(robots.includes('Disallow: /r/') && robots.includes('Sitemap: https://game.example/sitemap.xml'));
  for (const p of ['/robots.txt', '/sitemap.xml', '/llms.txt', '/favicon.ico', '/apple-touch-icon.png']) {
    const r = await fetch(`http://127.0.0.1:${port}${p}`); await r.arrayBuffer();
    assert.ok(r.status === 200 && Number(/max-age=(\d+)/.exec(r.headers.get('cache-control'))?.[1]) >= 86400, `${p} is there and may be kept for a day`);
    if (/ico|png/.test(p)) assert.equal(r.headers.get('content-type'), 'image/png');
  }
  // The AI crawlers' group, read the way crawlers do: the longest matching rule decides.
  const ai = robots.split(/\n\n/).find((g) => /^User-agent: GPTBot$/m.test(g)), lines = [...ai.matchAll(/^(Allow|Disallow): (\S+)$/gm)];
  const may = (p) => lines.filter(([, , r]) => (r.endsWith('$') ? p === r.slice(0, -1) : p.startsWith(r))).sort((a, b) => b[2].length - a[2].length)[0]?.[1] !== 'Disallow';
  assert.deepEqual(['/', '/rules', '/llms.txt', '/leaderboard', '/profile/abc', '/r/ABCD', '/api/info', '/practice', '/map-generator', '/js/app.js', '/rules/x'].filter(may), ['/', '/rules', '/llms.txt', '/map-generator'], 'AI crawlers get the home page, the map generator, the rules and the summary only');
  assert.ok(!/^Disallow: \/(js|css|shared)/m.test(robots), 'search engines can draw the pages');
  assert.match((await get('/llms.txt'))[1], /^# Tradefolk\n[^]*https:\/\/game\.example\/rules/);
  console.log(`pages OK (${paths.length} pages)`);
} finally { proc.kill(); }
