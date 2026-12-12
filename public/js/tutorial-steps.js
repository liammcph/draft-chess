// Tutorial content. Two tracks share the second half (board, draft, new pieces).
//
// Step kinds:
//   info  - text (+ optional static board / piece cards / cost table)
//   task  - interactive position; the player (White) must make moves that pass each check
//   draft - a short practice draft against a scripted opponent
import { h } from './dom.js';
import { pieceIcon, pieceName } from './pieces.js';
import { RULES, BUYABLE_TYPES, pieceCost } from '/shared/config.js';
import { frozenSet, sqIndex, fileOf, rankOf } from '/shared/engine.js';

const dist = (a, b) => {
  const x = sqIndex(a), y = sqIndex(b);
  return Math.max(Math.abs(fileOf(x) - fileOf(y)), Math.abs(rankOf(x) - rankOf(y)));
};
const capturedType = (rec, type) => rec.captured.some((c) => c.type === type);
const b = (t) => h('strong', t);
const pieceTitle = (type) => `${pieceName(type)} · ${pieceCost(type)} points`;

const costTable = () => h('div.cost-table', BUYABLE_TYPES.map((t) => h('div', pieceIcon(t, 'w'), pieceName(t), h('span.coin', String(pieceCost(t))))));

// ------------------------------------------------------ beginner basics --
const BASICS = [
  {
    kind: 'info',
    title: 'Welcome!',
    text: [
      'First, the basics of chess: how pieces move, how to capture, and what “check” means.',
      'Then what’s new here: a longer board, buying your own army, and 7 new pieces.',
      'Skip any step, or leave and come back later.',
    ],
    board: { preset: 'sample' },
  },
  {
    kind: 'info',
    title: 'The goal: trap the King',
    text: [
      'Each side has one King. Attack it so it can’t escape. That’s checkmate, and you win.',
      'Kings are never captured. The game ends the moment one is trapped.',
      'White moves first, then you take turns.',
    ],
    board: { pieces: [['w', 'king', 'h1'], ['b', 'king', 'h10'], ['b', 'pawn', 'g9'], ['b', 'pawn', 'h9'], ['w', 'rook', 'a10']], turn: 'b' },
    caption: 'Checkmate: the rook attacks the black King, and it has nowhere to go.',
  },
  {
    kind: 'info',
    title: 'How the classic pieces move',
    text: ['Each piece moves its own way. Only the Knight can jump over other pieces.', 'In a game, tap any piece to see how it moves.'],
    cards: ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'],
  },
  {
    kind: 'task',
    title: 'Make a move',
    text: ['Tap your Rook, then tap a dot to move there. On a computer you can also drag it.'],
    position: [['w', 'king', 'e1'], ['w', 'rook', 'b4'], ['b', 'king', 'g9'], ['b', 'pawn', 'f8']],
    only: 'rook',
    tasks: [{ check: (r) => r.piece === 'rook', hint: ['b4'] }],
    done: 'Nice! Rooks move any distance in a straight line.',
  },
  {
    kind: 'task',
    title: 'Capture a piece',
    text: ['Move onto an enemy piece to capture it.'],
    position: [['w', 'king', 'e1'], ['w', 'bishop', 'c3'], ['b', 'knight', 'f6'], ['b', 'king', 'h10'], ['b', 'pawn', 'a8']],
    only: 'bishop',
    tasks: [{ prompt: 'Capture the black Knight with your Bishop.', check: (r) => capturedType(r, 'knight'), hint: ['c3', 'f6'], wrong: 'Move the Bishop diagonally onto the Knight.' }],
    done: 'Captured!',
  },
  {
    kind: 'info',
    title: 'Check',
    text: [
      'A King under attack is in check, and its square glows red. You must get out of check on your next move.',
      'There are three ways out:',
      h('ul', h('li', b('Move'), ' the King to a safe square.'), h('li', b('Block'), ' the attack with another piece.'), h('li', b('Capture'), ' the attacker.')),
      'Try all three.',
    ],
  },
  {
    kind: 'task',
    title: 'Out of check: move',
    text: ['The black Rook attacks your King along the e-file.'],
    position: [['w', 'king', 'e2'], ['w', 'pawn', 'a3'], ['b', 'rook', 'e8'], ['b', 'king', 'h10']],
    only: 'king',
    tasks: [{ prompt: 'Move your King off that line.', check: (r) => r.piece === 'king', hint: ['e2'] }],
    done: 'Safe!',
  },
  {
    kind: 'task',
    title: 'Out of check: block',
    text: ['Your King is boxed in by its own pieces.'],
    position: [['w', 'king', 'e1'], ['w', 'knight', 'd1'], ['w', 'knight', 'f1'], ['w', 'pawn', 'd2'], ['w', 'pawn', 'f2'], ['w', 'rook', 'a4'], ['b', 'rook', 'e8'], ['b', 'king', 'h10']],
    tasks: [{ prompt: 'Put a piece between the black Rook and your King.', check: () => true, hint: ['a4', 'e4'] }],
    done: 'Blocked! A piece in the way stops the attack.',
  },
  {
    kind: 'task',
    title: 'Out of check: capture',
    text: ['Nothing can block the black Queen.'],
    position: [['w', 'king', 'e1'], ['w', 'rook', 'd1'], ['w', 'rook', 'f1'], ['w', 'pawn', 'd2'], ['w', 'pawn', 'f2'], ['w', 'rook', 'a4'], ['b', 'queen', 'e4'], ['b', 'king', 'h10']],
    tasks: [{ prompt: 'Capture her with your Rook.', check: (r) => capturedType(r, 'queen'), hint: ['a4', 'e4'] }],
    done: 'Capturing the attacker ends the check.',
  },
  {
    kind: 'info',
    title: 'Checkmate, stalemate, draws',
    text: [
      'In check with no way out? That’s checkmate: the game is over.',
      'No legal move but not in check? That’s stalemate: a draw.',
      'A game is also drawn by agreement, when a position repeats three times, after 50 moves each with no capture or pawn move, or when neither side can checkmate.',
      'You can resign at any time.',
    ],
  },
  {
    kind: 'info',
    title: 'Pawns',
    text: [
      'Pawns move 1 square forward, or 2 on their first move. They capture 1 square diagonally forward and never move back.',
      'A pawn that reaches the far end promotes to any piece except a King or Pawn. Most players pick a Queen.',
      'En passant: if an enemy pawn moves 2 squares to land right beside yours, you may capture it as if it had moved 1. Only on the very next move.',
      'There’s no castling in this game.',
    ],
    cards: ['pawn'],
  },
];

// ------------------------------------------- shared: board, draft, pieces --
const VARIANTS = [
  {
    kind: 'info',
    title: 'What’s different',
    text: [
      h('ul',
        h('li', 'The board is ', b('8 wide and 10 long'), '.'),
        h('li', 'Pawns start on ', b('rank 3'), ' (White) and ', b('rank 8'), ' (Black). Your army goes in the ', b('two rows behind them'), ', highlighted here.'),
        h('li', 'Kings start on ', b(`${RULES.kingSquare.w} and ${RULES.kingSquare.b}`), '. You buy everything else.'),
        h('li', b('No castling.'), ' Everything else is normal chess: double-step pawns, en passant, promotion, check and the draw rules.')),
    ],
    board: { initial: true, zone: true },
  },
  {
    kind: 'info',
    title: 'The draft',
    text: [
      h('ul',
        h('li', 'Each player gets ', b(`${RULES.budget} points`), '.'),
        h('li', 'Take turns buying ', b('one piece at a time'), ' and placing it in your two back rows. A coin flip decides who buys first.'),
        h('li', 'You see every piece your opponent places.'),
        h('li', 'Duplicates are allowed. The King and pawns are free; you can’t buy more pawns.'),
        h('li', 'Press ', b('Done buying'), ' when you’re happy. You’re also done when you can’t afford anything else.'),
        h('li', 'Then White moves first.')),
      h('p', b('Preset mode'), ' skips the draft: build an army in advance, and both armies are revealed at the same moment.'),
    ],
    costTable: true,
  },
  {
    kind: 'draft',
    title: 'Try a draft',
    text: ['You’re White. Pick a piece, then tap a gold dot in your back two rows. Your opponent buys after each of your pieces.'],
    prompt: 'Buy at least two pieces, then press Done buying.',
    done: 'Draft complete. In a real game, the battle starts now.',
  },
  {
    kind: 'task',
    title: pieceTitle('bomber'),
    piece: 'bomber',
    text: [`Moves like a Rook, up to ${RULES.bomberRange} squares. When it captures it explodes, destroying its target, the next square beyond it, and itself.`],
    position: [['w', 'king', 'h1'], ['b', 'king', 'h10'], ['w', 'bomber', 'd2'], ['b', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['b', 'pawn', 'a8']],
    only: 'bomber',
    tasks: [{ prompt: 'Capture the pawn on d4 and watch the Knight behind it.', check: (r) => r.kind === 'explode', hint: ['d2', 'd4'], wrong: 'Capture the pawn on d4 with the Bomber.' }],
    done: 'Boom! Pawn, Knight and Bomber are gone. The blast hits your own pieces too, and a King that a Bomber could blow up is in check.',
  },
  {
    kind: 'task',
    title: pieceTitle('centurion'),
    piece: 'centurion',
    text: ['Moves like a King. On one of the 4 centre squares (outlined in gold) it’s under the full moon: from there it moves like a Queen.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'centurion', 'c4'], ['b', 'rook', 'h5'], ['b', 'pawn', 'a8']],
    only: 'centurion',
    tasks: [
      { prompt: 'Step into the centre.', check: (r) => RULES.centerSquares.includes(r.to), hint: ['c4', 'd5'], wrong: 'Step onto a gold-outlined centre square.', reply: { from: 'h10', to: 'g10' } },
      { prompt: 'Now capture the Rook on h5 with a Queen move.', check: (r) => dist(r.from, r.to) >= 2, hint: ['d5', 'h5'], wrong: 'Make a long, Queen-style move from the centre.' },
    ],
    done: 'Under the full moon it strikes across the board.',
  },
  {
    kind: 'task',
    title: pieceTitle('discus'),
    piece: 'discus',
    text: [`Steps like a King but can’t capture by moving. Instead it throws its disk exactly ${RULES.discusThrowDistance} squares, over anything in between.`],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'discus', 'd3'], ['w', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['b', 'pawn', 'a8']],
    only: 'discus',
    tasks: [
      { prompt: 'Throw the disk at the Knight on d5, over your own pawn.', check: (r) => r.kind === 'throw' && capturedType(r, 'knight'), hint: ['d3', 'd5'], wrong: 'Tap the Discus, then the Knight two squares away.', reply: { from: 'h10', to: 'g10' } },
      { prompt: 'The Discus can’t throw again until it picks up its disk. Step next to the disk on d5.', check: (r) => dist(r.to, 'd5') === 1, hint: ['d3', 'c4', 'e4'], wrong: 'Step to a square next to d5.', reply: { from: 'g10', to: 'h10' } },
      { prompt: 'Step onto the disk to pick it up.', check: (r) => r.pickup, hint: ['d5'], wrong: 'Step onto d5, where the disk is.' },
    ],
    done: 'Got it back. Any piece can stand on a thrown disk and block the pick-up.',
  },
  {
    kind: 'task',
    title: pieceTitle('medusa'),
    piece: 'medusa',
    text: ['Moves like a Rook but never captures. Enemy pieces next to her are frozen: they can’t move, capture or give check. Kings are immune.'],
    position: [['w', 'king', 'e1'], ['b', 'king', 'h10'], ['w', 'medusa', 'b5'], ['b', 'rook', 'f6'], ['b', 'pawn', 'a8']],
    only: 'medusa',
    tasks: [{
      prompt: 'Move the Medusa next to the black Rook to freeze it.',
      check: (r, s) => [...frozenSet(s)].some((id) => s.pieces[id]?.type === 'rook'),
      hint: ['b5', 'e5'],
      wrong: 'End your move on a square touching the Rook. Diagonals count.',
    }],
    done: 'Frozen until the Medusa leaves. Freezing a piece that gives check also gets you out of check.',
  },
  {
    kind: 'task',
    title: pieceTitle('skirmisher'),
    piece: 'skirmisher',
    text: ['A cheap pawn that can retreat: it moves 1 square forward or back and captures 1 square diagonally forward. It never promotes.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'skirmisher', 'd5'], ['b', 'pawn', 'c6'], ['b', 'pawn', 'a8']],
    only: 'skirmisher',
    tasks: [
      { prompt: 'Capture the pawn on c6.', check: (r) => r.captured.length > 0, hint: ['d5', 'c6'], reply: { from: 'h10', to: 'g10' } },
      { prompt: 'Now retreat one square.', check: (r) => rankOf(sqIndex(r.to)) < rankOf(sqIndex(r.from)), hint: ['c6', 'c5'], wrong: 'Move it one square back, towards your side.' },
    ],
    done: 'Cheap enough to buy a horde, and it can run back when threatened.',
  },
  {
    kind: 'task',
    title: pieceTitle('warden'),
    piece: 'warden',
    text: ['Moves like a King, or 2 squares up, down, left or right. It can’t jump: the square in between must be empty.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'warden', 'd4'], ['w', 'pawn', 'd5'], ['b', 'knight', 'f4'], ['b', 'pawn', 'a8']],
    only: 'warden',
    tasks: [{ prompt: 'Capture the Knight with a 2-square move.', check: (r) => capturedType(r, 'knight'), hint: ['d4', 'f4'] }],
    done: 'A solid, flexible defender.',
  },
  {
    kind: 'task',
    title: pieceTitle('hunter'),
    piece: 'hunter',
    text: [`Moves diagonally, up to ${RULES.hunterBaseRange} squares. Every capture feeds it, adding ${RULES.hunterRangePerCapture} to its range, shown on its red badge.`],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'hunter', 'c3'], ['b', 'pawn', 'e5'], ['b', 'bishop', 'h8'], ['b', 'pawn', 'a8']],
    only: 'hunter',
    tasks: [
      { prompt: 'Capture the pawn on e5.', check: (r) => capturedType(r, 'pawn'), hint: ['c3', 'e5'], reply: { from: 'a8', to: 'a7' } },
      { prompt: 'Its range is now 3. Capture the Bishop on h8!', check: (r) => capturedType(r, 'bishop'), hint: ['e5', 'h8'] },
    ],
    done: 'The more it feeds, the farther it reaches.',
  },
  {
    kind: 'info',
    title: 'You’re ready!',
    text: [
      'In a game, tap any piece to see how it moves. In the shop, tap a piece to read about it before you buy.',
      'There’s no clock, but if your opponent leaves or stops moving, you can claim the win.',
      'Games are recorded anonymously to help balance the pieces. Play lots, and rate your games!',
    ],
    finale: true,
  },
];

export const TUTORIALS = {
  chess: { title: 'I know chess', key: 'tut-chess', steps: VARIANTS },
  beginner: { title: 'New to chess', key: 'tut-beginner', steps: [...BASICS, ...VARIANTS] },
};

export { costTable };
