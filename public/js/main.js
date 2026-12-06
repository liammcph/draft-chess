// App entry: routing, connection status, settings, global keyboard handling.
import { h, clear, toast, closeAllModals, add } from './dom.js';
import { net } from './net.js';
import { applySettings, openSettings, onSettingsChange } from './settings.js';
import { setRouter, navigate } from './nav.js';
import { GAME_TITLE } from '/shared/config.js';
import * as home from './screens/home.js';
import * as game from './screens/game.js';
import * as tutorial from './screens/tutorial.js';
import * as pieces from './screens/pieces.js';
import * as army from './screens/army.js';
import * as local from './screens/local.js';
import * as admin from './screens/admin.js';

applySettings();

const routes = [
  [/^\/$/, home, 'play'],
  [/^\/(history|learn)$/, home, 'play'], // old links: the tutorials now live on the home page
  [/^\/g\/([a-z0-9]{6,20})$/, game, 'play'],
  [/^\/learn\/(chess|beginner)$/, tutorial, null],
  [/^\/pieces$/, pieces, 'pieces'],
  [/^\/army$/, army, 'play'],
  [/^\/local$/, local, 'play'],
  [/^\/admin$/, admin, null],
];

let cleanup = null;
function route() {
  closeAllModals();
  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  const main = document.getElementById('app');
  clear(main);
  main.className = '';
  document.body.classList.remove('fit');
  document.title = GAME_TITLE;
  const path = location.pathname;
  for (const [re, mod, nav] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    for (const a of document.querySelectorAll('.topnav a')) a.classList.toggle('active', a.dataset.nav === nav);
    // Screen-high layout (board + dock) for game-like screens; on phones the site header hides.
    const fit = (typeof mod.layout === 'function' ? mod.layout(m.slice(1)) : mod.layout) === 'fit';
    main.classList.toggle('screen-fit', fit);
    document.body.classList.toggle('fit', fit);
    cleanup = mod.mount(main, m.slice(1)) || null;
    window.scrollTo(0, 0);
    return;
  }
  add(main, h('div.panel.narrow', h('h2', 'Page not found'), h('p.muted', 'There’s nothing at this address.'), h('a.btn.primary', { href: '/', 'data-link': '' }, 'Go to the home page')));
}
setRouter(route);

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

// ---------------------------------------------------------- top bar UI ---
const conn = document.getElementById('conn');
const banner = document.getElementById('banner');
let offlineTimer = null;
net.on('status', (s) => {
  conn.dataset.state = s;
  conn.title = s === 'open' ? 'Connected' : s === 'connecting' ? 'Connecting…' : 'Offline, reconnecting…';
  clearTimeout(offlineTimer);
  if (s === 'open') {
    if (banner.dataset.kind === 'offline') banner.hidden = true;
  } else {
    offlineTimer = setTimeout(() => {
      if (net.status === 'open') return;
      banner.dataset.kind = 'offline';
      add(clear(banner), 
        h('span', 'Connection lost. Reconnecting… Your game is safe and will resume where you left off.'),
        h('button.btn.small', { onclick: () => net.reconnectNow() }, 'Retry now'),
      );
      banner.hidden = false;
    }, 2500);
  }
});
net.on('update_available', () => {
  banner.dataset.kind = 'update';
  add(clear(banner), h('span', 'A new version of the game is available.'), h('button.btn.small.primary', { onclick: () => location.reload() }, 'Reload'));
  banner.hidden = false;
});
net.on('error', (m) => {
  if (m.code === 'not_authenticated') return;
  toast(m.message || m.code.replace(/_/g, ' '), 'error');
});
net.on('welcome', (m) => {
  const nameEl = document.getElementById('me-name');
  if (nameEl) nameEl.textContent = m.name;
});
net.on('renamed', (m) => {
  const nameEl = document.getElementById('me-name');
  if (nameEl) nameEl.textContent = m.name;
  toast(`You are now “${m.name}”`, 'ok');
});

const showSettings = () => openSettings({
  currentName: net.me?.name,
  onRename: (name) => net.send({ t: 'rename', name }),
});
document.getElementById('settings-btn').addEventListener('click', showSettings);
document.getElementById('me-name').addEventListener('click', showSettings);
onSettingsChange((key) => {
  if (key === 'coords' || key === 'showDots') route();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && net.status !== 'open') net.reconnectNow();
});

net.connect();
route();
