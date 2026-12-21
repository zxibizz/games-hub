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
import { load, save } from './kit/store.js';
import { GAMES } from './games.js';

addIcons({ cloud: 'M19.35 10.04A7.49 7.49 0 0 0 12 4C9.11 4 6.6 5.64 5.35 8.04A5.994 5.994 0 0 0 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM10 17l-3.5-3.5 1.41-1.41L10 14.17 15.18 9l1.41 1.41z' });
initShell();

// ---------- the tiles ----------
// The game played last is the big card on top (the first of the list until one was played), the others are tiles
// under it, in the order of the list. A tap remembers the game for next time.
const LAST_KEY = 'hub.last';
const tiles = new Map();   // id → its status badge
function build() {
  const stored = load(LAST_KEY, 1, null);
  const last = GAMES.includes(stored) ? stored : null, top = last || GAMES[0];
  const pic = (id) => `<span class="pic"><img src="games/${id}.png" alt=""><span class="st"></span></span>`;
  $('hero').innerHTML = `<a class="hero" href="${top}/" data-id="${top}">${pic(top)}` +
    `<span class="txt">${last ? `<small>${esc(t('hub.continue'))}</small>` : ''}<b style="--n:${longest(t('game.' + top))}">${esc(t('game.' + top))}</b>` +
    `<span class="play">${icon('play')}${esc(t('kit.play'))}</span></span></a>`;
  const rest = GAMES.filter((id) => id !== top);
  $('games').innerHTML = rest.map((id) => `<li><a class="tile" href="${id}/" data-id="${id}">${pic(id)}` +
    `<span class="name">${esc(t('game.' + id))}</span></a></li>`).join('');
  $('allTitle').hidden = !rest.length;
  tiles.clear();
  for (const a of $('home').querySelectorAll('a[data-id]')) tiles.set(a.dataset.id, a.querySelector('.st'));
}
// the letters of the longest word (Chinese, Japanese and Korean may break anywhere)
const longest = (s) => Math.max(1, ...String(s).split(/[\s\u3000-\u9fff\uac00-\ud7af]+/).map((w) => w.length));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// `hub.here` (in the tab's own storage) says the hub is the page on the screen: a game's page that is shown by a
// history step while it is set was reached by "forward" out of the hub and steps straight back (hubnav.js in the
// games: back on a game's home screen is the hub, and nothing leads forward).
const here = (v) => { try { sessionStorage.setItem('hub.here', v); } catch { /* */ } };
// The trace of the history steps the games keep (hubnav.js) goes to the hub's server whenever the hub is shown, and
// is forgotten here: on a phone there is no other way to see why a back step went where it did.
function sendNavLog(why) {
  try {
    const raw = sessionStorage.getItem('hubnav.log');
    if (!raw || raw === '[]') return;
    sessionStorage.removeItem('hubnav.log');
    const body = JSON.stringify({ hub: VERSION, why, ua: navigator.userAgent, app: navigator.standalone === true || matchMedia('(display-mode: standalone)').matches, len: history.length, log: JSON.parse(raw) });
    fetch('api/navlog', { method: 'POST', body, keepalive: true }).catch(() => {});
  } catch { /* */ }
}
sendNavLog('load');
here('1');
$('home').addEventListener('click', (e) => {
  const a = e.target.closest('a[data-id]');
  if (!a) return;
  save(LAST_KEY, a.dataset.id); here('0');
  // Installed on an iPhone, the game takes the hub's place in the history instead of being added to it (and the hub
  // the game's, hubnav.js): the app's history stays one entry long, so the edge swipe "back" has nowhere to go —
  // in a swipe game it kept firing (the owner, 2026-11-27).
  if (navigator.standalone === true) { e.preventDefault(); location.replace(a.href); }
});
build();

// ---------- every game on the device ----------
// A game's state: 'loading' (its files are downloading), 'ready' (it plays offline), 'update' (ready, and a newer
// version waits: the game shows its own update button when opened), 'fail' (it could not be registered: offline on
// the first visit, say — the next visit tries again).
const state = new Map();
function show() {
  for (const [id, st] of tiles) {
    const waits = state.get(id) === 'update';
    st.className = waits ? 'st update' : 'st';
    st.innerHTML = waits ? icon('update') : '';
  }
  const note = $('offline');
  if (!('serviceWorker' in navigator)) { note.hidden = false; note.innerHTML = `<span>${esc(t('hub.noOffline'))}</span>`; return; }
  const ready = [...state.values()].filter((s) => s === 'ready' || s === 'update').length;
  if (state.size < GAMES.length) { note.hidden = true; return; }
  note.hidden = false;
  const text = ready === GAMES.length ? t('hub.allOffline') : [...state.values()].includes('loading') ? t('hub.loading', ready, GAMES.length) : t('hub.someOffline', ready, GAMES.length);
  note.innerHTML = `<span>${ready === GAMES.length ? icon('cloud') : ''}${esc(text)}</span>`;
}
// a game that already plays offline stays 'ready' while a new version of it downloads in the background
const stateOf = (reg) => (reg.active ? (reg.waiting ? 'update' : 'ready') : reg.installing || reg.waiting ? 'loading' : 'fail');
const followed = new WeakSet();
function follow(id, reg) {
  // A new version of a game that waits takes over here and now: in the hub no game is being played, so nothing is
  // lost, and the player need not find the update button in every game ('skip' — the word the games' workers and the
  // kit's wait for; a worker that does not know it stays waiting, as before).
  const look = () => {
    if (reg.waiting && reg.active) { try { reg.waiting.postMessage('skip'); } catch { /* */ } }
    state.set(id, stateOf(reg)); show();
  };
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
// The hub's own new version takes over by itself too (the page reloads, kit/update.js): there is nothing to lose
// on a list of games.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.ready.then((reg) => {
    const apply = () => { if (reg.waiting && reg.active && !anySheetOpen()) { try { reg.waiting.postMessage('skip'); } catch { /* */ } } };
    const watch = (w) => { if (w) w.addEventListener('statechange', apply); };
    reg.addEventListener('updatefound', () => watch(reg.installing));
    watch(reg.installing); apply();
    setInterval(apply, 5000);   // (it waited for a sheet to close)
  }).catch(() => {});
}
versionLabel($('foot'), VERSION);
document.title = t('app.name');
show();
keepGames();
// The language is one for the hub and the games inside it (`hub.lang`: the games use the hub's key when inside it),
// so it may have been changed in a game.
const langNow = () => { try { return localStorage.getItem('hub.lang'); } catch { return pinned; } };
// back from a game (the page may come from the back-forward cache): in the language picked there, look at the games
// again, and let the hub update itself
addEventListener('pageshow', (e) => {
  here('1');
  if (e.persisted) sendNavLog('back');
  if (!e.persisted) return;
  if (langNow() !== pinned) { location.reload(); return; }
  build(); show();   // the game just played moves to the top
  updateHome(); keepGames();
});
