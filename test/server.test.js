import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';
import { TIMERS } from '../shared/config.js';

const quiet = { log() {}, warn() {}, error: (...a) => console.error(...a) };
let srv;
let dbDir;
let base;

class TC {
  constructor(url) {
    this.url = url;
    this.msgs = [];
    this.cursor = 0;
    this.listeners = [];
  }
  async open() {
    this.ws = new WebSocket(this.url);
    this.ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      this.msgs.push(m);
      for (const l of this.listeners.splice(0)) l();
    });
    await new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    return this;
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  waitFor(pred, ms = 4000, { from = null, consume = true } = {}) {
    return new Promise((resolve, reject) => {
      let i = from ?? this.cursor;
      const timer = setTimeout(() => reject(new Error('timeout waiting; last: ' + JSON.stringify(this.msgs.slice(-3)).slice(0, 600))), ms);
      const check = () => {
        for (; i < this.msgs.length; i++) {
          if (pred(this.msgs[i])) {
            if (consume) this.cursor = Math.max(this.cursor, i + 1);
            clearTimeout(timer);
            return resolve(this.msgs[i]);
          }
        }
        this.listeners.push(check);
      };
      check();
    });
  }
  get latest() { for (let i = this.msgs.length - 1; i >= 0; i--) if (this.msgs[i].t === 'state') return this.msgs[i].game; return null; }
  /** Latest state if it already matches, otherwise the next new state that does. */
  state(pred = () => true) {
    const cur = this.latest;
    if (cur && pred(cur)) return Promise.resolve(cur);
    return this.waitFor((m) => m.t === 'state' && pred(m.game), 4000, { from: this.msgs.length, consume: false }).then((m) => m.game);
  }
  close() { this.ws.close(); }
}

let n = 0;
const aid = () => `test-action-${Date.now()}-${n++}`;
async function guest(creds = {}) {
  const c = await new TC(`ws://localhost:${srv.port}/ws`).open();
  c.send({ t: 'hello', ...creds });
  c.welcome = await c.waitFor((m) => m.t === 'welcome');
  c.creds = { guestId: c.welcome.guestId, token: c.welcome.token ?? creds.token };
  return c;
}
async function act(c, game, action, seq = game.seq) {
  const actionId = aid();
  c.send({ t: 'act', gameId: game.id, actionId, seq, action });
  const ack = await c.waitFor((m) => m.t === 'ack' && m.actionId === actionId);
  return { ack, actionId };
}

before(async () => {
  dbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'draftchess-test-'));
  srv = await startServer({ port: 0, db: { url: '', dir: dbDir }, adminToken: 'secret', logger: quiet });
  base = `http://localhost:${srv.port}`;
});
after(async () => {
  await srv?.close();
  fs.rmSync(dbDir, { recursive: true, force: true });
});

let gameId;
let A;
let B;

test('invite flow, draft, idempotent retries, stale rejection, play', async () => {
  A = await guest({ name: 'Alice' });
  B = await guest({ name: 'Bob' });
  assert.ok(A.creds.token && B.creds.token);
  A.send({ t: 'invite', mode: 'draft', color: 'w' });
  gameId = (await A.waitFor((m) => m.t === 'invited')).gameId;
  A.send({ t: 'watch', gameId });
  let g = await A.state((x) => x.status === 'waiting');
  assert.equal(g.you, 'w');
  B.send({ t: 'watch', gameId });
  g = await B.state();
  assert.equal(g.you, null);
  B.send({ t: 'sit', gameId });
  g = await B.state((x) => x.status === 'active');
  assert.equal(g.you, 'b');
  assert.equal(g.players.w.name, 'Alice');

  const first = g.state.draft.first;
  const [P1, P2] = first === 'w' ? [A, B] : [B, A];
  const back = (c) => (c === 'w' ? '1' : '10');
  const second = first === 'w' ? 'b' : 'w';
  let s1 = await P1.state((x) => x.status === 'active');
  // place a queen
  const actionId = aid();
  P1.send({ t: 'act', gameId, actionId, seq: s1.seq, action: { type: 'place', piece: 'queen', squares: ['d' + back(first)] } });
  assert.equal((await P1.waitFor((m) => m.t === 'ack' && m.actionId === actionId)).ok, true);
  s1 = await P1.state((x) => x.state.draft.picks === 1);
  // exact retry of the same action is acknowledged but not applied twice
  P1.send({ t: 'act', gameId, actionId, seq: s1.seq - 1, action: { type: 'place', piece: 'queen', squares: ['d' + back(first)] } });
  const dup = await P1.waitFor((m) => m.t === 'ack' && m.actionId === actionId);
  assert.equal(dup.duplicate, true);
  const afterDup = await P1.state();
  assert.equal(afterDup.state.draft.picks, 1);
  assert.equal(afterDup.state.draft.spent[first], 23);
  // stale seq is rejected
  let r = await act(P2, { id: gameId, seq: 0 }, { type: 'place', piece: 'medusa', squares: ['c' + back(second)] }, 0);
  assert.equal(r.ack.ok, false);
  assert.equal(r.ack.error, 'stale');
  const s2 = await P2.state((x) => x.state.draft.picks === 1);
  r = await act(P2, s2, { type: 'place', piece: 'medusa', squares: ['c' + back(second)] });
  assert.equal(r.ack.ok, true);
  // wrong turn
  const s2b = await P2.state((x) => x.state.draft.picks === 2);
  r = await act(P2, s2b, { type: 'place', piece: 'knight', squares: ['b' + back(second)] });
  assert.equal(r.ack.error, 'not_your_turn');
  // cannot afford
  let s = await P1.state((x) => x.state.draft.picks === 2);
  r = await act(P1, s, { type: 'place', piece: 'bomber', squares: ['f' + back(first)] });
  assert.equal(r.ack.ok, true);
  s = await P2.state((x) => x.state.draft.picks === 3);
  r = await act(P2, s, { type: 'done' });
  assert.equal(r.ack.ok, true);
  s = await P1.state((x) => x.state.draft.done[second]);
  r = await act(P1, s, { type: 'done' });
  assert.equal(r.ack.ok, true);
  s = await A.state((x) => x.state.phase === 'play');
  assert.equal(s.state.turn, 'w');
  assert.ok(s.log.some((e) => e.type === 'play_start'));

  r = await act(A, s, { type: 'move', from: 'e3', to: 'e5' });
  assert.equal(r.ack.ok, true);
  s = await B.state((x) => x.state.ply === 1);
  r = await act(B, s, { type: 'move', from: 'e8', to: 'e4' });
  assert.equal(r.ack.error, 'illegal_move');
  r = await act(B, s, { type: 'move', from: 'd8', to: 'd6' });
  assert.equal(r.ack.ok, true);
});

test('refresh/reconnect restores the same seat and state; presence is tracked', async () => {
  const creds = B.creds;
  B.close();
  const away = await A.state((x) => x.players.b && !x.players.b.online);
  assert.equal(away.players.b.online, false);
  B = await guest(creds);
  assert.equal(B.welcome.guestId, creds.guestId);
  assert.equal(B.welcome.token, null);
  B.send({ t: 'watch', gameId });
  const g = await B.state();
  assert.equal(g.you, 'b');
  assert.equal(g.state.ply, 2);
  assert.equal(g.state.turn, 'w');
  await A.state((x) => x.players.b.online);
});

test('claiming a win when the opponent has left', async () => {
  const C = await guest({ name: 'Cara' });
  const D = await guest({ name: 'Dan' });
  C.send({ t: 'invite', mode: 'draft' });
  const id = (await C.waitFor((m) => m.t === 'invited')).gameId;
  C.send({ t: 'watch', gameId: id });
  D.send({ t: 'watch', gameId: id });
  D.send({ t: 'sit', gameId: id });
  let g = await C.state((x) => x.status === 'active');
  let r = await act(C, g, { type: 'claim' });
  assert.equal(r.ack.error, 'cannot_claim_yet');
  const old = TIMERS.disconnectClaimSeconds;
  TIMERS.disconnectClaimSeconds = 0;
  try {
    D.close();
    g = await C.state((x) => x.players && Object.values(x.players).some((p) => p && !p.you && !p.online));
    assert.equal(g.claim.inMs, 0);
    r = await act(C, g, { type: 'claim' });
    assert.equal(r.ack.ok, true);
    g = await C.state((x) => x.status === 'finished');
    assert.equal(g.result.reason, 'opponent_disconnected');
    assert.equal(g.result.winner, g.you);
  } finally {
    TIMERS.disconnectClaimSeconds = old;
  }
});

test('resign and rematch swaps colours', async () => {
  let g = A.latest;
  const r = await act(A, g, { type: 'resign' });
  assert.equal(r.ack.ok, true);
  g = await B.state((x) => x.status === 'finished');
  assert.equal(g.result.reason, 'resign');
  assert.equal(g.result.winner, 'b');
  A.send({ t: 'rematch', gameId });
  await B.state((x) => x.rematch && x.rematch.offeredBy === 'w');
  B.send({ t: 'rematch', gameId });
  const ra = await A.waitFor((m) => m.t === 'redirect');
  const rb = await B.waitFor((m) => m.t === 'redirect');
  assert.equal(ra.to, rb.to);
  A.send({ t: 'watch', gameId: ra.to });
  const ng = await A.state((x) => x.id === ra.to);
  assert.equal(ng.you, 'b');
  assert.equal(ng.rematchOf, gameId);
});

test('matchmaking with preset armies starts play immediately (armies hidden until reveal)', async () => {
  const E1 = await guest({ name: 'Eve' });
  const F1 = await guest({ name: 'Finn' });
  const army1 = [{ type: 'medusa', squares: ['d1'] }, { type: 'domino', squares: ['a1', 'a2'] }, { type: 'queen', squares: ['c1'] }];
  const army2 = [{ type: 'rook', squares: ['a1'] }, { type: 'rook', squares: ['h1'] }, { type: 'discus', squares: ['d2'] }];
  E1.send({ t: 'queue', mode: 'preset', army: [{ type: 'queen', squares: ['d1'] }, { type: 'queen', squares: ['c1'] }, { type: 'queen', squares: ['b1'] }, { type: 'queen', squares: ['a1'] }, { type: 'queen', squares: ['f1'] }] });
  assert.equal((await E1.waitFor((m) => m.t === 'error')).code, 'bad_army');
  E1.send({ t: 'queue', mode: 'preset', army: army1 });
  await E1.waitFor((m) => m.t === 'queued');
  F1.send({ t: 'queue', mode: 'preset', army: army2 });
  const m1 = await E1.waitFor((m) => m.t === 'matched');
  const m2 = await F1.waitFor((m) => m.t === 'matched');
  assert.equal(m1.gameId, m2.gameId);
  E1.send({ t: 'watch', gameId: m1.gameId });
  const g = await E1.state();
  assert.equal(g.state.phase, 'play');
  const types = Object.values(g.state.pieces).map((p) => p.type);
  assert.ok(types.includes('medusa') && types.includes('discus') && types.includes('domino'));
});

test('owner dashboard: login, stats and CSV exports', async () => {
  let res = await fetch(`${base}/api/admin/stats`);
  assert.equal(res.status, 401);
  res = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'nope' }) });
  assert.equal(res.status, 401);
  res = await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'secret' }) });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  res = await fetch(`${base}/api/admin/stats?forfeits=include`, { headers: { cookie } });
  const stats = await res.json();
  assert.ok(stats.totals.games >= 4);
  const queen = stats.pieces.find((p) => p.type === 'queen');
  assert.ok(queen.sidesPicked >= 1);
  const medusa = stats.pieces.find((p) => p.type === 'medusa');
  assert.ok(medusa.sidesPicked >= 2);
  for (const f of ['games.csv', 'sides.csv', 'purchases.csv', 'actions.csv', 'piece_stats.csv', 'feedback.csv', 'presence.csv', 'full.json']) {
    res = await fetch(`${base}/api/admin/export/${f}`, { headers: { authorization: 'Bearer secret' } });
    assert.equal(res.status, 200, f);
    const body = await res.text();
    assert.ok(body.length > 10, f);
    if (f === 'purchases.csv') {
      assert.match(body, /queen,23/);
      assert.match(body, /preset/);
    }
    if (f === 'actions.csv') assert.match(body, /e3-e5/);
  }
});

test('state survives a server restart', async () => {
  const port = srv.port;
  const creds = A.creds;
  A.close();
  B.close();
  await srv.close();
  srv = await startServer({ port, db: { url: '', dir: dbDir }, adminToken: 'secret', logger: quiet });
  const A2 = await guest(creds);
  A2.send({ t: 'watch', gameId });
  const g = await A2.state();
  assert.equal(g.status, 'finished');
  assert.equal(g.result.reason, 'resign');
  assert.ok(g.log.filter((e) => e.type === 'move').length === 2);
  A2.send({ t: 'my_games' });
  const mg = await A2.waitFor((m) => m.t === 'my_games');
  assert.ok(mg.games.length >= 2);
  A2.close();
});

test('a malformed WebSocket upgrade request does not crash the server', async () => {
  const net = await import('node:net');
  await new Promise((resolve) => {
    const sock = net.connect(srv.port, 'localhost', () => {
      sock.write('GET //x:99999/ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
        + 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
    });
    sock.on('close', resolve);
    sock.on('error', resolve);
    setTimeout(() => { sock.destroy(); resolve(); }, 1000);
  });
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
});

test('a preset army stays hidden if the game ends before both players are ready', async () => {
  const P = await guest({ name: 'Pia' });
  const Q = await guest({ name: 'Quinn' });
  P.send({ t: 'invite', mode: 'preset', color: 'w' });
  const id = (await P.waitFor((m) => m.t === 'invited')).gameId;
  P.send({ t: 'watch', gameId: id });
  Q.send({ t: 'watch', gameId: id });
  Q.send({ t: 'sit', gameId: id });
  let g = await P.state((x) => x.status === 'active');
  let r = await act(P, g, { type: 'army', items: [{ type: 'medusa', squares: ['d1'] }] });
  assert.equal(r.ack.ok, true);
  g = await Q.state((x) => x.setup?.ready?.w);
  r = await act(Q, g, { type: 'resign' });
  assert.equal(r.ack.ok, true);
  g = await Q.state((x) => x.status === 'finished');
  assert.deepEqual(g.log.find((e) => e.type === 'army').data, { hidden: true });
  const own = await P.state((x) => x.status === 'finished');
  assert.ok(own.log.find((e) => e.type === 'army').data.items, 'the owner still sees their own army');
  P.close();
  Q.close();
});

test('a second open tab keeps the player present after the first tab closes', async () => {
  const host = await guest({ name: 'Host' });
  const tab2 = await guest({ name: 'Bo' });
  const tab1 = await guest(tab2.creds);
  host.send({ t: 'invite', mode: 'draft', color: 'w' });
  const id = (await host.waitFor((m) => m.t === 'invited')).gameId;
  host.send({ t: 'watch', gameId: id });
  tab2.send({ t: 'watch', gameId: id });
  await tab2.state((x) => x.id === id);
  tab1.send({ t: 'watch', gameId: id });
  tab1.send({ t: 'sit', gameId: id });
  await host.state((x) => x.status === 'active' && x.players.b?.online);
  tab1.close();
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(host.latest.players.b.online, true, 'tab 2 is still open');
  assert.notEqual(host.latest.claim?.reason, 'opponent_disconnected', 'no disconnect claim while a tab is open');
  tab2.close();
  await host.state((x) => x.players.b && !x.players.b.online);
  host.close();
});

test('the inactivity sweep closes unloaded stale games and logs game_end', async () => {
  const s1 = await guest({ name: 'Sam' });
  const s2 = await guest({ name: 'Tess' });
  s1.send({ t: 'invite', mode: 'draft' });
  const id = (await s1.waitFor((m) => m.t === 'invited')).gameId;
  s1.send({ t: 'watch', gameId: id });
  s2.send({ t: 'watch', gameId: id });
  s2.send({ t: 'sit', gameId: id });
  await s1.state((x) => x.status === 'active');
  s1.close();
  s2.close();
  await new Promise((r) => setTimeout(r, 300));
  srv.hub.rooms.delete(id); // as if evicted from memory
  await srv.db.query(`UPDATE games SET last_action_at = now() - interval '25 hours' WHERE id = $1`, [id]);
  await srv.hub.sweep();
  const data = await srv.store.loadGame(id);
  assert.equal(data.game.status, 'abandoned');
  assert.equal(data.game.result_reason, 'inactive');
  assert.ok(data.actions.some((a) => a.type === 'game_end'));
  assert.equal(data.game.doc.engine.phase, 'over');
});

test('admin: /me ignores bearer tokens and wrong bearer tokens are rate limited', async () => {
  let res = await fetch(`${base}/api/admin/me`, { headers: { authorization: 'Bearer secret' } });
  assert.equal((await res.json()).admin, false);
  res = await fetch(`${base}/api/admin/stats`, { headers: { authorization: 'Bearer secret' } });
  assert.equal(res.status, 200);
  for (let i = 0; i < 12; i++) res = await fetch(`${base}/api/admin/stats`, { headers: { authorization: 'Bearer wrong' + i } });
  assert.equal(res.status, 429);
});
