// Client-side navigation (History API).
let routeFn = null;

export function setRouter(fn) {
  routeFn = fn;
}

export function navigate(path, { replace = false } = {}) {
  if (path === location.pathname + location.search && !replace) return;
  if (replace) history.replaceState(null, '', path);
  else history.pushState(null, '', path);
  routeFn?.();
}
