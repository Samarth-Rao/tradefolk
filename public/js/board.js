// Board renderer: SVG, zoom/pan, highlights. No deps.
import * as Art from './art.js';
import { L } from './i18n.js';
import { N, say } from './say.js';

const NS = 'http://www.w3.org/2000/svg';
let styled = false;
function injectStyle() {
  if (styled) return; styled = true;
  const s = document.createElement('style');
  s.textContent = `.bd-hl{cursor:pointer;opacity:.85;transition:opacity .12s}
.bd-hl:hover{opacity:1}
.bd-hl:hover .bd-ring{fill-opacity:.9}
@keyframes bd-glow{0%,100%{opacity:.25}50%{opacity:.55}}
.bd-hl:focus{outline:none}
.bd-hl:focus-visible{stroke:#fff;stroke-width:.1}
.bd-hl:focus-visible .bd-ring{stroke:#fff;stroke-width:.09}
.bd-glow{animation:bd-glow 1.6s ease-in-out infinite;pointer-events:none}`;
  document.head.appendChild(s);
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const f = (n) => +(+n).toFixed(3);
const tr = (x, y, rot = 0, sc = 1) => `translate(${f(x)} ${f(y)})${rot ? ` rotate(${f(rot)})` : ''}${sc !== 1 ? ` scale(${sc})` : ''}`;

// gestures: false (map maker) leaves the wheel and finger drags to the page; zoom only with zoomBy(),
// and dragging pans only while zoomed in.
export function createBoard(container, { onClick, frame = false, gestures = true }) {
  injectStyle();
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.style.cssText = `display:block;touch-action:${gestures ? 'none' : 'manipulation'};user-select:none;-webkit-user-select:none`;
  svg.setAttribute('role', 'application'); svg.setAttribute('aria-label', L('Game board'));
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const mk = (id) => { const g = document.createElementNS(NS, 'g'); g.dataset.layer = id; svg.appendChild(g); return g; };
  const defsG = mk('defs'), water = mk('water'), frameG = mk('frame'), tilesG = mk('tiles'), glowG = mk('glow'), harborsG = mk('harbors'), numsG = mk('nums');
  const marksG = mk('marks'), roadsG = mk('roads'), shipsG = mk('ships'), underG = mk('under'), bldG = mk('buildings'), pawnsG = mk('pawns'), modG = mk('mods');
  const hlG = mk('hl');
  container.appendChild(svg);

  let modeSig = null, home = null, vb = null, defsDone = false;
  // Layers are rewritten only when their markup changed (most updates move one piece, or none).
  const set = (g, html) => { if (g.__h !== html) { g.__h = html; g.innerHTML = html; } };

  function bounds(board) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    const ext = (x, y, r) => { x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); };
    // Frame the land (and a strip of sea around it), not every sea hex: on wide sea maps the islands
    // would otherwise be tiny, on a phone above all. Zooming out still shows the whole sea.
    const all = board.hexes.filter(drawn), land = all.filter((h) => h.terrain !== 'sea' || h.number); // fishing grounds count: they pay
    const src = land.length && land.length < all.length ? land : all;
    for (const h of src) for (const c of h.corners) ext(board.vertices[c].x, board.vertices[c].y, 0.08);
    for (const hb of board.harbors || []) { const p = harborPos(board, hb); ext(p.x, p.y, 0.5); }
    const m = src === land && land.length < all.length ? 0.9 : 0.25, mb = 0.45; // the status box and dice sit in the corner
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + m + mb };
  }
  // frame: the sea sits in a hexagonal wooden frame around the land and harbors (home page, map maker).
  function hexFrame(board) {
    const land = board.hexes.filter((h) => drawn(h) && h.terrain !== 'sea'), src = land.length ? land : board.hexes;
    const cx = src.reduce((t, h) => t + h.x, 0) / src.length, cy = src.reduce((t, h) => t + h.y, 0) / src.length, k = Math.sqrt(3) / 2;
    let R = 0;
    const fit = (x, y) => { const dx = Math.abs(x - cx), dy = Math.abs(y - cy); R = Math.max(R, dy / k, (dx * k + dy / 2) / k); };
    for (const h of src) for (const c of h.corners) fit(board.vertices[c].x, board.vertices[c].y);
    for (const hb of board.harbors || []) { const p = harborPos(board, hb); for (const [ox, oy] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) fit(p.x + ox, p.y + oy); }
    R += 0.35;
    const pts = [0, 1, 2, 3, 4, 5].map((i) => `${f(cx + R * Math.cos(i * Math.PI / 3))},${f(cy + R * Math.sin(i * Math.PI / 3))}`).join(' ');
    const id = 'hxf' + Math.random().toString(36).slice(2, 8);
    frameG.innerHTML = `<defs><clipPath id="${id}"><polygon points="${pts}"/></clipPath></defs>` +
      `<polygon points="${pts}" fill="none" stroke="#4a2f17" stroke-width="0.34" stroke-linejoin="round"/>` +
      `<polygon points="${pts}" fill="none" stroke="rgba(255,222,170,.28)" stroke-width="0.05" stroke-linejoin="round"/>`;
    water.setAttribute('clip-path', `url(#${id})`); tilesG.setAttribute('clip-path', `url(#${id})`);
    const pad = 0.3;
    return { x: cx - R - pad, y: cy - R * k - pad, w: 2 * R + 2 * pad, h: 2 * R * k + 2 * pad };
  }
  const zoomed = () => !!(vb && home && vb.w < home.w - 1e-6);
  const applyVB = () => { svg.setAttribute('viewBox', `${f(vb.x)} ${f(vb.y)} ${f(vb.w)} ${f(vb.h)}`); if (!gestures) svg.style.touchAction = zoomed() ? 'none' : 'manipulation'; };

  // ---- zoom / pan ----
  // Convert client coords to board coords using current viewBox + meet scaling.
  function metrics() {
    const r = svg.getBoundingClientRect();
    const s = Math.min(r.width / vb.w, r.height / vb.h) || 1;
    const ox = r.left + (r.width - vb.w * s) / 2, oy = r.top + (r.height - vb.h * s) / 2;
    return { s, ox, oy };
  }
  const toBoard = (cx, cy) => { const m = metrics(); return { x: vb.x + (cx - m.ox) / m.s, y: vb.y + (cy - m.oy) / m.s }; };
  function zoomAt(cx, cy, k) {
    if (!vb) return;
    const nw = Math.max(home.w / 8, Math.min(home.w * 1.5, vb.w * k)), kk = nw / vb.w;
    const p = toBoard(cx, cy);
    vb = { x: p.x - (p.x - vb.x) * kk, y: p.y - (p.y - vb.y) * kk, w: vb.w * kk, h: vb.h * kk };
    applyVB();
  }
  if (gestures) {
    svg.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(e.deltaY * 0.0015)); }, { passive: false });
    svg.addEventListener('dblclick', (e) => { e.preventDefault(); if (home) { vb = { ...home }; applyVB(); } });
  }
  const zoomBy = (k) => { if (!vb) return; if (!gestures && vb.w * k >= home.w) return resetZoom(); const r = svg.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, k); };
  const resetZoom = () => { if (home) { vb = { ...home }; applyVB(); } };

  const ptrs = new Map();
  let moved = 0, pinch0 = 0, suppress = false;
  svg.addEventListener('pointerdown', (e) => {
    if (!gestures && !zoomed()) { moved = 0; return; }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 1) moved = 0;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); moved = 99; }
  });
  svg.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p || !vb) return;
    if (e.buttons === 0) return up(e); // let go outside the board: no pointerup came
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (ptrs.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 6) {
        const m = metrics();
        vb.x -= dx / m.s; vb.y -= dy / m.s; applyVB();
      }
      p.x = e.clientX; p.y = e.clientY;
    } else if (ptrs.size === 2 && gestures) {
      const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
      const before = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 };
      p.x = e.clientX; p.y = e.clientY;
      const mid = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 };
      const d = Math.hypot(p.x - o.x, p.y - o.y);
      const m = metrics();
      vb.x -= (mid.x - before.x) / m.s; vb.y -= (mid.y - before.y) / m.s;
      if (pinch0 > 0 && d > 0) zoomAt(mid.x, mid.y, pinch0 / d);
      pinch0 = d; applyVB();
    }
  });
  const up = (e) => {
    ptrs.delete(e.pointerId);
    if (ptrs.size === 0) { suppress = moved > 6; setTimeout(() => { suppress = false; }, 0); }
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  svg.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('[data-hl]');
    if (!t) return;
    e.preventDefault();
    if (onClick) onClick({ type: t.dataset.hl, id: +t.dataset.id });
  });
  svg.addEventListener('click', (e) => {
    if (suppress || moved > 6) return;
    const t = e.target.closest && e.target.closest('[data-hl]');
    if (t && onClick) onClick({ type: t.dataset.hl, id: +t.dataset.id });
  });

  // ---- drawing ----
  // Sand band: drawn above water tiles and below land tiles, so every land/water edge gets a beach.
  const SAND = 1.24, SAND_SEA = 1.07; // narrow where ships lie along the shore: they are on the water, not on a beach
  // One soft-edged shape: blur + threshold rounds the hex corners, grain from noise, darker wet line at the water.
  const SAND_FX = `<defs><filter id="sand-fx" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
    <feGaussianBlur in="SourceAlpha" stdDeviation="0.07" result="bl"/>
    <feComponentTransfer in="bl" result="shape"><feFuncA type="linear" slope="2.4" intercept="-0.55"/></feComponentTransfer>
    <feFlood flood-color="#e8d49c"/><feComposite in2="shape" operator="in" result="base"/>
    <feTurbulence type="fractalNoise" baseFrequency="7" numOctaves="2" seed="7" result="noise"/>
    <feColorMatrix in="noise" type="matrix" values="0 0 0 0 0.6  0 0 0 0 0.48  0 0 0 0 0.3  1.1 0 0 0 -0.45" result="specks"/>
    <feComposite in="specks" in2="shape" operator="in" result="grain"/>
    <feMorphology in="shape" operator="erode" radius="0.06" result="inner"/>
    <feGaussianBlur in="inner" stdDeviation="0.04" result="innerB"/>
    <feComposite in="shape" in2="innerB" operator="out" result="edge"/>
    <feFlood flood-color="#b8975a" flood-opacity=".55"/><feComposite in2="edge" operator="in" result="wet"/>
    <feMerge><feMergeNode in="base"/><feMergeNode in="grain"/><feMergeNode in="wet"/></feMerge>
  </filter></defs>`;
  function drawTiles(board) {
    const sea = [], land = [];
    for (const h of board.hexes) if (drawn(h)) (h.terrain === 'sea' ? sea : land).push(h);
    const coast = land.filter((h) => h.terrain !== 'fog');
    const k = islandMode ? SAND : SAND_SEA;
    const sandPts = (h) => h.corners.map((c) => { const v = board.vertices[c]; return `${f(h.x + (v.x - h.x) * k)},${f(h.y + (v.y - h.y) * k)}`; }).join(' ');
    const sand = coast.length ? SAND_FX + '<g filter="url(#sand-fx)" pointer-events="none">' +
      coast.map((h) => `<polygon points="${sandPts(h)}" fill="#e6d29a" stroke="#e6d29a" stroke-width="${islandMode ? 0.16 : 0.1}" stroke-linejoin="round"/>`).join('') + '</g>' : '';
    let out = '';
    for (const h of [...sea, null, ...land]) {
      if (h === null) { out += sand; continue; }
      const pts = h.corners.map((c) => {
        const v = board.vertices[c];
        return `${f(h.x + (v.x - h.x) * 0.992)},${f(h.y + (v.y - h.y) * 0.992)}`;
      }).join(' ');
      const known = !!Art.TERRAIN_COLOR?.[h.terrain];
      const col = known ? Art.TERRAIN_COLOR[h.terrain] : '#d9c49a';
      const gid = known ? 'g-' + h.terrain : 'g-parch';
      const tip = N(h.terrain) + (h.number ? ' ' + h.number : '');
      out += `<g><title>${esc(tip)}</title><polygon points="${pts}" fill="url(#${gid})" style="fill:url(#${gid})" data-fb="${col}" stroke="rgba(40,28,16,.55)" stroke-width="0.014" stroke-linejoin="round"/>` +
        `<g transform="${tr(h.x, h.y)}">${Art.terrainArt(h.terrain, h.id)}</g></g>`;
    }
    set(tilesG, out);
    // fallback fill if gradient missing
    for (const poly of tilesG.querySelectorAll('polygon')) {
      const id = (poly.getAttribute('fill') || '').match(/#(.+)\)/)?.[1];
      if (id && !svg.querySelector('[id="' + id + '"]')) poly.setAttribute('fill', poly.dataset.fb);
    }
  }

  // Island mode: no sea tiles unless a water module / numbered or decorated sea hex needs them.
  let islandMode = false, seaDrawn = new Set();
  function calcMode(view) {
    const B = view.board, m = view.config?.modules || {};
    const water = !!(m.seafarers || m.explorers);
    const used = new Set();
    for (const p of view.pieces || []) if (p.at?.h != null) used.add(p.at.h);
    seaDrawn = new Set();
    for (const h of B.hexes) if (h.terrain !== 'sea' || water || h.number || used.has(h.id) || h.river != null) seaDrawn.add(h.id);
    islandMode = !water;
  }
  const drawn = (h) => seaDrawn.has(h.id);

  function harborPos(board, hb) {
    const a = board.vertices[hb.vertices[0]], c = board.vertices[hb.vertices[1]];
    const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2;
    let dx = hb.x - mx, dy = hb.y - my; const d = Math.hypot(dx, dy) || 1;
    const out = islandMode ? 0.62 : 0.68; // ships use the shore too: leave them room
    return { x: mx + dx / d * out, y: my + dy / d * out };
  }

  function drawBeach(board) {
    const bgRect = `<rect x="-200" y="-200" width="400" height="400" fill="#2f7fc0"/><rect x="-200" y="-200" width="400" height="400" fill="url(#sea-bg)" style="fill:url(#sea-bg)"/>`;
    const land = board.hexes.filter((h) => h.terrain !== 'sea' && drawn(h));
    const poly = (h, k) => h.corners.map((c) => { const v = board.vertices[c]; return `${f(h.x + (v.x - h.x) * k)},${f(h.y + (v.y - h.y) * k)}`; }).join(' ');
    const shape = (k, attrs) => land.map((h) => `<polygon points="${poly(h, k)}" ${attrs}/>`).join('');
    set(water, bgRect + `<defs><filter id="bch-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="0.12"/></filter></defs>` +
      `<g filter="url(#bch-blur)">${shape(1, 'fill="#7cc6e6" stroke="#7cc6e6" stroke-width="0.9" stroke-linejoin="round" opacity=".8"')}</g>` +
      shape(1, 'fill="#a6dcf0" stroke="#a6dcf0" stroke-width="0.5" stroke-linejoin="round" opacity=".9"'));
  }

  function drawHarbors(board) {
    let out = '';
    for (const hb of board.harbors || []) {
      const p = harborPos(board, hb);
      for (const vid of hb.vertices) {
        const v = board.vertices[vid];
        out += `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(v.x)}" y2="${f(v.y)}" stroke="#2a1a0c" stroke-width="0.14"/>` +
          `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(v.x)}" y2="${f(v.y)}" stroke="#a87a45" stroke-width="0.1"/>` +
          `<line x1="${f(p.x)}" y1="${f(p.y)}" x2="${f(v.x)}" y2="${f(v.y)}" stroke="#5a3a1c" stroke-width="0.1" stroke-dasharray="0.012 0.09"/>`;
      }
    }
    for (const hb of board.harbors || []) { 
      const p = harborPos(board, hb), down = hb.vertices.some((id) => { const v = board.vertices[id]; return v.y > p.y && Math.abs(v.x - p.x) < 0.7 * (v.y - p.y); }); // a pier where the post would stand
      out += `<g transform="${tr(p.x, p.y, 0, 0.78)}">${Art.harborMarker(hb.type, hb.ratio, !down)}</g>`;
    }
    set(harborsG, out);
  }

  // Rivers (scenario): hexes flagged river=<id>, rpos=<order>; draw a stream through their centers, out to the sea.
  function drawRivers(board) {
    const by = {};
    for (const h of board.hexes) if (h.river) (by[h.river] = by[h.river] || []).push(h);
    let out = '';
    for (const id in by) {
      const ch = by[id].sort((a, b) => (a.rpos || 0) - (b.rpos || 0));
      const pts = ch.map((h) => [h.x, h.y]);
      if (ch.length > 1) { // an end at the coast runs out over the beach; an inland end is the spring, inside its own hex
        const ext = (a, b) => {
          const k = (m) => [a[0] + (a[0] - b[0]) * m, a[1] + (a[1] - b[1]) * m], [x, y] = k(1);
          return k(board.hexes.some((h) => h.terrain !== 'sea' && Math.hypot(h.x - x, h.y - y) < 0.3) ? 0.3 : 0.62);
        };
        pts.unshift(ext(pts[0], pts[1])); pts.push(ext(pts[pts.length - 1], pts[pts.length - 2]));
      }
      const d = 'M' + pts.map((p) => `${f(p[0])},${f(p[1])}`).join(' L');
      out += `<path d="${d}" fill="none" stroke="#2c5d8a" stroke-width="0.24" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>` +
        `<path d="${d}" fill="none" stroke="#7fb4dc" stroke-width="0.12" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="0.18 0.12"/>`;
    }
    return out;
  }

  let shoals = false; // Exploration's numbered sea hexes are fish shoals, rolled on one die of their own
  function drawNums(board) {
    let out = drawRivers(board);
    for (const h of board.hexes) {
      if (!h.number || h.terrain === 'fog' || !drawn(h)) continue;
      const sh = h.terrain === 'sea'; // numbered sea hexes (e.g. fishing grounds) get a smaller token
      out += `<g transform="${tr(h.x, h.y, 0, sh ? 0.72 : 0.88)}">${Art.numberToken(h.number, sh && shoals)}</g>`;
    }
    set(numsG, out);
  }

  const colorOf = (v, p) => { const c = v.players?.[p]?.color; return /^#[0-9a-f]{6}$/i.test(c) ? c : '#888888'; };

  // A pale edge around every piece, outside its dark outline: an amber road on grain or a crimson house on brick would melt into the tile.
  const HALO = '#fffaf0', halos = {};
  const haloed = (key, art, w) => (halos[key] ||= `<g aria-hidden="true">${art.replace(/<ellipse[^>]*fill="#000"[^>]*\/>|<text.*?<\/text>/g, '').replace(/ (stroke|stroke-width|opacity|stroke-linejoin|stroke-dasharray)="[^"]*"/g, '').replace(/fill="(?!none)[^"]*"/g, `fill="${HALO}"`)
    .replace(/<(path|rect|polygon|circle|ellipse)/g, `<$1 stroke="${HALO}" stroke-width="${w}" stroke-linejoin="round"`)}</g>`);
  function drawDynamic(v) {
    const B = v.board;
    let rh = '', r = '', s1 = '', s2 = '', s3 = '', s = '', b = '', pw = '';
    for (const [eid, p] of Object.entries(v.roads || {})) {
      const e = B.edges[eid]; if (!e) continue;
      rh += `<rect transform="${tr(e.x, e.y, e.angle)}" x="-0.395" y="-0.115" width="0.79" height="0.23" rx="0.05" fill="${HALO}"/>`; // all under all roads
      r += `<g transform="${tr(e.x, e.y, e.angle)}"><g transform="scale(1,1.6)">${Art.road(colorOf(v, p))}</g></g>`;
    }
    for (const [eid, sh] of Object.entries(v.ships || {})) {
      const e = B.edges[eid]; if (!e) continue;
      // The edge itself, from corner to corner in the player's colour: a line of ships is seen to join up, and to what.
      const lane = (w, c) => `<line transform="${tr(e.x, e.y, e.angle)}" x1="-0.5" x2="0.5" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
      s1 += lane(0.24, HALO); s2 += lane(0.17, '#2b1a0e'); s3 += lane(0.11, colorOf(v, sh.p));
      s += `<g transform="${tr(e.x, e.y - 0.1, 0, 1.1)}">${haloed('ship', Art.piece('ship', '#888888'), 0.075)}${Art.piece('ship', colorOf(v, sh.p))}</g>`;
    }
    for (const [vid, bd] of Object.entries(v.buildings || {})) {
      const x = B.vertices[vid]; if (!x) continue;
      const c = colorOf(v, bd.p);
      b += `<g transform="${tr(x.x, x.y, 0, 1.55)}">${bd.wall ? Art.cityWall('back') : ''}${bd.metro ? `<g transform="${Art.METRO_AT}">${haloed('metropolis', Art.modPiece('metropolis', '#888888'), 0.1)}</g>` : ''}${haloed(bd.kind, Art.piece(bd.kind, '#888888'), 0.075)}${bd.metro ? `<g transform="${Art.METRO_AT}"><title>${esc(say(N('metropolis')))}: ${esc(say(N(bd.metro)))}</title>${Art.modPiece('metropolis', c, { track: bd.metro })}</g>` : ''}${Art.piece(bd.kind, c)}${bd.wall ? `<g><title>${esc(say(N('wall')))}</title>${Art.cityWall('front')}</g>` : ''}</g>`; // the city stands inside its wall
    }
    const mh = B.hexes[v.robber];
    if (mh) pw += `<g transform="${tr(mh.x - 0.55, mh.y + 0.05, 0, 1.9)}">${haloed('robber', Art.piece('robber', '#888888'), 0.06)}${Art.piece('robber', '#3a3a3a')}</g>`;
    const ch = v.pirate != null ? B.hexes[v.pirate] : null;
    if (ch) { // beside a harbor sign in the same hex, not on it
      const hb = (B.harbors || []).map((h) => harborPos(B, h)).find((q) => Math.hypot(q.x - ch.x, q.y - ch.y) < 0.6), d = hb ? Math.hypot(hb.x - ch.x, hb.y - ch.y) || 1 : 1;
      const k = hb ? 0.42 / d : 0;
      pw += `<g transform="${tr(ch.x - (hb ? (hb.x - ch.x) * k : 0), ch.y - (hb ? (hb.y - ch.y) * k : 0), 0, 1.6)}">${haloed('pirate', Art.piece('pirate', '#222222'), 0.06)}${Art.piece('pirate', '#222222')}</g>`;
    }
    set(roadsG, rh + r); set(shipsG, s1 + s2 + s3 + s); set(bldG, b); set(pawnsG, pw); set(marksG, drawPieces(v, 'marks')); set(underG, drawPieces(v, 'under')); set(modG, drawPieces(v, 'mods'));

    let g = '';
    if (v.dice) {
      const sum = v.dice[0] + v.dice[1];
      for (const h of B.hexes) if (h.number === sum && !(shoals && h.terrain === 'sea')) g += `<circle class="bd-glow" cx="${f(h.x)}" cy="${f(h.y)}" r="0.8" fill="#ffe27a" opacity=".4"/>`;
    }
    set(glowG, g);
  }

  // Pieces on a hex lie under everything else ('marks'), bridges under the roads; what stands on a path stands on its road too ('under' the buildings).
  const PIECE_Z = { bridge: 'marks', camel: 'under', barbarian: 'under' };
  // Where the pieces on a hex go, clear of its number and, as far as they can be, of its picture. The robber stands on the left.
  const SPOTS = {
    number: [[0.56, 0.27], [-0.56, 0.27], [0.58, -0.2], [-0.58, -0.2], [0.2, 0.74], [-0.2, 0.74]],
    plain: [[-0.27, 0.25], [0.3, 0.25], [-0.24, 0.66], [0.26, 0.66], [0.58, -0.12], [-0.58, -0.12]],
    desert: [[0.56, 0.2], [-0.56, 0.2], [0.32, 0.56], [-0.32, 0.56], [0, 0.72], [0.52, -0.22], [-0.52, -0.22]],
  };
  function drawPieces(v, layer = 'mods') {
    const B = v.board, list = v.pieces || [], seen = {}, alone = (h) => list.filter((q) => q.at?.h === h && q.kind !== 'castle').length < 2;
    let o = '';
    for (const pc of list) {
      const at = pc.at || {};
      if (pc.kind === 'wall' || pc.kind === 'metropolis') continue; // part of their city
      if ((at.h != null ? 'marks' : PIECE_Z[pc.kind] || 'mods') !== layer) continue;
      let x, y, sc = 1.3, rot = 0, kind = pc.kind;
      if (at.v != null && B.vertices[at.v]) {
        const q = B.vertices[at.v], n = seen['v' + at.v] = (seen['v' + at.v] ?? -1) + 1;
        ({ x, y } = q);
        if (v.buildings?.[at.v]) { x += 0.25; y += kind === 'flag' ? -0.17 : 0.2; sc = kind === 'flag' ? 0.9 : 1.1; } // beside the building, not over it
        x += [0, 0.36, -0.36, 0.72][n % 4]; y += Math.floor(n / 4) * 0.3;
      } else if (at.e != null && B.edges[at.e]) {
        const q = B.edges[at.e], k = 'e' + at.e, c = (seen[k] ||= { ships: 0, load: 0, n: 0 });
        ({ x, y } = q);
        if (kind === 'bridge') { kind = 'span'; rot = q.angle; sc = 1.3; }
        else if (kind === 'ship2') { c.load = 0; x += c.ships++ * 0.3; }
        else if (c.ships) { x += (c.ships - 1) * 0.3 - 0.15 + 0.24 * c.load++; sc = 0.72; } // cargo stands on its ship's deck
        else { x += 0.3 * c.n++; if (kind === 'camel' || kind === 'barbarian') sc = 1.1; }
      } else if (at.h != null && B.hexes[at.h]) {
        const h = B.hexes[at.h], k = 'h' + at.h;
        if (kind === 'castle' && h.terrain === 'castle') continue; // the tile's own picture is the castle
        let set = SPOTS[h.terrain === 'desert' ? 'desert' : h.number ? 'number' : 'plain'];
        if (v.robber === at.h) set = set.filter(([sx, sy]) => sx >= 0 || sy > 0.5);
        const n = (seen[k] = (seen[k] ?? -1) + 1), [sx, sy] = kind === 'fish' ? (pc.label != null ? [0, 0.27] : [0, -0.28]) : set[n % set.length];
        x = h.x + sx; y = h.y + sy;
        if (set === SPOTS.plain && kind !== 'fish' && alone(at.h)) { x = h.x; y = h.y + 0.27; }
        sc = kind === 'fish' ? 1.7 : n > 1 ? 1.15 : 1.35;
      } else continue;
      const col = (pc.p != null && v.players?.[pc.p]?.color) || '#9a9a9a';
      const opt = { label: pc.label, dim: pc.dim };
      o += `<g transform="${tr(x, y, rot, sc)}">${pc.title ? `<title>${esc(say(pc.title))}</title>` : ''}${kind === 'span' && pc.dim ? '' : haloed([kind, pc.label, pc.dim].join('|'), Art.modPiece(kind, '#888888', opt), 0.06)}${Art.modPiece(kind, col, opt)}</g>`;
    }
    return o;
  }

  const nm = (t) => N(t);
  function drawHl(board, hl) {
    let o = '';
    hl = hl || {};
    const attrs = (kind, id, label) => `class="bd-hl" data-hl="${kind}" data-id="${id}" tabindex="0" role="button" aria-label="${esc(label)}"`;
    const around = (ids) => ids.map((c) => { const h = board.hexes[c]; return h && h.terrain !== 'sea' ? nm(h.terrain) + (h.number ? ' ' + h.number : '') : null; }).filter(Boolean);
    for (const id of hl.edges || []) {
      const e = board.edges[id]; if (!e) continue;
      o += `<g transform="${tr(e.x, e.y, e.angle)}" ${attrs('edge', id, L('Edge {n}', { n: id }))}><rect x="-0.44" y="-0.17" width="0.88" height="0.34" fill="transparent"/><rect class="bd-ring" x="-0.36" y="-0.065" width="0.72" height="0.13" rx="0.065" fill="#fff" fill-opacity=".65" stroke="#2a1a0c" stroke-opacity=".45" stroke-width="0.025"/></g>`;
    }
    for (const id of hl.vertices || []) {
      const x = board.vertices[id]; if (!x) continue;
      const hs = (x.hexes || x.hexIds || []);
      const desc = around(hs).join(', ');
      o += `<g ${attrs('vertex', id, L('Corner') + (desc ? ': ' + desc : ' ' + id))}><circle cx="${f(x.x)}" cy="${f(x.y)}" r="0.3" fill="transparent"/>` +
        `<circle class="bd-ring" cx="${f(x.x)}" cy="${f(x.y)}" r="0.2" fill="#fff" fill-opacity=".85" stroke="#2a1a0c" stroke-opacity=".8" stroke-width="0.04"/></g>`;
    }
    for (const id of hl.hexes || []) {
      const h = board.hexes[id]; if (!h) continue;
      const on = hl.picked === id, k = 0.74; // well inside the tile: the pieces on its edges and corners stay in full view
      const pts = h.corners.map((c) => { const v = board.vertices[c]; return `${f(h.x + (v.x - h.x) * k)},${f(h.y + (v.y - h.y) * k)}`; }).join(' ');
      o += `<polygon ${attrs('hex', id, L('Hex') + ': ' + nm(h.terrain) + (h.number ? ' ' + h.number : ''))} points="${pts}" fill="${on ? 'rgba(255,226,90,.5)' : 'rgba(255,240,150,.16)'}" stroke="${on ? '#fff3b0' : '#ffd84a'}" stroke-width="${on ? 0.08 : 0.045}" stroke-linejoin="round"/>`;
    }
    set(hlG, o);
  }

  function render(view, hl) {
    if (!view || !view.board) return;
    const B = view.board;
    if (!defsDone) { defsG.innerHTML = `<defs>${Art.defs()}</defs>`; defsDone = true; }
    shoals = !!view.config?.modules?.explorers;
    // Static layers (sea, tiles, harbors, numbers) are redrawn only when the terrain or numbers change.
    const sig = B.hexes.map((h) => h.terrain + ':' + (h.number || 0)).join('|') + JSON.stringify(view.config?.modules || {}) + (view.pieces || []).map((p) => p.at?.h ?? '').join(',');
    if (sig !== modeSig) {
      modeSig = sig; calcMode(view);
      if (!home) { home = frame ? hexFrame(B) : bounds(B); vb = { ...home }; applyVB(); }
      drawBeach(B); drawTiles(B); drawHarbors(B); drawNums(B);
    }
    drawDynamic(view);
    drawHl(B, hl);
  }

  function destroy() { svg.remove(); ptrs.clear(); }
  /** Where a hex is on the screen: { x: its middle, top, bottom }. */
  function hexAt(B, id) {
    const h = B.hexes[id], m = h && svg.getScreenCTM?.(); if (!m) return null;
    const ys = h.corners.map((c) => B.vertices[c].y), y = (v) => m.b * h.x + m.d * v + m.f;
    return { x: m.a * h.x + m.c * h.y + m.e, top: y(Math.min(...ys)), bottom: y(Math.max(...ys)) };
  }
  return { render, destroy, zoomBy, resetZoom, hexAt };
}

// Lays the land tiles from the middle out, then the harbors and numbers, then any pieces (CSS in style.css: svg.lay).
// Used by the home page board and the map maker's Roll. Does nothing when the user prefers reduced motion.
export function layTiles(svg, step = 55) {
  if (!svg || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  const at = [...svg.querySelectorAll('[data-layer=tiles] > g:not([filter])')].map((g) => { const b = g.getBBox(); return { g, x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  if (!at.length) return;
  const cx = at.reduce((t, a) => t + a.x, 0) / at.length, cy = at.reduce((t, a) => t + a.y, 0) / at.length;
  at.sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy));
  at.forEach((a, i) => { a.g.style.animationDelay = `${i * step}ms`; });
  svg.style.setProperty('--lay-end', `${at.length * step + 250}ms`);
  svg.classList.remove('lay'); void svg.getBoundingClientRect(); svg.classList.add('lay');
}
