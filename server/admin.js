// Owner-only analytics: login (ADMIN_TOKEN), balance stats and CSV/JSON exports.
import crypto from 'node:crypto';
import { BUYABLE_TYPES, PIECE_META, RULES, RULES_VERSION, RULES_HASH, pieceCost } from '../shared/config.js';

const COOKIE = 'dc_admin';
const FORFEIT_REASONS = new Set(['opponent_disconnected', 'opponent_idle']);
const safeEq = (a, b) => {
  const A = crypto.createHash('sha256').update(String(a)).digest();
  const B = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(A, B);
};

// ------------------------------------------------------------ analysis ---

function piecesOfSide(g, color) {
  const counts = {};
  const add = (t) => {
    if (t !== 'pawn' && t !== 'king') counts[t] = (counts[t] || 0) + 1;
  };
  if (g.start_layout) {
    for (const p of g.start_layout) if (p.color === color) add(p.type);
    return counts;
  }
  const doc = g.doc || {};
  const eng = doc.engine;
  if (eng && (eng.endedInPhase ?? eng.phase) === 'draft') {
    for (const p of Object.values(eng.pieces || {})) if (p.color === color) add(p.type);
  } else if (doc.hiddenArmies?.[color]) {
    for (const it of doc.hiddenArmies[color].items) add(it.type);
  }
  return counts;
}

/** The budget the game was actually played with (rules can change between versions). */
function gameBudget(g) {
  return g.doc?.engine?.draft?.budget ?? g.rules_config?.RULES?.budget ?? RULES.budget;
}

function outcomeOf(g, color) {
  if (g.status !== 'finished') return g.status;
  if (g.result === 'draw') return 'draw';
  return g.result === (color === 'w' ? 'white' : 'black') ? 'win' : 'loss';
}

const armyString = (counts) => Object.entries(counts).sort().map(([t, n]) => `${t}:${n}`).join(' ');
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

/** One row per (game, side). The most convenient table for balance questions. */
export function buildSides(games, { excludeForfeits = true } = {}) {
  const out = [];
  for (const g of games) {
    const eng = g.doc?.engine;
    for (const color of ['w', 'b']) {
      const counts = piecesOfSide(g, color);
      const spent = eng?.draft?.spent?.[color] ?? null;
      const budget = gameBudget(g);
      const outcome = outcomeOf(g, color);
      const counted = g.status === 'finished' && !!g.start_layout && !(excludeForfeits && FORFEIT_REASONS.has(g.result_reason));
      const row = {
        game_id: g.id, rules_version: g.rules_version, rules_hash: g.rules_hash, mode: g.mode, source: g.source,
        status: g.status, result_reason: g.result_reason, color: color === 'w' ? 'white' : 'black',
        guest_id: color === 'w' ? g.white_guest_id : g.black_guest_id,
        name: color === 'w' ? g.white_name : g.black_name,
        drafted_first: g.first_drafter ? String(g.first_drafter === color) : '',
        outcome, counted_for_balance: counted, reached_play: !!g.start_layout, plies: g.ply,
        spent, budget_left: spent == null ? null : budget - spent,
        total_pieces: Object.values(counts).reduce((a, b) => a + b, 0),
        army: armyString(counts),
      };
      for (const t of BUYABLE_TYPES) row['n_' + t] = counts[t] || 0;
      out.push(row);
    }
  }
  return out;
}

export function computeStats(games, opts = {}) {
  const sides = buildSides(games, opts);
  const totals = {
    games: games.length, byStatus: {}, byReason: {}, reachedPlay: 0, counted: 0,
    whiteWins: 0, blackWins: 0, draws: 0, firstDrafterWins: 0, firstDrafterLosses: 0, firstDrafterDraws: 0,
    avgPlies: null, avgSpent: null,
  };
  let plies = 0;
  let pliesN = 0;
  let spent = 0;
  let spentN = 0;
  for (const g of games) {
    totals.byStatus[g.status] = (totals.byStatus[g.status] || 0) + 1;
    if (g.result_reason) totals.byReason[g.result_reason] = (totals.byReason[g.result_reason] || 0) + 1;
    if (g.start_layout) totals.reachedPlay++;
  }
  for (const s of sides) {
    if (s.reached_play && s.spent != null) {
      spent += s.spent;
      spentN++;
    }
    if (!s.counted_for_balance) continue;
    if (s.color === 'white') {
      totals.counted++;
      plies += s.plies;
      pliesN++;
      if (s.outcome === 'win') totals.whiteWins++;
      else if (s.outcome === 'loss') totals.blackWins++;
      else totals.draws++;
    }
    if (s.drafted_first === 'true') {
      if (s.outcome === 'win') totals.firstDrafterWins++;
      else if (s.outcome === 'loss') totals.firstDrafterLosses++;
      else totals.firstDrafterDraws++;
    }
  }
  totals.avgPlies = pliesN ? Math.round((plies / pliesN) * 10) / 10 : null;
  totals.avgSpent = spentN ? Math.round((spent / spentN) * 10) / 10 : null;
  totals.whiteScorePct = pct(totals.whiteWins + totals.draws / 2, totals.counted);
  const fd = totals.firstDrafterWins + totals.firstDrafterLosses + totals.firstDrafterDraws;
  totals.firstDrafterScorePct = pct(totals.firstDrafterWins + totals.firstDrafterDraws / 2, fd);

  const pieces = BUYABLE_TYPES.map((type) => {
    const key = 'n_' + type;
    let sidesN = 0, picked = 0, copies = 0;
    const games = new Set();
    const w = { win: 0, loss: 0, draw: 0 };
    const wo = { win: 0, loss: 0, draw: 0 };
    for (const s of sides) {
      if (!s.reached_play) continue;
      sidesN++;
      const n = s[key];
      if (n > 0) {
        picked++;
        copies += n;
        games.add(s.game_id);
      }
      if (!s.counted_for_balance) continue;
      const bucket = n > 0 ? w : wo;
      if (s.outcome in bucket) bucket[s.outcome]++;
    }
    const dec = w.win + w.loss + w.draw;
    const decWo = wo.win + wo.loss + wo.draw;
    return {
      type, name: PIECE_META[type].name, cost: pieceCost(type),
      sides: sidesN, sidesPicked: picked, pickRatePct: pct(picked, sidesN), gamesWithPiece: games.size,
      avgCopiesWhenPicked: picked ? Math.round((copies / picked) * 100) / 100 : null,
      finishedSidesWithPiece: dec, wins: w.win, losses: w.loss, draws: w.draw,
      winRatePct: pct(w.win, dec), scorePct: pct(w.win + w.draw / 2, dec),
      scoreWithoutPct: pct(wo.win + wo.draw / 2, decWo),
    };
  });
  return { generatedAt: new Date().toISOString(), totals, pieces };
}

function purchasesFrom(actions, budgets = new Map()) {
  const out = [];
  for (const a of actions) {
    if (a.type === 'place') {
      out.push({
        game_id: a.game_id, rules_version: a.rules_version, mode: a.mode, seq: a.seq, created_at: a.created_at,
        color: a.color === 'w' ? 'white' : 'black', guest_id: a.guest_id, source: 'draft',
        pick_no: a.data?.pick, side_pick_no: a.data?.sidePick, piece: a.piece, cost: a.cost,
        squares: a.squares, budget_left_after: a.data?.budgetLeft,
      });
    } else if (a.type === 'army' && a.data?.items) {
      let left = budgets.get(a.game_id) ?? RULES.budget;
      a.data.items.forEach((it, i) => {
        left -= it.cost;
        out.push({
          game_id: a.game_id, rules_version: a.rules_version, mode: a.mode, seq: a.seq, created_at: a.created_at,
          color: a.color === 'w' ? 'white' : 'black', guest_id: a.guest_id, source: 'preset',
          pick_no: null, side_pick_no: i + 1, piece: it.piece, cost: it.cost, squares: it.squares.join(' '),
          budget_left_after: left,
        });
      });
    }
  }
  return out;
}

// ----------------------------------------------------------------- CSV ---
export function toCsv(rows, cols) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) v = v.toISOString();
    else if (typeof v === 'object') v = JSON.stringify(v);
    else v = String(v);
    if (/^[=+\-@\t\r]/.test(v) && Number.isNaN(Number(v))) v = "'" + v; // spreadsheet formula guard
    return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}

const GAME_COLS = [
  'id', 'rules_version', 'rules_hash', 'mode', 'source', 'status', 'result', 'result_reason', 'ply',
  'white_guest_id', 'black_guest_id', 'white_name', 'black_name', 'first_drafter', 'white_army', 'black_army',
  'white_spent', 'black_spent', 'created_at', 'seated_at', 'play_started_at', 'ended_at', 'last_action_at', 'rematch_of',
];
const ACTION_COLS = [
  'game_id', 'rules_version', 'mode', 'seq', 'created_at', 'phase', 'type', 'color', 'guest_id', 'ply', 'piece',
  'from_sq', 'to_sq', 'squares', 'promotion', 'captured', 'notation', 'data',
];
const PURCHASE_COLS = [
  'game_id', 'rules_version', 'mode', 'seq', 'created_at', 'color', 'guest_id', 'source', 'pick_no', 'side_pick_no',
  'piece', 'cost', 'squares', 'budget_left_after',
];
const SIDE_COLS = [
  'game_id', 'rules_version', 'rules_hash', 'mode', 'source', 'status', 'result_reason', 'color', 'guest_id', 'name',
  'drafted_first', 'outcome', 'counted_for_balance', 'reached_play', 'plies', 'spent', 'budget_left', 'total_pieces',
  'army', ...BUYABLE_TYPES.map((t) => 'n_' + t),
];
const PIECE_COLS = [
  'type', 'name', 'cost', 'sides', 'sidesPicked', 'pickRatePct', 'gamesWithPiece', 'avgCopiesWhenPicked',
  'finishedSidesWithPiece', 'wins', 'losses', 'draws', 'winRatePct', 'scorePct', 'scoreWithoutPct',
];

function parseFilter(q) {
  const f = {};
  if (typeof q.rules === 'string' && q.rules && q.rules.length <= 40) f.rules = q.rules;
  if (typeof q.hash === 'string' && /^[0-9a-f]{8}$/.test(q.hash)) f.hash = q.hash;
  if (q.mode === 'draft' || q.mode === 'preset') f.mode = q.mode;
  for (const k of ['since', 'until']) {
    if (typeof q[k] === 'string' && !Number.isNaN(Date.parse(q[k]))) f[k] = new Date(q[k]).toISOString();
  }
  f.excludeForfeits = q.forfeits !== 'include';
  return f;
}

// -------------------------------------------------------------- routes ---
export function mountAdmin(app, store, { adminToken = process.env.ADMIN_TOKEN, logger = console } = {}) {
  const enabled = typeof adminToken === 'string' && adminToken.length > 0;
  const SESSION_MS = 7 * 86400_000;
  const WINDOW_MS = 15 * 60_000;
  const sign = (exp) => crypto.createHmac('sha256', adminToken).update('admin-session-v2:' + exp).digest('hex');
  const newSession = () => {
    const exp = Date.now() + SESSION_MS;
    return `${exp}.${sign(exp)}`;
  };
  const validSession = (v) => {
    const m = /^(\d{10,16})\.([a-f0-9]{64})$/.exec(v || '');
    return !!m && Number(m[1]) > Date.now() && safeEq(m[2], sign(m[1]));
  };

  // Failed logins AND failed bearer tokens share one per-IP limit.
  const attempts = new Map();
  const blocked = (ip) => {
    const a = attempts.get(ip);
    return !!a && Date.now() - a.t < WINDOW_MS && a.n >= 10;
  };
  const failed = (ip) => {
    const t = Date.now();
    let a = attempts.get(ip);
    if (!a || t - a.t > WINDOW_MS) a = { n: 0, t };
    a.n += 1;
    attempts.set(ip, a);
    if (attempts.size > 5000) for (const [k, v] of attempts) if (t - v.t > WINDOW_MS) attempts.delete(k);
  };

  const cookieOf = (req) => {
    const m = /(?:^|;\s*)dc_admin=([0-9]{10,16}\.[a-f0-9]{64})/.exec(req.headers.cookie || '');
    return m ? m[1] : null;
  };
  const hasSession = (req) => enabled && validSession(cookieOf(req));
  const requireAdmin = (req, res, next) => {
    if (!enabled) return res.status(503).json({ error: 'ADMIN_TOKEN is not set on the server.' });
    if (hasSession(req)) return next();
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return res.status(401).json({ error: 'unauthorized' });
    const ip = req.ip || 'unknown';
    if (blocked(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    if (safeEq(auth.slice(7), adminToken)) return next();
    failed(ip);
    return res.status(401).json({ error: 'unauthorized' });
  };
  const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
    logger.error('[admin]', e);
    res.status(500).json({ error: 'server_error' });
  });

  app.get('/api/admin/me', (req, res) => res.json({ enabled, admin: hasSession(req) }));

  app.post('/api/admin/login', (req, res) => {
    if (!enabled) return res.status(503).json({ error: 'ADMIN_TOKEN is not set on the server.' });
    const ip = req.ip || 'unknown';
    if (blocked(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
    const token = req.body?.token;
    if (typeof token !== 'string' || !safeEq(token, adminToken)) {
      failed(ip);
      return res.status(401).json({ error: 'Wrong token.' });
    }
    attempts.delete(ip);
    const secure = req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${newSession()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    res.json({ ok: true });
  });

  app.get('/api/admin/stats', requireAdmin, wrap(async (req, res) => {
    const filter = parseFilter(req.query);
    const games = await store.exportGames(filter);
    res.json({ filter, current: { version: RULES_VERSION, hash: RULES_HASH }, versions: await store.rulesVersions(), ...computeStats(games, filter) });
  }));

  app.get('/api/admin/game/:id', requireAdmin, wrap(async (req, res) => {
    const data = await store.loadGame(String(req.params.id));
    if (!data) return res.status(404).json({ error: 'not found' });
    res.json(data);
  }));

  app.get('/api/admin/export/:name', requireAdmin, wrap(async (req, res) => {
    const filter = parseFilter(req.query);
    const name = String(req.params.name);
    const stamp = new Date().toISOString().slice(0, 10);
    const tag = [filter.rules && 'v' + filter.rules, filter.mode].filter(Boolean).join('-');
    const send = (body, file, type) => {
      res.setHeader('Content-Type', type);
      res.setHeader('Content-Disposition', `attachment; filename="${file.replace('.', `${tag ? '-' + tag : ''}-${stamp}.`)}"`);
      res.send(body);
    };
    const csvType = 'text/csv; charset=utf-8';
    switch (name) {
      case 'games.csv': {
        const games = await store.exportGames(filter);
        const rows = games.map((g) => {
          const w = piecesOfSide(g, 'w');
          const b = piecesOfSide(g, 'b');
          const spent = g.doc?.engine?.draft?.spent || {};
          return { ...g, white_army: armyString(w), black_army: armyString(b), white_spent: spent.w, black_spent: spent.b };
        });
        return send(toCsv(rows, GAME_COLS), name, csvType);
      }
      case 'sides.csv':
        return send(toCsv(buildSides(await store.exportGames(filter), filter), SIDE_COLS), name, csvType);
      case 'piece_stats.csv':
        return send(toCsv(computeStats(await store.exportGames(filter), filter).pieces, PIECE_COLS), name, csvType);
      case 'purchases.csv': {
        const budgets = new Map((await store.exportGames(filter)).map((g) => [g.id, gameBudget(g)]));
        return send(toCsv(purchasesFrom(await store.exportActions(filter), budgets), PURCHASE_COLS), name, csvType);
      }
      case 'actions.csv':
        return send(toCsv(await store.exportActions(filter), ACTION_COLS), name, csvType);
      case 'feedback.csv':
        return send(toCsv(await store.exportFeedback(filter), ['id', 'game_id', 'guest_id', 'rating', 'comment', 'rules_version', 'mode', 'created_at']), name, csvType);
      case 'presence.csv':
        return send(toCsv(await store.exportPresence(filter), ['game_id', 'guest_id', 'color', 'event', 'created_at']), name, csvType);
      case 'full.json': {
        const games = await store.exportGames(filter);
        const actions = await store.exportActions(filter);
        const byGame = new Map(games.map((g) => [g.id, { ...g, actions: [] }]));
        for (const a of actions) byGame.get(a.game_id)?.actions.push(a);
        const body = JSON.stringify({ exportedAt: new Date().toISOString(), filter, versions: await store.rulesVersions(), games: [...byGame.values()] }, null, 1);
        return send(body, name, 'application/json; charset=utf-8');
      }
      default:
        return res.status(404).json({ error: 'unknown export' });
    }
  }));

  if (!enabled) logger.warn('[admin] ADMIN_TOKEN is not set — the owner dashboard and exports are disabled.');
}
