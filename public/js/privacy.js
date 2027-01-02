// The privacy page. It describes what this software stores; keep it in step with the server when that changes.
import { N } from '/shared/names.js';
import { L, lang } from './i18n.js';

const UPDATED = '2026-12-27';
const NOTE = 'This is a translation. Where it differs from the English page, the English page counts.';
// h3: heading, p: paragraph. {game} is the game's name.
export const TEXT = [
  ['p', '{game} is a free game you can play without an account. This page explains what this site stores about you, why, and for how long. "We" means whoever runs this site.'],
  ['date', 'Last updated {what}.'],
  ['note', NOTE],
  ['h3', 'Playing without an account'],
  ['p', 'When you join a room, the site stores the name you type, your colour, your moves and any chat messages, so everyone in the room can play and come back to the game. A room is deleted after a day if its game never started, and otherwise after 7 days without activity. If the host sets a room password, only a scrambled version of it (a hash) is stored.'],
  ['p', 'If the host makes the link permanent, the room keeps its settings and the names and points of its last 50 games for up to 6 months after the last visit; the seats and the chat are cleared once nobody has been there for 12 hours. The host can turn this off at any time.'],
  ['p', 'The room also keeps the moves of its last 10 finished games, with the players\' names, so that whoever has a seat there can watch them again, every card included. They are deleted together with the room.'],
  ['p', 'The moves of each game are also kept without a time limit, to test the game and train its bots: the board, the cards and what each seat did. That record has no names of players, chat, room code or account, and only the day of the game, so it can\'t be traced back to you.'],
  ['p', 'Your browser also keeps a few things on your device: your name, a key for each seat you hold (it lets you rejoin), the key to your player profile (below), your settings and any practice game. Practice games run entirely in your browser and are never sent to the site.'],
  ['h3', 'Signing in'],
  ['p', 'Signing in is optional. You can use Discord or Google to keep your name and get your seat back on another device. We receive your account ID with that service and your display name. We don\'t receive your email address or password, and we throw away the access token they send us. We store your account ID, which service you used, your display name, and when you joined and last visited.'],
  ['p', 'Signing in sets a cookie that keeps you signed in until 30 days after your last visit. We only store a hash of it. You can delete your account at any time from the account menu in the top corner, which removes the account and signs you out on every device.'],
  ['h3', 'Player profile and ranked games'],
  ['p', 'The first time you create or join a room, the site makes a player profile used for ratings: a random ID, the name you typed and the date it was made. Each finished ranked game is kept with the players\' names, scores and play statistics (such as trades, how long moves took and how often moves match a strong bot\'s), to work out ratings and catch cheating. The names, ratings and results of ranked players appear on the public leaderboard and profile pages.'],
  ['p', 'To spot one person playing under several profiles, the site stores a short fingerprint made from your IP address and browser type with your profile when you join a room, and with each ranked game. It is a one-way hash, so the address can\'t be read back from it. To have your profile removed, contact us (see below).'],
  ['h3', 'Network information'],
  ['p', 'Your IP address is used, in memory only, to limit how fast requests arrive, which keeps out spam and attacks. Apart from the fingerprint above, it isn\'t written down. The company that hosts this site may keep its own access logs, which usually include IP addresses.'],
  ['h3', 'Cookies'],
  ['p', 'The site only sets cookies when you sign in: the sign-in cookie above, and one that lasts ten minutes during sign-in to protect that step. There are no advertising, analytics or tracking cookies, which is why there\'s no cookie banner.'],
  ['h3', 'What we don\'t do'],
  ['p', 'There are no ads, no analytics and no tracking, and we never sell your data or share it with other companies. Fonts and images come from this site, so opening a page doesn\'t contact other companies. The only outside services are Discord and Google, and only if you choose to sign in with them. Their own privacy policies cover what they do.'],
  ['h3', 'Who can see what'],
  ['p', 'Players in your room see your name, colour, moves and chat. Whoever runs the site can read the stored rooms (chat included) and the ranked records, and uses them only to run the game and to deal with abuse or cheating.'],
  ['p', 'Chat messages are checked automatically for extremely offensive words. The worst ones, such as slurs and threats, mute the player in chat right away: for a day at first, and longer each time, up to 30 days. We keep a copy of the message, up to three chat lines before it, and the name and profile or account of the player, for up to 90 days, so whoever runs the site can review it, undo the mute or make it permanent. Players who are muted stay on a list until the mute ends. If you think a mute is a mistake, contact us. When you accept the chat rules, we note that with your account, or on your device if you play without one.'],
  ['h3', 'Your rights'],
  ['p', 'We use this data only to run the game you asked to play and to keep it safe. Depending on where you live (for example the EU, the UK or California), you have rights over your personal data, including seeing it, correcting it, deleting it and objecting to how it\'s used. Contact us and we\'ll reply within a month. Most of what we store deletes itself: rooms after a few days, and sign-in sessions after 30 days without a visit.'],
  ['h3', 'Children'],
  ['p', 'The site isn\'t aimed at children under 13, and Discord and Google only let people sign in who are old enough under their own rules. If you think a child under 13 has given us personal information, contact us and we\'ll delete it.'],
  ['h3', 'Contact'],
  ['contact', ''],
  ['h3', 'Changes'],
  ['p', 'If this page changes, the date at the top changes too.'],
];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The server fills this from its CONTACT setting (an email address or a web address).
function contactHtml() {
  const c = (document.querySelector('meta[name="tf-contact"]')?.content || '').trim();
  if (!c || c.includes('{{')) return esc(L('Whoever runs this copy of {game} hasn\u2019t added contact details yet. You can still delete your account yourself from the account menu.', { game: N('game') }));
  const ask = (html) => esc(L('Questions or requests: {what}.')).replace('{what}', () => html);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return ask(`<a href="mailto:${esc(c)}">${esc(c)}</a>`);
  if (/^https?:\/\/\S+$/i.test(c)) return ask(`<a href="${esc(c)}" rel="noopener">${esc(c)}</a>`);
  return ask(esc(c));
}

export function privacyView(go) {
  const root = document.querySelector('#home');
  root.hidden = false;
  const wrap = document.createElement('div');
  wrap.className = 'rk-wrap legal-wrap';
  const date = new Date(UPDATED).toLocaleDateString(lang() === 'en' ? 'en-GB' : lang() === 'zh' ? 'zh-Hans' : lang(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const part = ([kind, text]) => {
    if (kind === 'date') return `<p class="dim">${esc(L(text, { what: date }))}</p>`;
    if (kind === 'note') return lang() === 'en' ? '' : `<p class="dim">${esc(L(text))}</p>`;
    if (kind === 'contact') return `<p>${contactHtml()}</p>`;
    return `<${kind}>${esc(L(text, { game: N('game') }))}</${kind}>`;
  };
  wrap.innerHTML = `<div class="panel"><div class="rk-row"><button class="btn" type="button" data-back>${L('Back')}</button><h2>${L('Privacy')}</h2></div></div>
<article class="panel legal">${TEXT.map(part).join('\n')}</article>`;
  wrap.querySelector('[data-back]').addEventListener('click', () => go('/'));
  root.replaceChildren(wrap);
}
