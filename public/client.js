// The hub's page: a tile for every game, and every game kept on the device for playing offline.
//
// The games live on the hub's own address, each under its path (/snake/, /roll/ …; the server passes those to the
// games' own servers, server/server.js). One address means one store on the device: an installed hub on an iPhone
// can open every game in its own window, and the hub can put every game's offline cache onto the device itself. It
// registers each game's own service worker (<id>/sw.js, scope <id>/), exactly as the game does on its first visit:
// the game's worker downloads its files and from then on serves the game and its updates — the hub does not know
// what is inside a game. The hub's own worker (sw.js) keeps only the hub.
import './lang.js';   // first: it puts the words into the page
import { VERSION } from './version.js';
import { t, pinned } from './kit/i18n.js';
import { initShell } from './kit/shell.js';
import { initUpdate, home as updateHome } from './kit/update.js';
import { addIcons, icon } from './kit/icons.js';
import { $, on, langSheet, anySheetOpen, versionLabel } from './kit/ui.js';
import { GAMES } from './games.js';

addIcons({ cloud: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM10 17l-3.5-3.5 1.41-1.41L10 14.17 15.18 9l1.41 1.41z' });
initShell();

// ---------- the tiles ----------
const tiles = new Map();   // id → its status badge
const list = $('games');
for (const id of GAMES) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = `${id}/`;
  a.innerHTML = `<span class="pic"><img src="games/${id}.png" alt=""><span class="st"></span></span><span class="name"></span>`;
  a.querySelector('.name').textContent = t('game.' + id);
  li.append(a);
  list.append(li);
  tiles.set(id, a.querySelector('.st'));
}

// ---------- every game on the device ----------
// A game's state: 'loading' (its files are downloading), 'ready' (it plays offline), 'update' (ready, and a newer
// version waits: the game shows its own update button when opened), 'fail' (it could not be registered: offline on
// the first visit, say — the next visit tries again).
const state = new Map();
function show() {
  for (const [id, st] of tiles) {
    const s = state.get(id);
    st.className = 'st' + (s === 'loading' || s === 'update' ? ' ' + s : '');
    st.innerHTML = s === 'update' ? icon('update') : '';
  }
  const note = $('offline');
  if (!('serviceWorker' in navigator)) { note.hidden = false; note.textContent = t('hub.noOffline'); return; }
  const ready = [...state.values()].filter((s) => s === 'ready' || s === 'update').length;
  if (state.size < GAMES.length) { note.hidden = true; return; }
  note.hidden = false;
  if (ready === GAMES.length) note.innerHTML = icon('cloud') + `<span>${t('hub.allOffline')}</span>`;
  else if ([...state.values()].includes('loading')) note.textContent = t('hub.loading', ready, GAMES.length);
  else note.textContent = t('hub.someOffline', ready, GAMES.length);
}
// a game that already plays offline stays 'ready' while a new version of it downloads in the background
const stateOf = (reg) => (reg.active ? (reg.waiting ? 'update' : 'ready') : reg.installing || reg.waiting ? 'loading' : 'fail');
const followed = new WeakSet();
function follow(id, reg) {
  const look = () => { state.set(id, stateOf(reg)); show(); };
  if (!followed.has(reg)) {
    followed.add(reg);
    const watch = (w) => { if (w) w.addEventListener('statechange', look); };
    reg.addEventListener('updatefound', () => { watch(reg.installing); look(); });
    watch(reg.installing); watch(reg.waiting);
  }
  look();
}
async function keepGames() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') { show(); return; }
  navigator.storage?.persist?.().catch(() => {});   // ask the browser not to drop the games when space runs short
  await Promise.all(GAMES.map(async (id) => {
    const scope = new URL(`${id}/`, location.href).href;
    try {
      let reg = await navigator.serviceWorker.getRegistration(scope);
      if (reg && reg.scope === scope) reg.update().catch(() => {});   // a new version downloads now, while the hub is open
      else reg = await navigator.serviceWorker.register(`${id}/sw.js`, { scope: `${id}/` });
      follow(id, reg);
    } catch {
      state.set(id, 'fail'); show();
    }
  }));
}

// ---------- the page ----------
const langs = langSheet();
on('btnLang', () => langs.open());
initUpdate({ button: $('btnUpdate'), idle: () => !anySheetOpen() });
versionLabel($('home'), VERSION);
document.title = t('app.name');
show();
keepGames();
// The language is one for the hub and the games inside it (`hub.lang`: the games use the hub's key when inside it),
// so it may have been changed in a game.
const langNow = () => { try { return localStorage.getItem('hub.lang'); } catch { return pinned; } };
// back from a game (the page may come from the back-forward cache): in the language picked there, look at the games
// again, and let the hub update itself
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  if (langNow() !== pinned) { location.reload(); return; }
  updateHome(); keepGames();
});
