// shared/fonts.js: each kind of text has a font, a missing file falls back, and private-use fonts stay out of git.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { TEXT, FONTS, fontCss, firstFonts } from '../shared/fonts.js';

const root = new URL('..', import.meta.url).pathname, read = (p) => fs.readFileSync(root + p, 'utf8');
const personal = Object.values(FONTS).filter((f) => f.personal).flatMap((f) => f.files.map(([n]) => n));
for (const list of Object.values(TEXT)) for (const n of list) assert.ok(FONTS[n], `shared/fonts.js: "${n}" is in TEXT but not in FONTS`);
for (const [k, list] of Object.entries(TEXT)) assert.ok(list.some((n) => !FONTS[n].personal && !FONTS[n].languages), `${k} needs a font that is public and has every language`);

const pub = fontCss((f) => !personal.includes(f)), all = fontCss(() => true);
for (const f of personal) { assert.ok(!pub.includes(f)); assert.ok(!firstFonts((x) => !personal.includes(x)).includes(f)); }
assert.ok(!/undefined|null/.test(pub + all));
const css = fontCss(() => true, { body: ['X', 'Caudex'] }, { ...FONTS, X: { files: [['x.ttf', '400']], languages: ['en'], scale: 1.2 } });
assert.match(css, /:root\{--font-body:'Caudex',/); assert.match(css, /:root:lang\(en\)\{--font-body:'X','Caudex',/); assert.match(css, /size-adjust:120%/);

// Every font in the styles and drawings is one of these kinds.
for (const p of ['public/css/style.css', 'public/css/game.css', ...fs.readdirSync(root + 'public/js').map((f) => 'public/js/' + f)]) {
  for (const [, k] of read(p).matchAll(/var\(--font-([a-z]+)/g)) assert.ok(TEXT[k], `${p}: --font-${k} is not in shared/fonts.js`);
  assert.ok(!/Caudex|Grenze|system-ui/.test(read(p)), `${p} names a font itself; use var(--font-...)`);
}
let tracked = null; try { tracked = execFileSync('git', ['ls-files', 'public/fonts'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { /* not a git checkout */ }
if (tracked != null) for (const f of personal) assert.ok(!tracked.includes(f), `${f} may not be published: its licence is for private use`);
console.log('fonts: all passed');
