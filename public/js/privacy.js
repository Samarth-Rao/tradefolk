// The privacy page. It describes what this software stores; keep it in step with the server when that changes.
import { N } from '/shared/names.js';

const UPDATED = '25 December 2026';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The server fills this from its CONTACT setting (an email address or a web address).
function contactHtml() {
  const c = (document.querySelector('meta[name="tf-contact"]')?.content || '').trim();
  if (!c || c.includes('{{')) return `Whoever runs this copy of ${esc(N('game'))} hasn't added contact details yet. You can still delete your account yourself from the account menu.`;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return `Questions or requests: <a href="mailto:${esc(c)}">${esc(c)}</a>.`;
  if (/^https?:\/\/\S+$/i.test(c)) return `Questions or requests: <a href="${esc(c)}" rel="noopener">${esc(c)}</a>.`;
  return `Questions or requests: ${esc(c)}.`;
}

export function privacyView(go) {
  const game = esc(N('game'));
  const root = document.querySelector('#home');
  root.hidden = false;
  const wrap = document.createElement('div');
  wrap.className = 'rk-wrap legal-wrap';
  wrap.innerHTML = `<div class="panel"><div class="rk-row"><button class="btn" type="button" data-back>Back</button><h2>Privacy</h2></div></div>
<article class="panel legal">
<p>${game} is a free game you can play without an account. This page explains what this site stores about you, why, and for how long. "We" means whoever runs this site.</p>
<p class="dim">Last updated ${UPDATED}.</p>

<h3>Playing without an account</h3>
<p>When you join a room, the site stores the name you type, your colour, your moves and any chat messages, so everyone in the room can play and come back to the game. A room is deleted after a day if its game never started, and otherwise after 7 days without activity. If the host sets a room password, only a scrambled version of it (a hash) is stored.</p>
<p>Your browser also keeps a few things on your device: your name, a key for each seat you hold (it lets you rejoin), the key to your player profile (below), your settings and any practice game. Practice games run entirely in your browser and are never sent to the site.</p>

<h3>Signing in</h3>
<p>Signing in is optional. You can use Discord or Google to keep your name and get your seat back on another device. We receive your account ID with that service and your display name. We don't receive your email address or password, and we throw away the access token they send us. We store your account ID, which service you used, your display name, and when you joined and last visited.</p>
<p>Signing in sets a cookie that keeps you signed in until 30 days after your last visit. We only store a hash of it. You can delete your account at any time from the account menu in the top corner, which removes the account and signs you out on every device.</p>

<h3>Player profile and ranked games</h3>
<p>The first time you create or join a room, the site makes a player profile used for ratings: a random ID, the name you typed and the date it was made. Each finished ranked game is kept with the players' names, scores and play statistics (such as trades, how long moves took and how often moves match a strong bot's), to work out ratings and catch cheating. The names, ratings and results of ranked players appear on the public leaderboard and profile pages.</p>
<p>To spot one person playing under several profiles, the site stores a short fingerprint made from your IP address and browser type with your profile when you join a room, and with each ranked game. It is a one-way hash, so the address can't be read back from it. To have your profile removed, contact us (see below).</p>

<h3>Network information</h3>
<p>Your IP address is used, in memory only, to limit how fast requests arrive, which keeps out spam and attacks. Apart from the fingerprint above, it isn't written down. The company that hosts this site may keep its own access logs, which usually include IP addresses.</p>

<h3>Cookies</h3>
<p>The site only sets cookies when you sign in: the sign-in cookie above, and one that lasts ten minutes during sign-in to protect that step. There are no advertising, analytics or tracking cookies, which is why there's no cookie banner.</p>

<h3>What we don't do</h3>
<p>There are no ads, no analytics and no tracking, and we never sell your data or share it with other companies. Fonts and images come from this site, so opening a page doesn't contact other companies. The only outside services are Discord and Google, and only if you choose to sign in with them. Their own privacy policies cover what they do.</p>

<h3>Who can see what</h3>
<p>Players in your room see your name, colour, moves and chat. Whoever runs the site can read the stored rooms (chat included) and the ranked records, and uses them only to run the game and to deal with abuse or cheating.</p>

<h3>Your rights</h3>
<p>We use this data only to run the game you asked to play and to keep it safe. Depending on where you live (for example the EU, the UK or California), you have rights over your personal data, including seeing it, correcting it, deleting it and objecting to how it's used. Contact us and we'll reply within a month. Most of what we store deletes itself: rooms after a few days, and sign-in sessions after 30 days without a visit.</p>

<h3>Children</h3>
<p>The site isn't aimed at children under 13, and Discord and Google only let people sign in who are old enough under their own rules. If you think a child under 13 has given us personal information, contact us and we'll delete it.</p>

<h3>Contact</h3>
<p>${contactHtml()}</p>

<h3>Changes</h3>
<p>If this page changes, the date at the top changes too.</p>
</article>`;
  wrap.querySelector('[data-back]').addEventListener('click', () => go('/'));
  root.replaceChildren(wrap);
}
