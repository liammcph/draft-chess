// One game = one Room. All mutations of a room run one at a time through
// room.run(), are validated by the shared engine, logged as rows, and
// persisted (log rows + snapshot in one transaction) before anyone is told.
import crypto from 'node:crypto';
import * as E from '../shared/engine.js';
import { RULES, RULES_VERSION, RULES_HASH, TIMERS } from '../shared/config.js';

export function newId(len = 10) {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 chars, no look-alikes
  let s = '';
  for (const b of crypto.randomBytes(len)) s += alphabet[b % 32];
  return s;
}

export function pickFirstDrafter() {
  if (RULES.firstDrafter === 'white') return 'w';
  if (RULES.firstDrafter === 'black') return 'b';
  return crypto.randomInt(2) === 0 ? 'w' : 'b';
}

const other = E.other;
const STRICT = new Set(['place', 'done', 'move']); // must be sent against the latest state

export class Room {
  constructor(d) {
    const t = Date.now();
    this.id = d.id;
    this.mode = d.mode;
    this.source = d.source;
    this.status = d.status; // waiting | active | finished | abandoned | expired | cancelled
    this.creatorId = d.creatorId ?? null;
    this.rematchOf = d.rematchOf ?? null;
    this.seats = d.seats ?? { w: null, b: null };
    this.state = d.state;
    this.initialLayout = d.initialLayout ?? null;
    this.hiddenArmies = d.hiddenArmies ?? { w: null, b: null };
    this.drawOffer = d.drawOffer ?? null;
    this.rematch = d.rematch ?? null;
    this.result = d.result ?? null;
    this.seq = d.seq ?? 0;
    this.log = d.log ?? [];
    this.actionIds = new Set(d.actionIds ?? []);
    this.createdAt = d.createdAt ?? t;
    this.seatedAt = d.seatedAt ?? null;
    this.playStartedAt = d.playStartedAt ?? null;
    this.endedAt = d.endedAt ?? null;
    this.lastActionAt = d.lastActionAt ?? t;
    this.lastProgressAt = d.lastProgressAt ?? t;
    this.rulesVersion = d.rulesVersion ?? RULES_VERSION;
    this.rulesHash = d.rulesHash ?? RULES_HASH;
    // runtime only
    this.subs = new Set();
    this.presence = { w: { conns: 0, awaySince: t }, b: { conns: 0, awaySince: t } };
    this.chain = Promise.resolve();
    this.touchedAt = t;
  }

  static fromRow(game, actions) {
    const doc = game.doc || {};
    const room = new Room({
      id: game.id,
      mode: game.mode,
      source: game.source,
      status: game.status,
      creatorId: game.creator_guest_id,
      rematchOf: game.rematch_of,
      seats: doc.seats,
      state: doc.engine,
      initialLayout: game.initial_layout,
      hiddenArmies: doc.hiddenArmies,
      drawOffer: doc.drawOffer,
      rematch: doc.rematch,
      result: doc.result ?? (game.result_reason ? { winner: null, reason: game.result_reason } : null),
      seq: game.seq,
      createdAt: +new Date(game.created_at),
      seatedAt: game.seated_at ? +new Date(game.seated_at) : null,
      playStartedAt: game.play_started_at ? +new Date(game.play_started_at) : null,
      endedAt: game.ended_at ? +new Date(game.ended_at) : null,
      lastActionAt: +new Date(game.last_action_at),
      lastProgressAt: doc.lastProgressAt,
      rulesVersion: game.rules_version,
      rulesHash: game.rules_hash,
      log: actions.map((a) => ({
        seq: a.seq, at: new Date(a.created_at).toISOString(), type: a.type, color: a.color,
        phase: a.phase, data: a.data, system: a.action_id.startsWith('sys:'),
      })),
      actionIds: actions.map((a) => a.action_id),
    });
    // Closed by the inactivity sweep while not in memory: make the board reflect it.
    if ((room.status === 'abandoned' || room.status === 'expired') && room.state.phase !== 'over') {
      room.state = E.endGame(room.state, null, room.result?.reason ?? 'inactive');
    }
    return room;
  }

  /** Snapshot document stored in games.doc (everything needed to resume). */
  doc() {
    return {
      v: 1,
      seats: this.seats,
      engine: this.state,
      hiddenArmies: this.hiddenArmies,
      drawOffer: this.drawOffer,
      rematch: this.rematch,
      result: this.result,
      lastProgressAt: this.lastProgressAt,
    };
  }

  run(fn) {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => {});
    return p;
  }

  colorOf(guestId) {
    if (this.seats.w?.guestId === guestId) return 'w';
    if (this.seats.b?.guestId === guestId) return 'b';
    return null;
  }

  /** Colors whose action the game is waiting for. */
  toAct() {
    if (this.status !== 'active') return [];
    const s = this.state;
    if (s.phase === 'draft') return s.draft.turn ? [s.draft.turn] : [];
    if (s.phase === 'setup') return ['w', 'b'].filter((c) => !this.hiddenArmies[c]);
    if (s.phase === 'play') return [s.turn];
    return [];
  }

  snapshot() {
    return {
      state: this.state, hiddenArmies: { ...this.hiddenArmies }, drawOffer: this.drawOffer,
      rematch: this.rematch, result: this.result, status: this.status, seq: this.seq,
      seats: { ...this.seats }, lastProgressAt: this.lastProgressAt, lastActionAt: this.lastActionAt,
      seatedAt: this.seatedAt, playStartedAt: this.playStartedAt, endedAt: this.endedAt,
    };
  }

  restore(snap) {
    Object.assign(this, snap);
  }

  /** Remaining ms before `color` may claim the win, and why (null = not applicable). */
  claimStatus(color, t = Date.now()) {
    if (this.status !== 'active' || !color) return null;
    const opp = other(color);
    if (!this.seats[opp]) return null;
    let best = null;
    const pr = this.presence[opp];
    if (pr.conns === 0) {
      best = { reason: 'opponent_disconnected', inMs: Math.max(0, TIMERS.disconnectClaimSeconds * 1000 - (t - pr.awaySince)) };
    }
    const ta = this.toAct();
    if (ta.includes(opp) && !ta.includes(color)) {
      const inMs = Math.max(0, TIMERS.idleClaimSeconds * 1000 - (t - this.lastProgressAt));
      if (!best || inMs < best.inMs) best = { reason: 'opponent_idle', inMs };
    }
    return best;
  }

  finish(winner, reason, out, t) {
    if (this.state.phase !== 'over') this.state = E.endGame(this.state, winner, reason);
    this.result = { winner, reason };
    this.status = 'finished';
    this.endedAt = t;
    this.drawOffer = null;
    out.push({
      type: 'game_end', color: null, phase: this.state.endedInPhase ?? 'play', system: true,
      data: { winner, reason, plies: this.state.ply ?? 0 },
    });
  }

  systemEvents(events, out, t) {
    for (const ev of events || []) {
      if (ev.type === 'draft_auto_done') {
        out.push({ type: 'draft_auto_done', color: ev.color, phase: 'draft', system: true, data: { budgetLeft: ev.budgetLeft } });
      } else if (ev.type === 'play_start') {
        this.playStartedAt = t;
        out.push({ type: 'play_start', color: null, phase: 'play', system: true, data: { startLayout: this.state.startLayout } });
      }
    }
    if (this.state.phase === 'over' && this.status === 'active') {
      this.finish(this.state.result.winner, this.state.result.reason, out, t);
    }
  }

  /**
   * Validate + apply one player action. Mutates the room on success.
   * Returns { entries } or { error }.
   */
  apply(color, guestId, a, t, clientSeq) {
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return { error: 'bad_action' };
    if (STRICT.has(a.type) && clientSeq !== this.seq) return { error: 'stale', stale: true };
    const out = [];
    const s = this.state;
    const entry = (type, data) => out.push({ type, color, guestId, phase: s.phase, data });
    const needActive = () => this.status === 'active';

    switch (a.type) {
      case 'place': {
        if (!needActive()) return { error: 'game_not_active' };
        const r = E.draftPlace(s, color, a.piece, a.squares);
        if (!r.ok) return { error: r.error };
        this.state = r.state;
        entry('place', r.record);
        this.lastProgressAt = t;
        this.systemEvents(r.events, out, t);
        break;
      }
      case 'done': {
        if (!needActive()) return { error: 'game_not_active' };
        const r = E.draftDone(s, color);
        if (!r.ok) return { error: r.error };
        this.state = r.state;
        entry('draft_done', r.record);
        this.lastProgressAt = t;
        this.systemEvents(r.events, out, t);
        break;
      }
      case 'army': {
        if (!needActive()) return { error: 'game_not_active' };
        if (s.phase !== 'setup') return { error: 'not_in_setup' };
        if (this.hiddenArmies[color]) return { error: 'already_submitted' };
        const v = E.validateArmy(s, color, a.items);
        if (!v.ok) return { error: v.error };
        const items = a.items.map((it) => ({ type: it.type, squares: it.squares.slice() }));
        this.hiddenArmies = { ...this.hiddenArmies, [color]: { items, placements: v.placements, cost: v.cost } };
        entry('army', {
          cost: v.cost,
          items: v.placements.map((p) => ({ piece: p.type, cost: RULES.costs[p.type], squares: p.squares.map(E.sqName) })),
        });
        this.lastProgressAt = t;
        if (this.hiddenArmies.w && this.hiddenArmies.b) {
          this.state = E.applyArmies(s, { w: this.hiddenArmies.w.placements, b: this.hiddenArmies.b.placements });
          this.systemEvents([{ type: 'play_start' }], out, t);
        }
        break;
      }
      case 'move': {
        if (!needActive()) return { error: 'game_not_active' };
        if (s.phase !== 'play') return { error: 'not_in_play' };
        if (s.turn !== color) return { error: 'not_your_turn' };
        const r = E.playMove(s, { from: a.from, to: a.to, promo: a.promo || undefined });
        if (!r.ok) return { error: r.error };
        this.state = r.state;
        this.drawOffer = null;
        entry('move', r.record);
        this.lastProgressAt = t;
        this.systemEvents([], out, t);
        break;
      }
      case 'resign': {
        if (!needActive()) return { error: 'game_not_active' };
        entry('resign', null);
        this.finish(other(color), 'resign', out, t);
        break;
      }
      case 'draw_offer': {
        if (!needActive() || s.phase !== 'play') return { error: 'not_in_play' };
        if (this.drawOffer === color) return { error: 'already_offered' };
        if (this.drawOffer === other(color)) {
          entry('draw_accept', null);
          this.finish(null, 'agreement', out, t);
        } else {
          this.drawOffer = color;
          entry('draw_offer', null);
        }
        break;
      }
      case 'draw_accept': {
        if (!needActive() || this.drawOffer !== other(color)) return { error: 'no_offer' };
        entry('draw_accept', null);
        this.finish(null, 'agreement', out, t);
        break;
      }
      case 'draw_decline': {
        if (!needActive() || this.drawOffer !== other(color)) return { error: 'no_offer' };
        this.drawOffer = null;
        entry('draw_decline', null);
        break;
      }
      case 'claim': {
        const c = this.claimStatus(color, t);
        if (!c || c.inMs > 0) return { error: 'cannot_claim_yet' };
        entry('claim_win', { reason: c.reason });
        this.finish(color, c.reason, out, t);
        break;
      }
      default:
        return { error: 'unknown_action' };
    }
    return { entries: out };
  }

  /** Assign sequence numbers, persist log rows + snapshot, then append to the in-memory log. */
  async commit(store, entries, clientActionId, t, { insert = false, alsoSave = null } = {}) {
    const at = new Date(t).toISOString();
    const rows = [];
    for (const e of entries) {
      this.seq += 1;
      e.seq = this.seq;
      e.at = at;
      const actionId = rows.length === 0 && clientActionId ? clientActionId : `sys:${this.seq}`;
      rows.push(toRow(e, actionId));
    }
    this.lastActionAt = t;
    if (insert) await store.insertGame(this, rows, alsoSave);
    else await store.saveGame(this, rows);
    for (const e of entries) delete e.guestId;
    this.log.push(...entries);
    if (clientActionId) this.actionIds.add(clientActionId);
  }

  /** What a given guest (player or spectator) is allowed to see. */
  viewFor(guestId, t = Date.now()) {
    const you = this.colorOf(guestId);
    const setup = this.state.phase === 'setup';
    const player = (c) => {
      const seat = this.seats[c];
      if (!seat) return null;
      const pr = this.presence[c];
      return { name: seat.name, online: pr.conns > 0, awayMs: pr.conns > 0 ? 0 : t - pr.awaySince, you: c === you };
    };
    let spectators = 0;
    for (const sub of this.subs) if (!this.colorOf(sub.guest?.id)) spectators++;
    return {
      id: this.id,
      mode: this.mode,
      source: this.source,
      status: this.status,
      rulesVersion: this.rulesVersion,
      rulesHash: this.rulesHash,
      seq: this.seq,
      you,
      isCreator: !!guestId && guestId === this.creatorId,
      players: { w: player('w'), b: player('b') },
      spectators,
      state: this.state,
      setup: setup
        ? { ready: { w: !!this.hiddenArmies.w, b: !!this.hiddenArmies.b }, mine: you && this.hiddenArmies[you] ? this.hiddenArmies[you].items : null }
        : null,
      // A preset army stays secret until both armies were revealed together (i.e. play started),
      // even if the game ends during army selection.
      log: this.log.map((e) => {
        if (e.type === 'army' && !this.state.startLayout && e.color !== you) return { ...e, data: { hidden: true } };
        return e;
      }),
      drawOffer: this.drawOffer,
      rematch: this.rematch,
      result: this.result,
      toAct: this.toAct(),
      idleMs: t - this.lastProgressAt,
      claim: you ? this.claimStatus(you, t) : null,
      timers: TIMERS,
      createdAt: this.createdAt,
      endedAt: this.endedAt,
      rematchOf: this.rematchOf,
    };
  }
}

function toRow(e, actionId) {
  const d = e.data || {};
  const row = {
    seq: e.seq, actionId, guestId: e.guestId ?? null, color: e.color ?? null, phase: e.phase ?? null,
    type: e.type, at: e.at, data: e.data ?? null,
  };
  if (e.type === 'place') {
    row.piece = d.piece;
    row.cost = d.cost;
    row.squares = d.squares.join(' ');
  } else if (e.type === 'army') {
    row.cost = d.cost;
  } else if (e.type === 'move') {
    row.ply = d.ply;
    row.piece = d.piece;
    row.from = d.from;
    row.to = d.to;
    row.promo = d.promo;
    row.captured = [...d.captured, ...d.friendlyFire].map((c) => `${c.color}:${c.type}`).join(',') || null;
    row.notation = d.notation;
  }
  return row;
}
