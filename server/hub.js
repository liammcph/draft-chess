// Realtime hub: WebSocket connections, anonymous guest identities, matchmaking,
// invites, presence, idempotent game actions, rematches and inactivity sweeps.
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';
import * as E from '../shared/engine.js';
import { RULES_VERSION, RULES_HASH, TIMERS } from '../shared/config.js';
import { Room, newId, pickFirstDrafter } from './room.js';

const OPEN = 1;
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const safeEq = (a, b) => {
  const A = Buffer.from(String(a));
  const B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
};
const validGameId = (id) => typeof id === 'string' && /^[a-z0-9]{6,20}$/.test(id);
const validActionId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id);

const BAD_CP = (cp) => cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x200b && cp <= 0x200f)
  || (cp >= 0x2028 && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x206f) || cp === 0xfeff;

export function sanitizeName(name) {
  if (typeof name !== 'string') return null;
  const n = [...name.normalize('NFKC')]
    .filter((ch) => !BAD_CP(ch.codePointAt(0)) && ch !== '<' && ch !== '>')
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return n.length ? n : null;
}

export class Hub {
  constructor({ store, buildId, logger = console }) {
    this.store = store;
    this.buildId = buildId;
    this.log = logger;
    this.clients = new Set();
    this.rooms = new Map();
    this.loading = new Map();
    this.queues = { draft: [], preset: [] };
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 64 * 1024,
      // Full game snapshots are repetitive JSON: compress them (no shared context keeps memory flat).
      perMessageDeflate: { threshold: 1024, serverNoContextTakeover: true, clientNoContextTakeover: true },
    });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
    this.heartbeat = setInterval(() => this.pingAll(), 25_000);
    this.sweeper = setInterval(() => this.sweep().catch((e) => this.log.error('[sweep]', e)), 10 * 60_000);
    this.heartbeat.unref?.();
    this.sweeper.unref?.();
  }

  handleUpgrade(req, socket, head) {
    this.wss.handleUpgrade(req, socket, head, (ws) => this.wss.emit('connection', ws, req));
  }

  async close() {
    clearInterval(this.heartbeat);
    clearInterval(this.sweeper);
    for (const c of this.clients) c.ws.terminate();
    await Promise.all([...this.rooms.values()].map((r) => r.chain));
    await new Promise((r) => this.wss.close(r));
  }

  // ------------------------------------------------------- connections ---
  onConnection(ws, req) {
    const client = {
      ws, guest: null, subs: new Map(), queued: null, alive: true,
      rate: { n: 0, t: Date.now() }, ua: String(req.headers['user-agent'] || '').slice(0, 200),
    };
    this.clients.add(client);
    ws.on('pong', () => { client.alive = true; });
    ws.on('message', (buf, isBinary) => {
      if (isBinary) return;
      this.onMessage(client, buf.toString()).catch((e) => {
        this.log.error('[ws] handler error', e);
        this.send(client, { t: 'error', code: 'server_error', message: 'Something went wrong on the server.' });
      });
    });
    ws.on('close', () => this.onClose(client).catch((e) => this.log.error('[ws] close', e)));
    ws.on('error', () => {});
  }

  pingAll() {
    for (const c of this.clients) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try { c.ws.ping(); } catch { /* ignore */ }
    }
  }

  send(client, msg) {
    if (client.ws.readyState === OPEN) client.ws.send(JSON.stringify(msg));
  }

  rateOk(client) {
    const t = Date.now();
    if (t - client.rate.t > 5000) client.rate = { n: 0, t };
    client.rate.n += 1;
    if (client.rate.n > 120) {
      client.ws.close(1008, 'rate limit');
      return false;
    }
    if (client.rate.n > 60) {
      this.send(client, { t: 'error', code: 'rate_limited', message: 'Slow down a little.' });
      return false;
    }
    return true;
  }

  async onClose(client) {
    this.clients.delete(client);
    this.queueLeave(client, false);
    for (const gameId of [...client.subs.keys()]) await this.unwatch(client, gameId);
  }

  async onMessage(client, raw) {
    if (!this.rateOk(client)) return;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
    if (msg.t === 'ping') return this.send(client, { t: 'pong', now: Date.now() });
    if (msg.t === 'hello') return this.hello(client, msg);
    if (!client.guest) return this.send(client, { t: 'error', code: 'not_authenticated' });
    switch (msg.t) {
      case 'rename': return this.rename(client, msg);
      case 'lobby': return this.send(client, { t: 'lobby', ...this.lobbyStats() });
      case 'my_games': return this.myGames(client);
      case 'queue': return this.queueJoin(client, msg);
      case 'unqueue': return this.queueLeave(client, true);
      case 'invite': return this.createInvite(client, msg);
      case 'watch': return this.watch(client, msg.gameId);
      case 'unwatch': return this.unwatch(client, msg.gameId);
      case 'sit': return this.sit(client, msg.gameId);
      case 'act': return this.act(client, msg);
      case 'rematch': return this.rematch(client, msg);
      case 'cancel': return this.cancelInvite(client, msg.gameId);
      case 'feedback': return this.feedback(client, msg);
      default: return undefined;
    }
  }

  // ---------------------------------------------------------- identity ---
  async hello(client, msg) {
    let guest = null;
    let token = null;
    if (typeof msg.guestId === 'string' && typeof msg.token === 'string' && msg.guestId.length < 40 && msg.token.length < 100) {
      const row = await this.store.getGuest(msg.guestId);
      if (row && safeEq(row.token_hash, sha256(msg.token))) guest = { id: row.id, name: row.name };
    }
    const wanted = sanitizeName(msg.name);
    if (!guest) {
      token = crypto.randomBytes(24).toString('base64url');
      guest = { id: 'g_' + newId(12), name: wanted || `Guest${crypto.randomInt(1000, 10000)}` };
      await this.store.createGuest({ id: guest.id, tokenHash: sha256(token), name: guest.name, userAgent: client.ua });
    } else {
      if (wanted) guest.name = wanted;
      await this.store.touchGuest(guest.id, guest.name);
    }
    client.guest = guest;
    this.send(client, {
      t: 'welcome', guestId: guest.id, name: guest.name, token, build: this.buildId,
      rulesVersion: RULES_VERSION, rulesHash: RULES_HASH, timers: TIMERS, now: Date.now(),
      lobby: this.lobbyStats(),
    });
  }

  async rename(client, msg) {
    const name = sanitizeName(msg.name);
    if (!name) return this.send(client, { t: 'error', code: 'bad_name', message: 'Pick a name between 1 and 20 characters.' });
    client.guest.name = name;
    for (const c of this.clients) if (c.guest?.id === client.guest.id) c.guest.name = name;
    await this.store.touchGuest(client.guest.id, name);
    this.send(client, { t: 'renamed', name });
  }

  lobbyStats() {
    const guests = new Set();
    for (const c of this.clients) if (c.guest) guests.add(c.guest.id);
    let active = 0;
    for (const r of this.rooms.values()) if (r.status === 'active') active++;
    return {
      online: guests.size,
      searching: { draft: this.queues.draft.length, preset: this.queues.preset.length },
      activeGames: active,
    };
  }

  async myGames(client) {
    const rows = await this.store.gamesForGuest(client.guest.id);
    const games = rows.map((g) => {
      const you = g.white_guest_id === client.guest.id ? 'w' : 'b';
      const live = this.rooms.get(g.id);
      return {
        id: g.id, mode: g.mode, status: live?.status ?? g.status, phase: live?.state.phase ?? g.phase,
        result: g.result, reason: g.result_reason, you,
        opponent: you === 'w' ? g.black_name : g.white_name, ply: g.ply, updatedAt: g.updated_at,
      };
    });
    this.send(client, { t: 'my_games', games });
  }

  // ------------------------------------------------------------ rooms ---
  async getRoom(id) {
    if (!validGameId(id)) return null;
    const r = this.rooms.get(id);
    if (r) {
      r.touchedAt = Date.now();
      return r;
    }
    if (this.loading.has(id)) return this.loading.get(id);
    const p = (async () => {
      const data = await this.store.loadGame(id);
      if (!data) return null;
      const room = Room.fromRow(data.game, data.actions);
      this.rooms.set(id, room);
      return room;
    })();
    this.loading.set(id, p);
    try {
      return await p;
    } finally {
      this.loading.delete(id);
    }
  }

  newRoom({ mode, source, seats, creatorId = null, rematchOf = null, status }) {
    const firstDrafter = mode === 'draft' ? pickFirstDrafter() : 'w';
    const state = E.newGameState(mode, firstDrafter);
    const room = new Room({
      id: newId(10), mode, source, status, seats, creatorId, rematchOf, state,
      initialLayout: E.layoutOf(state),
    });
    if (status === 'active') room.seatedAt = Date.now();
    return room;
  }

  broadcast(room) {
    const t = Date.now();
    for (const sub of room.subs) this.send(sub, { t: 'state', game: room.viewFor(sub.guest.id, t) });
  }

  sendState(room, client) {
    this.send(client, { t: 'state', game: room.viewFor(client.guest.id) });
  }

  presenceUp(room, color, guestId) {
    const p = room.presence[color];
    p.conns += 1;
    if (p.conns === 1) this.store.insertPresence(room.id, guestId, color, 'connect').catch(() => {});
  }

  presenceDown(room, color, guestId) {
    const p = room.presence[color];
    p.conns = Math.max(0, p.conns - 1);
    if (p.conns === 0) {
      p.awaySince = Date.now();
      this.store.insertPresence(room.id, guestId, color, 'disconnect').catch(() => {});
    }
  }

  /** Re-derive which seat (if any) a subscribed connection represents; keeps presence counts right. */
  syncSub(room, c) {
    if (!c.subs.has(room.id)) return;
    const prev = c.subs.get(room.id);
    const now = room.colorOf(c.guest.id);
    if (prev === now) return;
    if (prev) this.presenceDown(room, prev, c.guest.id);
    c.subs.set(room.id, now);
    if (now) this.presenceUp(room, now, c.guest.id);
  }

  async watch(client, gameId) {
    const room = await this.getRoom(gameId);
    if (!room) return this.send(client, { t: 'missing', gameId });
    await room.run(async () => {
      if (!client.subs.has(room.id)) {
        if (client.subs.size >= 6) {
          const oldest = client.subs.keys().next().value;
          await this.unwatch(client, oldest);
        }
        const color = room.colorOf(client.guest.id);
        client.subs.set(room.id, color);
        room.subs.add(client);
        if (color) this.presenceUp(room, color, client.guest.id);
      } else {
        this.syncSub(room, client);
      }
      this.broadcast(room);
    });
  }

  async unwatch(client, gameId) {
    if (!client.subs.has(gameId)) return;
    const color = client.subs.get(gameId);
    client.subs.delete(gameId);
    const room = this.rooms.get(gameId);
    if (!room) return;
    room.subs.delete(client);
    if (color) this.presenceDown(room, color, client.guest.id);
    // Queue behind any in-flight commit so we never broadcast unsaved state.
    room.run(() => this.broadcast(room));
  }

  async sit(client, gameId) {
    const room = await this.getRoom(gameId);
    if (!room) return this.send(client, { t: 'missing', gameId });
    await room.run(async () => {
      if (room.colorOf(client.guest.id)) return this.sendState(room, client);
      const open = !room.seats.w ? 'w' : !room.seats.b ? 'b' : null;
      if (room.status !== 'waiting' || !open) {
        return this.send(client, { t: 'error', code: 'game_full', message: 'This game already has two players. You can watch it.' });
      }
      const snap = room.snapshot();
      const t = Date.now();
      room.seats = { ...room.seats, [open]: { guestId: client.guest.id, name: client.guest.name } };
      room.status = 'active';
      room.seatedAt = t;
      room.lastProgressAt = t;
      const entries = [{ type: 'join', color: open, guestId: client.guest.id, phase: room.state.phase, data: { name: client.guest.name } }];
      try {
        await room.commit(this.store, entries, null, t);
      } catch (e) {
        room.restore(snap);
        throw e;
      }
      if (!client.subs.has(room.id)) {
        client.subs.set(room.id, null);
        room.subs.add(client);
      }
      // Every open tab of this guest now represents the seat (not just the one that clicked Join).
      for (const sub of room.subs) if (sub.guest?.id === client.guest.id) this.syncSub(room, sub);
      this.broadcast(room);
    });
  }

  async act(client, msg) {
    const { gameId, actionId, seq, action } = msg;
    if (!validGameId(gameId) || !validActionId(actionId)) {
      return this.send(client, { t: 'ack', actionId: String(actionId).slice(0, 64), ok: false, error: 'bad_request' });
    }
    const room = await this.getRoom(gameId);
    if (!room) return this.send(client, { t: 'ack', actionId, ok: false, error: 'missing' });
    await room.run(async () => {
      if (room.actionIds.has(actionId)) {
        this.send(client, { t: 'ack', actionId, ok: true, duplicate: true });
        return this.sendState(room, client);
      }
      const color = room.colorOf(client.guest.id);
      if (!color) return this.send(client, { t: 'ack', actionId, ok: false, error: 'not_a_player' });
      const t = Date.now();
      const snap = room.snapshot();
      const res = room.apply(color, client.guest.id, action, t, seq);
      if (res.error) {
        room.restore(snap);
        this.send(client, { t: 'ack', actionId, ok: false, error: res.error });
        if (res.stale) this.sendState(room, client);
        return;
      }
      try {
        await room.commit(this.store, res.entries, actionId, t);
      } catch (e) {
        room.restore(snap);
        this.log.error('[commit]', e);
        return this.send(client, { t: 'ack', actionId, ok: false, error: 'server_error' });
      }
      this.send(client, { t: 'ack', actionId, ok: true });
      this.broadcast(room);
    });
  }

  async cancelInvite(client, gameId) {
    const room = await this.getRoom(gameId);
    if (!room) return;
    await room.run(async () => {
      if (room.status !== 'waiting' || room.creatorId !== client.guest.id) return;
      const snap = room.snapshot();
      const t = Date.now();
      room.state = E.endGame(room.state, null, 'cancelled');
      room.status = 'cancelled';
      room.result = { winner: null, reason: 'cancelled' };
      room.endedAt = t;
      try {
        await room.commit(this.store, [{ type: 'cancel', color: room.colorOf(client.guest.id), guestId: client.guest.id, phase: 'waiting', data: null }], null, t);
      } catch (e) {
        room.restore(snap);
        throw e;
      }
      this.broadcast(room);
    });
  }

  async rematch(client, { gameId, decline }) {
    const room = await this.getRoom(gameId);
    if (!room) return;
    await room.run(async () => {
      const color = room.colorOf(client.guest.id);
      if (!color || room.status === 'active' || room.status === 'waiting') return;
      if (room.rematch?.nextId) return this.send(client, { t: 'redirect', from: room.id, to: room.rematch.nextId });
      const snap = room.snapshot();
      let next = null;
      if (decline) {
        if (!room.rematch || room.rematch.offeredBy === color) return;
        room.rematch = { ...room.rematch, declined: true };
      } else if (room.rematch && room.rematch.offeredBy === E.other(color) && !room.rematch.declined) {
        const t = Date.now();
        const nameOf = (gid, fallback) => [...this.clients].find((c) => c.guest?.id === gid)?.guest.name ?? fallback;
        const seats = {
          w: { guestId: room.seats.b.guestId, name: nameOf(room.seats.b.guestId, room.seats.b.name) },
          b: { guestId: room.seats.w.guestId, name: nameOf(room.seats.w.guestId, room.seats.w.name) },
        };
        next = this.newRoom({ mode: room.mode, source: 'rematch', seats, rematchOf: room.id, status: 'active' });
        room.rematch = { ...room.rematch, nextId: next.id };
        try {
          // New game + the old game's link to it are written in ONE transaction (no orphans).
          await next.commit(this.store, [
            { type: 'join', color: 'w', guestId: seats.w.guestId, phase: next.state.phase, data: { name: seats.w.name } },
            { type: 'join', color: 'b', guestId: seats.b.guestId, phase: next.state.phase, data: { name: seats.b.name } },
          ], null, t, { insert: true, alsoSave: room });
        } catch (e) {
          room.restore(snap);
          throw e;
        }
        this.rooms.set(next.id, next);
      } else {
        room.rematch = { offeredBy: color };
      }
      if (!next) {
        try {
          await this.store.saveGame(room, []);
        } catch (e) {
          room.restore(snap);
          throw e;
        }
      }
      this.broadcast(room);
      if (next) {
        for (const sub of room.subs) if (room.colorOf(sub.guest.id)) this.send(sub, { t: 'redirect', from: room.id, to: next.id });
      }
    });
  }

  async feedback(client, msg) {
    const rating = Number.isInteger(msg.rating) && msg.rating >= 1 && msg.rating <= 5 ? msg.rating : null;
    const comment = typeof msg.comment === 'string' ? msg.comment.slice(0, 2000) : null;
    const gameId = validGameId(msg.gameId) ? msg.gameId : null;
    if (!rating && !comment) return;
    await this.store.upsertFeedback({ gameId, guestId: client.guest.id, rating, comment });
    this.send(client, { t: 'feedback_saved', gameId });
  }

  // ------------------------------------------------------ matchmaking ---
  async createInvite(client, { mode, color }) {
    if (mode !== 'draft' && mode !== 'preset') return this.send(client, { t: 'error', code: 'bad_mode' });
    const c = color === 'w' || color === 'b' ? color : crypto.randomInt(2) === 0 ? 'w' : 'b';
    const seats = { w: null, b: null };
    seats[c] = { guestId: client.guest.id, name: client.guest.name };
    const room = this.newRoom({ mode, source: 'invite', seats, creatorId: client.guest.id, status: 'waiting' });
    const t = Date.now();
    await room.commit(this.store, [{ type: 'join', color: c, guestId: client.guest.id, phase: room.state.phase, data: { name: client.guest.name } }], null, t, { insert: true });
    this.rooms.set(room.id, room);
    this.send(client, { t: 'invited', gameId: room.id });
  }

  async queueJoin(client, { mode, army }) {
    if (mode !== 'draft' && mode !== 'preset') return this.send(client, { t: 'error', code: 'bad_mode' });
    if (mode === 'preset') {
      const v = E.validateArmy(E.newGameState('preset'), 'w', army);
      if (!v.ok) return this.send(client, { t: 'error', code: 'bad_army', message: 'That army is not valid (check the budget and squares).' });
    }
    this.queueLeave(client, false);
    const q = this.queues[mode];
    for (let i = q.length - 1; i >= 0; i--) if (q[i].client.ws.readyState !== OPEN) q.splice(i, 1);
    const idx = q.findIndex((e) => e.client.guest.id !== client.guest.id);
    if (idx < 0) {
      q.push({ client, army, at: Date.now() });
      client.queued = mode;
      this.send(client, { t: 'queued', mode });
      return;
    }
    const opp = q.splice(idx, 1)[0];
    opp.client.queued = null;
    await this.createMatch(mode, opp, { client, army });
  }

  queueLeave(client, notify) {
    if (client.queued) {
      const q = this.queues[client.queued];
      const i = q.findIndex((e) => e.client === client);
      if (i >= 0) q.splice(i, 1);
      client.queued = null;
    }
    if (notify) this.send(client, { t: 'unqueued' });
  }

  async createMatch(mode, a, b) {
    const [ca, cb] = crypto.randomInt(2) === 0 ? ['w', 'b'] : ['b', 'w'];
    const seats = {
      [ca]: { guestId: a.client.guest.id, name: a.client.guest.name },
      [cb]: { guestId: b.client.guest.id, name: b.client.guest.name },
    };
    const room = this.newRoom({ mode, source: 'matchmaking', seats, status: 'active' });
    const t = Date.now();
    const entries = ['w', 'b'].map((c) => ({ type: 'join', color: c, guestId: seats[c].guestId, phase: room.state.phase, data: { name: seats[c].name } }));
    if (mode === 'preset') {
      for (const [entry, color] of [[a, ca], [b, cb]]) {
        const res = room.apply(color, entry.client.guest.id, { type: 'army', items: entry.army }, t);
        if (res.error) throw new Error('army rejected after validation: ' + res.error);
        entries.push(...res.entries);
      }
    }
    try {
      await room.commit(this.store, entries, null, t, { insert: true });
    } catch (e) {
      this.log.error('[match]', e);
      for (const c of [a.client, b.client]) this.send(c, { t: 'error', code: 'server_error', message: 'Could not start the game. Please try again.' });
      return;
    }
    this.rooms.set(room.id, room);
    for (const c of [a.client, b.client]) this.send(c, { t: 'matched', gameId: room.id });
  }

  // ------------------------------------------------------------ sweep ---
  /** Close a room that has been idle too long. Writes a game_end row + snapshot like any other action. */
  async closeIfStale(room, t) {
    const staleMs = TIMERS.staleGameHours * 3600_000;
    const inviteMs = TIMERS.inviteExpiryHours * 3600_000;
    await room.run(async () => {
      let status = null;
      let reason = null;
      if (room.status === 'active' && t - room.lastActionAt > staleMs) [status, reason] = ['abandoned', 'inactive'];
      else if (room.status === 'waiting' && t - room.createdAt > inviteMs) [status, reason] = ['expired', 'invite_expired'];
      if (!status) return;
      const snap = room.snapshot();
      room.state = E.endGame(room.state, null, reason);
      room.status = status;
      room.result = { winner: null, reason };
      room.endedAt = t;
      try {
        await room.commit(this.store, [{ type: 'game_end', color: null, phase: room.state.endedInPhase, system: true, data: { winner: null, reason } }], null, t);
      } catch (e) {
        room.restore(snap);
        throw e;
      }
      this.broadcast(room);
    });
  }

  async sweep() {
    const t = Date.now();
    for (const room of [...this.rooms.values()]) {
      await this.closeIfStale(room, t);
      if (room.subs.size === 0 && t - room.touchedAt > 30 * 60_000) this.rooms.delete(room.id);
    }
    // Stale games that aren't in memory: load each one and close it through the same path.
    for (const id of await this.store.staleGameIds(TIMERS.staleGameHours, TIMERS.inviteExpiryHours)) {
      const room = await this.getRoom(id);
      if (!room) continue;
      await this.closeIfStale(room, Date.now());
      if (room.subs.size === 0) this.rooms.delete(room.id);
    }
  }
}
