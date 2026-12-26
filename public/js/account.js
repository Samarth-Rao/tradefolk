// The sign-in corner. Signed out: "Sign in", offering whichever providers the server has set up
// (nothing shows if none are). Signed in: your name, with Sign out and Delete account.
// Accounts are optional; guests play exactly as before.
let me = null, providers = [];
export const account = () => me;
let ready;
export const accountReady = new Promise((ok) => { ready = ok; }); // settled once we know who is signed in

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}
async function postJson(url, body = {}) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  } catch { return { ok: false, data: {} }; }
}

export async function initAccount(root, toast) {
  if (!root) return ready();
  try {
    const d = await (await fetch('/api/auth/me', { cache: 'no-store' })).json();
    me = d.account || null; providers = d.providers || [];
  } catch {}
  ready();
  // The provider sends people back with ?signin=failed when something went wrong.
  const u = new URL(location.href);
  if (u.searchParams.has('signin')) {
    u.searchParams.delete('signin');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    toast("Sign-in didn't work. Try again.");
  }
  render(root, toast);
}

function render(root, toast) {
  root.replaceChildren();
  root.hidden = !me && !providers.length;
  if (root.hidden) return;
  const pop = el('div', { class: 'acct-pop panel', hidden: true, role: 'dialog', 'aria-label': me ? 'Account' : 'Sign in' });
  const open = (on) => { pop.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
  const btn = el('button', { class: 'acct-btn', type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => open(pop.hidden) },
    me ? [el('span', { class: 'acct-av', 'aria-hidden': 'true' }, (me.name || '?').slice(0, 1).toUpperCase()), el('span', { class: 'acct-name' }, me.name)] : 'Sign in');
  if (me) {
    let armed = 0;
    const del = el('button', { class: 'btn small acct-del', type: 'button', onclick: async () => {
      if (Date.now() - armed > 4000) { armed = Date.now(); del.textContent = 'Click again to delete'; return; }
      const r = await postJson('/api/auth/delete');
      if (r.ok) { me = null; render(root, toast); toast('Account deleted.'); } else toast(r.data.error || 'Could not delete the account.');
    } }, 'Delete account');
    pop.append(
      el('p', { class: 'acct-who' }, `Signed in with ${me.provider === 'google' ? 'Google' : 'Discord'}`),
      el('button', { class: 'btn small', type: 'button', onclick: async () => {
        await postJson('/api/auth/logout'); me = null; render(root, toast); toast('Signed out.');
      } }, 'Sign out'),
      del);
  } else {
    pop.append(el('p', { class: 'acct-who' }, 'Optional. Keeps your name, and lets you take your seat back from another device.'),
      ...providers.map((p) => el('a', { class: 'btn acct-go', href: `/auth/${encodeURIComponent(p.id)}/start`,
        // Come back to the page they are on now, not the one the site was opened at.
        onclick: (e) => {
          const q = location.search, here = location.pathname + (/^[A-Za-z0-9=&_\-.%?]{0,120}$/.test(q) ? q : ''); // what the server accepts (safeNext)
          e.currentTarget.href = `/auth/${encodeURIComponent(p.id)}/start?next=${encodeURIComponent(here)}`;
        } }, `Continue with ${p.label}`)));
  }
  root.append(btn, pop);
  const outside = (e) => { if (!root.contains(e.target)) open(false); };
  document.addEventListener('click', outside, true);
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') { open(false); btn.focus(); } });
}
