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
  centurion: `<path class="f" d="M15 92c0-22 6-36 14-46l-3-16 5-22 11 16 30-12 4 5-16 13 10 1-15 9-11 1 11 4-8 5 11 5-8 5 11 7-6 3c6 6 10 14 11 22z"/>
    <path class="d" d="M32 14l2 12"/><circle class="dd" cx="45" cy="30" r="2.8"/><circle class="dd" cx="73" cy="14" r="2.4"/>
    <path class="moon" d="M92.5 2.2A9 9 0 1 0 92.5 17.8 9 9 0 0 1 92.5 2.2z"/>`,
  discus: `<circle class="f" cx="38" cy="24" r="11"/>
    <path class="f" d="M24 84c0-19 5-34 14-45 9 11 14 26 14 45z"/>
    <rect class="f" x="15" y="81" width="46" height="11" rx="4"/>`,
  medusa: `<g class="snake"><path d="M34 37C24 33 25 22 15 19"/><path d="M41 31c-5-9 1-16-6-23"/>
    <path d="M50 29c0-9 7-14 2-23"/><path d="M59 31c5-9-1-16 6-23"/><path d="M66 37c10-4 9-15 19-18"/></g>
    <circle class="f" cx="50" cy="50" r="21"/>
    <circle class="dd" cx="42" cy="48" r="3.6"/><circle class="dd" cx="58" cy="48" r="3.6"/>
    <path class="d" d="M43 59c4 3 10 3 14 0"/><path class="f" d="M31 92c2-12 9-19 19-19s17 7 19 19z"/>`,
  skirmisher: `<path class="f" d="M28 33 8 21l14 20z"/><path class="f" d="M46 33l20-12-14 20z"/>
    <circle class="f" cx="37" cy="36" r="12"/>
    <circle class="dd" cx="32.5" cy="35" r="2.4"/><circle class="dd" cx="41.5" cy="35" r="2.4"/>
    <path class="d" d="M32 42c3 2 7 2 10 0"/>
    <path class="f" d="M25 84c0-14 5-25 8-33h8c3 8 8 19 8 33z"/>
    <rect class="f" x="16" y="81" width="42" height="11" rx="4"/>
    <path class="arrow" d="M81 12l12 16h-7v44h7L81 88 69 72h7V28h-7z"/>`,
  warden: `<path class="f" d="M50 7l33 12c0 35-10 57-33 74C27 76 17 54 17 19z"/>
    <path class="plus" d="M44 24h12v16h16v12H56v16H44V52H28V40h16z"/>`,
  hunter: `<path class="cape" d="M19 64 12 18l21 16 17-8 17 8 21-16-7 46z"/>
    <path class="f" d="M11 92c2-20 12-31 26-34l13 13 13-13c14 3 24 14 26 34z"/>
    <path class="f" d="M50 28c-11 0-18 9-18 21 0 13 8 22 18 22s18-9 18-22c0-12-7-21-18-21z"/>
    <path class="dd" d="M31 48c0-13 8-21 19-21s19 8 19 21c-5-5-11-7-15-4l-4 8-4-8c-4-3-10-1-15 4z"/>
    <circle class="eye" cx="43" cy="53" r="2.6"/><circle class="eye" cx="57" cy="53" r="2.6"/>
    <path class="d" d="M43 62h14"/><path class="fang" d="M44.5 62l2 6 2-6zM51.5 62l2 6 2-6z"/>`,
};

const DISK_HELD = `<g class="disk"><circle cx="71" cy="47" r="16"/><circle class="disk-in" cx="71" cy="47" r="5"/></g>`;
const DISK_EMPTY = `<circle class="disk-empty" cx="71" cy="47" r="14"/>`;

/** SVG markup for a piece. opts.hasDisk: false draws a Discus without its disk. */
export function pieceMarkup(type, color, opts = {}) {
  const cls = `pc-svg ${color === 'w' ? 'w' : 'b'}`;
  let inner = ART[type] || '';
  if (type === 'discus') inner += opts.hasDisk === false ? DISK_EMPTY : DISK_HELD;
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true">${inner}</svg>`;
}

export function pieceIcon(type, color = 'w', extraClass = '') {
  const el = h('span.piece-icon' + (extraClass ? '.' + extraClass : ''), { title: pieceName(type) });
  el.appendChild(svgEl(pieceMarkup(type, color)));
  return el;
}

/** Display name; tolerates types from older rule versions. */
export const pieceName = (type) => PIECE_META[type]?.name ?? String(type);

// ----------------------------------------------------------- rules text --
// short: one line for status bars. summary: the headline rule. rules: details.
export const PIECE_INFO = {
  king: {
    short: 'Moves 1 square any way. Keep it safe.',
    summary: 'Moves 1 square in any direction. Checkmate the enemy King to win.',
    rules: [`Starts on ${RULES.kingSquare.w} (White) or ${RULES.kingSquare.b} (Black). Free.`, 'No castling.'],
  },
  queen: { short: 'Any distance, straight or diagonal.', summary: 'Moves any distance in a straight line or diagonal.', rules: [] },
  rook: { short: 'Any distance, straight.', summary: 'Moves any distance up, down, left or right.', rules: [] },
  bishop: { short: 'Any distance, diagonal.', summary: 'Moves any distance diagonally.', rules: [] },
  knight: { short: 'Jumps in an L.', summary: 'Jumps in an L: 2 squares one way, then 1 sideways. Leaps over pieces.', rules: [] },
  pawn: {
    short: 'Forward 1 (2 at first). Captures diagonally.',
    summary: 'Moves 1 square forward, or 2 on its first move. Captures 1 square diagonally forward.',
    rules: [
      `Starts on rank ${RULES.pawnRank.w} (White) or ${RULES.pawnRank.b} (Black). Free, and you can't buy more.`,
      'En passant works as in chess.',
      'Promotes on the last rank to any piece except a King or Pawn.',
    ],
  },
  bomber: {
    short: `Rook moves, up to ${RULES.bomberRange}. Explodes when it captures.`,
    summary: `Moves like a Rook, up to ${RULES.bomberRange} squares. Explodes when it captures.`,
    rules: [
      'The blast removes the Bomber, its target and the next square beyond the target, even if that piece is yours.',
      'A King that a Bomber could blow up is in check.',
      'You can\'t make a capture that would blow up your own King.',
    ],
  },
  centurion: {
    short: 'King moves. Queen moves from a centre square.',
    summary: 'Moves like a King. If it starts its move on a centre square, it transforms and moves like a Queen.',
    rules: [`The centre squares (${RULES.centerSquares.join(', ')}) are outlined in gold. Think of them as the full moon.`],
  },
  discus: {
    short: 'King steps. Throws its disk 2 squares to capture.',
    summary: `Steps like a King but can't capture by moving. Instead it throws its disk exactly ${RULES.discusThrowDistance} squares in any direction, capturing an enemy there.`,
    rules: [
      'The disk flies over the first square.',
      'Throwing uses your turn. To throw again, the Discus must walk onto its disk to pick it up.',
      'Any piece can stand on a disk, which blocks the pick-up.',
      `A Discus holding its disk checks a King ${RULES.discusThrowDistance} squares away in a straight line or diagonal.`,
    ],
  },
  medusa: {
    short: 'Rook moves. Never captures. Freezes adjacent enemies.',
    summary: 'Moves like a Rook but never captures. Every enemy piece next to it is frozen.',
    rules: [
      'Frozen pieces can\'t move, capture or give check.',
      'Kings are never frozen.',
      'Pieces unfreeze when the Medusa moves away or is captured.',
      'Two enemy Medusas side by side freeze each other.',
    ],
  },
  skirmisher: {
    short: '1 forward or back. Captures diagonally forward.',
    summary: 'Moves 1 square forward or back. Captures 1 square diagonally forward.',
    rules: ['Can\'t capture backward.', 'Never promotes. No double step.'],
  },
  warden: {
    short: 'King moves, or 2 straight (no jumping).',
    summary: 'Moves like a King, or 2 squares up, down, left or right.',
    rules: ['The 2-square move can\'t jump: the square in between must be empty.'],
  },
  hunter: {
    short: `Diagonal, range ${RULES.hunterBaseRange}. +${RULES.hunterRangePerCapture} range per capture.`,
    summary: `Moves diagonally up to ${RULES.hunterBaseRange} squares. Every capture feeds it, adding ${RULES.hunterRangePerCapture} to its range.`,
    rules: ['The badge on the piece shows its current range.'],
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
  bomber: [D([['w', 'bomber', 'd5'], ['b', 'pawn', 'd7'], ['b', 'knight', 'd8']], 'd5', { caption: 'Taking the pawn also destroys the Knight behind it, and the Bomber.' })],
  centurion: [
    D([['w', 'centurion', 'b3']], 'b3', { caption: 'Off-centre: King moves.', center: true }),
    D([['w', 'centurion', 'd5'], ['b', 'rook', 'g8']], 'd5', { caption: 'On a centre square: Queen moves.', center: true }),
  ],
  discus: [
    D([['w', 'discus', 'd5'], ['w', 'pawn', 'd6'], ['b', 'knight', 'd7'], ['b', 'pawn', 'c4']], 'd5', { caption: 'Steps 1 without capturing, or throws exactly 2, over anything.' }),
    D([['w', 'discus', 'd5', { hasDisk: false }]], 'd5', { disks: ['f7'], caption: 'After a throw: walk onto the disk to pick it up.' }),
  ],
  medusa: [D([['w', 'medusa', 'd5'], ['b', 'rook', 'e6'], ['b', 'pawn', 'c4'], ['b', 'king', 'c6'], ['b', 'bishop', 'f3']], 'd5', { caption: 'Adjacent enemies are frozen (not the King). Never captures.' })],
  skirmisher: [D([['w', 'skirmisher', 'd5'], ['b', 'pawn', 'c6'], ['b', 'pawn', 'e4']], 'd5', { caption: '1 forward or back. Captures diagonally forward only.' })],
  warden: [D([['w', 'warden', 'd5'], ['w', 'pawn', 'd6']], 'd5', { caption: 'King moves plus 2 straight. The pawn blocks the 2-step up.' })],
  hunter: [
    D([['w', 'hunter', 'd5']], 'd5', { caption: `Range ${RULES.hunterBaseRange} to start.` }),
    D([['w', 'hunter', 'd5', { kills: 2 }]], 'd5', { caption: `After 2 captures: range ${RULES.hunterBaseRange + 2 * RULES.hunterRangePerCapture}.` }),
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
  const frozen = frozenSet(s);
  const center = new Set(spec.center ? RULES.centerSquares.map(sqIndex) : []);
  const box = h('div.diagram', { style: { aspectRatio: `${cols} / ${rows}` } });
  const pos = (i) => ({ x: fileOf(i) - f0, y: rows - 1 - (rankOf(i) - r0) });
  const place = (el, i) => {
    const p = pos(i);
    Object.assign(el.style, { left: (p.x / cols) * 100 + '%', top: (p.y / rows) * 100 + '%', width: 100 / cols + '%', height: 100 / rows + '%' });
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
    const el = place(h('div.pc' + (p.id === pid ? '.focus' : '')), p.sq);
    el.appendChild(svgEl(pieceMarkup(p.type, p.color, { hasDisk: p.hasDisk })));
    if (p.type === 'hunter') el.appendChild(h('span.badge', String(hunterRange(p))));
    if (frozen.has(p.id)) el.classList.add('frozen');
    box.appendChild(el);
  }
  return h('figure.diagram-fig', box, spec.caption ? h('figcaption', spec.caption) : null);
}

export function diagramLegend(type) {
  const items = [['move', 'move'], ['cap', 'capture']];
  if (type === 'bomber') items.push(['blast', 'also destroyed']);
  if (type === 'discus') items.push(['throw', 'throw'], ['throwcap', 'throw capture']);
  if (type === 'medusa') items.push(['frozen-key', 'frozen']);
  return h('div.legend', items.map(([k, label]) => h('span.legend-item', h('span.legend-swatch.' + k), label)));
}

export function costLabel(type) {
  if (BUYABLE_TYPES.includes(type)) return h('span.cost', h('span.coin', String(pieceCost(type))), 'points');
  return h('span.cost', type === 'king' || type === 'pawn' ? 'Free' : '');
}

/** Full info card for a piece type (optionally a live piece for dynamic status). In a modal the title is the name. */
export function pieceCard(type, live = null, { titled = true } = {}) {
  const info = PIECE_INFO[type];
  if (!info) return h('div.piece-card', h('p.muted', `${pieceName(type)} is no longer in the game.`));
  const status = [];
  if (live) {
    if (type === 'hunter') status.push(`Current range: ${hunterRange(live)} (${live.kills || 0} capture${live.kills === 1 ? '' : 's'})`);
    if (type === 'discus') status.push(live.hasDisk ? 'Holding its disk: it can throw.' : 'Its disk is on the board: walk onto it to pick it up.');
    if (live.frozen) status.push('Frozen by an adjacent Medusa: it can\'t move or attack right now.');
  }
  const color = live?.color ?? 'w';
  return h('div.piece-card',
    h('div.piece-card-head', h('span.medal', pieceIcon(type, color)), h('div', titled ? h('h3', pieceName(type)) : null, costLabel(type))),
    status.length ? h('div.piece-status', status.map((t) => h('div', t))) : null,
    h('p.summary', info.summary),
    info.rules.length ? h('ul.rules', info.rules.map((r) => h('li', r))) : null,
    h('div.diagrams', DIAGRAMS[type].map(renderDiagram)),
    diagramLegend(type),
  );
}

export function showPieceInfo(type, live = null) {
  modal({ title: pieceName(type), body: pieceCard(type, live, { titled: false }), className: 'piece-modal' });
}
