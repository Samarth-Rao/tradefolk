// Rulebook pages: base game, bigger tables, variants and timers. Expansion pages come from each
// module's info.help(ctx) (format in docs/MODULES.md, "Rulebook pages"). Every row carries the same
// picture the game draws for that thing (glyph.js).
import { N, t } from '/shared/names.js';
import { DEV_CARDS, DEV_TEXT, VARIANTS, LONGEST_ROAD_MIN, LARGEST_ARMY_MIN, HARBORMASTER_MIN, DISCARD_OVER, COSTS, PIECE_LIMITS, BIG_TABLE_VP_CUT, scaleFor } from '/shared/constants.js';
import { TIMER_PRESETS } from '/shared/timers.js';
import { MODULE_LIST } from '/shared/mods/index.js';
import { crossing, glyph, GLYPH_CSS } from './glyph.js';
import { card } from './cards.js';
import { rule } from './say.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T = (s) => esc(rule(String(s ?? '')));
const countCol = (n) => (n <= 4 ? 0 : n <= 6 ? 1 : 2);
const COUNT_HEAD = ['2-4', '5-6', '7-8'];
const BIG_NOTE = '5-6 players follow the official 5-6 player rules. 7-8 players are our own extension, grown the same way.';
/** Texts of renderPage itself, for the translations. */
export const PAGE_TEXTS = [...COUNT_HEAD.map((x) => `${x} players`), 'your table', 'Base game', 'Now', 'Draws on', BIG_NOTE];

const costCards = (cost) => `<span class="hp-cost">${Object.entries(cost || {}).flatMap(([r, k]) => Array(k).fill(r)).map((r) => card(r, { w: 18, h: 25 })).join('')}</span>`;

const tint = (x) => (x.color ? ` style="--c:${esc(x.color)}"` : '');

// One page -> HTML. See docs/MODULES.md for the fields.
export function renderPage(pg, ctx) {
  let h = '';
  if (pg.intro) h += `<p class="hp-intro">${T(pg.intro)}</p>`;
  if (pg.pic === 'crossing') h += `<div class="hp-pic">${crossing()}</div>`;
  if (pg.changes && pg.changes.length) {
    h += `<table class="hp-chg"><thead><tr><th></th><th>${T(ctx.before || 'Base game')}</th><th></th><th>${T(ctx.after || 'Now')}</th></tr></thead><tbody>` +
      pg.changes.map(([g, label, from, to]) => `<tr><td class="hp-lab">${glyph(g, 30)}<b>${T(label)}</b></td><td class="hp-from">${T(from)}</td><td class="hp-arr">\u2192</td><td class="hp-to">${T(to)}</td></tr>`).join('') + '</tbody></table>';
  }
  if (pg.columns) {
    h += '<div class="hp-cols">' + pg.columns.map((c) => `<section class="hp-col${c.rows[0]?.n ? '' : ' free'}"${tint(c)}><h4>${glyph(c.g, 26)}<span>${T(c.name)}</span></h4><p class="hp-sub">${T(c.text)}</p>` +
      c.rows.map((r) => !r.n ? `<div class="hp-lv"><div><div class="hp-nm"><b>${T(r.name)}</b><span class="hp-tag">${T(r.tag)}</span></div><p>${T(r.text)}</p></div></div>` : `<div class="hp-lv"><b class="hp-n">${r.n}</b><div><div class="hp-pay">${costCards(r.cost)}</div>` +
        `<div class="hp-dr">${T('Draws on')} <span role="img" aria-label="1-${r.draws}">${Array.from({ length: r.draws }, (_, i) => `<i>${i + 1}</i>`).join('')}</span></div>${r.name ? `<p><b>${T(r.name)}.</b> ${T(r.text)}</p>` : ''}</div></div>`).join('') + '</section>').join('') + '</div>';
  }
  if (pg.items && pg.items.length) {
    h += '<div class="hp-items">' + pg.items.map((it) => {
      const txt = [].concat(it.text || []).map((x) => `<p>${T(x)}</p>`).join('');
      const gs = [].concat(it.g || []).map((g) => glyph(g, 40)).join('');
      return `<div class="hp-it${it.color ? ' tint' : ''}"${tint(it)}><span class="hp-g">${gs}</span><div class="hp-tx"><div class="hp-nm"><b>${T(it.name)}</b>${it.tag ? `<span class="hp-tag">${T(it.tag)}</span>` : ''}${it.cost ? costCards(it.cost) : ''}</div>${txt}</div></div>`;
    }).join('') + '</div>';
  }
  if (pg.table) {
    const tb = pg.table, hi = tb.byCount ? countCol(ctx.n) : -1;
    const head = tb.byCount ? COUNT_HEAD : tb.head || [];
    h += `<table class="hp-tab"><thead><tr><th>${T(tb.title || '')}</th>${head.map((x, i) => `<th class="${i === hi ? 'hi' : ''}">${T(tb.byCount ? `${x} players` : x)}${i === hi ? `<small>${T('your table')}</small>` : ''}</th>`).join('')}</tr></thead><tbody>` +
      tb.rows.map((r) => `<tr><td class="hp-lab">${r.g ? glyph(r.g, 26) : ''}<span>${T(r.label)}</span></td>${r.v.map((x, i) => `<td class="${i === hi ? 'hi' : ''}">${T(x)}</td>`).join('')}</tr>`).join('') + '</tbody></table>';
    if (tb.byCount) h += `<p class="hp-note">${T(BIG_NOTE)}</p>`;
  }
  if (pg.note) h += `<p class="hp-note">${T(pg.note)}</p>`;
  return h;
}

// ---------------------------------------------------------------- base game
function basePages(V) {
  const m = V.config.modules, dev = V.devEnabled !== false, n = V.players.length, sc = scaleFor(n);
  const costs = V.costs || COSTS;
  const noCity = m.explorers && V.costs; // a game of Exploration; the page with all the rules has no game, and every expansion
  const pages = [];
  pages.push({ title: 'How to win', g: 'ui:crown', intro: `First to ${V.vpTarget} {vp} wins. Points only count on your own turn, so you win the moment you reach ${V.vpTarget} during it.`,
    items: [
      { g: 'piece:settlement', name: '{settlement}', tag: '1 {vp}', text: 'One point for every {settlement} you have on the board.' },
      ...(noCity ? [] : [{ g: 'piece:city', name: '{city}', tag: '2 {vp}', text: 'Two points each. {A:city} replaces one of your {settlement+s}.' }]),
      { g: 'ui:longestRoad', name: '{longestRoad}', tag: '2 {vp}', text: `Longest unbroken chain of your {road+s}, at least ${LONGEST_ROAD_MIN} long.` },
      ...(dev ? [
        { g: 'gi:swords', name: '{largestArmy}', tag: '2 {vp}', text: `Most {soldier+s} played, at least ${LARGEST_ARMY_MIN}.` },
        { g: 'card:action', name: '{victoryPoint}', tag: '1 {vp}', text: '{A:devCard}. Kept hidden; it shows when it wins you the game.' },
      ] : []),
    ] });
  pages.push({ title: 'Awards', under: true, g: 'ui:trophy', items: [
    { g: 'ui:longestRoad', name: '{longestRoad}', tag: '2 {vp}', text: [`First to an unbroken {road} chain of ${LONGEST_ROAD_MIN}${m.seafarers ? ' ({ship+s} count too)' : ''}. Someone must make a longer one to take it.`, '{A:settlement} or {city} of another player on your chain breaks it.'] },
    ...(dev ? [{ g: 'gi:swords', name: '{largestArmy}', tag: '2 {vp}', text: `First to play ${LARGEST_ARMY_MIN} {soldier+s}. Someone must play more to take it.` }] : []),
    ...(V.config.variants?.harbormaster ? [{ g: 'ui:anchor', name: VARIANTS.harbormaster.label, tag: '2 {vp}', text: `Most {harbor} points, at least ${HARBORMASTER_MIN}: 1 per {settlement} on {a:harbor}, 2 per {city}.` }] : []),
  ] });
  pages.push({ title: 'Setup', g: 'piece:settlement', items: [
    { g: ['piece:settlement', 'road'], name: 'Round 1', text: 'In seat order, each player places {a:settlement} and {a:road} touching it.' },
    { g: ['piece:settlement', 'road'], name: 'Round 2', text: 'In reverse order, each player places a second {settlement} and {road}. The last to place starts the game.' },
    { g: 'res:wood', name: 'Starting cards', text: 'Your second {settlement} gives you 1 card for each land tile it touches.' },
    { g: 'piece:settlement', name: 'Spacing rule', text: '{A:settlement} can never be on a corner right next to another {settlement} or {city}, at setup or later.' },
  ] });
  pages.push({ title: 'Your turn', g: 'die:red:5', items: [
    { g: ['die:red:3', 'die:yel:4'], name: '1. Roll', text: 'Roll both dice. Everyone collects from tiles with that number.' },
    { g: 'ui:trade', name: '2. Trade', text: 'Trade with players or the {bank}.' },
    { g: ['road', 'piece:city'], name: '3. Build', text: 'Build as much as you can pay for, in any order. Trading and building can be mixed.' },
    ...(dev ? [{ g: 'card:action', name: 'Action cards', text: 'Play one {devCard} per turn, before or after you roll. A card bought this turn can only be played next turn.' }] : []),
  ] });
  const TERR = [['forest', 'wood'], ['hills', 'brick'], ['pasture', 'wool'], ['fields', 'grain'], ['mountains', 'stone']];
  pages.push({ title: 'Tiles & harvest', g: 'tile:fields', items: [
    ...TERR.map(([tr, r]) => ({ g: [`tile:${tr}`, `res:${r}`], name: `{${tr}}`, text: `Gives {${r}}.` })),
    { g: 'tile:desert', name: '{desert}', text: 'Gives nothing. The {robber} starts here.' },
    { g: ['token:6', 'token:2'], name: 'Number tokens', text: 'The dots show how often a number rolls: 5 dots (6 and 8, in red) roll most, 1 dot (2 and 12) least.' },
    { g: ['piece:settlement', 'piece:city'], name: 'Collecting', text: 'Each {settlement} next to a rolled tile takes 1 card; each {city} takes 2.' },
    { g: 'ui:bank', name: 'Short {bank}', text: 'If the {bank} cannot pay everyone owed a resource, nobody gets that resource. If only one player is owed it, they take what is left.' },
  ] });
  pages.push({ title: 'Rolling a 7', under: true, g: 'piece:robber', items: [
    { g: 'card:back', name: 'Discard', text: `Everyone holding more than ${DISCARD_OVER} cards discards half, rounded down.` },
    { g: 'piece:robber', name: 'Move the {robber}', text: 'The roller moves the {robber} to a different land tile. That tile pays nothing while the {robber} sits on it.' },
    { g: 'card:back', name: 'Steal', text: 'Take 1 random card from a player with {a:settlement} or {city} on that tile.' },
    ...(m.seafarers ? [{ g: 'piece:pirate', name: '{pirate}', text: 'Instead of the {robber} you may move the {pirate} to {a:sea} tile and steal from a player with {a:ship} next to it.' }] : []),
  ] });
  pages.push({ title: 'Building', g: 'piece:city', items: [
    { g: 'road', name: '{road}', cost: costs.road, tag: `${PIECE_LIMITS.road} per player`, text: 'On an edge joined to your {road}, {settlement} or {city}.' },
    ...(m.seafarers ? [{ g: 'piece:ship', name: '{ship}', cost: costs.ship, tag: `${PIECE_LIMITS.ship} per player`, text: 'On {a:sea} edge joined to your {ship}, {settlement} or {city}.' }] : []),
    { g: 'piece:settlement', name: '{settlement}', cost: costs.settlement, tag: `${PIECE_LIMITS.settlement} per player`, text: 'On a corner your {road} reaches, with no building on any next corner.' },
    ...(noCity ? [] : [{ g: 'piece:city', name: '{city}', cost: costs.city, tag: `${PIECE_LIMITS.city} per player`, text: 'Replaces one of your {settlement+s}. The {settlement} goes back to your supply.' }]),
    ...(dev ? [{ g: 'card:action', name: '{devCard}', cost: costs.devCard, text: 'Draw the top card of the deck.' }] : []),
  ] });
  if (dev) pages.push({ title: '{devCard+s}', g: 'card:action', intro: 'One per turn, never on the turn you bought it.',
    items: DEV_CARDS.map((k) => ({ g: 'card:action', name: `{${k}}`, tag: `${sc.deck[k]} in deck`, text: DEV_TEXT[k] })) });
  pages.push({ title: 'Trading', g: 'ui:trade', items: [
    { g: 'ui:trade', name: 'Players', text: 'On your turn, offer any swap of cards. Others accept or decline; you pick who to trade with. Players cannot trade with each other off your turn.' },
    { g: 'ui:bank', name: '{bank}', text: '4 of one resource for 1 of any other.' },
    { g: 'harbor:any:3', name: '3:1 {harbor}', text: 'With {a:settlement} or {city} on one of its two corners: 3 of one resource for 1 of any other.' },
    { g: 'harbor:wool:2', name: '2:1 {harbor}', text: 'Same, but 2 of the resource shown for 1 of any other.' },
  ] });
  return pages;
}

// ---------------------------------------------------------------- 5-8 players
function bigPages(V) {
  const S = [scaleFor(4), scaleFor(6), scaleFor(8)], n = V.players.length;
  const dev = V.devEnabled !== false, seas = V.config.modules.seafarers;
  const pages = [];
  const terr = { forest: [4, 6, 7], pasture: [4, 6, 7], fields: [4, 6, 7], hills: [3, 5, 7], mountains: [3, 5, 7], desert: [1, 2, 2] };
  const changes = [
    ['tile:forest', 'Land tiles', '19', n <= 4 ? '19' : n <= 6 ? '30' : '37'],
    ['ui:bank', 'Each resource in the {bank}', '19', String(scaleFor(n).bank)],
    ...(dev ? [['card:action', '{devCard+s}', '25', String(Object.values(scaleFor(n).deck).reduce((a, b) => a + b, 0))]] : []),
    ['harbor:any:3', '{harbor+s}', '9', String(scaleFor(n).harbors)],
    ['ui:robot', 'After each turn', 'Next player rolls', V.config.variants?.specialBuild ? '{specialBuild} phase (variant)' : 'Paired turn for the player 3 seats to the left'],
  ];
  const cut = V.config.modules.explorers ? 0 : BIG_TABLE_VP_CUT[n] || 0;
  if (cut && !V.config.vpTarget) changes.push(['ui:trophy', 'Points to win', String(V.vpTarget + cut), String(V.vpTarget)]);
  pages.push({ title: 'What changes', g: 'ui:robot', intro: n >= 5 ? `Your table has ${n} players. The rules are the same as the base game except:` : `Your table has ${n} players, so nothing changes. With 5 or more:`,
    changes, note: `Costs, the discard limit and the awards stay the same at every size. Points to win drop by 1 at 7 players and 2 at 8, our own rule so a big table still finishes in about the time of a 6-player game${V.config.modules.explorers ? ` (not with {explorers}, which is already short)` : ''}. The host can set any target in the lobby.` });
  if (!seas) pages.push({ title: 'Board', g: 'tile:fields', table: { byCount: true, title: 'Tile', rows: [
    ...Object.entries(terr).map(([k, v]) => ({ g: `tile:${k}`, label: `{${k}}`, v: v.map(String) })),
    { g: 'token:8', label: 'Number tokens', v: ['18', '28', '35'] },
    { g: 'token:2', label: '2s and 12s', v: ['1 each', '2 each', '2 each'] },
  ] } });
  else pages.push({ title: 'Board', g: 'tile:fields', intro: '{seafarers} uses its own island maps, which grow with the table. See the {seafarers} tab.' });
  pages.push({ title: '{bank} & decks', g: 'ui:bank', table: { byCount: true, title: 'Supply', rows: [
    ...['wood', 'brick', 'wool', 'grain', 'stone'].map((r) => ({ g: `res:${r}`, label: `{${r}}`, v: S.map((s) => String(s.bank)) })),
    ...(dev ? [
      { g: 'card:action', label: '{devCard+s} total', v: S.map((s) => String(Object.values(s.deck).reduce((a, b) => a + b, 0))) },
      ...DEV_CARDS.map((k) => ({ g: 'card:action', label: `{${k}}`, v: S.map((s) => String(s.deck[k])) })),
    ] : []),
  ] } });
  if (!seas) pages.push({ title: '{harbor+s}', g: 'harbor:any:3', table: { byCount: true, title: '{harbor}', rows: [
    { g: 'harbor:any:3', label: '3:1', v: ['4', '5', '6'] },
    { g: 'harbor:wool:2', label: '2:1, one per resource', v: ['5', '5', '5'] },
    { g: 'harbor:wool:2', label: 'Extra 2:1', v: ['none', '{wool}', '{wool}, {grain}'] },
  ] } });
  pages.push({ title: 'Paired turns', g: 'ui:robot', intro: 'The official 5-6 rules (2025) use paired turns: two players act on every turn, so a big table waits less.',
    items: [
      { g: ['die:red:3', 'die:yel:4'], name: 'Player 1', text: 'The player whose turn it is plays a normal turn: roll, collect, trade, build. Reaching the winning score ends the game at once.' },
      { g: 'ui:robot', name: 'Player 2', text: 'Then the player 3 seats to the left takes an Action phase: build, buy and play cards, and trade with the {bank} or {a:harbor}. No dice.' },
      { g: 'ui:trade', name: 'The one limit', text: 'Player 2 cannot trade with other players.' },
      { g: 'ui:crown', name: 'Winning', text: 'Player 2 also wins at once on reaching the winning score during the Action phase.' },
      { g: 'ui:hourglass', name: 'Time', text: 'Player 2 gets the normal turn timer.' },
      { g: 'ui:robot', name: 'Then', text: 'The turn passes to the left of player 1 as usual.' },
    ], note: '7-8 players use the same pairing (3 seats to the left). Turning on the {specialBuild} variant in the lobby uses the older rule instead: after each turn, every other player may build in seat order.' });
  if (V.config.variants?.specialBuild) pages.push({ title: '{specialBuild} phase', g: 'gi:tools', intro: 'This game uses the {specialBuild} variant.',
    items: [
      { g: 'gi:tools', name: 'When', text: 'Right after each turn ends, before the next player rolls.' },
      { g: ['road', 'piece:settlement', 'piece:city'], name: 'Who', text: 'Every other player, one at a time in seat order, may build or buy {a:devCard}. Players who cannot afford anything are skipped.' },
      { g: 'ui:trade', name: 'Not allowed', text: 'No trading with players or the {bank}, and no playing cards.' },
      { g: 'ui:hourglass', name: 'Time', text: 'Each player gets a short timer (20 s at normal speed), then the turn passes on.' },
    ] });
  return pages;
}

// ---------------------------------------------------------------- variants & timers
function varPages(V) {
  const on = V.config.variants || {};
  const G = { friendlyRobber: 'piece:robber', harbormaster: 'ui:anchor', specialBuild: 'gi:tools' };
  return [{ title: 'Variants', g: 'ui:gear', intro: 'Optional rules the host can turn on in the lobby.',
    items: Object.entries(VARIANTS).map(([k, x]) => ({ g: G[k] || 'ui:gear', name: x.label, tag: on[k] ? 'on' : 'off', text: x.text })) }];
}
function timerPages(V) {
  const preset = V.config.timer || 'normal', k = TIMER_PRESETS[preset];
  const s = (sec) => (k ? `${Math.round(sec * k)} s` : 'no limit');
  return [{ title: 'Timers', g: 'ui:hourglass', intro: k ? `This game uses the ${preset} timer. When time runs out the game acts for you, as listed.` : 'Timers are off in this game.',
    items: [
      { g: ['die:red:6', 'die:yel:1'], name: 'Roll', tag: s(10), text: 'The dice roll by themselves.' },
      { g: 'ui:hourglass', name: 'Turn', tag: s(120), text: 'Your turn ends. An open trade offer is withdrawn first.' },
      { g: 'piece:settlement', name: 'Setup placement', tag: s(60), text: 'A random legal spot is picked.' },
      { g: 'card:back', name: 'Discard', tag: s(45), text: 'Random cards are discarded for you.' },
      { g: 'piece:robber', name: 'Move the {robber}', tag: s(30), text: 'A random legal tile is picked.' },
      { g: 'card:back', name: 'Pick who to steal from', tag: s(20), text: 'The first player in the list is picked.' },
      { g: 'res:gold', name: 'Choose free resources', tag: s(30), text: 'Random resources are picked.' },
      { g: 'gi:tools', name: '{specialBuild} phase', tag: s(20), text: 'You pass.' },
    ] }];
}

// Tabs for the book: [id, label, pages, ctx]
export function rulebookTabs(V) {
  const m = V.config.modules, n = V.players.length;
  const ctx = { n, cfg: V.config, N, t, vpTarget: V.vpTarget, costs: V.costs || COSTS };
  const tabs = [['base', 'Base game', basePages(V), { n }], ['big', '5-8 players', bigPages(V), { n, before: '4 players', after: `${Math.max(n, 5)} players` }]];
  for (const i of MODULE_LIST.filter((x) => m[x.id])) {
    let pages = [];
    try { pages = typeof i.help === 'function' ? i.help(ctx) || [] : []; } catch (e) { console.warn('help failed for', i.id, e); }
    if (!pages.length) pages = [{ title: `{${i.id}}`, g: 'ui:info', intro: i.text || '' }];
    tabs.push([i.id, `{${i.id}}`, pages, { n, before: 'Base game', after: `With {${i.id}}` }]);
  }
  tabs.push(['vars', 'Variants', varPages(V), { n }], ['timers', 'Timers', timerPages(V), { n }]);
  return tabs;
}

/** The pages of a tab as entries of its list: a page marked `under` belongs to the entry before it. */
export const entries = (pages) => pages.reduce((out, p) => { if (p.under && out.length) out.at(-1).push(p); else out.push([p]); return out; }, []);

/** The pages shown before a game with expansions, grouped into slides: short pages that follow each other share one. Card lists and supply tables stay in the book. */
export function introSlides(V, known = []) {
  const size = (p) => (p.items?.length || 0) + (p.changes?.length || 0) + (p.columns ? 8 : 0), out = [];
  for (const [id, label, pages, ctx] of rulebookTabs(V)) {
    if (!V.config.modules[id] || known.includes(id)) continue;
    let last = null;
    for (const p of pages) {
      if (p.brief === false || p.table) continue;
      if (last && last.size + size(p) <= 10) { last.pages.push(p); last.size += size(p); } else out.push(last = { id, label, ctx, pages: [p], size: size(p) });
    }
  }
  return out;
}

// Points popover rows from modules: [{ g, label, vp }]
export function modulePoints(V) {
  const ctx = { n: V.players.length, cfg: V.config, N, t, vpTarget: V.vpTarget };
  return MODULE_LIST.filter((i) => V.config.modules[i.id] && typeof i.points === 'function').flatMap((i) => { try { return i.points(ctx) || []; } catch { return []; } });
}

export const RULEBOOK_CSS = GLYPH_CSS + `
.hp-intro{font-size:1rem;margin:0 0 10px!important}
.hp-pic{margin:0 0 10px;text-align:center}.hp-pic svg{width:100%;max-width:520px;height:auto;border-radius:10px;border:2px solid #2b2b2b;background:#2f7fc0}
.hp-items{display:flex;flex-direction:column;gap:8px}
.hp-it{display:flex;gap:12px;align-items:flex-start;padding:8px 10px;background:#f6ecd4;border:1px solid #cdb98e;border-radius:8px}
.hp-it.tint{border-left:6px solid var(--c)}
.hp-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(7,auto);gap:0 10px;margin:4px 0 12px}
.hp-col{display:grid;grid-row:span 7;grid-template-rows:subgrid;background:#f6ecd4;border:2px solid var(--c);border-radius:8px;overflow:hidden}
.hp-col h4{display:flex;align-items:center;gap:8px;margin:0;padding:6px 10px;font-size:1.05rem;background:color-mix(in srgb,var(--c) 45%,#f6ecd4)}
.hp-col .hp-sub{margin:0!important;padding:5px 10px;font-size:.85rem}
.hp-lv{display:flex;gap:8px;padding:7px 8px;border-top:1px solid #dccaa0}.hp-lv>div{flex:1;min-width:0}.hp-lv p{margin:4px 0 0!important;font-size:.85rem;line-height:1.3}
.hp-n{flex:none;width:24px;height:24px;display:grid;place-items:center;border-radius:5px;background:color-mix(in srgb,var(--c) 45%,#f6ecd4)}
.hp-dr{display:flex;flex-wrap:wrap;align-items:center;gap:2px 5px;margin-top:3px;font-size:.8rem}.hp-dr span{display:inline-flex;gap:2px}
.hp-dr i{display:grid;place-items:center;width:15px;height:15px;border-radius:3px;background:#b3261e;color:#fff;font:700 11px/1 var(--font-button)}
.hp-g{display:flex;gap:4px;flex:none;min-width:44px;justify-content:center;padding-top:2px}
.hp-tx{flex:1;min-width:0}.hp-tx p{margin:.15em 0!important}
.hp-nm{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.hp-tag{font-size:.8rem;background:#2e2820;color:#f6f1e2;border-radius:9px;padding:1px 8px}
.hp-cost{display:inline-flex;gap:2px}
.hp-chg,.hp-tab{border-collapse:collapse;width:100%;margin:4px 0 10px;background:#f6ecd4;border:1px solid #cdb98e;border-radius:8px;overflow:hidden}
.hp-chg th,.hp-tab th{font-size:.8rem;text-align:left;padding:6px 8px;background:#e8dfc4;font-weight:bold}
.hp-chg td,.hp-tab td{padding:5px 8px;border-top:1px solid #dccaa0;vertical-align:middle}
.hp-lab{display:flex;align-items:center;gap:8px}
.hp-from{color:#7a6a55;text-decoration:line-through;text-decoration-color:#8f4e0e88}
.hp-arr{color:#8f4e0e;font-weight:bold;width:18px}
.hp-to{font-weight:bold}
.hp-tab th.hi,.hp-tab td.hi{background:#fff3cf;font-weight:bold}
.hp-tab th small{display:block;font-weight:normal;color:#8f4e0e}
.hp-tx{min-width:0;overflow-wrap:break-word;hyphens:auto}
.hp-cols:has(.free){grid-template-rows:none}.hp-col.free{grid-row:auto;display:block}.free .hp-nm{justify-content:space-between;gap:2px 6px}.free .hp-tag{font-size:.7rem}
@media(max-width:760px){.hp-cols{grid-template-columns:1fr;grid-template-rows:none;gap:10px}.hp-col{grid-row:auto;grid-template-rows:none}}
@media(max-width:640px){.hp-chg tr,.hp-tab tr{display:flex;flex-wrap:wrap;border-top:1px solid #dccaa0}.hp-chg thead tr,.hp-tab thead tr{border-top:0;background:#e8dfc4}
.hp-chg td,.hp-tab td,.hp-chg th,.hp-tab th{flex:1 1 0;min-width:0;border-top:0;overflow-wrap:break-word;hyphens:auto}
.hp-chg tr>:first-child,.hp-tab tr>:first-child{flex:0 0 100%;box-sizing:border-box}.hp-chg td.hp-lab,.hp-tab td.hp-lab{padding-bottom:0}.hp-chg th:empty:first-child,.hp-tab th:empty:first-child{display:none}
.hp-chg td.hp-arr,.hp-chg th:nth-child(3){flex:0 0 18px;padding-left:0;padding-right:0}}
.hp-note{font-size:.8rem;opacity:.75;margin-top:8px!important}
`;
