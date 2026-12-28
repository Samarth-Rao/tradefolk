// Ranked pages: profile, leaderboard, profile page.
import { L } from './i18n.js';
import { N, say } from './say.js';
import { uiIcon } from './icons.js';

// Bot level names live in shared/bot-classic.js, which also pulls in the Classic bots: load it only on pages that name a bot.
let botLabel = (l) => l, presets = null;
const loadBotNames = () => import('/shared/bot-classic.js').then((m) => { botLabel = m.botLabel; presets = new Set(m.BOT_PRESETS.map((l) => l.id)); }, () => {});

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
const ico = (name, size = 18) => el('span', { class: 'ico', html: uiIcon(name, size) });
const go = (path) => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); };
// A real link, so it can be reached with the keyboard and opened in a new tab.
const profLink = (id, text, cls) => el('a', { class: cls, href: '/profile/' + encodeURIComponent(id), onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go('/profile/' + id); } }, text);
const lvl = (l) => { const x = (l && botLabel(l) !== l ? botLabel(l) : '') || (l ? l[0].toUpperCase() + l.slice(1) : ''); return x && say(x); };


// ---- Profile (stored in the browser) -------------------------------------
export const getProfile = () => { try { return JSON.parse(localStorage.getItem('hx_profile')); } catch { return null; } };
let creating = null;
/** Returns the stored secret, creating a profile from `name` if there is none. */
export async function ensureProfile(name) {
  const have = getProfile();
  if (have && have.secret) return have.secret;
  if (!name) return undefined;
  creating ||= fetch('/api/ranked/profile', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })
    .then((r) => r.json()).then((p) => { if (p && p.secret) { localStorage.setItem('hx_profile', JSON.stringify({ id: p.id, secret: p.secret, name: p.name })); return p.secret; } return undefined; })
    .catch(() => undefined).finally(() => { creating = null; });
  return creating;
}

const api = async (path, opts = {}) => {
  try {
    const r = await fetch(path, opts);
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok && !data.error, data };
  } catch { return { ok: false, data: { error: L('Network error.') } }; }
};

function shell(title, ...kids) {
  const root = document.querySelector('#home');
  root.hidden = false;
  const page = el('div', { class: 'rk-wrap' },
    el('div', { class: 'panel' },
      el('div', { class: 'rk-row' }, el('button', { class: 'btn', onclick: () => go('/') }, L('Back')), el('h2', {}, title))),
    ...kids);
  root.replaceChildren(page);
  return page;
}
const errBox = (msg) => el('div', { class: 'panel err' }, say(msg) || L('Not found.'));
const stat = (label, value) => el('div', { class: 'rk-stat' }, el('small', {}, label), el('b', {}, value));

// ---- Leaderboard ---------------------------------------------------------
export async function leaderboardView(format) {
  const body = el('div', {});
  const picker = el('div', { class: 'seg sm' });
  const intro = el('div', { class: 'panel rk-intro' },
    el('h3', {}, L('How ratings work')),
    el('p', {}, L('A rating is a number that goes up when you beat strong players and down when you lose. New players start near 1500. Your first few games show a "?" until the rating settles.')),
    el('p', {}, L('To get one, play a game with Ranked switched on in the lobby.')),
    el('div', { class: 'rk-row' }, el('button', { class: 'btn primary', onclick: () => go('/') }, L('Play a ranked game'))));
  shell(L('Leaderboard'),
    el('div', { class: 'panel' }, el('div', { class: 'rk-row' }, picker, el('small', { class: 'muted' }, L('Ratings are kept separately for each kind of game.'))), body), intro);
  const load = async (f) => {
    const [{ ok, data }] = await Promise.all([api('/api/ranked/leaderboard' + (f ? '?format=' + encodeURIComponent(f) : '')), loadBotNames()]);
    if (!ok) { body.replaceChildren(errBox(data.error)); return; }
    const cur = data.format;
    const fmts = [...new Set([cur, ...(data.formats || [])])];
    picker.replaceChildren(...fmts.map((x) => el('button', { class: 'seg-b' + (x === cur ? ' on' : ''), onclick: () => load(x) }, fmtLabel(x))));
    const rows = data.rows.map((r) => ({ ...r, kind: 'p' }));
    const bots = (data.bots || []).filter((b) => !presets || presets.has(b.level)).map((b) => ({ ...b, kind: 'b' }));
    // Merge bots in as reference lines by rating.
    const all = [...rows.filter((r) => !r.provisional), ...bots].sort((a, b) => b.mu - a.mu).concat(rows.filter((r) => r.provisional));
    let n = 0;
    body.replaceChildren(
      el('table', { class: 'rk-tbl' },
        el('tr', {}, el('th', {}, L('Rank')), el('th', {}, L('Name')), el('th', {}, L('Rating')), el('th', {}, L('Games')), el('th', {}, L('Recent change'))),
        all.map((r) => r.kind === 'b'
          ? el('tr', { class: 'bot' }, el('td', {}, '-'), el('td', {}, L('{name} bot', { name: lvl(r.level) }) + ' ', el('span', { class: 'rk-badge' }, L('reference'))), el('td', {}, r.mu), el('td', {}, '-'), el('td', {}, '-'))
          : el('tr', {}, el('td', {}, r.provisional ? '-' : (++n, r.rank)), el('td', {}, profLink(r.id, r.name)),
            el('td', {}, r.mu, r.provisional ? '?' : ''), el('td', {}, r.games),
            el('td', { class: r.trend > 0 ? 'up' : r.trend < 0 ? 'down' : '' }, (r.trend > 0 ? '+' : '') + r.trend)))),
      el('p', { class: 'muted' }, rows.length ? L('Bots are fixed reference ratings. Compare yourself to them.') : L('No players are rated yet. Be the first: play a game with Ranked on. Bots are shown as reference ratings to compare against.')));
  };
  load(format);
}
const MAPS = { islands: '{mapIslands}', fog: '{mapFog}' };
const fmtLabel = (f) => { const [set, size] = String(f).split('/'); const names = set.split('+').filter((x) => !x.includes('=')).map((x) => (x === 'base' ? L('Base game') : N(x))); return names.join(' + ') + (set.match(/map=(\w+)/) ? ` (${MAPS[set.match(/map=(\w+)/)[1]] ? L(MAPS[set.match(/map=(\w+)/)[1]]) : set.match(/map=(\w+)/)[1]})` : '') + (set.match(/vp=(\d+)/) ? `, ${L('to {n} {vp}', { n: set.match(/vp=(\d+)/)[1] })}` : '') + (size ? ', ' + L('Players: {a}', { a: size }) : ''); };

// ---- Profile page --------------------------------------------------------
function chart(points) {
  const W = 600, H = 180, P = 22;
  if (points.length < 2) return el('p', { class: 'muted' }, points.length ? String(points[0]) : '');
  const lo = Math.min(...points), hi = Math.max(...points), span = Math.max(1, hi - lo);
  const xy = points.map((v, i) => [P + (i / (points.length - 1)) * (W - 2 * P), H - P - ((v - lo) / span) * (H - 2 * P)]);
  const d = xy.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
  const svg = el('div', { class: 'rk-chart', html: `<svg viewBox="0 0 ${W} ${H}" width="100%" height="100%" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="#8f4e0e" stroke-width="2.5" vector-effect="non-scaling-stroke"/><text x="4" y="14" font-size="12" fill="#64584a">${hi}</text><text x="4" y="${H - 6}" font-size="12" fill="#64584a">${lo}</text></svg>` });
  return svg;
}

export async function profileView(id) {
  const body = el('div', { class: 'rk-wrap', style: 'margin:0' });
  shell(L('Profile'), body);
  const [{ ok, data: p }] = await Promise.all([api('/api/ranked/profile/' + encodeURIComponent(id)), loadBotNames()]);
  if (!ok) { body.replaceChildren(errBox(p.error)); return; }
  const fkeys = Object.keys(p.formats || {});
  const draw = (f) => {
    const fm = p.formats[f];
    const pts = (p.history || []).filter((h) => h.format === f).map((h) => h.mu);
    body.replaceChildren(
      el('div', { class: 'panel rk-row' }, ico('crown'), el('h3', {}, p.name), p.banned ? ico('shield') : null),
      fkeys.length ? el('div', { class: 'seg sm' }, fkeys.map((x) => el('button', { class: 'seg-b' + (x === f ? ' on' : ''), onclick: () => draw(x) }, fmtLabel(x)))) : null,
      fm ? el('div', { class: 'panel' }, chart(pts)) : null,
      el('div', { class: 'rk-stats' },
        fm ? stat(L('Rating'), fm.mu + (fm.provisional ? '?' : '')) : null,
        fm ? stat(L('Trend'), (fm.trend > 0 ? '+' : '') + fm.trend) : null,
        fm ? stat(L('Best'), fm.best) : null,
        fm && fm.playsLike ? stat(L('Plays like'), lvl(fm.playsLike)) : null,
        stat(L('Games'), p.games), stat(L('Wins'), p.wins),
        stat(L('Avg place'), p.avgPlace ?? '-'), stat(L('Avg points'), p.avgVp ?? '-'),
        stat(N('longestRoad'), p.winsBy.road), stat(N('largestArmy'), p.winsBy.army), stat(L('{vp} cards'), p.winsBy.vpCards),
        stat(L('Trades per game'), p.tradesPerGame)));
  };
  draw(fkeys[0]);
}
