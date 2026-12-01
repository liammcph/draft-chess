// Tutorial content. Two tracks share the second half (board, draft, new pieces).
//
// Step kinds:
//   info  - text (+ optional static board / piece cards / cost table)
//   task  - interactive position; the player (White) must make moves that pass each check
//   draft - a short practice draft against a scripted opponent
import { h } from './dom.js';
import { pieceIcon } from './pieces.js';
import { RULES, BUYABLE_TYPES, PIECE_META, pieceCost } from '/shared/config.js';
import { frozenSet, sqIndex, fileOf, rankOf } from '/shared/engine.js';

const dist = (a, b) => {
  const x = sqIndex(a), y = sqIndex(b);
  return Math.max(Math.abs(fileOf(x) - fileOf(y)), Math.abs(rankOf(x) - rankOf(y)));
};
const capturedType = (rec, type) => rec.captured.some((c) => c.type === type);
const b = (t) => h('strong', t);

const costTable = () => h('div.cost-table', BUYABLE_TYPES.map((t) => h('div', pieceIcon(t, 'w'), PIECE_META[t].name, h('b', String(pieceCost(t))))));

// ------------------------------------------------------ beginner basics --
const BASICS = [
  {
    kind: 'info',
    title: 'Welcome!',
    text: [
      'This is a chess game with a twist. First you’ll learn the basics of chess: how pieces move, how to capture, and what “check” means.',
      'Then you’ll learn what makes this game different: a longer board, buying your own army, and eight brand-new pieces.',
      'You can skip any step, or leave and come back to it later from the Learn tab.',
    ],
    board: { preset: 'sample' },
  },
  {
    kind: 'info',
    title: 'The goal: trap the king',
    text: [
      'Each player has one King. You win by attacking the enemy king so that it has no way to escape. That is called checkmate.',
      'Kings are never actually captured. The game ends the moment one is trapped.',
      'White always makes the first move, then the players take turns, one move each.',
    ],
    board: { pieces: [['w', 'king', 'h1'], ['b', 'king', 'h10'], ['b', 'pawn', 'g9'], ['b', 'pawn', 'h9'], ['w', 'rook', 'a10']], turn: 'b' },
    caption: 'Checkmate: the black king is attacked by the rook and has nowhere to go.',
  },
  {
    kind: 'info',
    title: 'How the classic pieces move',
    text: ['Each type of piece moves in its own way. Pieces can’t move through other pieces (except the Knight, which jumps).', 'During a game you can tap any piece to see these diagrams again.'],
    cards: ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'],
  },
  {
    kind: 'task',
    title: 'Make a move',
    text: ['Tap your rook, then tap one of the highlighted squares to move it there. (On a computer you can also drag it.)'],
    position: [['w', 'king', 'e1'], ['w', 'rook', 'b4'], ['b', 'king', 'g9'], ['b', 'pawn', 'f8']],
    only: 'rook',
    tasks: [{ check: (r) => r.piece === 'rook', hint: ['b4'] }],
    done: 'Nice! Rooks move any distance in a straight line.',
  },
  {
    kind: 'task',
    title: 'Capture a piece',
    text: ['To capture, move onto a square occupied by an enemy piece. The enemy piece is removed from the game.', 'Capture the black knight with your bishop.'],
    position: [['w', 'king', 'e1'], ['w', 'bishop', 'c3'], ['b', 'knight', 'f6'], ['b', 'king', 'h10'], ['b', 'pawn', 'a8']],
    only: 'bishop',
    tasks: [{ check: (r) => capturedType(r, 'knight'), hint: ['c3', 'f6'], wrong: 'Close! Move the bishop diagonally onto the knight.' }],
    done: 'Captured! The bishop took the knight’s square.',
  },
  {
    kind: 'info',
    title: 'Check',
    text: [
      'When a king is attacked, it is in check (the square glows red). You must get out of check on your very next move. Moves that leave your own king attacked are not allowed, so the game only lets you make safe moves.',
      'There are three ways out of check:',
      h('ul', h('li', b('Move'), ' the king to a safe square.'), h('li', b('Block'), ' the attack by putting a piece in the way.'), h('li', b('Capture'), ' the attacking piece.')),
      'Let’s try all three.',
    ],
  },
  {
    kind: 'task',
    title: 'Out of check: move the king',
    text: ['The black rook is attacking your king along the e-file. Move your king off that line.'],
    position: [['w', 'king', 'e2'], ['w', 'pawn', 'a3'], ['b', 'rook', 'e8'], ['b', 'king', 'h10']],
    only: 'king',
    tasks: [{ check: (r) => r.piece === 'king', hint: ['e2'] }],
    done: 'Safe! The king stepped out of the rook’s line.',
  },
  {
    kind: 'task',
    title: 'Out of check: block',
    text: ['Now your king is boxed in by its own pieces and can’t move. Block the check by moving a piece onto the e-file, between the rook and your king.'],
    position: [['w', 'king', 'e1'], ['w', 'knight', 'd1'], ['w', 'knight', 'f1'], ['w', 'pawn', 'd2'], ['w', 'pawn', 'f2'], ['w', 'rook', 'a4'], ['b', 'rook', 'e8'], ['b', 'king', 'h10']],
    tasks: [{ check: () => true, hint: ['a4', 'e4'] }],
    done: 'Blocked! A piece in the way stops the attack.',
  },
  {
    kind: 'task',
    title: 'Out of check: capture the attacker',
    text: ['The black queen is giving check, and nothing can block. Capture her with your rook.'],
    position: [['w', 'king', 'e1'], ['w', 'rook', 'd1'], ['w', 'rook', 'f1'], ['w', 'pawn', 'd2'], ['w', 'pawn', 'f2'], ['w', 'rook', 'a4'], ['b', 'queen', 'e4'], ['b', 'king', 'h10']],
    tasks: [{ check: (r) => capturedType(r, 'queen'), hint: ['a4', 'e4'] }],
    done: 'Excellent. Capturing the attacker ends the check.',
  },
  {
    kind: 'info',
    title: 'Checkmate, stalemate and draws',
    text: [
      'If you’re in check and none of the three escapes works, it’s checkmate and the game is over.',
      'If it’s your turn and you have no legal move but are NOT in check, that’s stalemate: a draw.',
      'Games can also be drawn by agreement, when the same position appears three times, after 50 moves each without a capture or pawn move, or when neither side has enough pieces left to checkmate.',
      'You can resign at any time if you want to give up.',
    ],
  },
  {
    kind: 'info',
    title: 'Pawns: the special rules',
    text: [
      'Pawns move straight forward one square, or two squares on their very first move. They capture one square diagonally forward. They never move backwards.',
      'A pawn that reaches the far end of the board is promoted: it turns into any piece you choose (except a King, Pawn or Domino). Most players pick a Queen.',
      'En passant: if an enemy pawn uses its 2-square first move to land right beside your pawn, you may capture it as if it had moved only one square. You can only do this on the very next move.',
      'There is no castling in this game.',
    ],
    cards: ['pawn'],
  },
];

// ------------------------------------------- shared: board, draft, pieces --
const VARIANTS = [
  {
    kind: 'info',
    title: 'What’s different from normal chess',
    text: [
      h('ul',
        h('li', 'The board is ', b('8 squares wide and 10 long'), '.'),
        h('li', 'Pawns start on the ', b('3rd row'), ' (White) and ', b('8th row'), ' (Black). The two rows behind them (shaded green) are where your army goes.'),
        h('li', 'Kings start on ', b(`${RULES.kingSquare.w} and ${RULES.kingSquare.b}`), ', right behind the e-pawn. Everything else, you buy.'),
        h('li', b('No castling.'), ' Pawns still double-step on their first move and promote to any piece (except King, Pawn or Domino).'),
        h('li', 'Everything else is normal chess: check, checkmate, stalemate, en passant and the draw rules.')),
    ],
    board: { initial: true, zone: true },
  },
  {
    kind: 'info',
    title: 'The draft: buy your army',
    text: [
      h('ul',
        h('li', 'Each player has ', b(`${RULES.budget} points`), '.'),
        h('li', 'Players ', b('take turns'), ' buying one piece at a time and placing it on any empty square in their own two back rows. A coin flip decides who picks first.'),
        h('li', 'Both players see every piece as it is placed.'),
        h('li', 'Duplicates are allowed. Pawns and the King are free, and you can’t buy extra pawns.'),
        h('li', 'Press ', b('Done buying'), ' when you’re happy. You’re also finished automatically when you can’t afford anything else. The other player keeps buying until they’re done too.'),
        h('li', 'Then White makes the first move.')),
      h('p', b('Preset mode'), ' skips the draft: you build an army in advance in the Army builder, and both armies are revealed at the same moment.'),
    ],
    costTable: true,
  },
  {
    kind: 'draft',
    title: 'Try a draft',
    text: [
      'You are White. Tap a piece in the shop, then tap a green square in your back two rows to place it. Your opponent picks after each of your pieces.',
      'Buy at least two pieces, then press Done buying.',
    ],
    done: 'That’s a complete draft. In a real game, the battle starts right after.',
  },
  {
    kind: 'task',
    title: '1. Bomber (7 points)',
    piece: 'bomber',
    text: ['The Bomber moves like a rook, but only 1 to 3 squares. When it captures, it explodes. The blast also destroys whatever is on the next square beyond its target, and the Bomber itself.', 'Capture the pawn on d4 and watch the knight behind it.'],
    position: [['w', 'king', 'h1'], ['b', 'king', 'h10'], ['w', 'bomber', 'd2'], ['b', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['b', 'pawn', 'a8']],
    only: 'bomber',
    tasks: [{ check: (r) => r.kind === 'explode', hint: ['d2', 'd4'], wrong: 'Capture the pawn on d4 with the Bomber.' }],
    done: 'Boom! The pawn, the knight behind it and your Bomber are all gone. Careful: the blast hits your own pieces too. And if a Bomber could blow up a king, that king is in check.',
  },
  {
    kind: 'task',
    title: '2. Centurion (11 points)',
    piece: 'centurion',
    text: ['The Centurion moves like a king, until it stands on one of the 4 centre squares (outlined in gold). From there it moves like a queen.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'centurion', 'c4'], ['b', 'rook', 'h5'], ['b', 'pawn', 'a8']],
    only: 'centurion',
    tasks: [
      { prompt: 'Step into the centre.', check: (r) => RULES.centerSquares.includes(r.to), hint: ['c4', 'd5'], wrong: 'Step onto a gold-outlined centre square.', reply: { from: 'h10', to: 'g10' } },
      { prompt: 'Now it moves like a queen. Capture the rook on h5!', check: (r) => dist(r.from, r.to) >= 2, hint: ['d5', 'h5'], wrong: 'Make a long, queen-style move from the centre.' },
    ],
    done: 'From the centre it struck from across the board.',
  },
  {
    kind: 'task',
    title: '3. Discus (10 points)',
    piece: 'discus',
    text: ['The Discus steps like a king but can’t capture by moving. Instead it throws its disk exactly 2 squares in any direction. The disk flies over the first square.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'discus', 'd3'], ['w', 'pawn', 'd4'], ['b', 'knight', 'd5'], ['b', 'pawn', 'a8']],
    only: 'discus',
    tasks: [
      { prompt: 'Throw the disk at the knight on d5. It flies over your own pawn.', check: (r) => r.kind === 'throw' && capturedType(r, 'knight'), hint: ['d3', 'd5'], wrong: 'Throw at the knight: tap the Discus, then the knight two squares away.', reply: { from: 'h10', to: 'g10' } },
      { prompt: 'The disk now lies on d5, and the Discus can’t throw until it picks it up. Step next to the disk.', check: (r) => dist(r.to, 'd5') === 1, hint: ['d3', 'c4', 'e4'], wrong: 'Step to a square next to d5.', reply: { from: 'g10', to: 'h10' } },
      { prompt: 'Now step onto the disk to pick it up.', check: (r) => r.pickup, hint: ['d5'], wrong: 'Step onto d5, where the disk is.' },
    ],
    done: 'Disk recovered. Remember: any piece can stand on a thrown disk, and that blocks the pick-up.',
  },
  {
    kind: 'task',
    title: '4. Medusa (22 points)',
    piece: 'medusa',
    text: ['The Medusa moves like a queen but never captures. Every enemy piece next to her is frozen: it can’t move, capture or give check. Kings are immune.'],
    position: [['w', 'king', 'e1'], ['b', 'king', 'h10'], ['w', 'medusa', 'b2'], ['b', 'rook', 'f6'], ['b', 'pawn', 'a8']],
    only: 'medusa',
    tasks: [{
      prompt: 'Move the Medusa next to the black rook to freeze it.',
      check: (r, s) => [...frozenSet(s)].some((id) => s.pieces[id]?.type === 'rook'),
      hint: ['b2', 'e5'],
      wrong: 'End your move on a square touching the rook (including diagonally).',
    }],
    done: 'Frozen solid. That rook is stuck until the Medusa leaves. Freezing a piece that is giving check also gets you out of check.',
  },
  {
    kind: 'task',
    title: '5. Skirmisher (3 points)',
    piece: 'skirmisher',
    text: ['The Skirmisher is a pawn that can retreat: it moves 1 square forward or 1 square back, and captures 1 square diagonally forward. It never promotes.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'skirmisher', 'd5'], ['b', 'pawn', 'c6'], ['b', 'pawn', 'a8']],
    only: 'skirmisher',
    tasks: [
      { prompt: 'Capture the pawn on c6 (diagonally forward).', check: (r) => r.captured.length > 0, hint: ['d5', 'c6'], reply: { from: 'h10', to: 'g10' } },
      { prompt: 'Now retreat: step one square backward.', check: (r) => rankOf(sqIndex(r.to)) < rankOf(sqIndex(r.from)), hint: ['c6', 'c5'], wrong: 'Move it one square back, towards your side.' },
    ],
    done: 'Cheap, flexible, and it can fall back when threatened.',
  },
  {
    kind: 'task',
    title: '6. Warden (10 points)',
    piece: 'warden',
    text: ['The Warden is an all-rounder: it moves like a king, or 2 squares in a straight line (up, down, left or right). It can’t jump, so the square in between must be empty.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'warden', 'd4'], ['w', 'pawn', 'd5'], ['b', 'knight', 'f4'], ['b', 'pawn', 'a8']],
    only: 'warden',
    tasks: [{ prompt: 'Capture the knight with a 2-square move. (Your pawn blocks the 2-step upward.)', check: (r) => capturedType(r, 'knight'), hint: ['d4', 'f4'] }],
    done: 'Solid. A good, flexible defender.',
  },
  {
    kind: 'task',
    title: '7. Hunter (5 points)',
    piece: 'hunter',
    text: [`The Hunter moves diagonally like a bishop, but only up to ${RULES.hunterBaseRange} squares. Every capture adds +1 to its range. The red badge shows the current range.`],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'hunter', 'c3'], ['b', 'pawn', 'e5'], ['b', 'bishop', 'h8'], ['b', 'pawn', 'a8']],
    only: 'hunter',
    tasks: [
      { prompt: 'Capture the pawn on e5 (2 squares away).', check: (r) => capturedType(r, 'pawn'), hint: ['c3', 'e5'], reply: { from: 'a8', to: 'a7' } },
      { prompt: 'Its range is now 3. Capture the bishop on h8!', check: (r) => capturedType(r, 'bishop'), hint: ['e5', 'h8'] },
    ],
    done: 'The more it hunts, the further it reaches.',
  },
  {
    kind: 'task',
    title: '8. Domino (9 points)',
    piece: 'domino',
    text: ['The Domino covers 2 squares and moves by tipping over: one half swings around the other. A half turn rolls it one square along its length. A quarter turn stands it up or lays it down. The squares it swings through must be empty.'],
    position: [['w', 'king', 'a1'], ['b', 'king', 'h10'], ['w', 'domino', ['c4', 'd4']], ['b', 'knight', 'e4'], ['b', 'pawn', 'a8']],
    only: 'domino',
    tasks: [
      { prompt: 'Roll the Domino onto the knight on e4: the c4 half swings over d4.', check: (r) => r.piece === 'domino' && r.captured.length > 0, hint: ['c4', 'e4'], reply: { from: 'h10', to: 'g10' } },
      { prompt: 'Now make a quarter turn so it stands upright.', check: (r) => r.pivot && r.pivot.turn === 90, hint: ['d4', 'e4'], wrong: 'Pick a landing square above or below one of its halves.' },
    ],
    done: 'Capturing either half of a Domino removes the whole piece. Keep that in mind when you buy one!',
  },
  {
    kind: 'info',
    title: 'You’re ready!',
    text: [
      'That’s everything. During a game, tap any piece (yours or your opponent’s) to see how it moves, and tap ⓘ in the shop to read about a piece before you buy it.',
      'Games have no clock, but if your opponent leaves or stops moving for a long time, you can claim the win.',
      'Every game is recorded (anonymously) to help balance the pieces, so please play lots and leave feedback after your games!',
    ],
    finale: true,
  },
];

export const TUTORIALS = {
  chess: { title: 'Tutorial: I know chess', key: 'tut-chess', steps: VARIANTS },
  beginner: { title: 'Tutorial: New to chess', key: 'tut-beginner', steps: [...BASICS, ...VARIANTS] },
};

export { costTable };
