// Styled hover labels. Replaces the browser's default title popups everywhere: any element with a
// title attribute, or an SVG element with a <title> child, gets a small parchment label instead.
// The text moves to data-tip (and aria-label when the element has no other name), so it stays accessible.

const tip = document.createElement('div');
tip.className = 'hx-tip';
tip.setAttribute('role', 'tooltip');
let cur = null, timer = 0, mx = -1, my = -1;

const svgTitle = (el) => [...(el.children || [])].find((c) => c.tagName && c.tagName.toLowerCase() === 'title');

function textOf(el) {
  const t = el.getAttribute('title');
  if (t) {
    el.dataset.tip = t; el.removeAttribute('title');
    if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', t);
    return t;
  }
  const st = svgTitle(el);
  if (st) {
    const s = st.textContent; el.dataset.tip = s; st.remove();
    if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', s);
    return s;
  }
  return el.dataset.tip || '';
}

function targetOf(node) {
  for (let n = node; n && n.nodeType === 1; n = n.parentNode) {
    if (n.hasAttribute('title') || (n.dataset && n.dataset.tip) || svgTitle(n)) return n;
  }
  return null;
}

function hide() {
  clearTimeout(timer); timer = 0; cur = null;
  tip.classList.remove('on');
}

function show(el, text) {
  // The board redraws often; if the hovered element was replaced, use whatever is under the mouse now.
  if (!el.isConnected) {
    el = mx >= 0 ? targetOf(document.elementFromPoint(mx, my)) : null;
    text = el ? textOf(el) : '';
    if (!text) return;
    cur = el;
  }
  tip.textContent = text;
  if (!tip.isConnected) document.body.appendChild(tip);
  const r = el.getBoundingClientRect();
  tip.style.left = '0px'; tip.style.top = '0px';
  tip.classList.add('on');
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.max(6, Math.min(window.innerWidth - w - 6, r.left + r.width / 2 - w / 2));
  const own = el.querySelector?.('.tip')?.getBoundingClientRect(); // a button's own cost cards stay in sight under the label
  let top = (own?.height ? Math.min(r.top, own.top) : r.top) - h - 8;
  if (top < 6) top = r.bottom + 8;
  tip.style.left = `${Math.round(left)}px`; tip.style.top = `${Math.round(top)}px`;
}

function enter(e, delay) {
  const el = targetOf(e.target);
  if (el === cur) return;
  hide();
  if (!el) return;
  const text = textOf(el);
  if (!text) return;
  cur = el;
  timer = setTimeout(() => show(el, text), delay);
}

document.addEventListener('mouseover', (e) => { mx = e.clientX; my = e.clientY; enter(e, 250); }, true);
document.addEventListener('mousemove', (e) => { mx = e.clientX; my = e.clientY; }, { capture: true, passive: true });
document.addEventListener('mouseout', (e) => { if (cur && cur.isConnected && !(e.relatedTarget && cur.contains(e.relatedTarget))) hide(); }, true);
document.addEventListener('focusin', (e) => { if (e.target.matches && e.target.matches(':focus-visible')) enter(e, 0); }, true);
document.addEventListener('focusout', hide, true);
for (const ev of ['mousedown', 'keydown', 'scroll', 'wheel']) document.addEventListener(ev, hide, true);
