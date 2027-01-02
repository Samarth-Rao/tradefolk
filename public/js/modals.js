// Rules modal, points popover and dropdown menu. CSS is injected once.
import { N } from '/shared/names.js';
import { L } from './i18n.js';
import { N as TN, say, rule } from './say.js';
import { VARIANTS } from '/shared/constants.js';
import { MODULE_LIST } from '/shared/mods/index.js';
import { rulebookTabs, entries, introSlides, renderPage, modulePoints, RULEBOOK_CSS } from './rulebook.js';
import { glyph } from './glyph.js';
import { uiIcon } from './icons.js';

const ic = (n, s = 18) => { try { return uiIcon(n, s) || ''; } catch { return ''; } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CSS = `
.mdl-back{position:fixed;inset:0;z-index:50;background:rgba(18,12,6,.65);display:flex;align-items:center;justify-content:center;padding:14px}
.mdl{background:#f6f1e2;border:2px solid #2e2820;border-radius:12px;width:min(900px,100%);height:min(640px,92vh);display:flex;flex-direction:column;box-shadow:0 18px 50px rgba(0,0,0,.6);overflow:hidden;color:#2e2820}
.mdl-top{display:flex;align-items:center;gap:6px;background:#2a2118;padding:8px 10px;overflow:hidden}
.mdl-tabs{display:flex;gap:4px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:thin;scrollbar-color:#6b5a44 transparent}
.mdl-tab{font:inherit;white-space:nowrap;border:1px solid transparent;background:none;color:#d9c9a5;padding:6px 12px;border-radius:7px 7px 0 0;cursor:pointer}
.mdl-tab.on{background:#f6f1e2;color:#2e2820;font-weight:bold}
.mdl-x{font:inherit;background:#f6f1e2;border:2px solid #fff;border-radius:50%;color:#2e2820;cursor:pointer;min-width:44px;min-height:44px;justify-content:center;align-items:center;display:flex;flex:none}.mdl-tab,.mdl-nav button{min-height:44px}
.mdl-body{display:flex;flex:1;min-height:0}
.mdl-nav{width:210px;flex:none;background:#e8dfc4;border-right:1px solid #b9a578;overflow-y:auto;padding:8px 0}
.mdl-nav button{display:flex;gap:8px;align-items:center;width:100%;text-align:left;font:inherit;background:none;border:0;padding:8px 14px;cursor:pointer;color:#2e2820}
.mdl-nav button>:first-child{flex:none;width:28px;height:28px;display:grid;place-items:center}.mdl-nav button>:first-child svg{max-width:28px;max-height:28px}.mdl-main h3:not(:first-child){margin-top:24px}
.mdl-nav button.on{background:#f6f1e2;font-weight:bold;box-shadow:inset 3px 0 #8f4e0e}
.mdl-nav button[style]{box-shadow:inset 6px 0 var(--c)}.mdl-nav button.on[style]{box-shadow:inset 6px 0 var(--c),inset 0 0 0 1px var(--c)}
.mdl-main{flex:1;overflow-y:auto;padding:16px 22px}
.mdl-main h3{display:flex;align-items:center;gap:10px;margin:0 0 8px;font-size:1.3rem}
.mdl-main p,.mdl-main li{margin:.4em 0}
.mdl-main ul{padding-left:20px}
.mdl-credit{margin-top:2em!important;font-size:.75rem;opacity:.6}
@media(max-width:640px){.mdl-body{flex-direction:column}.mdl-nav{width:auto;display:flex;overflow-x:auto;border-right:0;border-bottom:1px solid #b9a578;padding:0}.mdl-nav button{white-space:nowrap;width:auto}}
.mdl-intro{z-index:70}.in-t{flex:1;color:#f6e7bd;font-size:1.15rem;padding-left:6px}.in-n{color:#d9c9a5;padding:0 8px}
.mdl-intro .mdl-main h3:not(:first-child){margin-top:20px}
.in-go{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px;background:#e8dfc4;border-top:1px solid #b9a578}.in-go span{flex:1}
.pts{position:fixed;z-index:60;background:#f6f1e2;border:1px solid #2e2820;border-radius:10px;padding:10px 14px;box-shadow:0 8px 24px rgba(0,0,0,.5);min-width:210px;max-width:290px;color:#2e2820;font-size:.92rem}
.pts b.h{display:block;margin-bottom:6px;font-size:1rem}
.pts .r{display:flex;align-items:center;gap:8px;padding:3px 0}.pts .r span{flex:1}.pts .r em{font-style:normal;font-weight:bold;color:#8f4e0e}
.pts .x{margin-top:6px;padding-top:6px;border-top:1px dashed #b9a578;font-size:.85rem}
.dd{position:fixed;z-index:60;background:#f6f1e2;border:1px solid #2e2820;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.5);min-width:150px;padding:4px;display:flex;flex-direction:column}
.dd button{font:inherit;text-align:left;background:none;border:0;padding:8px 12px;border-radius:5px;cursor:pointer;color:#2e2820}
.dd button:hover{background:#e8dfc4}.dd button.danger{color:#8f4e0e}
`;
function css() { if (document.getElementById('mdl-css')) return; const s = document.createElement('style'); s.id = 'mdl-css'; s.textContent = CSS + RULEBOOK_CSS; document.head.append(s); }

/** startPage: the title of the page to open at, as the rulebook writes it. */
export function openRules(V, startTab, startPage) {
  css();
  const all = rulebookTabs(V);
  let tab = startTab && all.some((x) => x[0] === startTab) ? startTab : 'base', sec = Math.max(0, startPage ? entries(all.find((x) => x[0] === tab)[2]).findIndex((e) => e.some((p) => p.title === startPage)) : 0);
  const back = document.createElement('div'); back.className = 'mdl-back';
  const prev = document.activeElement;
  const close = () => { back.remove(); document.removeEventListener('keydown', key); prev?.focus?.(); };
  const key = (e) => {
    if (e.key === 'Escape') return close();
    if (e.key !== 'Tab') return;
    const f = [...back.querySelectorAll('button')]; if (!f.length) return;
    const a = document.activeElement, i = f.indexOf(a);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); }
  };
  const draw = () => {
    const [, , list, ctx] = all.find((x) => x[0] === tab), pages = entries(list);
    if (sec >= pages.length) sec = 0;
    back.innerHTML = `<div class="mdl" role="dialog" aria-modal="true" aria-labelledby="mdl-h" tabindex="-1"><div class="mdl-top"><div class="mdl-tabs">${all.map(([id, l]) => `<button class="mdl-tab${id === tab ? ' on' : ''}" data-tab="${esc(id)}">${esc(rule(l))}</button>`).join('')}</div><button class="mdl-x" aria-label="${L('Close')}" title="${L('Close')}">${ic('close', 22) || '&times;'}</button></div>
    <div class="mdl-body"><nav class="mdl-nav">${pages.map(([p], k) => `<button data-sec="${k}" class="${k === sec ? 'on' : ''}"${p.color ? ` style="--c:${esc(p.color)}"` : ''}>${glyph(p.g, 22)}<span>${esc(rule(p.title))}</span></button>`).join('')}</nav><div class="mdl-main">${(pages[sec] || []).map((p, k) => `<h3${k ? '' : ' id="mdl-h"'}>${glyph(p.g, 30)} ${esc(rule(p.title || ''))}</h3>${renderPage(p, ctx)}`).join('')}<p class="mdl-credit">${L('Some symbols:')} game-icons.net (Lorc, Delapouite, Sbed, Faithtoken), CC BY 3.0.</p></div></div></div>`;
  };
  // Keep the open tab in view in the tab strip (it scrolls sideways when every expansion is listed).
  const showTab = () => { const strip = back.querySelector('.mdl-tabs'), on = back.querySelector('.mdl-tab.on'); if (strip && on) strip.scrollLeft = Math.max(0, on.offsetLeft - strip.offsetLeft - 40); };
  back.addEventListener('click', (e) => {
    if (e.target === back || e.target.closest('.mdl-x')) return close();
    const tb = e.target.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; sec = 0; draw(); showTab(); return; }
    const sb = e.target.closest('[data-sec]'); if (sb) { sec = +sb.dataset.sec; draw(); back.querySelector('.mdl-main').scrollTop = 0; }
  });
  document.addEventListener('keydown', key);
  draw(); document.body.append(back); back.querySelector('.mdl-x')?.focus({ preventScroll: true });
  showTab();
}

// ---------- how the expansions of this game work: slides before the first game with them ----------
const KNOWN = 'hx_known'; // expansions this person has read about or knows
const known = () => { try { const x = JSON.parse(localStorage.getItem(KNOWN)); return Array.isArray(x) ? x : []; } catch { return []; } };
/** Opens the slides inside root, for the expansions not known yet (all: every one). onClose runs once they are gone. False: nothing to show. */
export function openIntro(V, root, { all = false, onClose } = {}) {
  const list = introSlides(V, all ? [] : known());
  if (!list.length) return false;
  css();
  let at = 0;
  const back = document.createElement('div'); back.className = 'mdl-back mdl-intro';
  const close = (learned) => {
    if (learned) try { localStorage.setItem(KNOWN, JSON.stringify([...new Set([...known(), ...list.map((s) => s.id)])])); } catch { /* asked again next time */ }
    back.remove(); document.removeEventListener('keydown', key, true); onClose?.();
  };
  const go = (n) => { at = Math.max(0, Math.min(list.length - 1, n)); draw(); };
  const key = (e) => {
    if (!back.isConnected) return document.removeEventListener('keydown', key, true);
    if (e.key === 'Escape') close(false); else if (e.key === 'ArrowRight') go(at + 1); else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'Tab') {
      const f = [...back.querySelectorAll('button:not([disabled])')], i = f.indexOf(document.activeElement);
      f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length]?.focus();
    } else return;
    e.preventDefault(); e.stopPropagation();
  };
  const draw = () => {
    const s = list[at], end = at === list.length - 1;
    back.innerHTML = `<div class="mdl" role="dialog" aria-modal="true" aria-labelledby="mdl-h"><div class="mdl-top"><b class="in-t" id="mdl-h">${esc(L('How to play: {name}', { name: rule(s.label) }))}</b><span class="in-n">${at + 1} / ${list.length}</span><button class="mdl-x" data-in="x" aria-label="${L('Close')}" title="${L('Close')}">${ic('close', 22) || '&times;'}</button></div>
      <div class="mdl-main">${s.pages.map((p) => `<h3>${glyph(p.g, 30)} ${esc(rule(p.title || ''))}</h3>${renderPage(p, s.ctx)}`).join('')}</div>
      <div class="in-go"><button class="btn" data-in="know">${L('I know how to play')}</button><span></span><button class="btn" data-in="back" ${at ? '' : 'disabled'}>${L('Back')}</button><button class="btn pri" data-in="${end ? 'know' : 'next'}">${end ? L('Start playing') : L('Next')}</button></div></div>`;
    back.querySelector('.btn.pri')?.focus?.({ preventScroll: true });
  };
  back.addEventListener('click', (e) => {
    e.stopPropagation();
    const k = e.target.closest('[data-in]')?.dataset.in;
    if (k === 'x') close(false); else if (k === 'know') close(true); else if (k === 'next') go(at + 1); else if (k === 'back') go(at - 1);
  });
  document.addEventListener('keydown', key, true);
  root.append(back); draw();
  return true;
}

function place(pop, anchor) {
  const r = anchor.getBoundingClientRect();
  document.body.append(pop);
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let x = Math.min(Math.max(8, r.left), innerWidth - w - 8);
  let y = r.bottom + 6; if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  pop.style.left = x + 'px'; pop.style.top = y + 'px';
}
let openPop = null;
function dismissable(pop, anchor) {
  openPop?.close();
  const off = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', key); if (openPop && openPop.pop === pop) openPop = null; };
  setTimeout(() => document.addEventListener('pointerdown', off, true));
  document.addEventListener('keydown', key);
  openPop = { pop, close };
}

export function togglePoints(anchor, V) {
  css();
  if (openPop && openPop.pop.classList.contains('pts')) { openPop.close(); return; }
  const v = V.config.variants || {}, m = V.config.modules;
  const row = (i, l, n) => `<div class="r">${ic(i, 18)}<span>${esc(l)}</span><em>+${n}</em></div>`;
  const rows = modulePoints(V);
  const extra = rows.map((r) => `<div class="r">${glyph(r.g, 20)}<span>${esc(say(r.label))}</span><em>${esc(rule(r.vp))}</em></div>`).join('') +
    MODULE_LIST.filter((i) => m[i.id] && i.vp != null && typeof i.points !== 'function').map((i) => `<div class="x"><b>${esc(L(N(i.id)))}</b>: ${esc(say(i.text || ''))}</div>`).join('');
  const pop = document.createElement('div'); pop.className = 'pts';
  pop.innerHTML = `<b class="h">${esc(L('Reach {n} {vp} to win', { n: V.vpTarget }))}</b>${row('settlement', TN('settlement'), 1)}${m.explorers ? '' : row('city', TN('city'), 2)}${V.devEnabled !== false ? row('vpCard', TN('victoryPoint'), 1) : ''}${row('longestRoad', TN('longestRoad'), 2)}${V.devEnabled !== false ? row('soldier', TN('largestArmy'), 2) : ''}${v.harbormaster ? row('ship', TN('harbormaster'), 2) : ''}${extra}`;
  place(pop, anchor); dismissable(pop, anchor);
}

/** A small note by what was clicked: a title and lines of text. The same click closes it. */
export function openText(anchor, [title, ...lines]) {
  css();
  const key = title + lines.join(), again = openPop?.pop.dataset.key === key;
  openPop?.close(); if (again) return;
  const pop = document.createElement('div'); pop.className = 'pts'; pop.dataset.key = key;
  pop.innerHTML = `<b class="h">${esc(title)}</b>${lines.map((x) => `<div>${esc(x)}</div>`).join('')}`;
  place(pop, anchor); dismissable(pop, anchor);
}

export function openMenu(anchor, items) {
  css();
  const pop = document.createElement('div'); pop.className = 'dd';
  for (const it of items) {
    const b = document.createElement('button'); b.textContent = it.label; if (it.danger) b.className = 'danger';
    b.onclick = () => { openPop?.close(); it.onClick?.(); };
    pop.append(b);
  }
  place(pop, anchor); dismissable(pop, anchor);
}
