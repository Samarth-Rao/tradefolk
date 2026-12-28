// The rules as a page of their own (/rules): everything from the rulebook on one page, with a list of contents.
// The browser draws it in the chosen language with pictures. scripts/rules-page.js writes the same page as plain
// English text into server/rules.html, which the server sends first, for search engines and readers without JavaScript.
import { MODULE_LIST } from '/shared/mods/index.js';
import { rulebookTabs, renderPage, RULEBOOK_CSS } from './rulebook.js';
import { glyph } from './glyph.js';
import { rule } from './say.js';
import { L } from './i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = (s) => esc(rule(String(s ?? '')));

export function rulesHtml() {
  const tabs = rulebookTabs({ config: { modules: Object.fromEntries(MODULE_LIST.map((m) => [m.id, true])), variants: {} }, players: [{}, {}, {}, {}], vpTarget: 10, devEnabled: true });
  return `<div class="panel"><div class="rk-row"><a class="btn" href="/" data-back>${L('Back')}</a><h1 class="rules-h">${L('Rules')}</h1></div>
<nav class="rules-toc" aria-label="${L('Rules')}">${tabs.map(([id, label]) => `<a class="btn small" href="#${id}">${T(label)}</a>`).join(' ')}</nav></div>
${tabs.map(([id, label, pages, ctx]) => `<section class="panel legal rules-part" id="${id}"><h2>${T(label)}</h2>
${pages.map((p) => `<h3>${glyph(p.g, 26)} ${T(p.title)}</h3>${renderPage(p, ctx)}`).join('\n')}</section>`).join('\n')}
<p class="rules-credit">${L('Some symbols:')} game-icons.net (Lorc, Delapouite, Sbed, Faithtoken), CC BY 3.0</p>`;
}

export function rulesView(go) {
  if (!document.getElementById('rules-css')) { const s = document.createElement('style'); s.id = 'rules-css'; s.textContent = RULEBOOK_CSS; document.head.append(s); }
  const root = document.querySelector('#home');
  root.hidden = false;
  const wrap = document.createElement('div');
  wrap.className = 'rk-wrap';
  wrap.innerHTML = rulesHtml();
  wrap.querySelector('[data-back]').addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go('/'); });
  root.replaceChildren(wrap);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
