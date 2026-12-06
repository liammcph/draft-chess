// Tiny DOM helpers: h() element builder, modals, toasts, formatting.

/** h('div.card#id', { onclick, style: {...}, attr: v }, ...children) */
export function h(tag, attrs, ...children) {
  const m = /^([a-z0-9-]+)?((?:[.#][\w-]+)*)$/i.exec(tag);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1));
      else el.id = part.slice(1);
    }
  }
  if (attrs != null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Like el.append(), but skips null/false and flattens arrays (native append prints "null"). */
export function add(el, ...children) {
  append(el, children);
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function svgEl(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

// ---------------------------------------------------------------- toasts --
export function toast(text, kind = 'info', ms = 3200) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const el = h('div.toast.' + kind, { role: kind === 'error' ? 'alert' : 'status' }, text);
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => {
    el.classList.remove('in');
    setTimeout(() => el.remove(), 300);
  }, ms);
}

// ---------------------------------------------------------------- modals --
let openModals = [];
export function modal({ title, body, actions = [], dismissible = true, className = '', onClose } = {}) {
  const backdrop = h('div.modal-backdrop');
  const close = () => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    openModals = openModals.filter((m) => m !== api);
    document.removeEventListener('keydown', onKey);
    onClose?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && dismissible && openModals[openModals.length - 1] === api) close();
  };
  const box = h('div.modal' + (className ? '.' + className : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog' },
    title ? h('div.modal-head', h('h2', title), dismissible ? h('button.icon-btn.modal-x', { 'aria-label': 'Close', onclick: close }, icon('close')) : null) : null,
    h('div.modal-body', body),
    actions.length
      ? h('div.modal-actions', actions.map((a) => {
        const btn = h('button.btn' + (a.primary ? '.primary' : '') + (a.danger ? '.danger' : ''), {
          onclick: async () => {
            const keep = await a.onClick?.(btn);
            if (keep !== true) close();
          },
        }, a.label);
        return btn;
      }))
      : null,
  );
  backdrop.appendChild(box);
  if (dismissible) backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) close(); });
  document.body.appendChild(backdrop);
  document.addEventListener('keydown', onKey);
  const api = { close, el: box };
  openModals.push(api);
  setTimeout(() => (box.querySelector('.modal-actions .btn.primary') || box.querySelector('.modal-actions button') || box.querySelector('button'))?.focus(), 30);
  return api;
}

export function closeAllModals() {
  for (const m of [...openModals]) m.close();
}

export function confirmDialog(text, { ok = 'OK', cancel = 'Cancel', danger = false, title = 'Are you sure?' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    modal({
      title,
      body: h('p', text),
      actions: [
        { label: cancel, onClick: () => { done = true; resolve(false); } },
        { label: ok, primary: !danger, danger, onClick: () => { done = true; resolve(true); } },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

// -------------------------------------------------------------- formatting
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function timeAgo(date) {
  const s = Math.round((Date.now() - new Date(date).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* storage unavailable */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  },
};

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '');
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ----------------------------------------------------------------- icons --
// One stroke family (24px grid, 1.9 stroke, round joins) used across the UI.
const ICONS = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.6v.1" stroke-width="2.6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  first: '<path d="M17 6l-6 6 6 6M7 6v12"/>',
  prev: '<path d="M15 6l-6 6 6 6"/>',
  next: '<path d="M9 6l6 6-6 6"/>',
  last: '<path d="M7 6l6 6-6 6M17 6v12"/>',
  flip: '<path d="M7 20V5M3.5 8.5 7 5l3.5 3.5M17 4v15M13.5 15.5 17 19l3.5-3.5"/>',
  flag: '<path d="M5.5 21V4.5M5.5 4.5h11l-2.2 4 2.2 4h-11"/>',
  draw: '<circle cx="12" cy="12" r="9"/><path d="M8 10h8M8 14h8"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  share: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-6.5"/>',
  star: '<path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6-4.5-4.2 6.1-.8z" fill="currentColor"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3.9a7.7 7.7 0 0 0-2.6-1.5L14.1 2.5h-4.2l-.4 2.5a7.7 7.7 0 0 0-2.6 1.5l-2.3-.9-2 3.4 2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5 2 3.4 2.3-.9c.8.7 1.6 1.2 2.6 1.5l.4 2.5h4.2l.4-2.5c1-.3 1.8-.8 2.6-1.5l2.3.9 2-3.4z"/>',
  burst: '<path d="M12 2.5 13.6 8 19 5.6 16 10.4l5.5 1.6-5.5 1.7 3 4.7-5.4-2.4L12 21.5 10.4 16 5 18.4 8 13.7 2.5 12 8 10.4 5 5.6 10.4 8z" fill="currentColor" stroke="none"/>',
  disc: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  check: '<path d="M5 12.5 10 17.5 19 7"/>',
};

/** Inline SVG icon: icon('info'), icon('star', 'fx-icon'). */
export function icon(name, cls = '') {
  return svgEl(`<svg class="icon${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`);
}
