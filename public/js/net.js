// WebSocket client: auto-reconnect with backoff, anonymous guest identity,
// and at-least-once delivery of game actions (the server de-duplicates by id).
import { store, uid } from './dom.js';

const CREDS = 'dc.guest';

export class Net {
  constructor() {
    this.ws = null;
    this.status = 'connecting'; // connecting | open | closed
    this.handlers = new Map();
    this.pending = new Map(); // actionId -> { msg, resolve, timer, sentAt }
    this.retry = 0;
    this.me = null;
    this.firstBuild = null;
    this.watching = null; // gameId to re-watch after reconnect
    this.queue = []; // non-action messages sent while offline
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  emit(type, msg) {
    for (const fn of [...(this.handlers.get(type) || [])]) {
      try { fn(msg); } catch (e) { console.error(e); }
    }
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.setStatus('connecting');
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      const creds = store.get(CREDS, null);
      const name = store.get('dc.name', null);
      ws.send(JSON.stringify({ t: 'hello', guestId: creds?.guestId, token: creds?.token, name }));
    };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this.onMessage(msg);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.setStatus('closed');
      const delay = Math.min(10_000, 500 * 2 ** this.retry) + Math.random() * 300;
      this.retry += 1;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => {};
  }

  reconnectNow() {
    if (this.status === 'open') return;
    clearTimeout(this.reconnectTimer);
    this.retry = 0;
    try { this.ws?.close(); } catch { /* ignore */ }
    this.connect();
  }

  setStatus(s) {
    this.status = s;
    this.emit('status', s);
  }

  onMessage(msg) {
    if (msg.t === 'welcome') {
      if (msg.token) store.set(CREDS, { guestId: msg.guestId, token: msg.token });
      store.set('dc.name', msg.name);
      this.me = { guestId: msg.guestId, name: msg.name };
      this.serverSkew = msg.now - Date.now();
      this.retry = 0;
      this.setStatus('open');
      if (this.firstBuild && this.firstBuild !== msg.build) this.emit('update_available', msg);
      this.firstBuild = this.firstBuild || msg.build;
      if (this.watching) this.rawSend({ t: 'watch', gameId: this.watching });
      for (const m of this.queue.splice(0)) this.rawSend(m);
      for (const p of this.pending.values()) this.rawSend(p.msg);
    } else if (msg.t === 'ack') {
      const p = this.pending.get(msg.actionId);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(msg.actionId);
        p.resolve(msg);
      }
    } else if (msg.t === 'renamed') {
      store.set('dc.name', msg.name);
      if (this.me) this.me.name = msg.name;
    }
    this.emit(msg.t, msg);
  }

  rawSend(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  /** Send now, or as soon as we are reconnected and authenticated. */
  send(msg) {
    if (this.status === 'open' && this.rawSend(msg)) return;
    this.queue.push(msg);
  }

  watch(gameId) {
    if (this.watching && this.watching !== gameId) this.send({ t: 'unwatch', gameId: this.watching });
    this.watching = gameId;
    this.send({ t: 'watch', gameId });
  }

  unwatch(gameId) {
    if (this.watching === gameId) this.watching = null;
    this.send({ t: 'unwatch', gameId });
  }

  /**
   * Send a game action. Retried with the SAME actionId after reconnects/timeouts,
   * so the server applies it at most once. Resolves with the ack.
   */
  act(gameId, seq, action) {
    const actionId = uid().slice(0, 24);
    const msg = { t: 'act', gameId, actionId, seq, action };
    return new Promise((resolve) => {
      const entry = { msg, resolve, timer: null, tries: 0 };
      const attempt = () => {
        entry.tries += 1;
        if (this.status === 'open') this.rawSend(msg);
        if (entry.tries > 6) {
          this.pending.delete(actionId);
          resolve({ ok: false, error: 'timeout', actionId });
          return;
        }
        entry.timer = setTimeout(attempt, 8000);
      };
      this.pending.set(actionId, entry);
      attempt();
    });
  }

  serverNow() {
    return Date.now() + (this.serverSkew || 0);
  }
}

export const net = new Net();
