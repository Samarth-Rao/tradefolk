// Shared card art. One palette (RES_COLORS) for hand, bank, log chips and costs.
import { gicon } from './gicons.js';
import { ART, artSvg } from './artkit.js';

export const RES_COLORS = {
  wood: { bg: '#2f7d32', text: '#ffffff' },
  brick: { bg: '#d4552b', text: '#ffffff' },
  wool: { bg: '#8cc63f', text: '#ffffff' },
  grain: { bg: '#f2b51d', text: '#ffffff' },
  stone: { bg: '#a7adb3', text: '#ffffff' },
  paper: { bg: '#d8c89a', text: '#ffffff' },
  cloth: { bg: '#d9628a', text: '#ffffff' },
  coin: { bg: '#3f78c4', text: '#ffffff' },
  gold: { bg: '#e0a526', text: '#ffffff' },
  fish: { bg: '#2fa3b5', text: '#ffffff' },
  devCard: { bg: '#6b3fa0', text: '#ffffff' },
};
const FALLBACK = { bg: '#8a7a60', text: '#ffffff' };
const ICON = { wood: 'woodPile', brick: 'brickPile', wool: 'sheep', grain: 'wheat', stone: 'stonePile', paper: 'paper', cloth: 'cloth', coin: 'coins', gold: 'goldMine', goldCoin: 'goldMine', fish: 'fish', devCard: 'card', soldier: 'knight', knight: 'knight', victoryPoint: 'trophy', monopoly: 'coins', roadBuilding: 'bridge', yearOfPlenty: 'sheep', swiftJourney: 'wagon', knighthood: 'knight', swiftKnight: 'knight', capture: 'barbarian', treason: 'coins' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const resColor = t => RES_COLORS[t] || (ICON[t] ? RES_COLORS.devCard : FALLBACK);

// Full card. back: 'action' (purple) or true/'res' (dark blue with "?").
export function card(type, { w = 56, h = 80, count, back, label } = {}) {
  const r = Math.max(3, Math.round(w * 0.14)), ins = Math.max(2, Math.round(w * 0.06));
  const badge = count != null ? `<b class="rc-n" style="font-size:${Math.max(10, Math.round(w * 0.24))}px">${esc(count)}</b>` : '';
  if (back) {
    const act = back === 'action', bg = act ? RES_COLORS.devCard.bg : '#233a73';
    const face = act ? gicon('card', { size: Math.round(w * 0.55), fill: '#fff' }) : `<i class="rc-q" style="font-size:${Math.round(w * 0.6)}px">?</i>`;
    return `<span class="rc back" style="width:${w}px;height:${h}px;border-radius:${r}px;background:${bg};--ins:${ins}px">${face}${badge}</span>`;
  }
  const c = resColor(type), g = ICON[type];
  const sz = Math.round(Math.min(w * 0.66, h * 0.5));
  const icon = ART[type] ? artSvg(type, Math.round(Math.min(w * 0.86, h * 0.62)), 'style="overflow:visible"') : g ? gicon(g, { size: sz, fill: c.text }) : `<i class="rc-q" style="color:${c.text};font-size:${sz}px">${esc(String(type || '?')[0].toUpperCase())}</i>`;
  const lab = label ? `<span class="rc-l" style="color:${c.text};font-size:${Math.max(8, Math.round(w * 0.17))}px">${esc(label)}</span>` : '';
  return `<span class="rc" data-res="${esc(type)}" style="width:${w}px;height:${h}px;border-radius:${r}px;background:${c.bg};color:${c.text};--ins:${ins}px">${icon}${lab}${badge}</span>`;
}

// Small card for the bank row, log and cost chips. n undefined = no badge.
export const miniCard = (type, n, { w = 30, h = 42 } = {}) => card(type, { w, h, count: n });
