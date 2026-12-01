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
    title ? h('div.modal-head', h('h2', title), dismissible ? h('button.icon-btn.modal-x', { 'aria-label': 'Close', onclick: close }, '×') : null) : null,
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
