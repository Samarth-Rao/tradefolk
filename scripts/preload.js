// Writes a <link rel="modulepreload"> for every browser module into public/index.html, so the browser
// fetches them all at once instead of one import level at a time. The ones a game needs, which app.js loads
// later with import(), go into a list that app.js reads (<link rel="game-file">, which means nothing to the browser itself).
// Run after adding, removing or renaming a browser module:  npm run preload
// `node scripts/preload.js --check` only reports whether the list is current (exit 1 if not).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = path.join(root, 'public', 'index.html');
const ENTRY = '/js/app.js';
// Big or rarely needed: SamBot (only some practice games), and pages of their own.
const ON_DEMAND = new Set(['/shared/bot.js', '/js/maps.js', '/js/privacy.js', '/js/rules-page.js']);

// URL path -> file on disk, matching the server: /shared/* is shared/, everything else is public/.
const file = (url) => path.join(root, url.startsWith('/shared/') ? '' : 'public', url);
const resolve = (from, spec) => (spec.startsWith('/') ? spec : path.posix.join(path.posix.dirname(from), spec));
const STATIC = /^\s*(?:import|export)\s+(?:[\w*${}\s,]+?\s+from\s+)?['"]([^'"]+)['"]/gm;
const DYNAMIC = /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
const imports = (url, re) => [...fs.readFileSync(file(url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(re)]
  .map((m) => m[1]).filter((s) => s.startsWith('.') || s.startsWith('/')).map((s) => resolve(url, s));

// Breadth first from `start`, skipping `seen`: shallow modules first, the order the browser finds them.
function walk(start, seen, withDynamic) {
  const out = [];
  for (let q = start; q.length;) {
    const next = [];
    for (const url of q) {
      for (const dep of [...imports(url, STATIC), ...(withDynamic ? imports(url, DYNAMIC) : [])]) {
        if (seen.has(dep) || ON_DEMAND.has(dep)) continue;
        seen.add(dep); out.push(dep); next.push(dep);
      }
    }
    q = next;
  }
  return out;
}
const seen = new Set([ENTRY]);
const first = walk([ENTRY], seen, false);
const later = walk([ENTRY, ...first], seen, true);
const order = [...first, ...later];

const html = fs.readFileSync(HTML, 'utf8');
// The later ones are only named: app.js fetches them when somebody reaches for a game, so a look at the home page stays small.
const links = [...first.map((u) => `<link rel="modulepreload" href="${u}">`), ...later.map((u) => `<link rel="game-file" href="${u}">`)].join('\n');
const out = html.replace(/^<(link rel="(modulepreload|game-file)"|meta name="game-files")[^>]*>\n/gm, '').replace(/<\/head>/, `${links}\n</head>`);

if (process.argv.includes('--check')) {
  if (out === html) { console.log(`modulepreload list is current (${order.length} modules)`); process.exit(0); }
  console.log('modulepreload list in public/index.html is out of date. Run: npm run preload'); process.exit(1);
}
fs.writeFileSync(HTML, out);
console.log(`public/index.html: ${order.length} modules (${first.length} for the first screen, the others for a game)`);
