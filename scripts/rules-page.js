// Writes server/rules.html: the text of the /rules page in English, without pictures. Run after changing any rules text
// or name:  npm run rules      `--check` only reports whether the file is current (exit 1 if not).
import fs from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({ resolve: (s, c, next) => next(s.startsWith('/shared/') ? new URL('..' + s, import.meta.url).href : s, c) });
const { rulesHtml } = await import('../public/js/rules-page.js');
const { N } = await import('../shared/names.js');
const FILE = new URL('../server/rules.html', import.meta.url);

// Drops every element of the kinds that only hold pictures, with what is inside.
function without(html, open) {
  for (let i; (i = html.search(open)) >= 0;) {
    const tag = /^<(\w+)/.exec(html.slice(i))[1], re = new RegExp(`<(/?)${tag}\\b[^>]*?(/?)>`, 'g'); re.lastIndex = i;
    let depth = 0, m; while ((m = re.exec(html))) { depth += m[1] ? -1 : m[2] ? 0 : 1; if (!depth) break; }
    if (!m) throw new Error('unclosed ' + tag);
    html = html.slice(0, i) + html.slice(re.lastIndex);
  }
  return html;
}
// A price is a row of card pictures: say it in words.
const price = (part) => { const n = {}; for (const [, r] of part.matchAll(/data-res="(\w+)"/g)) n[r] = (n[r] || 0) + 1; return Object.entries(n).map(([r, k]) => `${k} ${N(r)}`).join(', '); };
let out = rulesHtml().split('<span class="hp-cost">').map((x, i) => (i ? ` <span>Cost: ${price(x.slice(0, x.indexOf('</div>')))}</span><span class="hp-cost">${x}` : x)).join('');
for (const kind of [/<span class="hp-g"/, /<span class="hp-cost"/, /<svg\b/, /<(?:span|i) class="gly/]) out = without(out, kind);
out = `<div class="rk-wrap">${out.replace(/(<h3>|<td class="hp-lab">)\s+/g, '$1')}</div>\n`;
if (process.argv.includes('--check')) { if (fs.readFileSync(FILE, 'utf8') !== out) { console.error('server/rules.html is out of date: npm run rules'); process.exit(1); } console.log('rules page OK'); }
else { fs.writeFileSync(FILE, out); console.log(`server/rules.html: ${Math.round(out.length / 1024)} KB`); }
