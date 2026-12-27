// The chat rules: a card shown before someone's first message, and again whenever they open "Chat rules".
// That they accepted it is kept with their account, or on this device for guests.
import { L } from './i18n.js';
import { account, chatRulesRead } from './account.js';

const KEY = 'hx_chatok';
const seen = () => (account() ? !!account().chatOk : localStorage.getItem(KEY) === '1');

function card(first, onOk) {
  if (document.querySelector('.chat-rules')) return;
  const d = document.createElement('dialog'), p = (t) => { const x = document.createElement('p'); x.textContent = t; return x; };
  d.className = 'chat-rules panel'; d.setAttribute('aria-labelledby', 'chat-rules-h');
  const h = document.createElement('h2'); h.id = 'chat-rules-h'; h.textContent = first ? L('Before you chat') : L('Chat rules');
  const row = document.createElement('div'); row.className = 'chat-rules-row';
  const button = (label, cls, go) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.onclick = () => { d.close(); go?.(); }; row.append(b); return b; };
  if (first) button(L('Cancel'), 'btn');
  const ok = button(first ? L('I understand') : L('Close'), 'btn primary', onOk);
  d.append(h, p(L('Be kind. People of all ages play here.')), p(L('Slurs, sexual threats and telling people to hurt themselves get you muted in chat right away: for a day at first, longer each time.')),
    p(L('A moderator sees these messages and can mute you permanently.')));
  if (first) d.append(p(L('You can read this again under "Chat rules" on the main page and in the game menu.')));
  d.append(row);
  d.addEventListener('close', () => d.remove());
  document.body.append(d); d.showModal(); ok.focus();
}
export const openChatRules = () => card(false);
/** Runs send() now, or after the card is accepted the first time. Cancelling sends nothing and keeps what was typed. */
export function beforeChat(send) {
  if (seen()) return send();
  card(true, () => { if (account()) chatRulesRead(); else localStorage.setItem(KEY, '1'); send(); });
}
