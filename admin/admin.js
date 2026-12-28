// The admin page. Everything shown comes from players, so it is only ever set as text.
const app = document.getElementById('app');
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
  n.append(...kids.flat().filter((x) => x != null && x !== false)); return n;
};
const key = () => sessionStorage.getItem('admin_key') || '';
async function call(path, b) {
  try {
    const r = await fetch('/api/' + path, { method: b ? 'POST' : 'GET', headers: { 'x-admin-token': key(), 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({ error: 'No answer' })) };
  } catch { return { status: 0, data: { error: 'Network error' } }; }
}
const btn = (label, onclick) => el('button', { type: 'button', onclick }, label);
const when = (t) => new Date(t).toLocaleString();
const LEVEL = { 1: 'Mention', 2: 'Slur', 3: 'Threat' };

function login(msg) {
  const inp = el('input', { type: 'password', 'aria-label': 'Admin key', placeholder: 'Admin key', autocomplete: 'off' });
  app.replaceChildren(el('div', { class: 'panel' }, el('h1', {}, 'Admin'), el('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); sessionStorage.setItem('admin_key', inp.value.trim()); load(); } },
    inp, el('button', {}, 'Enter'), msg ? el('span', { class: 'err', role: 'alert' }, msg) : null)));
  inp.focus();
}
async function saveBackup() {
  const r = await call('backup'); if (r.status !== 200) return load(r.data.error);
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(r.data)], { type: 'application/json' })), download: `tradefolk-backup-${r.data.at.slice(0, 10)}.json` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function act(path, b) { const r = await call(path, b); await load(r.data.error); }

async function load(problem) {
  if (!key()) return login();
  const { status, data } = await call('report');
  if (status === 403 || status === 429) { sessionStorage.removeItem('admin_key'); return login(data.error); }
  if (status !== 200) return app.replaceChildren(el('div', { class: 'panel' }, el('p', { class: 'err' }, data.error || 'Failed'), btn('Try again', () => load())));
  const prof = (id, name) => el('a', { href: `${data.site}/profile/${encodeURIComponent(id)}`, target: '_blank', rel: 'noreferrer' }, name || id);

  const person = (p) => {
    const strikes = p.offences.filter((o) => o.level > 1).length;
    return el('section', { class: 'who' },
      el('div', { class: 'row' }, el('span', { class: 'name' }, p.name), el('span', { class: 'tag' + (strikes > 1 ? ' hot' : '') }, `Severity ${p.score}`),
        strikes > 1 ? el('span', { class: 'tag hot' }, `${strikes} offences`) : null, el('span', { class: 'tag' }, p.signedIn ? 'Signed in' : 'Guest'), p.profiles.map((x) => prof(x, 'Profile'))),
      p.mute ? el('p', {}, el('b', {}, p.mute.until == null ? 'Muted permanently' : `Muted until ${when(p.mute.until)}`), p.mute.by === 'auto' ? ' (automatic)' : ' (by an admin)') : el('p', { class: 'dim' }, 'Not muted'),
      p.offences.map((o) => el('div', { class: 'msg' }, el('div', { class: 'dim' }, `${LEVEL[o.level]} "${o.word}", ${when(o.ts)}, room ${o.room}` + (o.days ? `, muted ${o.days} ${o.days === 1 ? 'day' : 'days'}` : '')),
        o.before.map((x) => el('div', { class: 'dim' }, x)), el('div', {}, el('b', {}, o.name + ': '), o.text),
        btn('Not an offence', () => act('chat/forgive', { id: p.id, offence: o.id })))),
      el('div', { class: 'row' }, [['Mute 1 day', 1], ['7 days', 7], ['30 days', 30], ['Permanently', null]].map(([l, days]) => btn(l, () => act('chat/mute', { id: p.id, days }))),
        p.mute ? btn('Unmute', () => act('chat/unmute', { id: p.id })) : null, p.reviewed ? null : btn('Done', () => act('chat/reviewed', { id: p.id }))));
  };
  const open = data.chat.filter((p) => !p.reviewed), done = data.chat.filter((p) => p.reviewed);

  const rk = data.ranked, inp = (label, type = 'text') => el('input', { type, placeholder: label, 'aria-label': label });
  const pid = inp('Profile id'), why = inp('Reason'), days = inp('Days', 'number'), gid = inp('Game id'), gwhy = inp('Reason');
  app.replaceChildren(
    el('div', { class: 'top' }, el('h1', {}, 'Admin'), el('div', { class: 'row' }, btn('Refresh', () => load()), btn('Sign out', () => { sessionStorage.removeItem('admin_key'); login(); }))),
    problem ? el('p', { class: 'err', role: 'alert' }, problem) : '',
    data.health ? el('div', { class: 'panel' }, el('h2', {}, 'Server'),
      el('p', data.health.ok ? {} : { class: 'err' }, `${data.health.connections} connected, ${data.health.games} games, ${data.health.rooms} rooms. Running since ${when(data.health.started)}. Saving to: ${data.health.saving}.`),
      data.health.traffic ? el('p', {}, (({ requests, refused, people, maxPeople, mb, maxMb }) => `Today since the last start: ${mb} of ${maxMb} MB sent, ${requests} requests, ${refused} turned away. ${people} of ${maxPeople} live connections.`)(data.health.traffic)) : null,
      data.host ? el('p', {}, `Memory: ${data.host.used} of ${data.host.memory} MB used. Processors: ${data.host.processors}. The start took ${data.host.startMs} ms. First asked for: ${data.host.first.join(', ') || 'nothing yet'}.`) : null,
      el('div', { class: 'row' }, btn('Download backup', saveBackup), btn('Show log', async (e) => { const r = await call('log'); e.target.parentNode.after(el('pre', {}, (r.data.lines || [r.data.error]).join('\n'))); e.target.remove(); })),
      el('p', { class: 'dim' }, 'A backup holds sign-ins and seat keys. Keep it private.')) : '',
    el('div', { class: 'panel' }, el('h2', {}, `Chat (${open.length})`), open.length ? open.map(person) : el('p', { class: 'dim' }, 'Nothing to review.'),
      done.length ? el('details', {}, el('summary', {}, `Reviewed (${done.length})`), done.map(person)) : null),
    el('div', { class: 'panel' }, el('h2', {}, 'Ranked watchlist'), rk.flags.length ? el('table', {}, rk.flags.map((f) => el('tr', {},
      el('td', {}, `${f.type} ${f.severity ?? ''}`), el('td', {}, (f.profiles || []).map((x) => el('div', {}, prof(x)))), el('td', {}, f.text || '', (f.games || []).slice(-1).map((g) => el('div', {}, btn('Use game', () => { gid.value = g; gid.focus(); })))),
      el('td', {}, btn('Dismiss', () => act('ranked/dismiss', { flagId: f.id })))))) : el('p', { class: 'dim' }, 'Nothing to review.')),
    el('div', { class: 'panel' }, el('h2', {}, 'Ranked bans'), el('table', {}, rk.bans.map((b) => el('tr', {}, el('td', {}, prof(b.id, b.name)), el('td', {}, b.reason || ''), el('td', {}, b.until ? when(b.until) : 'Permanent'), el('td', {}, btn('Unban', () => act('ranked/unban', { id: b.id })))))),
      el('div', { class: 'row' }, pid, why, days, btn('Ban', () => act('ranked/ban', { id: pid.value.trim(), reason: why.value, days: Number(days.value) || null })))),
    el('div', { class: 'panel' }, el('h2', {}, 'Voided ranked games'), el('table', {}, Object.entries(rk.voids).map(([g, v]) => el('tr', {}, el('td', {}, g), el('td', {}, v.reason || ''), el('td', {}, btn('Restore', () => act('ranked/unvoid', { gameId: g })))))),
      el('div', { class: 'row' }, gid, gwhy, btn('Void', () => act('ranked/void', { gameId: gid.value.trim(), reason: gwhy.value })))));
}
load();
