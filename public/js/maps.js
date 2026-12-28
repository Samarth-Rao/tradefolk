// Map generator (/map-generator), also a page of its own for people who only want a board: build a map with the generator, tweak it by hand, then print it or play it.
import { MAP_OPTIONS, normalizeOptions, generateMap, encodeMap, decodeMap, layoutToGen, mapStats, needsShips, TERRAINS, NUMBERS, HARBOR_TYPES, PRODUCING } from '/shared/mapgen.js';
import { buildBoard } from '/shared/hex.js';
import { L, lang } from './i18n.js';
import { SITE } from '/shared/names.js';
import { N, say } from './say.js';
import { createBoard, layTiles } from './board.js';
import { glyph, GLYPH_CSS } from './glyph.js';
import { card, RES_COLORS } from './cards.js';
import { ensureProfile } from './ranked.js';

const OPT_KEY = 'hx_mapopts', SAVE_KEY = 'hx_maps';
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
};
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const goInApp = (path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); };
const DEF_COUNTS = { forest: 4, hills: 3, pasture: 4, fields: 4, mountains: 3, desert: 1, gold: 0 };

const CSS = `${GLYPH_CSS}
.home:has(.mp){max-width:none;margin:0}#main:has(.mp){max-width:1280px}
.mp{display:flex;flex-direction:column;align-items:center;gap:18px;margin:6px 0}
.mp-main{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;min-width:0}
.mp-side{display:none;flex-direction:column;gap:10px;width:100%;max-width:560px}
.mp.side-open .mp-side{display:flex}
.mp-side-h{display:flex;align-items:center;justify-content:space-between}
.mp-side-h h2{margin:0;color:var(--parchment);font-size:1.5rem}
.mp-side-h .icon-x{color:var(--parchment);font-size:1.5rem}
.mp-tip{display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--parchment)}
.mp-drop>summary{cursor:pointer;font:700 1.08rem/1.3 var(--font-heading);padding:2px 0}
.mp-left .mp-drop{border-top:1px solid var(--parchment-2);padding-top:8px}
.mp-dropb{display:flex;flex-direction:column;gap:7px;margin-top:8px}
.mp-morebtn{min-width:150px}
.mp-reset{display:flex;justify-content:flex-end;margin-top:4px}
.mp-rollrow{display:flex;flex-wrap:wrap;gap:12px 22px;align-items:center;justify-content:center;width:100%}
.mp-left>.mp-row:has(+.mp-drop),.mp-left>.mp-tog:has(+.mp-h){padding-bottom:4px}
@media (min-width:900px){
  .mp{flex-direction:row;align-items:flex-start;justify-content:center;gap:26px}
  .mp-main{flex:1 1 auto;max-width:840px}
  #main:has(.mp){padding-bottom:4px}
  .mp.side-open .mp-side{flex:0 0 380px;position:sticky;top:10px;max-height:calc(100vh - 174px);overflow-y:auto;padding:0 6px 10px 0;animation:mp-in .28s cubic-bezier(.2,.8,.2,1)}
}
@keyframes mp-in{from{opacity:0;transform:translateX(36px)}}
@media (prefers-reduced-motion:reduce){.mp.side-open .mp-side{animation:none}}
.mp .panel{padding:12px 14px}
.mp-stage{position:relative;width:min(100%,calc(min(60vh,700px)*1.16));margin:0 auto}
.mp-board{position:relative;height:min(60vh,700px);min-height:340px;filter:drop-shadow(0 12px 14px rgba(60,35,8,.45))}
.mp-board .bd-hl{animation:none;opacity:0}
.mp-pal{position:absolute;top:8px;left:8px;right:8px;z-index:3;display:flex;flex-wrap:wrap;gap:5px;align-items:center;justify-content:center;padding:6px 8px;background:var(--parchment);border:1px solid var(--ink);border-radius:4px}
.mp-pal[hidden]{display:none}
.mp-pal .pb{border:1px solid var(--ink);background:#fcfaf1;border-radius:7px;padding:2px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:36px;font:inherit}
.mp-pal .pb.on{outline:3px solid var(--accent)}
.mp-pal .pb.sw{padding:2px 12px;font-size:.9rem}.mp-palh{font-size:.9rem;color:#64584a}
.mp-roll{min-width:320px;min-height:64px;display:inline-flex;align-items:center;justify-content:center;gap:12px}
.mp-row1{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center}
.mp-row1 .mp-lab{font-size:1rem;color:var(--ink);text-shadow:0 1px 0 rgba(255,246,216,.6)}.mp-row1 .seg{align-self:center}
.mp-acts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center}
.mp-acts .btn{white-space:nowrap}.mp-acts input{min-width:130px;max-width:200px}
.mp-flag{color:var(--accent);font-size:.9rem}
.mp-left{display:flex;flex-direction:column;gap:7px}
.mp-row{display:flex;align-items:center;justify-content:space-between;gap:6px 10px;flex-wrap:wrap;font-size:.9rem}
.mp-row.col{flex-direction:column;align-items:stretch}
.mp-lab{color:var(--ink)}
.mp .mp-tt{text-decoration:underline dotted #8a7556;text-underline-offset:3px}
.mp-tog{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:.9rem}
.mp .seg{flex-wrap:wrap;max-width:100%}
.mp .seg-b{padding:4px 10px;font-size:.9rem;min-height:34px}
.mp .mp-row1 .seg-b{padding:6px 18px;font-size:1rem;min-height:44px}
.mp select{width:auto;flex:0 1 190px;min-width:140px}.mp .mp-row.col select{width:100%;flex:none}
.mp-step{display:flex;align-items:center;gap:8px}
.mp-step .btn{min-width:36px;min-height:34px;padding:2px 8px;font-size:1.15rem;font-weight:bold}.mp-step .btn:disabled{opacity:.35;background:transparent;border-style:dashed;cursor:not-allowed;box-shadow:none}.mp-step b{min-width:3.2em;text-align:center}
.mp-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:5px}
.mp-grid label{display:flex;align-items:center;gap:5px;font-size:.9rem}
.mp-grid input{width:100%;padding:3px 5px}
.mp-seed{display:flex;gap:6px}.mp-seed input{flex:1}
.mp-bars{display:flex;flex-direction:column;gap:5px}
.mp-bar-r{display:grid;grid-template-columns:26px 1fr 28px;gap:6px;align-items:center}
.mp-bar-r i{display:block;height:14px;border-radius:4px;border:1px solid rgba(0,0,0,.35)}
.mp-fact{display:flex;justify-content:space-between}
.mp-chk{display:flex;flex-wrap:wrap;gap:4px 12px}
.mp-chk span{display:inline-flex;flex-direction:column;align-items:center;font-size:.9rem}
.mp-stat-lab{font-size:.72rem;color:#64584a;display:block}
.mp-saved{display:flex;align-items:center;gap:6px;justify-content:space-between}
.mp-files{display:flex;flex-wrap:wrap;gap:6px}
.mp-h{margin:6px 0 0;padding-bottom:3px;border-bottom:1px solid var(--parchment-2);font-size:1rem}.mp-h:first-child{margin-top:0}
.mp-hint{font-size:.8rem;color:#64584a;line-height:1.25}
@media (max-width:720px){
  .mp-board{height:auto;aspect-ratio:1.12;min-height:0}
  .mp-roll{width:100%;min-width:0}
  .mp-acts .btn{padding-left:12px;padding-right:12px}
}
.mp-row1 .seg{border-color:#2b2825}
.mp .mp-row1 .seg .seg-b{font:700 1.1rem/1 var(--font-button);min-width:64px}
.mp-row1 .seg-b.on{color:#2a1a08;background:linear-gradient(#f2b64c,#d08a1c)}
.mp-tip .btn.on{background:#d9b865;box-shadow:inset 0 2px 5px rgba(0,0,0,.35);border-bottom-width:1px;margin-top:2px}
.mp-zoom{position:absolute;right:6px;bottom:6px;display:flex;flex-direction:column;gap:6px;z-index:3}
.mp-zoom button{width:42px;height:42px;border-radius:50%;border:2px solid var(--iron);cursor:pointer;color:#2a2016;font:700 24px/1 var(--font-button);background:var(--plank);box-shadow:0 3px 6px rgba(60,35,8,.45)}
.mp-zoom button:hover{filter:brightness(1.12)}
.mp-head{position:relative;display:flex;align-items:center;justify-content:center;min-height:44px;margin:0 0 6px}.mp-head .btn{position:absolute;left:0;top:0}.mp-title{margin:0;text-align:center;font-size:1.7rem}
.mp-about{max-width:840px;margin:26px auto 12px}.mp-about h2{font-size:1.15rem;margin:.9em 0 .2em}.mp-about h2:first-child{margin-top:0}
@media print{
  body{background:#fff!important}header.sign,.mp-noprint,#toast{display:none!important}
  .mp{display:block;margin:0;padding:0}
  .mp-board{height:auto;width:100%;aspect-ratio:1.15;border:0;background:#fff;min-height:0}
}`;

// On its own page, or (with onUse) as a card over the room or practice table: then it starts from that game's map and hands one back.
export function mapsView({ root = document.querySelector('#home'), start = null, onUse = null, go = goInApp } = {}) {
  root.hidden = false;
  if (!document.getElementById('mp-css')) document.head.append(el('style', { id: 'mp-css' }, CSS));
  const selStyle = el('style');
  const qs = new URLSearchParams(location.search);
  let opts = normalizeOptions(load(OPT_KEY, {}));
  // sel / swapFrom: the picked hex as 'q,r'. Board hex ids change when the layout changes, coordinates do not.
  let plan = null, edited = false, tool = null, sel = null, swapFrom = null, board = null, view = null, code = '';

  const left = el('div', { class: 'panel mp-left' });
  const seedBox = el('div', {});   // Map number control, filled by buildControls, shown under Map file
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const boardBox = el('div', { class: 'mp-board' });
  const pal = el('div', { class: 'mp-pal mp-noprint', hidden: true });
  let swapBtn = null;
  const flag = el('span', { class: 'mp-flag' });
  const right = el('div', {});
  const saved = el('div', {});
  const playSeg = el('div', { class: 'seg' });
  const nameIn = el('input', { placeholder: L('Your name'), maxLength: 20, value: localStorage.getItem('hx_name') || '', 'aria-label': L('Your name') });
  const toast = (m) => { const x = document.querySelector('#toast'); x.textContent = m; x.classList.add('show'); setTimeout(() => x.classList.remove('show'), 2200); };
  const saveOpts = () => localStorage.setItem(OPT_KEY, JSON.stringify(opts));

  // ---- generation ----
  function regen(fresh) {
    if (fresh) opts.seed = null;
    opts = normalizeOptions(opts);
    if (opts.resources === 'custom' && !opts.counts) opts.counts = { ...DEF_COUNTS };
    let m = null;
    try { m = generateMap(opts); } catch (e) { console.error(e); }
    if (!m) { toast(L('This setup cannot make a map.')); return; }
    plan = { v: 1, players: m.players, tiles: m.tiles, harbors: m.harbors };
    if (m.opts && m.opts.seed != null) opts.seed = m.opts.seed;
    edited = false; tool = null; sel = null; swapFrom = null;
    saveOpts(); draw(); buildControls();
  }
  function setLayout(next, ed = true) {
    if (!layoutToGen(next)) { toast(L('A map needs at least 7 land tiles.')); return false; }
    plan = next; edited = ed; draw(); return true;
  }
  // A map from a code or the saved list: start fresh, nothing picked.
  function openLayout(next) { plan = next; edited = true; tool = null; sel = null; swapFrom = null; draw(); }

  // ---- drawing ----
  function draw() {
    const gen = layoutToGen(plan);
    if (!gen) return;
    code = encodeMap(plan) || '';
    const b = buildBoard(gen.tiles, gen.harbors.map((h) => ({ q: h.q, r: h.r, side: h.side, type: h.type })));
    const water = needsShips(plan) || plan.tiles.some((x) => x.t === 'sea');
    view = { board: b, config: { modules: water ? { seafarers: true } : {} }, players: [], roads: {}, ships: {}, buildings: {}, pieces: [] };
    board && board.destroy(); boardBox.replaceChildren();
    board = createBoard(boardBox, { frame: true, gestures: false, onClick: (c) => c.type === 'hex' && clickHex(c.id) });
    board.render(view, { hexes: b.hexes.map((h) => h.id) });
    flag.textContent = edited ? L('Edited by hand') : '';
    drawSel(); drawStats();
  }
  // Picking a hex only changes the highlight and the palette, so the board (and its zoom) stays as it is.
  function drawSel() {
    selStyle.textContent = [sel, swapFrom].map(hexAt).filter(Boolean).map((h) => `.mp-board [data-hl=hex][data-id="${h.id}"]{opacity:1!important}`).join('');
    drawPalette();
  }
  const keyOf = (h) => h.q + ',' + h.r;
  const hexAt = (k) => (k == null ? null : view.board.hexes.find((h) => keyOf(h) === k));
  const tileAt = (h) => plan.tiles.find((x) => x.q === h.q && x.r === h.r);

  // ---- editing ----
  function clickHex(id) {
    const h = view.board.hexes[id]; if (!h) return;
    if (tool === 'swap') {
      if (swapFrom == null) { swapFrom = keyOf(h); return drawSel(); }
      if (swapFrom !== keyOf(h)) {
        const a = hexAt(swapFrom), c = h;
        const ta = tileAt(a) || { q: a.q, r: a.r, t: 'sea' }, tb = tileAt(c) || { q: c.q, r: c.r, t: 'sea' };
        const keep = (x) => ({ t: x.t, n: x.n, home: x.home });
        const A = keep(ta), B = keep(tb);
        const tiles = plan.tiles.filter((x) => x !== ta && x !== tb);
        for (const [pos, v] of [[ta, B], [tb, A]]) { const o = { q: pos.q, r: pos.r, t: v.t }; if (v.n) o.n = v.n; if (v.home) o.home = true; tiles.push(o); }
        swapFrom = null;
        if (!setLayout({ ...plan, tiles })) drawSel();
        return;
      }
      swapFrom = null; return drawSel();
    }
    tool = 'edit'; sel = keyOf(h); drawSel();
  }
  function applyTile(change) {
    const h = hexAt(sel); if (!h) return;
    const cur = tileAt(h) || { q: h.q, r: h.r, t: 'sea' };
    const nt = { q: h.q, r: h.r, t: change.t || cur.t };
    if (cur.home) nt.home = true;
    if (PRODUCING.includes(nt.t)) nt.n = change.n || cur.n || 9;
    const tiles = plan.tiles.filter((x) => x !== cur);
    if (!(nt.t === 'sea' && !tileAt(h))) tiles.push(nt);
    if (!setLayout({ ...plan, tiles })) drawSel();
  }
  boardBox.addEventListener('click', (e) => {
    const svg = boardBox.querySelector('svg'); if (!svg || !view) return;
    const m = svg.getScreenCTM(); if (!m) return;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(m.inverse());
    const water = !!view.config.modules.seafarers;
    for (const hb of view.board.harbors) {
      let x = hb.x, y = hb.y;
      if (!water) { const a = view.board.vertices[hb.vertices[0]], c = view.board.vertices[hb.vertices[1]], mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2, d = Math.hypot(hb.x - mx, hb.y - my) || 1; x = mx + (hb.x - mx) / d * 0.62; y = my + (hb.y - my) / d * 0.62; }
      if (Math.hypot(p.x - x, p.y - y) < 0.3) {
        e.stopPropagation();
        const he = view.board.edges[hb.edge], hx = view.board.hexes[he.hexes.find((i) => view.board.hexes[i].terrain !== 'sea')];
        const side = hx.sides.indexOf(hb.edge);
        const next = HARBOR_TYPES[(HARBOR_TYPES.indexOf(hb.type) + 1) % HARBOR_TYPES.length];
        const harbors = plan.harbors.map((q) => (q.q === hx.q && q.r === hx.r && q.side === side ? { ...q, type: next } : q));
        setLayout({ ...plan, harbors });
        return;
      }
    }
  }, true);

  function drawPalette() {
    if (swapBtn) { const on = tool === 'swap'; swapBtn.textContent = on ? L('Stop swapping') : L('Swap two tiles'); swapBtn.classList.toggle('on', on); swapBtn.setAttribute('aria-pressed', String(on)); }
    pal.replaceChildren();
    const on = tool === 'swap' || (tool === 'edit' && hexAt(sel));
    pal.hidden = !on;
    if (!on) return;
    const b = (inner, on, fn, title) => el('button', { class: 'pb' + (typeof inner === 'string' ? ' sw' : '') + (on ? ' on' : ''), onclick: fn, title: title || '', type: 'button' }, inner);
    const done = b(L('Done'), false, () => { tool = null; sel = null; swapFrom = null; drawSel(); });
    if (tool === 'swap') { pal.append(el('span', { class: 'mp-palh' }, swapFrom ? L('Now click the tile to swap with.') : L('Click a tile to swap.')), done); return; }
    const h = hexAt(sel);
    const cur = tileAt(h) || { t: 'sea' };
    for (const k of TERRAINS) pal.append(b(el('span', { html: glyph('tile:' + k, 28) }), cur.t === k, () => applyTile({ t: k }), N(k)));
    if (PRODUCING.includes(cur.t)) for (const n of NUMBERS) pal.append(b(el('span', { html: glyph('token:' + n, 26) }), cur.n === n, () => applyTile({ n }), String(n)));
    pal.append(done);
  }

  // ---- stats ----
  function drawStats() {
    const s = mapStats(plan); right.replaceChildren();
    if (!s) return;
    const rs = ['wood', 'brick', 'wool', 'grain', 'stone'].concat(s.pips.gold ? ['gold'] : []);
    const max = Math.max(1, ...rs.map((r) => s.pips[r] || 0));
    right.append(el('h3', {}, L('Dots per resource')), el('div', { class: 'mp-hint' }, L('Dots show how often a number rolls. More dots, more income.')), el('div', { class: 'mp-bars' }, rs.map((r) => el('div', { class: 'mp-bar-r' },
      el('span', { html: card(r, { w: 22, h: 30 }) }),
      el('i', { style: `width:${Math.max(2, (s.pips[r] || 0) / max * 100)}%;background:${RES_COLORS[r].bg}` }),
      el('b', {}, s.pips[r] || 0)))));
    right.append(el('div', { class: 'mp-fact', style: 'margin-top:8px' }, el('span', {}, L('Strongest corner')), el('b', {}, L('{n} dots', { n: s.bestSpot }))),
      el('div', { class: 'mp-fact' }, el('span', { title: L('How evenly income is shared between players') }, L('Fairness (even start)')), el('b', {}, s.fairness + '%')),
      el('div', { class: 'mp-fact' }, el('span', {}, L('Islands')), el('b', {}, s.islands)));
    const chk = (label, items) => [el('h3', {}, label), el('div', { class: 'mp-chk' }, items)];
    right.append(...chk(L('Tiles'), TERRAINS.filter((k) => s.byTerrain[k]).map((k) => el('span', { html: glyph('tile:' + k, 24) + '<b>' + s.byTerrain[k] + '</b><small class="mp-stat-lab">' + N(k) + '</small>' }))));
    right.append(...chk(L('How many of each number'), NUMBERS.filter((n) => s.tokens[n]).map((n) => el('span', { html: glyph('token:' + n, 24) + '<b>' + s.tokens[n] + '</b>' }))));
    right.append(...chk(L('#harbor+', {}), HARBOR_TYPES.filter((k) => s.harbors[k]).map((k) => el('span', { html: glyph('harbor:' + k, 26) + '<b>' + s.harbors[k] + '</b><small class="mp-stat-lab">' + (k === 'any' ? '3:1' : N(k)) + '</small>' }))));
  }

  // ---- controls ----
  const HINTS = {
    numbers: L('Balanced keeps strong numbers apart.'),
    maxSpot: L('Caps how strong one corner can be. A corner scores 1 to 5 per tile by its number, and 6 and 8 score highest. Off means no cap.'),
    fairPips: L('Gives every resource about the same chance to be rolled.'),
    seed: L('The same number always gives the same map. Leave empty for a new one each time.'),
  };
  const SEA = ['islands', 'archipelago', 'twin', 'ring'];
  const D = Object.fromEntries(MAP_OPTIONS.map((d) => [d.id, d]));
  const LABEL = { maxSpot: L('Strongest corner limit'), seed: L('Map number'), resources: L('Tile mix') };
  // "Only tiles from the box" picks the box that fits the player count and the map.
  const boxKit = (o) => (SEA.includes(o.shape) || (o.gold || 0) > 0 ? (o.players > 4 ? 'seafarers56' : 'seafarers') : (o.players > 4 ? 'base56' : 'base'));
  let openExtra = false, openSea = false;
  function buildControls() {
    left.replaceChildren();
    const set = (id, v) => {
      opts[id] = v;
      if (opts.players >= 7) opts.kit = 'any'; else if (opts.kit !== 'any') opts.kit = boxKit(opts);
      if (!edited) regen(); else { opts = normalizeOptions(opts); saveOpts(); buildControls(); }
    };
    const grp = opts.players >= 7 ? 8 : opts.players >= 5 ? 6 : 4;
    playSeg.replaceChildren(...[['3-4', 4], ['5-6', 6], ['7-8', 8]].map(([l, v]) => el('button', { type: 'button', class: 'seg-b' + (grp === v ? ' on' : ''), onclick: () => set('players', v) }, l)));
    // One control for one option. extra: { label, choices, value, pick } to show a subset or map a value.
    const ctl = (id, extra = {}) => {
      const d = { ...D[id], ...extra }, label = extra.label || LABEL[id] || L(d.label), cur = 'value' in extra ? extra.value : opts[id];
      const pick = extra.pick || ((v) => set(id, v));
      const tip = HINTS[id] || extra.tip;
      const lab = () => el('span', tip ? { class: 'mp-lab', title: tip } : { class: 'mp-lab' }, tip ? el('span', { class: 'mp-tt' }, label) : label);
      let node;
      if (d.type === 'bool') node = el('label', tip ? { class: 'mp-tog', title: tip } : { class: 'mp-tog' }, tip ? el('span', { class: 'mp-tt' }, label) : label, el('input', { type: 'checkbox', checked: !!cur, onchange: (e) => pick(e.target.checked) }));
      else if (d.type === 'choice') {
        const keys = Object.keys(d.choices);
        const c = keys.map((k) => L(d.choices[k])).join('').length > 22 ? el('select', { onchange: (e) => pick(e.target.value) }, keys.map((k) => el('option', { value: k, selected: cur === k }, L(d.choices[k]))))
          : el('div', { class: 'seg' }, keys.map((k) => el('button', { type: 'button', class: 'seg-b' + (cur === k ? ' on' : ''), onclick: () => pick(k) }, L(d.choices[k]))));
        node = el('div', { class: 'mp-row' }, lab(), c);
      } else if (d.type === 'int') {
        // The number changes at once; the map is rebuilt once the presses stop, so fast clicking stays smooth.
        const ladder = extra.ladder || null;
        let val = cur, timer = 0;
        const shown = (v) => (v == null ? L('Auto') : ladder && v === ladder[0] && extra.off ? extra.off : String(v));
        const next = (v, dl) => {
          if (ladder) {
            const i = ladder.findIndex((x) => x >= (v ?? ladder[0]));
            const j = i < 0 ? ladder.length - 1 : ladder[i] === v ? i + dl : dl > 0 ? i : i - 1;
            return ladder[Math.max(0, Math.min(ladder.length - 1, j))];
          }
          return v == null ? (dl > 0 ? d.min : null) : v + dl < d.min ? (d.def == null ? null : d.min) : Math.min(d.max, v + dl);
        };
        const num = el('b', { 'aria-live': 'polite' }, shown(val));
        const minus = el('button', { type: 'button', class: 'btn small', 'aria-label': L('Fewer'), onclick: () => step(-1) }, '-');
        const plus = el('button', { type: 'button', class: 'btn small', 'aria-label': L('More'), onclick: () => step(1) }, '+');
        const sync = () => {
          num.textContent = shown(val);
          minus.disabled = ladder ? val === ladder[0] : val == null || (d.def != null && val <= d.min);
          plus.disabled = ladder ? val === ladder[ladder.length - 1] : val != null && val >= d.max;
        };
        const step = (dl) => { val = next(val, dl); sync(); clearTimeout(timer); timer = setTimeout(() => { if (val !== cur) pick(val); }, 350); };
        sync();
        node = el('div', { class: 'mp-row' }, lab(), el('div', { class: 'mp-step' }, minus, num, plus));
      } else if (d.type === 'counts') {
        const c = opts.counts || { ...DEF_COUNTS };
        node = el('div', { class: 'mp-row col' }, lab(), el('div', { class: 'mp-grid' }, d.keys.map((k) =>
          el('label', {}, el('span', { html: glyph('tile:' + k, 22) }), el('input', { type: 'number', min: 0, max: 20, value: c[k] ?? 0, 'aria-label': N(k), onchange: (e) => set('counts', { ...c, [k]: +e.target.value }) })))));
      } else if (d.type === 'seed') {
        const inp = el('input', { type: 'number', min: 0, placeholder: L('Random'), value: opts.seed ?? '', 'aria-label': L('Map number'), onchange: (e) => { opts.seed = e.target.value === '' ? null : +e.target.value; regen(); } });
        node = el('div', { class: 'mp-row' }, lab(), el('div', { class: 'mp-seed' }, inp));
      }
      return node;
    };
    const head = (txt) => el('h3', { class: 'mp-h' }, txt);
    const drop = (title, open, remember, kids) => {
      const d = el('details', { class: 'mp-drop', open }, el('summary', {}, title), el('div', { class: 'mp-dropb' }, kids));
      d.addEventListener('toggle', () => remember(d.open));
      return d;
    };
    const sea = SEA.includes(opts.shape);
    const box = opts.players <= 6 ? el('label', { class: 'mp-tog', title: L('Use no more tiles than one box has, so you can build it on the table.') },
      el('span', { class: 'mp-tt' }, L('Only tiles from the box')), el('input', { type: 'checkbox', checked: opts.kit !== 'any', onchange: (e) => set('kit', e.target.checked ? boxKit(opts) : 'any') })) : null;
    seedBox.replaceChildren(ctl('seed'));
    left.append(...[
      ctl('shape', { choices: { classic: D.shape.choices.classic, continent: D.shape.choices.continent }, value: sea ? null : opts.shape }),
      ctl('desert'),
      head(L('Number tokens')), ctl('numbers'), ctl('no68'), ctl('noSame'), ctl('spread'), ctl('fairPips'), ctl('maxSpot', { ladder: [0, 10, 11, 12, 13, 14, 15], off: L('Off') }),
      ctl('harbors'),
      drop(sea ? `${N('seafarers')} (${L(D.shape.choices[opts.shape])})` : N('seafarers'), openSea, (v) => { openSea = v; }, [
        el('div', { class: 'mp-hint' }, L('Islands and the sea between them need ships to reach.')),
        ctl('shape', { label: L('Islands'), choices: { none: L('No islands'), islands: D.shape.choices.islands, archipelago: D.shape.choices.archipelago, twin: D.shape.choices.twin, ring: D.shape.choices.ring },
          value: sea ? opts.shape : 'none', pick: (k) => set('shape', k === 'none' ? (sea ? 'classic' : opts.shape) : k) }),
        D.islands.show(opts) ? ctl('islands') : null,
        D.channel.show(opts) ? ctl('channel') : null,
        opts.resources !== 'custom' ? ctl('gold') : null]),
      drop(L('Extra pieces'), openExtra, (v) => { openExtra = v; }, [
        el('div', { class: 'mp-hint' }, L('For when you own more tiles than one box.')),
        box, ctl('size'), ctl('players', { label: L('Exact player count') }),
        ctl('resources'), opts.resources === 'custom' ? ctl('counts') : null,
        opts.resources !== 'custom' ? ctl('deserts') : null,
        opts.harbors !== 'none' ? ctl('harborCount') : null]),
      el('div', { class: 'mp-reset' }, el('button', { type: 'button', class: 'btn small', onclick: () => { opts = normalizeOptions({}); saveOpts(); regen(); } }, L('Reset to defaults')))].flat(Infinity).filter(Boolean));
  }

  // ---- actions ----
  const copy = async (s) => { try { await navigator.clipboard.writeText(s); toast(L('Copied.')); } catch { prompt(L('Map code'), s); } };
  function paste() {
    const c = (prompt(L('Map code')) || '').trim(); if (!c) return;
    const m = decodeMap(c); if (!m) return toast(L('That code is not valid.'));
    openLayout(m);
  }
  function drawSaved() {
    const list = load(SAVE_KEY, []);
    saved.replaceChildren(el('h3', {}, L('My maps')), list.length ? list.map((m, i) => el('div', { class: 'mp-saved' },
      el('button', { class: 'btn small', onclick: () => { const d = decodeMap(m.code); if (d) openLayout(d); } }, m.name),
      el('button', { class: 'btn small', 'aria-label': L('Delete'), onclick: () => { list.splice(i, 1); localStorage.setItem(SAVE_KEY, JSON.stringify(list)); drawSaved(); } }, 'x'))) : el('p', { class: 'muted' }, L('Nothing saved yet. Press Save to keep this map.')));
  }
  function save() {
    const name = (prompt(L('Name')) || '').trim(); if (!name) return;
    const list = load(SAVE_KEY, []); list.unshift({ name, code, date: Date.now() });
    localStorage.setItem(SAVE_KEY, JSON.stringify(list.slice(0, 50))); drawSaved(); toast(L('Saved.'));
  }
  function png() {
    const svg = boardBox.querySelector('svg'); if (!svg) return;
    const c = svg.cloneNode(true), vb = svg.viewBox.baseVal, W = 1600, H = Math.round(W * vb.height / vb.width);
    c.setAttribute('width', W); c.setAttribute('height', H); c.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const img = new Image();
    img.onload = () => {
      const cv = el('canvas', { width: W, height: H }); cv.getContext('2d').drawImage(img, 0, 0, W, H);
      cv.toBlob((b) => { const a = el('a', { href: URL.createObjectURL(b), download: 'map.png' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); });
    };
    img.onerror = () => toast(L('Could not make the image.'));
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(c));
  }
  async function playOnline() {
    const name = nameIn.value.trim(); if (!name) { nameIn.hidden = false; nameIn.focus(); return toast(L('Enter your name first.')); }
    localStorage.setItem('hx_name', name);
    try {
      const profile = await ensureProfile(name); // without it this seat could never play ranked
      const r = await fetch('/api/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, profile }) });
      const d = await r.json();
      if (d.newProfile) localStorage.removeItem('hx_profile');
      if (r.status === 400) { nameIn.hidden = false; nameIn.focus(); } // the name was refused: let them change it
      if (!r.ok || d.error) return toast(say(d.error || L('Could not create a room.')));
      sessionStorage.setItem('hx_pending_map', code); // the new lobby picks it up
      localStorage.setItem(`hx_token_${d.roomId}`, d.token);
      go(`/r/${d.roomId}`);
    } catch { toast(L('Network error. Check your connection.')); }
  }

  const btn = (label, fn, cls = '') => el('button', { type: 'button', class: 'btn ' + cls, onclick: fn }, label);
  nameIn.hidden = true;
  const onlineBtn = btn(L('Play this map'), () => {
    if (!(localStorage.getItem('hx_name') || '').trim() && !nameIn.value.trim()) { nameIn.hidden = false; nameIn.focus(); return; }
    playOnline();
  }, 'primary');
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') playOnline(); });
  const roll = el('button', { class: (onUse ? 'plank' : 'plank painted') + ' mp-roll mp-noprint', type: 'button', onclick: () => { regen(true); layTiles(boardBox.querySelector('svg')); } }, el('span', { html: glyph('die:red:5', 34) }), L('Roll a new map'));
  // A toggle: press again (or Done) to leave swap mode.
  swapBtn = btn(L('Swap two tiles'), () => { if (tool === 'swap') tool = null; else { tool = 'swap'; sel = null; } swapFrom = null; drawSel(); });
  swapBtn.setAttribute('aria-pressed', 'false');
  const mp = el('div', { class: 'mp' });
  const main = el('div', { class: 'mp-main' });
  const side = el('aside', { class: 'mp-side mp-noprint', 'aria-label': L('Map options'), id: 'mp-side' });
  const moreBtn = el('button', { type: 'button', class: 'btn mp-morebtn mp-noprint', 'aria-controls': 'mp-side', 'aria-expanded': 'false', onclick: () => toggleSide() }, L('More options'));
  // Desktop: the options open beside the map and the map slides left. Phone: they open under it.
  function toggleSide(open = !mp.classList.contains('side-open')) {
    const x0 = main.getBoundingClientRect().left;
    mp.classList.toggle('side-open', open);
    moreBtn.setAttribute('aria-expanded', String(open)); moreBtn.textContent = open ? L('Hide options') : L('More options');
    localStorage.setItem('hx_mapmore', JSON.stringify(open));
    const dx = x0 - main.getBoundingClientRect().left;
    if (dx && !reduced()) main.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
    if (open && matchMedia('(max-width: 899px)').matches) side.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
  }
  const drop = (title, kids) => el('details', { class: 'panel mp-drop' }, el('summary', {}, title), el('div', { class: 'mp-dropb' }, kids));
  seedBox.className = 'mp-seedbox';
  side.append(
    el('div', { class: 'mp-side-h' }, el('h2', {}, L('Options')), el('button', { type: 'button', class: 'icon-x', 'aria-label': L('Close options'), onclick: () => toggleSide(false) }, '\u00d7')),
    el('div', { class: 'mp-tip' }, swapBtn, el('span', {}, L('or click a tile to change it.')), flag),
    left,
    drop(L('Map stats'), right),
    drop(L('Map file'), [seedBox, el('div', { class: 'mp-files' }, btn(L('Copy code'), () => copy(code)), btn(L('Paste code'), paste), btn(L('Save'), save), btn(L('Download image'), png)), saved]));
  main.append(
    el('div', { class: 'mp-stage' }, pal, boardBox, el('div', { class: 'mp-zoom mp-noprint' },
      el('button', { type: 'button', title: L('Zoom in'), 'aria-label': L('Zoom in'), onclick: () => board && board.zoomBy(0.75) }, '+'),
      el('button', { type: 'button', title: L('Zoom out'), 'aria-label': L('Zoom out'), onclick: () => board && board.zoomBy(1 / 0.75) }, '\u2212'))),
    el('div', { class: 'mp-rollrow' }, roll, el('div', { class: 'mp-row1 mp-noprint' }, el('span', { class: 'mp-lab' }, L('Players')), playSeg)),
    onUse ? el('div', { class: 'mp-acts mp-noprint' }, el('button', { type: 'button', class: 'plank painted', onclick: () => onUse(code) }, L('Use this map')), moreBtn)
      : el('div', { class: 'mp-acts mp-noprint' }, onlineBtn, nameIn, btn(L('Practice'), () => go('/practice?map=' + code)), btn(L('Print'), () => print()), btn(L('Copy link'), () => copy(`${location.origin}/map-generator?code=${encodeURIComponent(code)}`)), moreBtn));
  mp.append(main, side);
  const about = lang() === 'en' && !onUse ? el('section', { class: 'panel legal mp-about mp-noprint' }, SITE.mapAbout.map(([h, p]) => [el('h2', {}, h), el('p', {}, p)]), el('p', { class: 'mp-hint' }, SITE.disclaimer.replace(/\{game\}/g, N('game')))) : null;
  root.replaceChildren(...[onUse ? null : el('div', { class: 'mp-head mp-noprint' }, btn(L('Back'), () => go('/')), el('h1', { class: 'mp-title' }, L('Map generator'))), mp, about, selStyle].filter(Boolean));
  if (load('hx_mapmore', false)) { mp.classList.add('side-open'); moreBtn.setAttribute('aria-expanded', 'true'); moreBtn.textContent = L('Hide options'); }
  drawSaved();

  const from = onUse ? start : qs.get('code');
  let c0 = null; try { c0 = from && decodeMap(from); } catch { /* not a map: start with a new one */ }
  if (c0) { buildControls(); openLayout(c0); } else regen();
}
