// The map generator on its own (/map-generator): opened from a search or a link, only this loads, not the game.
// Every button that leads to the rest of the site opens it as a normal page.
import { N, SITE } from '/shared/names.js';
import { L, lang, langMenu, langReady } from './i18n.js';
import { resourceIcon } from './art.js';
import { mapsView } from './maps.js';

const $ = (s) => document.querySelector(s);
function draw() {
  document.title = (lang() === 'en' ? SITE.pages['map-generator'][0] : L('Map generator')) + ' | ' + N('game');
  $('#home').hidden = false;
  mapsView({ go: (path) => location.assign(path) });
}
await langReady; // before anything is drawn
langMenu($('#lang'), draw, () => { const x = $('#toast'); x.textContent = 'Network error. Check your connection.'; x.classList.add('show'); setTimeout(() => x.classList.remove('show'), 2200); });
$('.brand').lastChild.textContent = N('game');
$('#hdr-vp').innerHTML = resourceIcon('vp', 30);
draw();
