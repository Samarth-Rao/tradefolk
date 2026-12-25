// Every UI icon: no SVG element repeats an attribute. Browsers keep the first copy of a repeated
// attribute, so an icon's own stroke color or width would be silently replaced by the default.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The browser modules import /shared/... by absolute URL; point that at the repo for node.
registerHooks({ resolve: (spec, ctx, next) => next(spec.startsWith('/shared/') ? new URL('..' + spec, import.meta.url).href : spec, ctx) });
const { uiIcon, ICON_NAMES } = await import('../public/js/icons.js');

let tags = 0;
for (const name of ICON_NAMES) {
  for (const [, tag, attrs] of uiIcon(name, 24).matchAll(/<([a-z]+)\b([^>]*)>/g)) {
    const keys = [...attrs.matchAll(/([a-zA-Z:-]+)="/g)].map((m) => m[1]);
    const dup = keys.find((k, i) => keys.indexOf(k) !== i);
    assert.ok(!dup, `icon ${name}: <${tag}> repeats ${dup}`);
    tags++;
  }
}
console.log(`icons OK (${ICON_NAMES.length} icons, ${tags} elements)`);
