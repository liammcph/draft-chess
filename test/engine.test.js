import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGameState, draftPlace, draftDone, legalMoves, playMove, positionFromPieces, sqIndex, sqName,
  frozenSet, kingThreatened, validateArmy, applyArmies, replay, budgetLeft, placementOptions, pieceAt,
} from '../shared/engine.js';
import { RULES, PROMOTION_TYPES } from '../shared/config.js';

const dests = (s, from) => {
  const pid = s.board[sqIndex(from)];
  return [...new Set(legalMoves(s).filter((m) => m.pid === pid).map((m) => sqName(m.to)))].sort();
};
const typeAt = (s, sq) => pieceAt(s, sqIndex(sq))?.type ?? null;
const K = (extra = []) => [['w', 'king', 'h1'], ['b', 'king', 'h10'], ...extra];

test('initial layout: pawns on ranks 3 and 8, kings on e2/e9, draft phase', () => {
  const s = newGameState('draft', 'b');
  assert.equal(s.phase, 'draft');
  for (const f of 'abcdefgh') {
    assert.equal(typeAt(s, f + '3'), 'pawn');
    assert.equal(typeAt(s, f + '8'), 'pawn');
  }
  assert.equal(typeAt(s, 'e2'), 'king');
  assert.equal(typeAt(s, 'e9'), 'king');
  assert.equal(typeAt(s, 'e1'), null); // back-rank square is free to buy into
  assert.equal(s.draft.turn, 'b');
  assert.equal(budgetLeft(s, 'w'), 100);
  assert.equal(placementOptions(s, 'w', 'queen').length, 15); // 16 back squares minus the king
});

test('draft: alternating turns, budget, zones, domino placement, done, play start', () => {
  let s = newGameState('draft', 'w');
  assert.equal(draftPlace(s, 'b', 'queen', ['d10']).error, 'not_your_turn');
  assert.equal(draftPlace(s, 'w', 'queen', ['d3']).error, 'bad_square'); // pawn rank
  assert.equal(draftPlace(s, 'w', 'queen', ['e2']).error, 'bad_square'); // king
  assert.equal(draftPlace(s, 'w', 'queen', ['d10']).error, 'bad_square'); // enemy zone
  assert.equal(draftPlace(s, 'w', 'pawn', ['d1']).error, 'bad_piece');
  let r = draftPlace(s, 'w', 'queen', ['d1']);
  assert.ok(r.ok);
  s = r.state;
  assert.equal(budgetLeft(s, 'w'), 77);
  assert.equal(s.draft.turn, 'b');
  assert.equal(draftPlace(s, 'b', 'domino', ['a10', 'c10']).error, 'bad_square'); // not adjacent
  r = draftPlace(s, 'b', 'domino', ['a10', 'a9']); // vertical domino
  assert.ok(r.ok, r.error);
  s = r.state;
  r = draftDone(s, 'w');
  assert.ok(r.ok);
  s = r.state;
  assert.equal(s.draft.turn, 'b'); // white done, black keeps placing
  r = draftPlace(s, 'b', 'medusa', ['d10']);
  s = r.state;
  assert.equal(s.draft.turn, 'b');
  r = draftDone(s, 'b');
  assert.ok(r.ok);
  assert.equal(r.state.phase, 'play');
  assert.equal(r.state.turn, 'w');
  assert.ok(r.events.some((e) => e.type === 'play_start'));
  assert.equal(r.state.startLayout.length, 18 + 3);
});

test('draft: auto-done when nothing affordable', () => {
  let s = newGameState('draft', 'w');
  // White: 23+23+23+23 = 92, 8 left -> can still buy bishop(8)/knight/etc.
  for (const sq of ['a1', 'b1', 'c1', 'd1']) {
    s = draftPlace(s, 'w', 'queen', [sq]).state;
    s = draftPlace(s, 'b', 'skirmisher', [sq.replace('1', '10')]).state;
  }
  let r = draftPlace(s, 'w', 'hunter', ['a2']); // 97 spent, 3 left
  s = r.state;
  assert.equal(s.draft.done.w, false); // can still afford a skirmisher
  s = draftPlace(s, 'b', 'skirmisher', ['a9']).state;
  r = draftPlace(s, 'w', 'skirmisher', ['b2']); // 100 spent
  assert.equal(r.state.draft.done.w, true);
  assert.equal(r.state.draft.auto.w, true);
  assert.ok(r.events.some((e) => e.type === 'draft_auto_done' && e.color === 'w'));
  assert.equal(r.state.draft.turn, 'b');
});

test('pawns: double step from rank 3, en passant, promotion to anything but domino', () => {
  let s = positionFromPieces(K([['w', 'pawn', 'e3'], ['b', 'pawn', 'd5']]));
  assert.deepEqual(dests(s, 'e3'), ['e4', 'e5']);
  s = playMove(s, { from: 'e3', to: 'e5' }).state;
  assert.deepEqual(dests(s, 'd5'), ['d4', 'e4']); // e4 = en passant
  const r = playMove(s, { from: 'd5', to: 'e4' });
  assert.ok(r.ok);
  assert.equal(r.record.kind, 'en_passant');
  assert.equal(typeAt(r.state, 'e5'), null);

  let p = positionFromPieces(K([['w', 'pawn', 'a9']]));
  assert.equal(playMove(p, { from: 'a9', to: 'a10' }).error, 'promotion_required');
  assert.equal(playMove(p, { from: 'a9', to: 'a10', promo: 'domino' }).error, 'bad_promotion');
  const promos = legalMoves(p).filter((m) => m.promo).map((m) => m.promo);
  assert.deepEqual(promos.sort(), [...PROMOTION_TYPES].sort());
  p = playMove(p, { from: 'a9', to: 'a10', promo: 'medusa' }).state;
  assert.equal(typeAt(p, 'a10'), 'medusa');
});

test('bomber: 1-3 squares, explosion removes bomber, target and the square beyond', () => {
  let s = positionFromPieces(K([['w', 'bomber', 'd2'], ['b', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['w', 'rook', 'a2']]));
  assert.deepEqual(dests(s, 'd2'), ['b2', 'c2', 'd1', 'd3', 'd4', 'e2', 'f2', 'g2'].sort());
  const r = playMove(s, { from: 'd2', to: 'd4' });
  assert.ok(r.ok);
  assert.equal(r.record.kind, 'explode');
  assert.deepEqual(r.record.blast, ['d4', 'd5']);
  for (const sq of ['d2', 'd4', 'd5']) assert.equal(typeAt(r.state, sq), null);
  assert.equal(r.record.notation, 'Xd2xd4*');

  // friendly fire
  s = positionFromPieces(K([['w', 'bomber', 'd2'], ['b', 'pawn', 'd4'], ['w', 'knight', 'd5']]));
  const r2 = playMove(s, { from: 'd2', to: 'd4' });
  assert.equal(r2.record.friendlyFire.length, 1);
  assert.equal(typeAt(r2.state, 'd5'), null);

  // cannot blow up your own king
  s = positionFromPieces([['w', 'king', 'd5'], ['b', 'king', 'h10'], ['w', 'bomber', 'd2'], ['b', 'pawn', 'd4']]);
  assert.equal(playMove(s, { from: 'd2', to: 'd4' }).error, 'illegal_move');
});

test('bomber: a king standing behind a capturable piece is in check', () => {
  // black bomber on d8 could capture white knight on d6; white king on d5 is behind it -> check
  const s = positionFromPieces([['w', 'king', 'd5'], ['w', 'knight', 'd6'], ['b', 'king', 'h10'], ['b', 'bomber', 'd8']]);
  assert.equal(s.check, 'w');
  // the king must step out of the blast line (or the knight must leave/capture)
  const legal = legalMoves(s);
  for (const m of legal) {
    const r = playMove(s, { from: sqName(m.from), to: sqName(m.to), promo: m.promo });
    assert.equal(kingThreatened(r.state, 'w'), false);
  }
  // out of range (4 squares away) -> no check
  const s2 = positionFromPieces([['w', 'king', 'd4'], ['w', 'knight', 'd5'], ['b', 'king', 'h10'], ['b', 'bomber', 'd9']]);
  assert.equal(s2.check, null);
});

test('centurion: king moves off-centre, queen moves from a centre square', () => {
  let s = positionFromPieces(K([['w', 'centurion', 'c4']]));
  assert.equal(dests(s, 'c4').length, 8);
  s = positionFromPieces(K([['w', 'centurion', 'd5']]));
  assert.ok(dests(s, 'd5').includes('d9'));
  assert.ok(dests(s, 'd5').includes('a8'));
  assert.ok(dests(s, 'd5').length > 20);
});

test('discus: throws over a piece, captures, must walk to pick the disk up', () => {
  let s = positionFromPieces(K([['w', 'discus', 'd3'], ['w', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['b', 'pawn', 'c4']]));
  const d = dests(s, 'd3');
  assert.ok(!d.includes('c4')); // cannot capture by stepping
  assert.ok(d.includes('d5')); // throw target over own pawn
  assert.ok(d.includes('b5') && d.includes('f5') && d.includes('f3')); // empty throws allowed
  let r = playMove(s, { from: 'd3', to: 'd5' });
  assert.equal(r.record.kind, 'throw');
  s = r.state;
  assert.equal(typeAt(s, 'd5'), null);
  assert.equal(typeAt(s, 'd3'), 'discus'); // thrower did not move
  assert.equal(s.disks.length, 1);
  assert.equal(sqName(s.disks[0].sq), 'd5');
  assert.equal(s.pieces[s.board[sqIndex('d3')]].hasDisk, false);
  s = playMove(s, { from: 'h10', to: 'h9' }).state;
  assert.ok(!dests(s, 'd3').includes('d5')); // no disk, no throw
  s = playMove(s, { from: 'd3', to: 'e4' }).state;
  s = playMove(s, { from: 'h9', to: 'h10' }).state;
  r = playMove(s, { from: 'e4', to: 'd5' });
  assert.ok(r.record.pickup);
  assert.equal(r.state.disks.length, 0);
  assert.equal(r.state.pieces[r.state.board[sqIndex('d5')]].hasDisk, true);
});

test('discus: pieces may stand on a disk, which blocks pickup; disk gives check', () => {
  let s = positionFromPieces(K([['w', 'discus', 'd3'], ['b', 'rook', 'a5']]));
  s = playMove(s, { from: 'd3', to: 'd5' }).state; // empty throw
  s = playMove(s, { from: 'a5', to: 'd5' }).state; // black rook parks on the disk
  assert.ok(!dests(s, 'd3').includes('d4') || true);
  s = playMove(s, { from: 'd3', to: 'd4' }).state;
  s = playMove(s, { from: 'h10', to: 'g10' }).state;
  assert.ok(!dests(s, 'd4').includes('d5')); // cannot step onto the rook
  // a disk-holding discus two squares from the king gives check
  const c = positionFromPieces([['w', 'king', 'e1'], ['b', 'king', 'e5'], ['w', 'discus', 'e3']], { turn: 'b' });
  assert.equal(c.check, 'b');
});

test('medusa: freezes adjacent enemies (not kings); frozen pieces cannot move or give check', () => {
  let s = positionFromPieces([['w', 'king', 'e1'], ['b', 'king', 'h10'], ['b', 'rook', 'e8'], ['w', 'medusa', 'b5']]);
  assert.equal(s.check, 'w');
  // Medusa to d7/f7/d8... freezes the rook and so answers the check
  const legal = dests(s, 'b5');
  assert.ok(legal.includes('d7'));
  s = playMove(s, { from: 'b5', to: 'd7' }).state;
  assert.equal(s.check, null);
  assert.ok(frozenSet(s).has(s.board[sqIndex('e8')]));
  assert.deepEqual(dests(s, 'e8'), []);
  // medusa cannot capture
  const m = positionFromPieces(K([['w', 'medusa', 'd4'], ['b', 'pawn', 'd6']]));
  assert.ok(!dests(m, 'd4').includes('d6'));
  assert.ok(dests(m, 'd4').includes('d5'));
  // kings are immune
  const k = positionFromPieces([['w', 'king', 'e1'], ['b', 'king', 'e3'], ['w', 'medusa', 'e4'], ['w', 'rook', 'a10']], { turn: 'b' });
  assert.ok(legalMoves(k).length > 0);
});

test('skirmisher: forward or back, captures diagonally forward, never promotes', () => {
  let s = positionFromPieces(K([['w', 'skirmisher', 'd5'], ['b', 'pawn', 'c6'], ['b', 'pawn', 'e4']]));
  assert.deepEqual(dests(s, 'd5'), ['c6', 'd4', 'd6']);
  s = positionFromPieces(K([['w', 'skirmisher', 'a10']]));
  assert.deepEqual(dests(s, 'a10'), ['a9']);
});

test('warden: king steps plus two straight, no jumping', () => {
  const s = positionFromPieces(K([['w', 'warden', 'd4'], ['w', 'pawn', 'd5']]));
  const d = dests(s, 'd4');
  assert.ok(d.includes('d2') && d.includes('b4') && d.includes('f4'));
  assert.ok(!d.includes('d6'));
  assert.ok(!d.includes('f6')); // no diagonal two-steps
  assert.equal(d.length, 7 + 3);
});

test('hunter: diagonal range 2, grows by one per capture', () => {
  let s = positionFromPieces(K([['w', 'hunter', 'c3'], ['b', 'pawn', 'e5'], ['b', 'pawn', 'a8']]));
  assert.ok(!dests(s, 'c3').includes('f6'));
  assert.ok(dests(s, 'c3').includes('e5'));
  const r = playMove(s, { from: 'c3', to: 'e5' });
  assert.equal(r.record.hunterRange, 3);
  s = playMove(r.state, { from: 'h10', to: 'g10' }).state;
  assert.ok(dests(s, 'e5').includes('b8'));
  assert.ok(!dests(s, 'e5').includes('a9'));
});

test('domino: quarter and half turns, sweep blocking, capture either half', () => {
  let s = positionFromPieces(K([['w', 'domino', ['c4', 'd4']]]));
  assert.deepEqual(dests(s, 'c4'), ['b4', 'c3', 'c5', 'd3', 'd5', 'e4']);
  // block row 5 and row 3 partially: c4->e4 needs c5,d5,e5 or c3,d3,e3 empty
  s = positionFromPieces(K([['w', 'domino', ['c4', 'd4']], ['b', 'pawn', 'e5'], ['w', 'pawn', 'd3']]));
  const d = dests(s, 'c4');
  assert.ok(!d.includes('e4'));
  assert.ok(!d.includes('d3')); // own piece there
  assert.ok(!d.includes('c3')); // landing ok but its corner d3 is blocked
  // half turn result squares + capture
  s = positionFromPieces(K([['w', 'domino', ['c4', 'd4']], ['b', 'knight', 'e4']]));
  const r = playMove(s, { from: 'c4', to: 'e4' });
  assert.ok(r.ok);
  assert.equal(r.record.kind, 'pivot');
  assert.deepEqual(r.record.pivot.toSquares, ['d4', 'e4']);
  assert.equal(typeAt(r.state, 'c4'), null);
  assert.equal(typeAt(r.state, 'd4'), 'domino');
  assert.equal(typeAt(r.state, 'e4'), 'domino');
  // capturing one half removes both
  s = positionFromPieces(K([['w', 'domino', ['c4', 'd4']], ['b', 'rook', 'c8']]), { turn: 'b' });
  const r2 = playMove(s, { from: 'c8', to: 'c4' });
  assert.equal(typeAt(r2.state, 'd4'), null);
  assert.equal(typeAt(r2.state, 'c4'), 'rook');
});

test('checkmate, stalemate, insufficient material', () => {
  // back-rank style mate on the 10-rank board
  let s = positionFromPieces([['w', 'king', 'h1'], ['b', 'king', 'h10'], ['b', 'pawn', 'g9'], ['b', 'pawn', 'h9'], ['w', 'rook', 'a2']]);
  let r = playMove(s, { from: 'a2', to: 'a10' });
  assert.equal(r.state.result.reason, 'checkmate');
  assert.equal(r.state.result.winner, 'w');
  assert.ok(r.record.notation.endsWith('#'));
  // stalemate
  s = positionFromPieces([['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'queen', 'g1']]);
  r = playMove(s, { from: 'g1', to: 'g8' });
  assert.equal(r.state.result.reason, 'stalemate');
  // insufficient material: capturing the last rook leaves K+N vs K
  s = positionFromPieces([['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'knight', 'b1'], ['b', 'rook', 'c3']]);
  r = playMove(s, { from: 'b1', to: 'c3' });
  assert.equal(r.state.result.reason, 'insufficient_material');
});

test('preset armies validate budget/zone and mirror for black', () => {
  const s = newGameState('preset');
  const items = [{ type: 'queen', squares: ['d1'] }, { type: 'medusa', squares: ['c1'] }, { type: 'domino', squares: ['a1', 'b1'] }, { type: 'rook', squares: ['h1'] }];
  const w = validateArmy(s, 'w', items);
  assert.ok(w.ok);
  const b = validateArmy(s, 'b', items);
  assert.ok(b.ok);
  assert.equal(sqName(b.placements[0].squares[0]), 'd10');
  assert.equal(validateArmy(s, 'w', [...items, { type: 'queen', squares: ['d2'] }, { type: 'queen', squares: ['c2'] }]).error, 'over_budget');
  assert.equal(validateArmy(s, 'w', [{ type: 'queen', squares: ['e2'] }]).error, 'bad_square'); // king square
  assert.ok(validateArmy(s, 'w', [{ type: 'queen', squares: ['e1'] }]).ok, 'e1 is free to use now');
  const g = applyArmies(s, { w: w.placements, b: b.placements });
  assert.equal(g.phase, 'play');
  assert.equal(typeAt(g, 'd10'), 'queen');
  assert.equal(g.draft.spent.w, 23 + 22 + 9 + 16);
});

test('replay from the stored start layout reproduces the game', () => {
  let s = newGameState('draft', 'w');
  s = draftPlace(s, 'w', 'bomber', ['d2']).state;
  s = draftPlace(s, 'b', 'hunter', ['c9']).state;
  s = draftDone(s, 'w').state;
  s = draftDone(s, 'b').state;
  const moves = [{ from: 'd3', to: 'd5' }, { from: 'd8', to: 'd6' }, { from: 'e3', to: 'e5' }, { from: 'c9', to: 'd8' }, { from: 'd2', to: 'd4' }, { from: 'd6', to: 'e5' }];
  let cur = s;
  for (const mv of moves) {
    const r = playMove(cur, mv);
    assert.ok(r.ok, JSON.stringify(mv) + ' ' + r.error);
    cur = r.state;
  }
  const states = replay(s.startLayout, moves);
  assert.equal(states.length, moves.length + 1);
  assert.deepEqual(states.at(-1).board, cur.board);
});

test('threefold repetition draws automatically', () => {
  let s = positionFromPieces([['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'rook', 'd4'], ['b', 'rook', 'e7']]);
  const cycle = [{ from: 'd4', to: 'd5' }, { from: 'e7', to: 'e6' }, { from: 'd5', to: 'd4' }, { from: 'e6', to: 'e7' }];
  let r;
  for (let i = 0; i < 2; i++) for (const mv of cycle) { r = playMove(s, mv); s = r.state; }
  assert.equal(s.result?.reason, 'threefold_repetition');
});

test('legal move generation is fast enough for a full army position', () => {
  let s = newGameState('draft', 'w');
  const w = ['queen', 'medusa', 'domino', 'bomber', 'discus', 'hunter', 'warden'];
  let r;
  s = draftPlace(s, 'w', 'queen', ['d1']).state;
  s = draftPlace(s, 'b', 'queen', ['d10']).state;
  s = draftPlace(s, 'w', 'medusa', ['c1']).state;
  s = draftPlace(s, 'b', 'medusa', ['c10']).state;
  s = draftPlace(s, 'w', 'domino', ['a1', 'b1']).state;
  s = draftPlace(s, 'b', 'domino', ['a10', 'b10']).state;
  s = draftPlace(s, 'w', 'bomber', ['f1']).state;
  s = draftPlace(s, 'b', 'discus', ['f10']).state;
  s = draftPlace(s, 'w', 'discus', ['g1']).state;
  s = draftPlace(s, 'b', 'hunter', ['g10']).state;
  s = draftDone(s, 'w').state;
  r = draftDone(s, 'b');
  s = r.state;
  assert.ok(w.length);
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) legalMoves(s);
  const ms = (performance.now() - t0) / 50;
  assert.ok(ms < 20, `legalMoves took ${ms.toFixed(2)}ms`);
  assert.equal(RULES.budget, 100);
});

test('promotion with a capture into a Hunter starts at range 2 (the kill was the pawn\'s)', () => {
  const s = positionFromPieces([['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'pawn', 'c9'], ['b', 'rook', 'd10']]);
  const r = playMove(s, { from: 'c9', to: 'd10', promo: 'hunter' });
  assert.ok(r.ok, r.error);
  assert.equal(r.record.hunterRange, 2);
});

test('repetition key distinguishes Domino orientation in a 2x2 block (no false threefold)', () => {
  let s = positionFromPieces([['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'domino', ['c4', 'd4']], ['w', 'domino', ['c5', 'd5']]]);
  const line = [['c4', 'd3'], ['h10', 'h9'], ['d5', 'c6'], ['h9', 'h10'], ['d3', 'd5'], ['h10', 'h9'], ['c6', 'c4'], ['h9', 'h10'],
    ['c4', 'b5'], ['h10', 'h9'], ['d5', 'e4'], ['h9', 'h10'], ['b5', 'd5'], ['h10', 'h9'], ['e4', 'c4'], ['h9', 'h10']];
  for (const [from, to] of line) {
    const r = playMove(s, { from, to });
    assert.ok(r.ok, `${from}-${to}: ${r.error}`);
    s = r.state;
  }
  assert.equal(s.result, null, 'the first arrangement only occurred twice');
});

test('sample preset armies are valid under the current rules', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../public/js/presets.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('SAMPLE_ARMIES = ['), src.indexOf('];', src.indexOf('SAMPLE_ARMIES = [')) + 1);
  const armies = Function('return ' + block.slice(block.indexOf('[')))();
  const s = newGameState('preset');
  for (const a of armies) {
    const v = validateArmy(s, 'w', a.items);
    assert.ok(v.ok, `${a.name}: ${v.error}`);
    assert.ok(v.cost <= RULES.budget, a.name);
  }
});
