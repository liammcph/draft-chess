// ---------------------------------------------------------------------------
// Rules engine — pure functions over plain JSON state. Runs unchanged in the
// browser (move highlighting, tutorials, pass-and-play) and on the server
// (authoritative validation). Never mutates its inputs except where noted.
// ---------------------------------------------------------------------------
import {
  RULES, BOARD_FILES as W, BOARD_RANKS as H, BUYABLE_TYPES, PROMOTION_TYPES,
  PIECE_META, pieceCost, hashString,
} from './config.js';

export const N = W * H;
export const COLORS = ['w', 'b'];
const FILE_CHARS = 'abcdefghijklmnop'.slice(0, W);

export const fileOf = (i) => i % W;
export const rankOf = (i) => (i / W) | 0;
export const at = (f, r) => (f >= 0 && f < W && r >= 0 && r < H ? r * W + f : -1);
export const other = (c) => (c === 'w' ? 'b' : 'w');

export function sqName(i) {
  return FILE_CHARS[i % W] + (((i / W) | 0) + 1);
}
export function sqIndex(name) {
  if (typeof name !== 'string' || name.length < 2 || name.length > 3) return -1;
  const f = FILE_CHARS.indexOf(name[0]);
  if (f < 0) return -1;
  const rs = name.slice(1);
  if (!/^[1-9][0-9]?$/.test(rs)) return -1;
  const r = parseInt(rs, 10) - 1;
  return r >= 0 && r < H ? r * W + f : -1;
}

const ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL8 = [...ORTH, ...DIAG];
const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

const CENTER = new Set(RULES.centerSquares.map(sqIndex));
export const isCenter = (i) => CENTER.has(i);
export const squaresOf = (p) => (p.type === 'domino' ? [p.sq, p.sq2] : [p.sq]);
export const hunterRange = (p) => RULES.hunterBaseRange + (p.kills || 0) * RULES.hunterRangePerCapture;
const pawnStartRank = (color) => RULES.pawnRank[color] - 1;
const orthAdjacent = (a, b) => Math.abs(fileOf(a) - fileOf(b)) + Math.abs(rankOf(a) - rankOf(b)) === 1;
const fail = (error) => ({ ok: false, error });

// ---------------------------------------------------------------- state ----

export function emptyState() {
  return {
    phase: 'play', // draft | setup | play | over
    board: new Array(N).fill(null), // square -> piece id
    pieces: {}, // id -> { id, type, color, sq, sq2?, moved, kills?, hasDisk? }
    nextId: 1,
    disks: [], // thrown discus disks: { owner, color, sq }
    turn: 'w',
    ply: 0,
    halfmove: 0,
    ep: null, // en passant target { sq, pid, color }
    rep: {}, // position hash -> count since last irreversible move
    check: null, // color currently in check
    result: null, // { winner: 'w'|'b'|null, reason }
    last: null, // last action, for highlighting
    graveyard: [], // removed pieces { type, color }
    draft: null,
    startLayout: null,
  };
}

function initFields(p) {
  if (p.type === 'hunter') p.kills = p.kills || 0;
  else delete p.kills;
  if (p.type === 'discus') p.hasDisk = p.hasDisk !== false;
  else delete p.hasDisk;
}

export function addPiece(s, type, color, squares, extra) {
  const id = s.nextId++;
  const p = { id, type, color, sq: squares[0], moved: false };
  if (type === 'domino') p.sq2 = squares[1];
  if (extra) Object.assign(p, extra);
  initFields(p);
  s.pieces[id] = p;
  for (const q of squares) s.board[q] = id;
  return p;
}

function removePiece(s, id) {
  const q = s.pieces[id];
  if (!q) return null;
  for (const sq of squaresOf(q)) if (s.board[sq] === id) s.board[sq] = null;
  delete s.pieces[id];
  if (q.type === 'discus') s.disks = s.disks.filter((d) => d.owner !== id);
  if (s.graveyard) s.graveyard.push({ type: q.type, color: q.color });
  return q;
}

export function cloneState(s) {
  const pieces = {};
  for (const k in s.pieces) pieces[k] = { ...s.pieces[k] };
  return {
    ...s,
    board: s.board.slice(),
    pieces,
    disks: s.disks.map((d) => ({ ...d })),
    ep: s.ep ? { ...s.ep } : null,
    rep: { ...s.rep },
    graveyard: s.graveyard ? s.graveyard.slice() : [],
    draft: s.draft ? JSON.parse(JSON.stringify(s.draft)) : null,
    last: s.last ? JSON.parse(JSON.stringify(s.last)) : null,
    result: s.result ? { ...s.result } : null,
  };
}

// Lightweight clone for look-ahead (legality testing).
function searchClone(s) {
  const pieces = {};
  for (const k in s.pieces) pieces[k] = { ...s.pieces[k] };
  return {
    phase: s.phase, board: s.board.slice(), pieces, disks: s.disks.map((d) => ({ ...d })),
    ep: s.ep, turn: s.turn, ply: s.ply, halfmove: s.halfmove, graveyard: null,
  };
}

export function findKing(s, color) {
  for (const k in s.pieces) {
    const p = s.pieces[k];
    if (p.type === 'king' && p.color === color) return p;
  }
  return null;
}

export function pieceAt(s, i) {
  const id = i >= 0 ? s.board[i] : null;
  return id == null ? null : s.pieces[id];
}

// ---------------------------------------------------------------- Medusa ---

/** Ids of pieces currently frozen by an adjacent enemy Medusa (kings are immune). */
export function frozenSet(s) {
  const fr = new Set();
  for (const k in s.pieces) {
    const m = s.pieces[k];
    if (m.type !== 'medusa') continue;
    const f0 = fileOf(m.sq), r0 = rankOf(m.sq);
    for (const [df, dr] of ALL8) {
      const t = at(f0 + df, r0 + dr);
      if (t < 0) continue;
      const id = s.board[t];
      if (id == null) continue;
      const q = s.pieces[id];
      if (q.color !== m.color && q.type !== 'king') fr.add(q.id);
    }
  }
  return fr;
}

// ------------------------------------------------------- move generation ---
// A move: { pid, from, to, caps:[enemy ids removed], ...flags }
//   flags: promo, ep, dbl (pawn double step), throw (discus), pickup (discus),
//          self + blast + friendly (bomber explosion), pivot (domino)

function mk(p, from, to, extra) {
  const m = { pid: p.id, from, to, caps: [] };
  if (extra) Object.assign(m, extra);
  return m;
}

function genSlide(s, p, dirs, max, canCapture, out, capOnly) {
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  for (const [df, dr] of dirs) {
    for (let k = 1; k <= max; k++) {
      const t = at(f0 + df * k, r0 + dr * k);
      if (t < 0) break;
      const id = s.board[t];
      if (id == null) {
        if (!capOnly) out.push(mk(p, p.sq, t));
        continue;
      }
      if (canCapture && s.pieces[id].color !== p.color) out.push(mk(p, p.sq, t, { caps: [id] }));
      break;
    }
  }
}

function genSteps(s, p, deltas, canCapture, out, capOnly) {
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  for (const [df, dr] of deltas) {
    const t = at(f0 + df, r0 + dr);
    if (t < 0) continue;
    const id = s.board[t];
    if (id == null) {
      if (!capOnly) out.push(mk(p, p.sq, t));
    } else if (canCapture && s.pieces[id].color !== p.color) {
      out.push(mk(p, p.sq, t, { caps: [id] }));
    }
  }
}

function genPawn(s, p, out, capOnly) {
  const dir = p.color === 'w' ? 1 : -1;
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  const lastRank = p.color === 'w' ? H - 1 : 0;
  const add = (m) => {
    if (!capOnly && rankOf(m.to) === lastRank) for (const t of PROMOTION_TYPES) out.push({ ...m, promo: t });
    else out.push(m);
  };
  if (!capOnly) {
    const t1 = at(f0, r0 + dir);
    if (t1 >= 0 && s.board[t1] == null) {
      add(mk(p, p.sq, t1));
      if (!p.moved && r0 === pawnStartRank(p.color)) {
        const t2 = at(f0, r0 + 2 * dir);
        if (t2 >= 0 && s.board[t2] == null && rankOf(t2) !== lastRank) out.push(mk(p, p.sq, t2, { dbl: true }));
      }
    }
  }
  for (const df of [-1, 1]) {
    const t = at(f0 + df, r0 + dir);
    if (t < 0) continue;
    const id = s.board[t];
    if (id != null) {
      if (s.pieces[id].color !== p.color) add(mk(p, p.sq, t, { caps: [id] }));
    } else if (s.ep && s.ep.sq === t && s.ep.color !== p.color) {
      const victim = s.pieces[s.ep.pid];
      if (victim && victim.type === 'pawn') out.push(mk(p, p.sq, t, { caps: [victim.id], ep: true }));
    }
  }
}

// 1. Bomber: rook moves limited to 1–3 squares. Capturing explodes it: the
//    Bomber, its target and whatever stands one square beyond the target (in
//    the direction of travel, friend or foe) are all removed.
function genBomber(s, p, out, capOnly) {
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  for (const [df, dr] of ORTH) {
    for (let k = 1; k <= RULES.bomberRange; k++) {
      const t = at(f0 + df * k, r0 + dr * k);
      if (t < 0) break;
      const id = s.board[t];
      if (id == null) {
        if (!capOnly) out.push(mk(p, p.sq, t));
        continue;
      }
      const q = s.pieces[id];
      if (q.color !== p.color) {
        const caps = [id], friendly = [], blast = [t];
        const b = at(f0 + df * (k + 1), r0 + dr * (k + 1));
        if (b >= 0) {
          blast.push(b);
          const zid = s.board[b];
          if (zid != null && zid !== id) {
            if (s.pieces[zid].color === p.color) {
              if (RULES.bomberFriendlyFire) friendly.push(zid);
            } else caps.push(zid);
          }
        }
        out.push(mk(p, p.sq, t, { caps, friendly, self: true, blast }));
      }
      break;
    }
  }
}

// 3. Discus: steps like a king but cannot capture by moving. While holding its
//    disk it may instead throw it exactly two squares in any direction (the
//    first square is jumped). Landing on an enemy captures it. The disk stays
//    where it lands; the Discus picks it up by stepping onto that square.
function genDiscus(s, p, out, capOnly) {
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  if (!capOnly) {
    for (const [df, dr] of ALL8) {
      const t = at(f0 + df, r0 + dr);
      if (t < 0 || s.board[t] != null) continue;
      const pickup = s.disks.some((d) => d.owner === p.id && d.sq === t);
      out.push(mk(p, p.sq, t, pickup ? { pickup: true } : undefined));
    }
  }
  if (p.hasDisk) {
    const dist = RULES.discusThrowDistance;
    for (const [df, dr] of ALL8) {
      const t = at(f0 + df * dist, r0 + dr * dist);
      if (t < 0) continue;
      const id = s.board[t];
      if (id != null) {
        if (s.pieces[id].color !== p.color) out.push(mk(p, p.sq, t, { caps: [id], throw: true }));
      } else if (!capOnly && RULES.discusThrowAtEmpty) {
        out.push(mk(p, p.sq, t, { throw: true }));
      }
    }
  }
}

// 5. Skirmisher: one step forward or backward (never capturing), captures one
//    square diagonally forward. Never promotes.
function genSkirmisher(s, p, out, capOnly) {
  const dir = p.color === 'w' ? 1 : -1;
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  if (!capOnly) {
    for (const d of [dir, -dir]) {
      const t = at(f0, r0 + d);
      if (t >= 0 && s.board[t] == null) out.push(mk(p, p.sq, t));
    }
    if (RULES.skirmisherDoubleStep && !p.moved) {
      const t1 = at(f0, r0 + dir), t2 = at(f0, r0 + 2 * dir);
      if (t1 >= 0 && t2 >= 0 && s.board[t1] == null && s.board[t2] == null) out.push(mk(p, p.sq, t2));
    }
  }
  for (const df of [-1, 1]) {
    const t = at(f0 + df, r0 + dir);
    if (t < 0) continue;
    const id = s.board[t];
    if (id != null && s.pieces[id].color !== p.color) out.push(mk(p, p.sq, t, { caps: [id] }));
  }
}

// 6. Warden: king moves, plus two squares straight (no jumping).
function genWarden(s, p, out, capOnly) {
  genSteps(s, p, ALL8, true, out, capOnly);
  const f0 = fileOf(p.sq), r0 = rankOf(p.sq);
  for (const [df, dr] of ORTH) {
    const mid = at(f0 + df, r0 + dr), t = at(f0 + 2 * df, r0 + 2 * dr);
    if (t < 0 || s.board[mid] != null) continue;
    const id = s.board[t];
    if (id == null) {
      if (!capOnly) out.push(mk(p, p.sq, t));
    } else if (s.pieces[id].color !== p.color) out.push(mk(p, p.sq, t, { caps: [id] }));
  }
}

// 8. Domino: occupies two squares. One half swings around the other half,
//    either a quarter turn (changing direction) or a half turn (rolling one
//    square along its length). Every square the swinging half passes over
//    must be empty; a half turn may swing over either side. The landing
//    square may hold an enemy, which is captured.
function genDomino(s, p, out, capOnly) {
  for (const [mvSq, pvSq] of [[p.sq, p.sq2], [p.sq2, p.sq]]) {
    const mf = fileOf(mvSq), mr = rankOf(mvSq), pf = fileOf(pvSq), pr = rankOf(pvSq);
    const df = mf - pf, dr = mr - pr;
    const perps = df !== 0 ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]];
    const land = (t, pivot) => {
      const id = s.board[t];
      if (id != null) {
        if (s.pieces[id].color !== p.color) out.push(mk(p, mvSq, t, { caps: [id], pivot }));
      } else if (!capOnly) out.push(mk(p, mvSq, t, { pivot }));
    };
    if (RULES.dominoQuarterTurns) {
      for (const [qf, qr] of perps) {
        const t = at(pf + qf, pr + qr);
        if (t < 0) continue;
        const corner = at(mf + qf, mr + qr);
        if (corner < 0 || s.board[corner] != null) continue;
        land(t, { around: pvSq, turn: 90, sweep: [corner] });
      }
    }
    const t = at(pf - df, pr - dr);
    if (t >= 0) {
      for (const [qf, qr] of perps) {
        const a = at(mf + qf, mr + qr), b = at(pf + qf, pr + qr), c = at(pf - df + qf, pr - dr + qr);
        if (a < 0 || b < 0 || c < 0) continue;
        if (s.board[a] == null && s.board[b] == null && s.board[c] == null) {
          land(t, { around: pvSq, turn: 180, sweep: [a, b, c] });
          break;
        }
      }
    }
  }
}

/** Pseudo-legal moves of one piece (ignores check and freezing). */
export function genMoves(s, p, out = [], capOnly = false) {
  switch (p.type) {
    case 'king': genSteps(s, p, ALL8, true, out, capOnly); break;
    case 'queen': genSlide(s, p, ALL8, 99, true, out, capOnly); break;
    case 'rook': genSlide(s, p, ORTH, 99, true, out, capOnly); break;
    case 'bishop': genSlide(s, p, DIAG, 99, true, out, capOnly); break;
    case 'knight': genSteps(s, p, KNIGHT, true, out, capOnly); break;
    case 'pawn': genPawn(s, p, out, capOnly); break;
    case 'bomber': genBomber(s, p, out, capOnly); break;
    // 2. Centurion: king moves; queen moves when it starts on a center square.
    case 'centurion':
      if (CENTER.has(p.sq)) genSlide(s, p, ALL8, 99, true, out, capOnly);
      else genSteps(s, p, ALL8, true, out, capOnly);
      break;
    case 'discus': genDiscus(s, p, out, capOnly); break;
    // 4. Medusa: queen moves, never captures (its power is freezing).
    case 'medusa': if (!capOnly) genSlide(s, p, ALL8, 99, false, out, false); break;
    case 'skirmisher': genSkirmisher(s, p, out, capOnly); break;
    case 'warden': genWarden(s, p, out, capOnly); break;
    // 7. Hunter: bishop moves with range 2, +1 for every capture it makes.
    case 'hunter': genSlide(s, p, DIAG, hunterRange(p), true, out, capOnly); break;
    case 'domino': genDomino(s, p, out, capOnly); break;
    default: break;
  }
  return out;
}

export function pseudoMovesFor(s, pid) {
  const p = s.pieces[pid];
  return p ? genMoves(s, p, []) : [];
}

/** Mutates s. Returns true when the move is irreversible (resets 50-move count). */
export function applyMoveRaw(s, m) {
  const p = s.pieces[m.pid];
  const wasType = p.type;
  const wasPawn = wasType === 'pawn';
  for (const id of m.caps) removePiece(s, id);
  if (m.friendly) for (const id of m.friendly) removePiece(s, id);
  if (m.self) {
    removePiece(s, p.id);
  } else if (m.throw) {
    p.hasDisk = false;
    p.moved = true;
    s.disks.push({ owner: p.id, color: p.color, sq: m.to });
  } else {
    if (p.type === 'domino') {
      s.board[p.sq] = null;
      s.board[p.sq2] = null;
      p.sq = m.pivot.around;
      p.sq2 = m.to;
      s.board[p.sq] = p.id;
      s.board[p.sq2] = p.id;
    } else {
      s.board[p.sq] = null;
      p.sq = m.to;
      s.board[m.to] = p.id;
    }
    p.moved = true;
    if (m.pickup) {
      const k = s.disks.findIndex((d) => d.owner === p.id && d.sq === m.to);
      if (k >= 0) s.disks.splice(k, 1);
      p.hasDisk = true;
    }
    if (m.promo) {
      p.type = m.promo;
      initFields(p);
    }
    if (wasType === 'hunter' && m.caps.length) p.kills = (p.kills || 0) + m.caps.length;
  }
  s.ep = m.dbl ? { sq: (m.from + m.to) / 2, pid: p.id, color: p.color } : null;
  const irreversible = wasPawn || m.caps.length > 0 || !!(m.friendly && m.friendly.length) || !!m.self;
  s.halfmove = irreversible ? 0 : s.halfmove + 1;
  s.turn = other(s.turn);
  s.ply += 1;
  return irreversible;
}

/** Is `color`'s king capturable (directly or by a Bomber blast) by a non-frozen enemy piece? */
export function kingThreatened(s, color) {
  const king = findKing(s, color);
  if (!king) return false;
  const frozen = RULES.frozenPiecesGiveCheck ? null : frozenSet(s);
  const buf = [];
  for (const k in s.pieces) {
    const q = s.pieces[k];
    if (q.color === color || (frozen && frozen.has(q.id))) continue;
    buf.length = 0;
    genMoves(s, q, buf, true);
    for (const m of buf) if (m.caps.includes(king.id)) return true;
  }
  return false;
}

/** All legal moves for `color` (default: side to move). */
export function legalMoves(s, color = s.turn) {
  if (s.phase !== 'play') return [];
  const frozen = frozenSet(s);
  const out = [];
  const buf = [];
  for (const k in s.pieces) {
    const p = s.pieces[k];
    if (p.color !== color || frozen.has(p.id)) continue;
    buf.length = 0;
    genMoves(s, p, buf, false);
    for (const m of buf) {
      if (m.friendly && m.friendly.some((id) => s.pieces[id] && s.pieces[id].type === 'king')) continue;
      if (m.caps.some((id) => s.pieces[id] && s.pieces[id].type === 'king')) continue;
      const n = searchClone(s);
      applyMoveRaw(n, m);
      if (kingThreatened(n, color)) continue;
      out.push(m);
    }
  }
  return out;
}

function positionKey(s) {
  let k = s.turn;
  for (let i = 0; i < N; i++) {
    const id = s.board[i];
    if (id == null) { k += '.'; continue; }
    const p = s.pieces[id];
    const L = PIECE_META[p.type].letter;
    k += p.color === 'w' ? L : L.toLowerCase();
    if (p.type === 'hunter') k += p.kills;
    else if (p.type === 'discus') k += p.hasDisk ? '1' : '0';
    else if (p.type === 'domino') {
      const o = p.sq === i ? p.sq2 : p.sq; // which way the other half lies
      k += o === i + 1 ? 'r' : o === i - 1 ? 'l' : o > i ? 'u' : 'd';
    }
  }
  if (s.disks.length) {
    k += '|' + s.disks.map((d) => `${d.sq}:${s.pieces[d.owner] ? s.pieces[d.owner].sq : '?'}`).sort().join(',');
  }
  if (s.ep) k += '|e' + s.ep.sq;
  return hashString(k) + k.length.toString(36);
}

function insufficientMaterial(s) {
  const rest = Object.values(s.pieces).filter((p) => p.type !== 'king');
  // Kings and Medusas can never give check, so nobody can ever be mated.
  if (rest.every((p) => p.type === 'medusa')) return true;
  if (rest.length === 1 && ['bishop', 'knight', 'hunter'].includes(rest[0].type)) return true;
  return false;
}

function evaluateEnd(s, key) {
  const wk = findKing(s, 'w'), bk = findKing(s, 'b');
  if (!wk || !bk) return { winner: wk ? 'w' : bk ? 'b' : null, reason: 'king_destroyed' };
  if (legalMoves(s).length === 0) {
    return s.check ? { winner: other(s.turn), reason: 'checkmate' } : { winner: null, reason: 'stalemate' };
  }
  if (insufficientMaterial(s)) return { winner: null, reason: 'insufficient_material' };
  if (s.halfmove >= RULES.fiftyMoveRulePlies) return { winner: null, reason: 'fifty_move_rule' };
  if ((s.rep[key] || 0) >= RULES.repetitionLimit) return { winner: null, reason: 'threefold_repetition' };
  return null;
}

function moveKind(p, m) {
  if (m.throw) return 'throw';
  if (m.self) return 'explode';
  if (p.type === 'domino') return 'pivot';
  if (m.ep) return 'en_passant';
  if (m.caps.length) return 'capture';
  return 'move';
}

function notation(s0, m, s) {
  const p = s0.pieces[m.pid];
  const L = p.type === 'pawn' ? '' : PIECE_META[p.type].letter;
  const cap = m.caps.length > 0;
  let n = m.throw
    ? `${L}${sqName(m.from)}>${cap ? 'x' : ''}${sqName(m.to)}`
    : `${L}${sqName(m.from)}${cap ? 'x' : '-'}${sqName(m.to)}`;
  if (m.ep) n += ' e.p.';
  if (m.promo) n += '=' + PIECE_META[m.promo].letter;
  if (m.self) n += '*';
  if (m.pickup) n += '^';
  if (s.result && s.result.reason === 'checkmate') n += '#';
  else if (s.check) n += '+';
  return n;
}

/**
 * Validate and play a move. input: { from: 'e3', to: 'e5', promo?: 'queen' }.
 * For the Domino, `from` may be either of its squares; `to` is the landing square.
 * Returns { ok, state, record } or { ok:false, error }.
 */
export function playMove(s0, input) {
  if (!s0 || s0.phase !== 'play') return fail('not_in_play');
  if (!input || typeof input !== 'object') return fail('bad_input');
  const from = sqIndex(input.from), to = sqIndex(input.to);
  if (from < 0 || to < 0) return fail('bad_square');
  const pid = s0.board[from];
  if (pid == null) return fail('no_piece');
  if (s0.pieces[pid].color !== s0.turn) return fail('not_your_turn');
  const cands = legalMoves(s0).filter((m) => m.pid === pid && m.to === to);
  if (!cands.length) return fail('illegal_move');
  let m = cands[0];
  if (cands.some((c) => c.promo)) {
    if (!input.promo) return fail('promotion_required');
    m = cands.find((c) => c.promo === input.promo);
    if (!m) return fail('bad_promotion');
  }
  const p0 = s0.pieces[pid];
  const s = cloneState(s0);
  const irreversible = applyMoveRaw(s, m);
  if (irreversible) s.rep = {};
  const key = positionKey(s);
  s.rep[key] = (s.rep[key] || 0) + 1;
  s.check = kingThreatened(s, s.turn) ? s.turn : null;
  const result = evaluateEnd(s, key);
  if (result) {
    s.result = result;
    s.phase = 'over';
    s.endedInPhase = 'play';
  }
  const kind = moveKind(p0, m);
  s.last = {
    kind, color: p0.color, type: p0.type,
    from: p0.type === 'domino' ? [p0.sq, p0.sq2] : [m.from],
    to: p0.type === 'domino' ? [m.pivot.around, m.to] : [m.to],
    blast: m.blast ? m.blast.slice() : null,
  };
  const desc = (id) => {
    const q = s0.pieces[id];
    return { type: q.type, color: q.color, squares: squaresOf(q).map(sqName) };
  };
  const moved = s.pieces[pid];
  const record = {
    ply: s.ply,
    color: p0.color,
    piece: p0.type,
    kind,
    from: sqName(m.from),
    to: sqName(m.to),
    promo: m.promo || null,
    captured: m.caps.map(desc),
    friendlyFire: (m.friendly || []).map(desc),
    blast: m.blast ? m.blast.map(sqName) : null,
    pickup: !!m.pickup,
    pivot: m.pivot
      ? {
        around: sqName(m.pivot.around), turn: m.pivot.turn, sweep: m.pivot.sweep.map(sqName),
        fromSquares: [sqName(p0.sq), sqName(p0.sq2)], toSquares: [sqName(m.pivot.around), sqName(m.to)],
      }
      : null,
    hunterRange: moved && moved.type === 'hunter' ? hunterRange(moved) : null,
    check: !!s.check,
    notation: notation(s0, m, s),
  };
  return { ok: true, state: s, record, move: m };
}

/** End the game for a non-board reason (resign, draw agreement, abandonment...). */
export function endGame(s0, winner, reason) {
  const s = cloneState(s0);
  s.endedInPhase = s0.phase;
  s.phase = 'over';
  s.result = { winner, reason };
  return s;
}

// ------------------------------------------------------------ setup/draft --

export function newGameState(mode, firstDrafter = 'w') {
  const s = emptyState();
  for (let f = 0; f < W; f++) addPiece(s, 'pawn', 'w', [at(f, RULES.pawnRank.w - 1)]);
  for (let f = 0; f < W; f++) addPiece(s, 'pawn', 'b', [at(f, RULES.pawnRank.b - 1)]);
  addPiece(s, 'king', 'w', [sqIndex(RULES.kingSquare.w)]);
  addPiece(s, 'king', 'b', [sqIndex(RULES.kingSquare.b)]);
  const preset = mode === 'preset';
  s.phase = preset ? 'setup' : 'draft';
  s.draft = {
    budget: RULES.budget,
    spent: { w: 0, b: 0 },
    count: { w: 0, b: 0 },
    done: { w: false, b: false },
    auto: { w: false, b: false },
    turn: preset ? null : firstDrafter,
    first: preset ? null : firstDrafter,
    picks: 0,
  };
  return s;
}

const ZONES = {
  w: RULES.deployRanks.w.flatMap((r) => Array.from({ length: W }, (_, f) => at(f, r - 1))),
  b: RULES.deployRanks.b.flatMap((r) => Array.from({ length: W }, (_, f) => at(f, r - 1))),
};
const ZONE_SETS = { w: new Set(ZONES.w), b: new Set(ZONES.b) };
export const deployZone = (color) => ZONES[color].slice();
export const inZone = (color, i) => ZONE_SETS[color].has(i);

/** Square sets (arrays of indices) where `type` could be placed right now. */
export function placementOptions(s, color, type) {
  const free = ZONES[color].filter((i) => s.board[i] == null);
  if (type !== 'domino') return free.map((i) => [i]);
  const set = new Set(free);
  const out = [];
  for (const i of free) {
    const right = at(fileOf(i) + 1, rankOf(i)), up = at(fileOf(i), rankOf(i) + 1);
    if (right >= 0 && set.has(right)) out.push([i, right]);
    if (up >= 0 && set.has(up)) out.push([i, up]);
  }
  return out;
}

export const budgetLeft = (s, color) => s.draft.budget - s.draft.spent[color];

export function affordableTypes(s, color) {
  const left = budgetLeft(s, color);
  return BUYABLE_TYPES.filter((t) => pieceCost(t) <= left && placementOptions(s, color, t).length > 0);
}
export const canPlaceAny = (s, color) => affordableTypes(s, color).length > 0;

function validPlacement(s, color, type, squares) {
  const need = type === 'domino' ? 2 : 1;
  if (squares.length !== need) return false;
  for (const q of squares) if (q < 0 || !inZone(color, q) || s.board[q] != null) return false;
  return need === 1 || orthAdjacent(squares[0], squares[1]);
}

function advanceDraft(s) {
  const d = s.draft;
  const events = [];
  for (const c of COLORS) {
    if (!d.done[c] && !canPlaceAny(s, c)) {
      d.done[c] = true;
      d.auto[c] = true;
      events.push({ type: 'draft_auto_done', color: c, budgetLeft: budgetLeft(s, c) });
    }
  }
  if (d.done.w && d.done.b) {
    d.turn = null;
    startPlay(s);
    events.push({ type: 'play_start' });
  } else if (d.done[d.turn]) {
    d.turn = other(d.turn);
  }
  return events;
}

/** Draft: place one purchased piece. squareNames: ['c1'] or ['c1','d1'] for the Domino. */
export function draftPlace(s0, color, type, squareNames) {
  if (!s0 || s0.phase !== 'draft') return fail('not_drafting');
  const d = s0.draft;
  if (d.done[color]) return fail('already_done');
  if (d.turn !== color) return fail('not_your_turn');
  if (!BUYABLE_TYPES.includes(type)) return fail('bad_piece');
  const cost = pieceCost(type);
  if (cost > budgetLeft(s0, color)) return fail('cannot_afford');
  if (!Array.isArray(squareNames) || squareNames.length > 2) return fail('bad_square');
  const squares = squareNames.map(sqIndex);
  if (!validPlacement(s0, color, type, squares)) return fail('bad_square');
  const s = cloneState(s0);
  addPiece(s, type, color, squares);
  s.draft.spent[color] += cost;
  s.draft.count[color] += 1;
  s.draft.picks += 1;
  s.last = { kind: 'place', color, type, from: [], to: squares.slice() };
  const record = {
    piece: type, cost, squares: squares.map(sqName),
    budgetLeft: budgetLeft(s, color), pick: s.draft.picks, sidePick: s.draft.count[color],
  };
  s.draft.turn = other(color);
  const events = advanceDraft(s);
  return { ok: true, state: s, record, events };
}

/** Draft: declare that you are finished buying. */
export function draftDone(s0, color) {
  if (!s0 || s0.phase !== 'draft') return fail('not_drafting');
  if (s0.draft.done[color]) return fail('already_done');
  if (s0.draft.turn !== color) return fail('not_your_turn');
  const s = cloneState(s0);
  s.draft.done[color] = true;
  s.draft.turn = other(color);
  const record = { budgetLeft: budgetLeft(s, color) };
  const events = advanceDraft(s);
  return { ok: true, state: s, record, events };
}

/** Relative (White-perspective) square name -> absolute index for `color`. */
export function mirrorSquare(name, color) {
  const i = sqIndex(name);
  if (i < 0) return -1;
  return color === 'w' ? i : at(fileOf(i), H - 1 - rankOf(i));
}

/**
 * Validate a preset army. items: [{ type, squares: ['c1'] | ['c1','d1'] }] written
 * from White's point of view (ranks 1–2); mirrored for Black.
 */
export function validateArmy(s, color, items) {
  if (!Array.isArray(items) || items.length > ZONES[color].length) return fail('bad_army');
  const used = new Set();
  const placements = [];
  let cost = 0;
  for (const it of items) {
    if (!it || typeof it !== 'object' || !BUYABLE_TYPES.includes(it.type) || !Array.isArray(it.squares)) return fail('bad_army');
    const need = it.type === 'domino' ? 2 : 1;
    if (it.squares.length !== need) return fail('bad_army');
    const sqs = it.squares.map((n) => mirrorSquare(n, color));
    for (const q of sqs) {
      if (q < 0 || !inZone(color, q) || s.board[q] != null || used.has(q)) return fail('bad_square');
      used.add(q);
    }
    if (need === 2 && !orthAdjacent(sqs[0], sqs[1])) return fail('bad_square');
    cost += pieceCost(it.type);
    placements.push({ type: it.type, squares: sqs });
  }
  if (cost > RULES.budget) return fail('over_budget');
  return { ok: true, placements, cost };
}

/** Preset mode: place both validated armies and begin play. */
export function applyArmies(s0, armies) {
  const s = cloneState(s0);
  for (const c of COLORS) {
    for (const pl of armies[c]) {
      addPiece(s, pl.type, c, pl.squares);
      s.draft.spent[c] += pieceCost(pl.type);
      s.draft.count[c] += 1;
    }
  }
  s.draft.done = { w: true, b: true };
  startPlay(s);
  return s;
}

export function startPlay(s) {
  s.phase = 'play';
  s.turn = 'w';
  s.ply = 0;
  s.halfmove = 0;
  s.ep = null;
  s.last = null;
  s.rep = {};
  s.startLayout = layoutOf(s);
  const key = positionKey(s);
  s.rep[key] = 1;
  s.check = kingThreatened(s, 'w') ? 'w' : null;
  const res = evaluateEnd(s, key);
  if (res) {
    s.result = res;
    s.phase = 'over';
    s.endedInPhase = 'play';
  }
  return s;
}

export function layoutOf(s) {
  return Object.values(s.pieces)
    .sort((a, b) => a.id - b.id)
    .map((p) => ({ type: p.type, color: p.color, squares: squaresOf(p).map(sqName) }));
}

/** Rebuild the play-phase starting position from a stored layout (for replays). */
export function stateFromLayout(layout) {
  const s = emptyState();
  for (const it of layout) addPiece(s, it.type, it.color, it.squares.map(sqIndex));
  return startPlay(s);
}

/** Build an arbitrary position (tutorials, diagrams). list: [color, type, 'e4' | ['c4','d4'], extra?] */
export function positionFromPieces(list, opts = {}) {
  const s = emptyState();
  for (const [color, type, sq, extra] of list) {
    const squares = Array.isArray(sq) ? sq.map(sqIndex) : [sqIndex(sq)];
    const p = addPiece(s, type, color, squares, extra);
    if (type === 'pawn' && rankOf(p.sq) !== pawnStartRank(color)) p.moved = true;
  }
  s.phase = 'play';
  s.turn = opts.turn || 'w';
  s.rep = { [positionKey(s)]: 1 };
  s.check = kingThreatened(s, s.turn) ? s.turn : null;
  return s;
}

/** Replay a list of move inputs from a start layout; returns every intermediate state. */
export function replay(layout, moves) {
  const states = [stateFromLayout(layout)];
  for (const mv of moves) {
    const r = playMove(states[states.length - 1], mv);
    if (!r.ok) break;
    states.push(r.state);
  }
  return states;
}
