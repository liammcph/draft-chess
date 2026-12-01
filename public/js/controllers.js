// Turn taps/drags into moves (PlayController) or draft placements (PlacementController).
import { legalMoves, sqName, squaresOf, placementOptions, deployZone, budgetLeft } from '/shared/engine.js';
import { PROMOTION_TYPES, PIECE_META, pieceCost, BUYABLE_TYPES } from '/shared/config.js';
import { h, modal } from './dom.js';
import { pieceIcon, showPieceInfo } from './pieces.js';

export function pickPromotion(color) {
  return new Promise((resolve) => {
    let chosen = null;
    const m = modal({
      title: 'Promote your pawn to…',
      className: 'promo-modal',
      body: h('div.promo-grid', PROMOTION_TYPES.map((t) => h('button.promo-btn', {
        onclick: () => { chosen = t; m.close(); },
        'aria-label': PIECE_META[t].name,
      }, pieceIcon(t, color), h('span', PIECE_META[t].name)))),
      onClose: () => resolve(chosen),
    });
  });
}

export class PlayController {
  /**
   * getState(): engine state shown on the board
   * canMove(color): may the local user move pieces of this color right now?
   * onMove(input, move): input = { from, to, promo }
   * onInspect(piece | null), onChange()
   */
  constructor({ getState, canMove, onMove, onInspect, onChange, canMovePiece }) {
    Object.assign(this, { getState, canMove, onMove, onInspect, onChange, canMovePiece });
    this.selected = null;
    this.cacheState = null;
    this.cacheMoves = [];
  }

  legal() {
    const s = this.getState();
    if (this.cacheState !== s) {
      this.cacheState = s;
      this.cacheMoves = s && s.phase === 'play' ? legalMoves(s) : [];
    }
    return this.cacheMoves;
  }

  movable(pid) {
    const s = this.getState();
    const p = s?.pieces[pid];
    return !!p && s.phase === 'play' && p.color === s.turn && this.canMove(p.color) && (!this.canMovePiece || this.canMovePiece(p));
  }

  select(pid) {
    this.selected = pid;
    this.onChange?.();
  }

  reset() {
    this.selected = null;
  }

  targets() {
    if (this.selected == null) return [];
    const by = new Map();
    const blasts = new Set();
    for (const m of this.legal()) {
      if (m.pid !== this.selected) continue;
      const kind = m.throw ? (m.caps.length ? 'throwcap' : 'throw') : m.caps.length ? 'cap' : 'move';
      if (!by.has(m.to)) by.set(m.to, { sq: m.to, kind });
      if (m.blast && m.blast[1] != null) blasts.add(m.blast[1]);
    }
    for (const sq of blasts) if (!by.has(sq)) by.set(sq, { sq, kind: 'blast' });
    return [...by.values()];
  }

  canDrag(sq) {
    const s = this.getState();
    const pid = s?.board[sq];
    return pid != null && this.movable(pid);
  }

  dragStart(sq) {
    const s = this.getState();
    const pid = s.board[sq];
    if (pid != null && this.movable(pid)) {
      this.onInspect?.(s.pieces[pid]);
      this.select(pid);
    }
  }

  drop(from, to) {
    const s = this.getState();
    const pid = s.board[from];
    if (pid == null || !this.movable(pid)) return;
    if (!this.attempt(pid, to)) this.select(pid);
  }

  tap(sq) {
    const s = this.getState();
    if (!s) return;
    const pid = s.board[sq];
    if (this.selected != null) {
      if (this.targets().some((t) => t.sq === sq && t.kind !== 'blast')) {
        this.attempt(this.selected, sq);
        return;
      }
      if (pid === this.selected) {
        this.select(null);
        return;
      }
    }
    if (pid != null) {
      this.onInspect?.(s.pieces[pid]);
      if (this.movable(pid)) {
        this.select(pid);
        return;
      }
    }
    this.select(null);
  }

  attempt(pid, to) {
    const cands = this.legal().filter((m) => m.pid === pid && m.to === to);
    if (!cands.length) return false;
    const s = this.getState();
    const finish = (m, promo) => {
      this.selected = null;
      this.onMove({ from: sqName(m.from), to: sqName(m.to), promo }, m);
      this.onChange?.();
    };
    if (cands.some((c) => c.promo)) {
      pickPromotion(s.pieces[pid].color).then((promo) => {
        if (!promo) return;
        const m = cands.find((c) => c.promo === promo);
        if (m) finish(m, promo);
      });
      return true;
    }
    finish(cands[0]);
    return true;
  }

  model() {
    const s = this.getState();
    const p = this.selected != null ? s?.pieces[this.selected] : null;
    return { selected: p ? squaresOf(p) : [], targets: p ? this.targets() : [], highlightDisk: p?.type === 'discus' ? p.id : null };
  }
}

export class PlacementController {
  /**
   * getState(), color() -> 'w'|'b', canPlace() -> bool,
   * onPlace(type, [sqIndex...]), onChange(), budget(): points left (defaults to the draft budget)
   */
  constructor({ getState, color, canPlace, onPlace, onChange, budget }) {
    Object.assign(this, { getState, color, canPlace, onPlace, onChange });
    this.budget = budget || (() => budgetLeft(this.getState(), this.color()));
    this.type = null;
    this.first = null;
  }

  setType(type) {
    this.type = this.type === type ? null : type;
    this.first = null;
    this.onChange?.();
  }

  affordable(type) {
    return pieceCost(type) <= this.budget();
  }

  options() {
    if (!this.type || !this.canPlace() || !this.affordable(this.type)) return [];
    return placementOptions(this.getState(), this.color(), this.type);
  }

  tap(sq) {
    if (!this.type || !this.canPlace()) return false;
    const opts = this.options();
    if (this.type !== 'domino') {
      if (opts.some((o) => o[0] === sq)) {
        this.place([sq]);
        return true;
      }
      return false;
    }
    if (this.first == null || sq === this.first) {
      this.first = this.first === sq ? null : opts.some((o) => o.includes(sq)) ? sq : null;
      this.onChange?.();
      return this.first != null;
    }
    if (opts.some((o) => o.includes(this.first) && o.includes(sq))) {
      this.place([this.first, sq]);
      return true;
    }
    if (opts.some((o) => o.includes(sq))) {
      this.first = sq;
      this.onChange?.();
      return true;
    }
    return false;
  }

  place(squares) {
    const type = this.type;
    this.first = null;
    this.onPlace(type, squares);
    if (!this.affordable(type)) this.type = null;
    this.onChange?.();
  }

  model() {
    const color = this.color();
    const zone = deployZone(color);
    if (!this.type || !this.canPlace()) return { zone: this.canPlace() ? zone : [], targets: [] };
    const opts = this.options();
    let squares;
    if (this.type === 'domino' && this.first != null) {
      squares = opts.filter((o) => o.includes(this.first)).map((o) => (o[0] === this.first ? o[1] : o[0]));
    } else {
      squares = [...new Set(opts.flat())];
    }
    return {
      zone,
      targets: squares.map((sq) => ({ sq, kind: 'place' })),
      selected: this.first != null ? [this.first] : [],
    };
  }
}

/** Shop of buyable pieces. Returns { el, update() }. */
export function shop({ getBudget, getSelected, onSelect, enabled = () => true, color = () => 'w' }) {
  const buttons = new Map();
  const el = h('div.shop', BUYABLE_TYPES.map((t) => {
    const btn = h('button.shop-item', { type: 'button', onclick: () => onSelect(t), 'aria-label': `${PIECE_META[t].name}, ${pieceCost(t)} points` },
      pieceIcon(t, color()), h('span.shop-name', PIECE_META[t].name), h('span.shop-cost', String(pieceCost(t))));
    const info = h('button.shop-info', {
      type: 'button', 'aria-label': `How the ${PIECE_META[t].name} moves`, title: 'How it moves',
      onclick: (e) => { e.stopPropagation(); showPieceInfo(t); },
    }, 'i');
    const wrap = h('div.shop-cell', btn, info);
    buttons.set(t, { wrap, btn });
    return wrap;
  }));
  const update = () => {
    const left = getBudget();
    const on = enabled();
    for (const [t, { wrap, btn }] of buttons) {
      const afford = pieceCost(t) <= left;
      btn.disabled = !on || !afford;
      wrap.classList.toggle('selected', getSelected() === t);
      wrap.classList.toggle('unaffordable', !afford);
    }
  };
  update();
  return { el, update };
}
