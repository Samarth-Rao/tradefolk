// Renders module panel descriptors (rows, bars, cards, track, chart) to HTML.
import { L } from './i18n.js';
import { N, say, term } from './say.js';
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
.hx-cards{display:flex;flex-wrap:wrap;gap:5px}
.hx-card{width:62px;min-height:78px;border-radius:5px;border:2px solid #2e2820;padding:3px;font-size:10px;line-height:1.1;color:#1d1a12;position:relative;display:flex;align-items:flex-start;justify-content:center;text-align:center;font-weight:bold}
.hx-card b{position:absolute;right:-5px;top:-6px;background:#2e2820;color:#fff;border-radius:8px;padding:0 5px;font-size:10px}
.hx-card.plain{background:#efe3c1;width:auto;min-height:0;padding:3px 6px}
.hx-chart{display:flex;gap:4px;align-items:flex-end;cursor:zoom-in;font-size:9px}
.hx-col{flex:1;min-width:0;display:flex;flex-direction:column}
.hx-roof{height:20px;clip-path:polygon(50% 0,100% 100%,0 100%);display:flex;align-items:flex-end;justify-content:center;padding-bottom:1px}
.hx-body{border:2px solid #2e2820;border-top:0;padding:1px 2px;background:rgba(255,255,255,.35)}
.hx-lv{display:grid;grid-template-columns:auto 1fr;grid-template-areas:"n cm" "bx dc" "lb lb" "ow ow";align-items:center;gap:1px 2px;padding:2px 0;border-bottom:1px dotted #8a7650;min-width:0}
.hx-lv:last-child{border:0}
.hx-n{grid-area:n;font:bold 9px var(--font-body);color:#7a6240}
.hx-cm{grid-area:cm;display:flex;flex-wrap:wrap;min-width:0}
.hx-lv .box{grid-area:bx;width:11px;height:11px;border:1.5px solid #2e2820;background:#fff;border-radius:2px}.hx-lv .box.on{background:#2e2820}
.hx-dice{grid-area:dc;display:flex;gap:1px;flex-wrap:wrap}
.hx-lb{grid-area:lb;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9px}
.hx-ow{grid-area:ow;display:flex;gap:2px;align-items:center;min-height:9px}
.hx-die{width:10px;height:10px;border-radius:2px;background:#b3261e;color:#fff;font:bold 8px/10px var(--font-number);text-align:center}
.hx-dot{width:8px;height:8px;border-radius:50%;border:1px solid #2e2820;display:inline-block}
.hx-metro{border:1.5px solid #2e2820;border-radius:50%;width:10px;height:10px;display:inline-block;margin-left:auto}
.hx-lb small{display:none}.big .hx-lb{white-space:normal}.big .hx-lb small{display:block;font-size:11px;line-height:1.25;color:#5a4a30}
.hx-note{font-size:10px;text-align:center;margin-top:2px}
.hx-name{font:bold 10px var(--font-body);text-align:center}
.hx-mini{cursor:zoom-in}.hx-mr{display:flex;align-items:center;gap:6px;height:27px;font-size:13px}.hx-mi{flex:none;display:grid;place-items:center;width:24px;height:22px;border-radius:4px;background:var(--c)}
.hx-mr b{width:64px;flex:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hx-ms{display:flex;gap:4px;flex:1;min-width:0}
.hx-ms i{position:relative;flex:1;max-width:34px;height:20px;border:1.5px solid #2e2820;border-radius:4px;background:#fffaf0;font:700 12px/17px var(--font-number);text-align:center}.hx-ms i.on{background:var(--c);color:#fff;text-shadow:0 1px 2px #000a}
.hx-ms u{position:absolute;right:-4px;bottom:-4px;display:flex;gap:1px;text-decoration:none}.hx-mr .hx-metro{margin:0}
.hx-mn{flex:none;min-width:34px;display:flex;align-items:center;justify-content:flex-end;gap:2px;font-weight:700}
#hx-big{position:fixed;inset:0;background:#000a;z-index:60;display:flex;align-items:center;justify-content:center}
.hx-bigbox{position:relative;background:#f6f1e2;border:3px solid #c9a24a;border-radius:10px;padding:22px 20px 16px;width:min(900px,94vw);max-height:92vh;overflow:auto;color:#2e2820}
.hx-bigbox>button{position:absolute;top:6px;right:6px;background:none;border:0;cursor:pointer}
.hx-chart.big{cursor:default;gap:14px;font-size:13px}.big .hx-roof{height:34px}.big .hx-name{font-size:15px}
.big .hx-lv{grid-template-columns:auto auto 1fr auto;grid-template-areas:"n cm cm cm" "bx dc lb ow";gap:3px 6px;padding:6px 2px}
.big .hx-n,.big .hx-lb{font-size:13px}.big .hx-lv .box{width:16px;height:16px}.big .hx-die{width:16px;height:16px;font-size:11px;line-height:16px}.big .hx-dot{width:12px;height:12px}.big .hx-metro{width:14px;height:14px}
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
function chartCols(c) {
  return c.columns.map((col) => {
    const lv = [...col.levels].sort((a, b) => b.n - a.n).map((l) => {
      const metro = l.n >= 4 ? `<span class="hx-metro" title="${esc(N('metropolis'))}" style="${col.metro ? `background:${esc(col.metro)}` : ''}"></span>` : '';
      return `<div class="hx-lv"><span class="hx-n">${l.n}</span><span class="hx-cm">${Array.from({ length: l.cost }, () => resourceIcon(col.commodity, 12)).join('')}</span>`
        + `<span class="box${l.mine ? ' on' : ''}"></span><span class="hx-dice">${(l.dice || []).map((d) => `<span class="hx-die">${d}</span>`).join('')}</span>`
        + `<span class="hx-lb">${esc(say(l.label))}${l.text?.length > 1 ? `<small>${esc(say(l.text[0]))}</small>` : ''}</span><span class="hx-ow">${(l.owners || []).map((o) => `<span class="hx-dot" style="background:${esc(o)}"></span>`).join('')}${metro}</span></div>`;
    }).join('');
    return `<div class="hx-col"><div class="hx-roof" style="background:${esc(col.color)}">${ico(col.icon, 18)}</div><div class="hx-name">${esc(term(col.name))}</div>`
      + `<div class="hx-body" style="border-color:${esc(col.color)}">${lv}</div>${col.note ? `<div class="hx-note">${esc(term(col.note))}</div>` : ''}</div>`;
  }).join('');
}
let lastChart = null;
function closeBig() { document.getElementById('hx-big')?.remove(); }
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBig(); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-hxclose]') || e.target.id === 'hx-big') return closeBig();
    const el = e.target.closest('[data-hxchart]');
    if (!el || !lastChart) return;
    closeBig();
    const o = document.createElement('div'); o.id = 'hx-big';
    o.innerHTML = `<div class="hx-bigbox"><button data-hxclose>${ico('close', 16)}</button><div class="hx-chart big">${chartCols(lastChart)}</div></div>`;
    document.body.appendChild(o);
  });
}

export function renderPanel(pn) {
  injectCss();
  let h = `<div class="hx-pn${pn.chart ? ' has-chart' : ''}"><h4>${esc(say(pn.title || ''))}</h4>`;
  if (pn.track) h += track(pn.track);
  for (const b of pn.bars || []) h += `<div class="hx-bar" title="${esc(say(b.label))}"><div><i style="width:${Math.min(100, 100 * b.value / (b.max || 1))}%"></i></div><small>${esc(say(b.label))} ${b.value}/${b.max}</small></div>`;
  if (pn.rows?.length) h += `<div class="hx-rows">${pn.rows.map((r) => `<div class="hx-row" title="${esc(say(r.hint || ''))}"><span>${esc(say(r.label))}</span><b>${esc(say(r.value))}</b></div>`).join('')}</div>`;
  if (pn.chart) { lastChart = pn.chart; h += chart(pn.chart); }
  if (pn.cards && pn.cards.length) {
    h += '<div class="hx-cards">' + pn.cards.map((c) => `<div class="hx-card${c.deck ? '' : ' plain'}" style="${c.deck ? `background:${DECK[c.deck] || '#efe3c1'}` : ''}" title="${esc(say(c.text || ''))}">${esc(say(c.name))}${c.count > 1 ? `<b>×${c.count}</b>` : ''}</div>`).join('') + '</div>';
  }
  return h + '</div>';
}
