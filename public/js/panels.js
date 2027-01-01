// Renders module panel descriptors (rows, bars, cards, track, chart) to HTML.
import { L } from './i18n.js';
import { N, say, term, rule } from './say.js';
import { card } from './cards.js';
import { resourceIcon } from './art.js';
import * as I from './icons.js';

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ico = (name, size = 18) => {
  try { const f = I.iconFor && I.iconFor(name, size); if (f) return f; } catch {}
  try { const u = I.uiIcon && I.uiIcon(name, size); if (u) return u; } catch {}
  return resourceIcon(name, size);
};
const DECK = { science: '#5fa85a', trade: '#e3b83a', politics: '#4a78bd' };

const CSS = `
.hx-pn{margin:0 0 10px;padding:8px 10px;background:rgba(255,248,225,.55);border:1px solid #b89b64;border-radius:6px;color:#2e2820}
.hx-pn h4{margin:0 0 6px;font:bold 14px var(--font-heading);letter-spacing:.04em}
.hx-row{display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:2px 0}
.hx-bar{margin:4px 0}.hx-bar>div{height:8px;background:#d9c9a0;border-radius:4px;overflow:hidden}.hx-bar i{display:block;height:100%;background:#a5651a}
.hx-track{display:flex;align-items:center;margin:8px 2px 10px}
.hx-track .st{width:20px;height:20px;border-radius:50%;border:2px solid #7a6240;background:#efe3c1;flex:none;display:flex;align-items:center;justify-content:center;font-size:10px;position:relative}
.hx-track .st.on{background:#a5651a;border-color:#5a3a0c;color:#fff}
.hx-track .st.cur{width:28px;height:28px;background:#f6ecd0}
.hx-track .ln{height:3px;flex:1;background:#7a6240;min-width:6px}.hx-track .ln.on{background:#a5651a}
.hx-track .end{margin-left:4px;text-align:center;font-size:10px;flex:none}
.hx-race{display:flex;align-items:center;gap:5px;font-size:13px;padding:2px 0}.hx-race span{flex:1;min-width:0}.hx-race i{flex:none;min-width:24px;height:22px;border:2px solid var(--c);border-radius:4px;background:#fffaf0;color:#2e2820;font:700 13px/18px var(--font-number);text-align:center}.hx-race i.lead{box-shadow:0 0 0 2px #2e2820}
.hx-cards{display:flex;flex-wrap:wrap;gap:5px}
.hx-card{width:62px;min-height:78px;border-radius:5px;border:2px solid #2e2820;padding:3px;font-size:10px;line-height:1.1;color:#1d1a12;position:relative;display:flex;align-items:flex-start;justify-content:center;text-align:center;font-weight:bold}
.hx-card b{position:absolute;right:-5px;top:-6px;background:#2e2820;color:#fff;border-radius:8px;padding:0 5px;font-size:10px}
.hx-card.plain{background:#efe3c1;width:auto;min-height:0;padding:3px 6px}
.hx-dot{width:8px;height:8px;border-radius:50%;border:1px solid #2e2820;display:inline-block}
.hx-metro{border:1.5px solid #2e2820;border-radius:50%;width:10px;height:10px;display:inline-block;margin-left:auto}
.hx-mini{cursor:zoom-in}.hx-mr{display:flex;align-items:center;gap:6px;height:27px;font-size:13px}.hx-mi{flex:none;display:grid;place-items:center;width:24px;height:22px;border-radius:4px;background:var(--c)}
.hx-mr b{width:64px;flex:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hx-ms{display:flex;gap:4px;flex:1;min-width:0}
.hx-ms i{position:relative;flex:1;max-width:34px;height:20px;border:1.5px solid #2e2820;border-radius:4px;background:#fffaf0;font:700 12px/17px var(--font-number);text-align:center}.hx-ms i.on{background:var(--c);color:#fff;text-shadow:0 1px 2px #000a}
.hx-ms u{position:absolute;right:-4px;bottom:-4px;display:flex;gap:1px;text-decoration:none}.hx-mr .hx-metro{margin:0}
.hx-mn{flex:none;min-width:34px;display:flex;align-items:center;justify-content:flex-end;gap:2px;font-weight:700}
#hx-big{position:fixed;inset:0;background:#000a;z-index:60;display:flex;align-items:center;justify-content:center}
.hx-bigbox{position:relative;background:#f6f1e2;border:3px solid #c9a24a;border-radius:10px;padding:22px 20px 16px;width:min(900px,94vw);max-height:92vh;overflow:auto;color:#2e2820}
.hx-bigbox>button{position:absolute;top:6px;right:6px;background:none;border:0;cursor:pointer}
.hx-bigbox>button{min-width:44px;min-height:44px}.hx-bigbox h3{margin:0 44px 4px 0;font:bold 21px var(--font-heading)}.bg-help{margin:0 0 12px;font-size:14px;line-height:1.35}
.bg-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:auto repeat(5,auto);gap:0 12px}
.bg-col{display:grid;grid-row:span 6;grid-template-rows:subgrid;border:2px solid var(--c);border-radius:8px;overflow:hidden;background:#fbf5e4}
.bg-col h4{display:flex;align-items:center;gap:8px;margin:0;padding:7px 10px;font:bold 17px var(--font-heading);background:color-mix(in srgb,var(--c) 45%,#fbf5e4)}
.bg-col h4 em{margin-left:auto;font:bold 12px var(--font-body);display:flex;align-items:center;gap:5px}
.bg-lv{display:flex;gap:10px;padding:9px 10px;border-top:1px solid #dccaa0}.bg-lv.on{background:color-mix(in srgb,var(--c) 20%,#fbf5e4)}.bg-lv.next{box-shadow:inset 0 0 0 2px var(--c)}
.bg-n{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:6px;border:2px solid var(--c);font-size:16px;background:#fffaf0}.on .bg-n{background:var(--c);color:#fff;text-shadow:0 1px 2px #000a}
.bg-tx{flex:1;min-width:0}.bg-pay{display:flex;align-items:center;gap:3px}.bg-ow{margin-left:auto;display:flex;gap:3px}.bg-col .hx-dot{width:15px;height:15px;border-width:1.5px}
.bg-dr{display:flex;flex-wrap:wrap;align-items:center;gap:3px;margin-top:6px;font-size:13px}.bg-dr i{display:grid;place-items:center;width:18px;height:18px;border-radius:4px;background:#b3261e;color:#fff;font:bold 12px/1 var(--font-number)}.bg-dr i:first-of-type{margin-left:3px}
.bg-tx p{margin:6px 0 0;font-size:13.5px;line-height:1.3}
@media(max-width:700px){.bg-cols{grid-template-columns:1fr;grid-template-rows:none;gap:12px}.bg-col{grid-row:auto;grid-template-rows:none}.hx-bigbox{padding:14px 12px}}
`;
function injectCss() {
  if (typeof document === 'undefined' || document.getElementById('hx-panels')) return;
  const st = document.createElement('style'); st.id = 'hx-panels'; st.textContent = CSS; document.head.appendChild(st);
}

function track(k) {
  let h = `<div class="hx-track" title="${esc(term(k.label))}: ${k.at}/${k.steps}">`;
  h += `<span style="flex:none;margin-right:4px">${k.start ? ico(k.start.icon, 22) : ''}</span>`;
  for (let i = 0; i <= k.steps; i++) {
    if (i) h += `<span class="ln${i <= k.at ? ' on' : ''}"></span>`;
    const cur = i === k.at;
    h += `<span class="st${i <= k.at ? ' on' : ''}${cur ? ' cur' : ''}">${cur && k.marker ? ico(k.marker.icon, 18) : ''}</span>`;
  }
  if (k.end) h += `<span class="end">${ico(k.end.icon, 24)}${k.end.label ? `<div>${esc(term(k.end.label))}</div>` : ''}</span>`;
  return h + '</div>';
}

function chart(c) {
  // One line a track: my levels filled, the others' as dots in their colours, and what my next level costs. The whole chart opens on a click.
  return `<div class="hx-mini" data-hxchart title="${L('Click to enlarge')}">${c.columns.map((col) => {
    const mine = col.levels.filter((l) => l.mine).length, next = col.levels.find((l) => l.n === mine + 1);
    return `<div class="hx-mr" style="--c:${esc(col.color)}"><span class="hx-mi">${ico(col.icon, 18)}</span><b>${esc(term(col.name))}</b><span class="hx-ms">${[...col.levels].sort((a, b) => a.n - b.n).map((l) => `<i class="${l.mine ? 'on' : ''}" title="${esc([say(l.label) + ':', ...(l.text || []).map(say)].join(' '))}">${l.n}${(l.owners || []).length ? `<u>${l.owners.map((o) => `<span class="hx-dot" style="background:${esc(o)}"></span>`).join('')}</u>` : ''}</i>`).join('')}</span>`
      + `<span class="hx-mn">${next ? `${next.cost}${resourceIcon(col.commodity, 18)}` : ''}</span>${col.metro ? `<span class="hx-metro" title="${esc(N('metropolis'))}" style="background:${esc(col.metro)}"></span>` : ''}</div>`;
  }).join('')}</div>`;
}
/** The chart in full: the paths side by side, level under level. The rows line up across the paths; the dots are the players who are at that level. */
function chartCols(c) {
  return c.columns.map((col) => {
    const mine = col.levels.filter((l) => l.mine).length;
    const lv = [...col.levels].sort((a, b) => a.n - b.n).map((l) => `<div class="bg-lv${l.mine ? ' on' : l.n === mine + 1 ? ' next' : ''}"><b class="bg-n">${l.mine ? '\u2713' : l.n}</b><div class="bg-tx">`
      + `<div class="bg-pay">${Array.from({ length: l.cost }, () => card(col.commodity, { w: 26, h: 36 })).join('')}<span class="bg-ow">${(l.owners || []).map((o) => `<span class="hx-dot" style="background:${esc(o)}"></span>`).join('')}</span></div>`
      + `<div class="bg-dr">${esc(rule('Draws on'))} ${(l.dice || []).map((d) => `<i>${d}</i>`).join('')}</div>`
      + `${l.text?.length > 1 ? `<p>${/^Level \d/.test(l.label) ? '' : `<b>${esc(say(l.label))}.</b> `}${esc(say(l.text[0]))}</p>` : ''}</div></div>`).join('');
    return `<section class="bg-col" style="--c:${esc(col.color)}"><h4>${ico(col.icon, 24)}<span>${esc(term(col.name))}</span>${col.metro ? `<em>${esc(N('metropolis'))} <span class="hx-dot" style="background:${esc(col.metro)}"></span></em>` : ''}</h4>${lv}</section>`;
  }).join('');
}
let lastChart = null, lastTitle = '';
function closeBig() { document.getElementById('hx-big')?.remove(); }
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBig(); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-hxclose]') || e.target.id === 'hx-big') return closeBig();
    const el = e.target.closest('[data-hxchart]');
    if (!el || !lastChart) return;
    closeBig();
    const o = document.createElement('div'); o.id = 'hx-big';
    o.innerHTML = `<div class="hx-bigbox"><button data-hxclose aria-label="${L('Close')}" title="${L('Close')}">${ico('close', 22)}</button><h3>${esc(say(lastTitle))}</h3>${lastChart.help ? `<p class="bg-help">${esc(rule(lastChart.help))}</p>` : ''}<div class="bg-cols">${chartCols(lastChart)}</div></div>`;
    document.body.appendChild(o);
  });
}

/** Everyone's steps on a mission track, in their colours; the one in the lead has a ring. */
const raceRow = (r, players) => `<div class="hx-race"><span>${esc(say(r.label))}</span>${r.steps.map((n, i) => `<i class="${r.lead === i ? 'lead' : ''}" style="--c:${esc(players[i]?.color || '#999')}" title="${esc(`${players[i]?.name}: ${n}`)}">${n}</i>`).join('')}</div>`;

export function renderPanel(pn, players = []) {
  injectCss();
  let h = `<div class="hx-pn${pn.chart ? ' has-chart' : ''}"><h4>${esc(say(pn.title || ''))}</h4>`;
  if (pn.track) h += track(pn.track);
  for (const b of pn.bars || []) h += `<div class="hx-bar" title="${esc(say(b.label))}"><div><i style="width:${Math.min(100, 100 * b.value / (b.max || 1))}%"></i></div><small>${esc(say(b.label))} ${b.value}/${b.max}</small></div>`;
  if (pn.rows?.length) h += `<div class="hx-rows">${pn.rows.map((r) => `<div class="hx-row" title="${esc(say(r.hint || ''))}"><span>${esc(say(r.label))}</span><b>${esc(say(r.value))}</b></div>`).join('')}</div>`;
  for (const r of pn.race || []) h += raceRow(r, players);
  if (pn.chart) { lastChart = pn.chart; lastTitle = pn.title || ''; h += chart(pn.chart); }
  if (pn.cards && pn.cards.length) {
    h += '<div class="hx-cards">' + pn.cards.map((c) => `<div class="hx-card${c.deck ? '' : ' plain'}" style="${c.deck ? `background:${DECK[c.deck] || '#efe3c1'}` : ''}" title="${esc(say(c.text || ''))}">${esc(say(c.name))}${c.count > 1 ? `<b>×${c.count}</b>` : ''}</div>`).join('') + '</div>';
  }
  return h + '</div>';
}
