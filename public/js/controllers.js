// Turn taps/drags into moves (PlayController) or draft placements (PlacementController).
import { legalMoves, sqName, squaresOf, placementOptions, deployZone, budgetLeft } from '/shared/engine.js';
import { PROMOTION_TYPES, PIECE_META, pieceCost, BUYABLE_TYPES } from '/shared/config.js';
import { h, modal } from './dom.js';
import { pieceIcon } from './pieces.js';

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
   * onPlace(type, [sqIndex]), onChange(), budget(): points left (defaults to the draft budget)
   */
  constructor({ getState, color, canPlace, onPlace, onChange, budget }) {
    Object.assign(this, { getState, color, canPlace, onPlace, onChange });
    this.budget = budget || (() => budgetLeft(this.getState(), this.color()));
    this.type = null;
  }

  setType(type) {
    this.type = this.type === type ? null : type;
    this.onChange?.();
  }

  clear() {
    this.type = null;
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
    if (!this.options().some((o) => o[0] === sq)) return false;
    this.place([sq]);
    return true;
  }

  place(squares) {
    const type = this.type;
    this.onPlace(type, squares);
    if (!this.affordable(type)) this.type = null;
    this.onChange?.();
  }

  model() {
    const zone = deployZone(this.color());
    if (!this.type || !this.canPlace()) return { zone: this.canPlace() ? zone : [], targets: [] };
    const squares = [...new Set(this.options().flat())];
    return { zone, targets: squares.map((sq) => ({ sq, kind: 'place' })), selected: [] };
  }
}

/**
 * Shop of buyable pieces: a coin with the cost, the piece and its name.
 * Tiles stay tappable when you can't buy (so you can read about a piece):
 * onPick(type) decides what a tap does. Returns { el, update() }.
 */
export function shop({ getBudget, getSelected, onPick, canBuy = () => true, color = () => 'w' }) {
  const tiles = new Map();
  const el = h('div.shop', BUYABLE_TYPES.map((t) => {
    const btn = h('button.shop-item', { type: 'button', onclick: () => onPick(t) },
      h('span.coin', String(pieceCost(t))), pieceIcon(t, color()), h('span.shop-name', PIECE_META[t].name));
    tiles.set(t, btn);
    return btn;
  }));
  const update = () => {
    const left = getBudget();
    const on = canBuy();
    for (const [t, btn] of tiles) {
      const afford = pieceCost(t) <= left;
      const sel = getSelected() === t;
      btn.classList.toggle('off', !on || !afford);
      btn.classList.toggle('selected', sel);
      btn.setAttribute('aria-pressed', String(sel));
      btn.setAttribute('aria-label', `${PIECE_META[t].name}, ${pieceCost(t)} points${afford ? '' : ', not enough points'}`);
    }
  };
  update();
  return { el, update };
}
