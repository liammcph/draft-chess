// User preferences (per browser).
import { store, h, modal } from './dom.js';

const DEFAULTS = {
  sound: true,
  showDots: true,
  coords: true,
  board: 'brown', // brown (lichess-like) | green (chess.com-like) | blue
  theme: 'dark', // dark | light
  autoFlipLocal: true,
  confirmResign: true,
};

export const settings = { ...DEFAULTS, ...store.get('dc.settings', {}) };
const listeners = new Set();

export function applySettings() {
  const root = document.documentElement;
  root.dataset.board = settings.board;
  root.dataset.theme = settings.theme;
}

export function setSetting(key, value) {
  settings[key] = value;
  store.set('dc.settings', settings);
  applySettings();
  for (const fn of listeners) fn(key, value);
}

export function onSettingsChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function openSettings({ onRename, currentName } = {}) {
  const toggle = (key, label) => {
    const input = h('input', { type: 'checkbox', id: 'set-' + key });
    input.checked = !!settings[key];
    input.addEventListener('change', () => setSetting(key, input.checked));
    return h('label.setting', { for: 'set-' + key }, input, h('span', label));
  };
  const select = (key, label, options) => {
    const sel = h('select', { id: 'set-' + key }, options.map(([v, l]) => h('option', { value: v }, l)));
    sel.value = settings[key];
    sel.addEventListener('change', () => setSetting(key, sel.value));
    return h('label.setting.select', { for: 'set-' + key }, h('span', label), sel);
  };
  const nameInput = h('input.text', { type: 'text', maxlength: '20', value: currentName || '', 'aria-label': 'Display name' });
  const body = h('div.settings',
    onRename ? h('div.setting.name-row', h('span', 'Display name'), nameInput,
      h('button.btn.small', { onclick: () => onRename(nameInput.value) }, 'Save')) : null,
    toggle('sound', 'Sound effects'),
    toggle('showDots', 'Show legal moves'),
    toggle('coords', 'Show board coordinates'),
    toggle('autoFlipLocal', 'Pass & play: turn the board for each player'),
    toggle('confirmResign', 'Ask before resigning'),
    select('board', 'Board colours', [['brown', 'Brown (lichess style)'], ['green', 'Green (chess.com style)'], ['blue', 'Blue']]),
    select('theme', 'Page theme', [['dark', 'Dark'], ['light', 'Light']]),
    h('p.muted.small', 'Settings are saved in this browser only.'),
  );
  modal({ title: 'Settings', body });
}
