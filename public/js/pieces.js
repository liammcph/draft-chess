// Piece artwork (simple SVG silhouettes), rules text and movement diagrams.
import { h, svgEl, modal } from './dom.js';
import { PIECE_META, pieceCost, RULES, BUYABLE_TYPES } from '/shared/config.js';
import { positionFromPieces, pseudoMovesFor, frozenSet, sqIndex, fileOf, rankOf, hunterRange } from '/shared/engine.js';

// -------------------------------------------------------------- artwork --
const ART = {
  king: `<path class="f" d="M46 5h8v8h8v8h-8v9h-8v-9h-8v-8h8z"/>
    <path class="f" d="M50 33c-4-5-14-9-22-5-10 5-10 18-2 27 5 6 7 11 7 18h34c0-7 2-12 7-18 8-9 8-22-2-27-8-4-18 0-22 5z"/>
    <path class="d" d="M50 34v38"/>
    <path class="f" d="M31 73h38l3 9H28z"/><rect class="f" x="23" y="82" width="54" height="10" rx="3"/>`,
  queen: `<path class="f" d="M28 74 15 31l15 21 3-30 9 25 8-29 8 29 9-25 3 30 15-21-13 43z"/>
    <circle class="f" cx="15" cy="29" r="6"/><circle class="f" cx="33" cy="20" r="6"/><circle class="f" cx="50" cy="15" r="6"/>
    <circle class="f" cx="67" cy="20" r="6"/><circle class="f" cx="85" cy="29" r="6"/>
    <path class="f" d="M28 74h44l3 8H25z"/><rect class="f" x="21" y="82" width="58" height="10" rx="3"/>`,
  rook: `<path class="f" d="M24 14h12v9h7v-9h14v9h7v-9h12v24l-8 7v25l8 8v4H24v-4l8-8V45l-8-7z"/>
    <path class="d" d="M32 45h36M32 70h36"/><rect class="f" x="19" y="82" width="62" height="10" rx="3"/>`,
  bishop: `<circle class="f" cx="50" cy="12" r="6"/>
    <path class="f" d="M50 18C34 30 28 47 36 62h28c8-15 2-32-14-44z"/>
    <path class="d" d="M50 31v19M41 40h18"/>
    <path class="f" d="M33 62h34l2 9H31z"/><path class="f" d="M20 92c4-11 15-17 30-17s26 6 30 17z"/>`,
  knight: `<path class="f" d="M32 92h48c1-30-3-52-19-68-3-3-5-9-7-15l-7 10C35 22 26 31 22 43l-5 11c-2 6 3 11 9 7l9-6c5-2 9-3 13-6-6 16-17 24-16 43z"/>
    <circle class="dd" cx="42" cy="32" r="3.6"/><path class="d" d="M60 30c8 12 11 30 10 52"/>`,
  pawn: `<circle class="f" cx="50" cy="30" r="14"/>
    <path class="f" d="M35 84c0-17 6-29 10-37h10c4 8 10 20 10 37z"/>
    <rect class="f" x="25" y="81" width="50" height="11" rx="4"/>`,
  bomber: `<circle class="f" cx="46" cy="60" r="28"/>
    <rect class="f" x="38" y="24" width="18" height="11" rx="2" transform="rotate(25 47 30)"/>
    <path class="fuse" d="M56 25c5-10 15-13 22-9"/>
    <path class="spark" d="M82 5l3 8 8-2-6 6 6 7-9-3-4 8-1-9-9-1 8-4z"/>
    <path class="d" d="M30 53c3-9 9-14 17-16"/>`,
  centurion: `<path class="crest" d="M18 42C21 12 79 12 82 42l-9 2C68 24 32 24 27 44z"/>
    <path class="f" d="M26 64c0-23 10-34 24-34s24 11 24 34z"/>
    <path class="f" d="M27 62h14v19c-7 2-12 0-14-4z"/><path class="f" d="M73 62H59v19c7 2 12 0 14-4z"/>
    <rect class="f" x="19" y="57" width="62" height="9" rx="3"/><path class="d" d="M50 33v22"/>
    <rect class="f" x="31" y="84" width="38" height="8" rx="3"/>`,
  discus: `<circle class="f" cx="38" cy="24" r="11"/>
    <path class="f" d="M24 84c0-19 5-34 14-45 9 11 14 26 14 45z"/>
    <rect class="f" x="15" y="81" width="46" height="11" rx="4"/>`,
  medusa: `<g class="snake"><path d="M34 37C24 33 25 22 15 19"/><path d="M41 31c-5-9 1-16-6-23"/>
    <path d="M50 29c0-9 7-14 2-23"/><path d="M59 31c5-9-1-16 6-23"/><path d="M66 37c10-4 9-15 19-18"/></g>
    <circle class="f" cx="50" cy="50" r="21"/>
    <circle class="dd" cx="42" cy="48" r="3.6"/><circle class="dd" cx="58" cy="48" r="3.6"/>
    <path class="d" d="M43 59c4 3 10 3 14 0"/><path class="f" d="M31 92c2-12 9-19 19-19s17 7 19 19z"/>`,
  skirmisher: `<circle class="f" cx="40" cy="31" r="12"/>
    <path class="f" d="M28 84c0-14 5-25 8-33h8c3 8 8 19 8 33z"/>
    <rect class="f" x="19" y="81" width="42" height="11" rx="4"/>
    <path class="arrow" d="M77 12l12 16h-7v44h7L77 88 65 72h7V28h-7z"/>`,
  warden: `<path class="f" d="M50 7l33 12c0 35-10 57-33 74C27 76 17 54 17 19z"/>
    <path class="plus" d="M44 24h12v16h16v12H56v16H44V52H28V40h16z"/>`,
  hunter: `<g transform="rotate(-45 50 50)"><path class="f" d="M30 8c34 12 38 72 0 84l-5-7c27-11 26-60 0-70z"/>
    <path class="d" d="M28 13v74"/><path class="shaft" d="M12 50h62"/><path class="head" d="M70 39l18 11-18 11z"/>
    <path class="shaft" d="M13 43l7 7-7 7"/></g>`,
  domino: `<rect class="f" x="5" y="27" width="90" height="46" rx="9"/><path class="d" d="M50 31v38"/>
    <circle class="dd" cx="27" cy="50" r="5.5"/><circle class="dd" cx="64" cy="40" r="5.5"/><circle class="dd" cx="78" cy="60" r="5.5"/>`,
};

const DISK_HELD = `<g class="disk"><circle cx="71" cy="47" r="16"/><circle class="disk-in" cx="71" cy="47" r="5"/></g>`;
const DISK_EMPTY = `<circle class="disk-empty" cx="71" cy="47" r="14"/>`;

/** SVG markup for a piece. opts.hasDisk (discus), opts.domino: 'h' | 'v' for on-board 2-square art. */
export function pieceMarkup(type, color, opts = {}) {
  const cls = `pc-svg ${color === 'w' ? 'w' : 'b'}`;
  if (type === 'domino' && opts.domino) {
    if (opts.domino === 'h') {
      return `<svg class="${cls}" viewBox="0 0 200 100" aria-hidden="true"><rect class="f" x="8" y="12" width="184" height="76" rx="16"/>
        <path class="d" d="M100 18v64"/><circle class="dd" cx="52" cy="50" r="9"/><circle class="dd" cx="134" cy="32" r="9"/><circle class="dd" cx="166" cy="68" r="9"/></svg>`;
    }
    return `<svg class="${cls}" viewBox="0 0 100 200" aria-hidden="true"><rect class="f" x="12" y="8" width="76" height="184" rx="16"/>
      <path class="d" d="M18 100h64"/><circle class="dd" cx="50" cy="52" r="9"/><circle class="dd" cx="32" cy="134" r="9"/><circle class="dd" cx="68" cy="166" r="9"/></svg>`;
  }
  let inner = ART[type] || '';
  if (type === 'discus') inner += opts.hasDisk === false ? DISK_EMPTY : DISK_HELD;
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${inner}</svg>`;
}

export function pieceIcon(type, color = 'w', extraClass = '') {
  const el = h('span.piece-icon' + (extraClass ? '.' + extraClass : ''), { title: PIECE_META[type].name });
  el.appendChild(svgEl(pieceMarkup(type, color)));
  return el;
}

// ----------------------------------------------------------- rules text --
export const PIECE_INFO = {
  king: {
    summary: 'Moves one square in any direction. It is never captured: trap it (checkmate) to win.',
    rules: [`Starts on ${RULES.kingSquare.w} (White) or ${RULES.kingSquare.b} (Black), right behind the e-pawn. Free, and you always have exactly one.`, 'There is no castling in this game.'],
  },
  queen: { summary: 'Moves any number of squares in a straight line or diagonal.', rules: [] },
  rook: { summary: 'Moves any number of squares horizontally or vertically.', rules: [] },
  bishop: { summary: 'Moves any number of squares diagonally.', rules: [] },
  knight: { summary: 'Jumps in an L shape: two squares one way, then one square sideways. It leaps over pieces.', rules: [] },
  pawn: {
    summary: 'Moves 1 square forward (2 on its first move). Captures 1 square diagonally forward.',
    rules: [
      'Starts on rank 3 (White) or rank 8 (Black). Free: you always get 8 and can\'t buy more.',
      'En passant works as in normal chess.',
      'Promotes on the far rank to any piece except a King, Pawn or Domino.',
    ],
  },
  bomber: {
    summary: 'Moves like a rook, but only 1 to 3 squares. When it captures, it explodes.',
    rules: [
      'The blast removes the Bomber, the piece it captured, and whatever stands on the next square beyond it in the same direction. That includes your own pieces.',
      'If a Bomber could blow up a king (as the target or as the square behind it), that king is in check.',
      'You may not make a capture that would blow up your own king.',
    ],
  },
  centurion: {
    summary: 'Moves like a king. When it starts its move on one of the 4 centre squares (d5, e5, d6, e6), it moves like a queen.',
    rules: ['It captures the same way it moves.', 'The centre squares are outlined in gold on the board.'],
  },
  discus: {
    summary: 'Steps like a king but can\'t capture by moving. Instead it throws its disk exactly 2 squares in any direction.',
    rules: [
      'The disk flies over the first square and lands on the second. If an enemy piece is there, it is captured.',
      'Throwing uses your turn. The Discus stays where it is and can\'t throw again until it walks onto the disk to pick it up.',
      'Any piece may stand on a disk. A piece standing on it blocks the pick-up.',
      'A Discus holding its disk exactly 2 squares from a king (in a straight line or diagonal) gives check.',
    ],
  },
  medusa: {
    summary: 'Moves like a queen but can never capture. Every enemy piece next to it is frozen.',
    rules: [
      'Frozen pieces can\'t move, capture or throw, and they don\'t give check.',
      'Kings are never frozen.',
      'A piece stays frozen while it is next to the Medusa. Move the Medusa away (or capture it) to unfreeze.',
      'Two enemy Medusas next to each other freeze each other.',
    ],
  },
  skirmisher: {
    summary: 'Moves 1 square forward or 1 square backward. Captures 1 square diagonally forward.',
    rules: ['It can\'t capture backwards.', 'It never promotes and has no double step.'],
  },
  warden: {
    summary: 'Moves like a king, or 2 squares in a straight line (up, down, left or right).',
    rules: ['The 2-square move can\'t jump: the square in between must be empty.', 'There is no 2-square diagonal move.'],
  },
  hunter: {
    summary: `Moves diagonally like a bishop, but only up to ${RULES.hunterBaseRange} squares. Each capture adds +${RULES.hunterRangePerCapture} to its range.`,
    rules: ['Its current range is shown on the piece.'],
  },
  domino: {
    summary: 'A long piece that covers 2 squares. It moves by tipping over: one half swings around the other half.',
    rules: [
      'Half turn: it rolls one square along its length (c4–d4 becomes d4–e4).',
      'Quarter turn: it turns 90° to stand up or lie down (c4–d4 becomes d4–d5).',
      'Every square the swinging half passes over must be empty. A half turn may swing over either side.',
      'It captures by landing its swinging half on an enemy piece.',
      'Capturing either half removes the whole Domino. Placed horizontally or vertically in the draft.',
    ],
  },
};

// ------------------------------------------------------------- diagrams --
const D = (pieces, focus, extra = {}) => ({ pieces, focus, area: ['a2', 'g8'], ...extra });
export const DIAGRAMS = {
  king: [D([['w', 'king', 'd5']], 'd5')],
  queen: [D([['w', 'queen', 'd5'], ['b', 'knight', 'f7'], ['w', 'pawn', 'b5']], 'd5')],
  rook: [D([['w', 'rook', 'd5'], ['b', 'pawn', 'd7']], 'd5')],
  bishop: [D([['w', 'bishop', 'd5'], ['b', 'pawn', 'f7']], 'd5')],
  knight: [D([['w', 'knight', 'd5'], ['w', 'pawn', 'd6'], ['b', 'pawn', 'e7']], 'd5')],
  pawn: [D([['w', 'pawn', 'd3'], ['b', 'knight', 'e4']], 'd3', { caption: 'First move: 1 or 2 squares. Captures diagonally.' })],
  bomber: [D([['w', 'bomber', 'd5'], ['b', 'pawn', 'd7'], ['b', 'knight', 'd8']], 'd5', { caption: 'Capturing the pawn also blows up the knight behind it, and the Bomber.' })],
  centurion: [
    D([['w', 'centurion', 'b3']], 'b3', { caption: 'Off-centre: king moves.', center: true }),
    D([['w', 'centurion', 'd5'], ['b', 'rook', 'g8']], 'd5', { caption: 'On a centre square: queen moves.', center: true }),
  ],
  discus: [
    D([['w', 'discus', 'd5'], ['w', 'pawn', 'd6'], ['b', 'knight', 'd7'], ['b', 'pawn', 'c4']], 'd5', { caption: 'Steps 1 (no capture) or throws exactly 2, over anything.' }),
    D([['w', 'discus', 'd5', { hasDisk: false }]], 'd5', { disks: ['f7'], caption: 'After a throw: walk onto the disk to pick it up.' }),
  ],
  medusa: [D([['w', 'medusa', 'd5'], ['b', 'rook', 'e6'], ['b', 'pawn', 'c4'], ['b', 'king', 'c6'], ['b', 'bishop', 'f3']], 'd5', { caption: 'Adjacent enemies are frozen (kings excepted). Never captures.' })],
  skirmisher: [D([['w', 'skirmisher', 'd5'], ['b', 'pawn', 'c6'], ['b', 'pawn', 'e4']], 'd5', { caption: 'Forward or back 1. Captures diagonally forward only.' })],
  warden: [D([['w', 'warden', 'd5'], ['w', 'pawn', 'd6']], 'd5', { caption: 'King moves + 2 straight. The pawn blocks the 2-step upward.' })],
  hunter: [
    D([['w', 'hunter', 'd5']], 'd5', { caption: 'Range 2 to start.' }),
    D([['w', 'hunter', 'd5', { kills: 2 }]], 'd5', { caption: 'After 2 captures: range 4.' }),
  ],
  domino: [
    D([['w', 'domino', ['c5', 'd5']], ['b', 'pawn', 'e5']], 'c5', { caption: 'All six ways it can tip. Landing on e5 captures.' }),
    D([['w', 'domino', ['c5', 'd5']], ['w', 'pawn', 'd6']], 'c5', { swing: ['c4', 'd4', 'e4'], caption: 'Rolling to e5: the top path is blocked, so it swings underneath.' }),
  ],
};

export function renderDiagram(spec) {
  const [lo, hi] = spec.area.map(sqIndex);
  const f0 = fileOf(lo), r0 = rankOf(lo), cols = fileOf(hi) - f0 + 1, rows = rankOf(hi) - r0 + 1;
  const s = positionFromPieces(spec.pieces, { turn: spec.pieces[0][0] });
  const pid = spec.focus ? s.board[sqIndex(spec.focus)] : null;
  for (const d of spec.disks || []) s.disks.push({ owner: pid, color: 'w', sq: sqIndex(d) });
  const marks = {};
  if (pid != null) {
    for (const m of pseudoMovesFor(s, pid)) {
      marks[m.to] = m.throw ? (m.caps.length ? 'throwcap' : 'throw') : m.caps.length ? 'cap' : 'move';
      if (m.blast && m.blast[1] != null) marks[m.blast[1]] = 'blast';
    }
  }
  for (const sq of spec.swing || []) marks[sqIndex(sq)] = 'swing';
  const frozen = frozenSet(s);
  const center = new Set(spec.center ? RULES.centerSquares.map(sqIndex) : []);
  const box = h('div.diagram', { style: { aspectRatio: `${cols} / ${rows}` } });
  const pos = (i) => ({ x: fileOf(i) - f0, y: rows - 1 - (rankOf(i) - r0) });
  const place = (el, i, w = 1, hgt = 1) => {
    const p = pos(i);
    Object.assign(el.style, { left: (p.x / cols) * 100 + '%', top: (p.y / rows) * 100 + '%', width: (w / cols) * 100 + '%', height: (hgt / rows) * 100 + '%' });
    return el;
  };
  for (let r = r0; r < r0 + rows; r++) {
    for (let f = f0; f < f0 + cols; f++) {
      const i = r * 8 + f;
      box.appendChild(place(h('div.dsq.' + ((f + r) % 2 ? 'l' : 'd') + (center.has(i) ? '.center' : '')), i));
    }
  }
  for (const [i, kind] of Object.entries(marks)) {
    const sq = +i;
    if (fileOf(sq) < f0 || fileOf(sq) >= f0 + cols || rankOf(sq) < r0 || rankOf(sq) >= r0 + rows) continue;
    box.appendChild(place(h('div.mk.' + kind), sq));
  }
  for (const d of s.disks) box.appendChild(place(h('div.disk-token.w'), d.sq));
  for (const p of Object.values(s.pieces)) {
    let el;
    if (p.type === 'domino') {
      const horiz = rankOf(p.sq) === rankOf(p.sq2);
      const a = horiz ? (fileOf(p.sq) < fileOf(p.sq2) ? p.sq : p.sq2) : (rankOf(p.sq) > rankOf(p.sq2) ? p.sq : p.sq2);
      el = place(h('div.pc'), a, horiz ? 2 : 1, horiz ? 1 : 2);
      el.appendChild(svgEl(pieceMarkup('domino', p.color, { domino: horiz ? 'h' : 'v' })));
    } else {
      el = place(h('div.pc' + (p.id === pid ? '.focus' : '')), p.sq);
      el.appendChild(svgEl(pieceMarkup(p.type, p.color, { hasDisk: p.hasDisk })));
      if (p.type === 'hunter') el.appendChild(h('span.badge', String(hunterRange(p))));
    }
    if (frozen.has(p.id)) el.classList.add('frozen');
    box.appendChild(el);
  }
  return h('figure.diagram-fig', box, spec.caption ? h('figcaption', spec.caption) : null);
}

export function diagramLegend(type) {
  const items = [['move', 'move'], ['cap', 'capture']];
  if (type === 'bomber') items.push(['blast', 'also destroyed']);
  if (type === 'discus') items.push(['throw', 'throw (empty)'], ['throwcap', 'throw capture']);
  if (type === 'domino') items.push(['swing', 'swing path']);
  if (type === 'medusa') items.push(['frozen-key', 'frozen']);
  return h('div.legend', items.map(([k, label]) => h('span.legend-item', h('span.legend-swatch.' + k), label)));
}

/** Full info card for a piece type (optionally a live piece for dynamic status). */
export function pieceCard(type, live = null, { compact = false } = {}) {
  const info = PIECE_INFO[type];
  const meta = PIECE_META[type];
  const cost = pieceCost(type);
  const status = [];
  if (live) {
    if (type === 'hunter') status.push(`Current range: ${hunterRange(live)} (${live.kills || 0} capture${live.kills === 1 ? '' : 's'})`);
    if (type === 'discus') status.push(live.hasDisk ? 'Holding its disk: can throw.' : 'Disk is on the board: walk onto it to pick it up.');
    if (live.frozen) status.push('Frozen by an adjacent Medusa: it can\'t move or attack right now.');
  }
  const color = live?.color ?? 'w';
  return h('div.piece-card' + (compact ? '.compact' : ''),
    h('div.piece-card-head', pieceIcon(type, color, 'lg'),
      h('div', h('h3', meta.name), h('div.muted', BUYABLE_TYPES.includes(type) ? `${cost} points` : type === 'king' || type === 'pawn' ? 'Free' : ''))),
    status.length ? h('div.piece-status', status.map((t) => h('div', t))) : null,
    h('p.summary', info.summary),
    info.rules.length ? h('ul.rules', info.rules.map((r) => h('li', r))) : null,
    h('div.diagrams', DIAGRAMS[type].map(renderDiagram)),
    diagramLegend(type),
  );
}

export function showPieceInfo(type, live = null) {
  modal({ title: PIECE_META[type].name, body: pieceCard(type, live), className: 'piece-modal' });
}
