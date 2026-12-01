// Board view: renders an engine state with highlights; reports taps and drags.
import { h, svgEl } from './dom.js';
import { pieceMarkup } from './pieces.js';
import { fileOf, rankOf, sqName, frozenSet, isCenter, hunterRange, findKing } from '/shared/engine.js';
import { BOARD_FILES as W, BOARD_RANKS as H, PIECE_META } from '/shared/config.js';
import { settings } from './settings.js';

export class BoardView {
  /**
   * opts.onTap(sq), opts.onDrop(fromSq, toSq), opts.canDrag(sq) -> bool,
   * opts.onDragStart(sq), opts.onHover(sq|null)
   */
  constructor(host, opts = {}) {
    this.opts = opts;
    this.flipped = false;
    this.root = h('div.board', { role: 'grid', 'aria-label': 'Game board' });
    this.sqLayer = h('div.layer.squares');
    this.markLayer = h('div.layer.marks');
    this.pieceLayer = h('div.layer.pieces');
    this.topLayer = h('div.layer.top');
    this.fxLayer = h('div.layer.fx-layer');
    this.root.append(this.sqLayer, this.markLayer, this.pieceLayer, this.topLayer, this.fxLayer);
    host.appendChild(this.root);
    this.squares = [];
    for (let i = 0; i < W * H; i++) {
      const el = h('div.sq.' + ((fileOf(i) + rankOf(i)) % 2 ? 'l' : 'd'));
      this.squares.push(el);
      this.sqLayer.appendChild(el);
    }
    this.pieceEls = new Map();
    this.model = null;
    this.layoutSquares();
    this.bindInput();
  }

  setFlipped(f) {
    if (this.flipped === !!f) return;
    this.flipped = !!f;
    // Flip instantly: only real moves should animate.
    this.root.classList.add('no-anim');
    this.layoutSquares();
    if (this.model) this.render(this.model);
    requestAnimationFrame(() => requestAnimationFrame(() => this.root.classList.remove('no-anim')));
  }

  pos(i) {
    const f = fileOf(i), r = rankOf(i);
    return { x: this.flipped ? W - 1 - f : f, y: this.flipped ? r : H - 1 - r };
  }

  place(el, i, w = 1, hh = 1) {
    const p = this.pos(i);
    el.style.left = (p.x * 100) / W + '%';
    el.style.top = (p.y * 100) / H + '%';
    el.style.width = (w * 100) / W + '%';
    el.style.height = (hh * 100) / H + '%';
    return el;
  }

  layoutSquares() {
    this.squares.forEach((el, i) => {
      this.place(el, i);
      el.textContent = '';
      if (!settings.coords) return;
      const p = this.pos(i);
      if (p.x === 0) el.appendChild(h('span.coord.rank', String(rankOf(i) + 1)));
      if (p.y === H - 1) el.appendChild(h('span.coord.file', sqName(i)[0]));
    });
  }

  sqFromPoint(x, y) {
    const r = this.root.getBoundingClientRect();
    const px = Math.floor(((x - r.left) / r.width) * W);
    const py = Math.floor(((y - r.top) / r.height) * H);
    if (px < 0 || px >= W || py < 0 || py >= H) return -1;
    const f = this.flipped ? W - 1 - px : px;
    const rk = this.flipped ? py : H - 1 - py;
    return rk * W + f;
  }

  bindInput() {
    const root = this.root;
    let down = null;
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const sq = this.sqFromPoint(e.clientX, e.clientY);
      if (sq < 0) return;
      down = { sq, x: e.clientX, y: e.clientY, id: e.pointerId, drag: false, el: null };
      if (this.opts.canDrag?.(sq)) {
        down.el = this.pieceElAt(sq);
        try { root.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      }
    });
    root.addEventListener('pointermove', (e) => {
      if (!down) {
        if (e.pointerType === 'mouse' && this.opts.onHover) this.opts.onHover(this.sqFromPoint(e.clientX, e.clientY));
        return;
      }
      if (!down.el || e.pointerId !== down.id) return;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (!down.drag && dist > 6) {
        down.drag = true;
        down.el.classList.add('dragging');
        this.opts.onDragStart?.(down.sq);
        down.el = this.pieceElAt(down.sq) || down.el;
        down.el.classList.add('dragging');
      }
      if (down.drag) {
        const r = root.getBoundingClientRect();
        const w = down.el.offsetWidth, hh = down.el.offsetHeight;
        down.el.style.left = ((e.clientX - r.left - w / 2) / r.width) * 100 + '%';
        down.el.style.top = ((e.clientY - r.top - hh / 2) / r.height) * 100 + '%';
        const over = this.sqFromPoint(e.clientX, e.clientY);
        this.setDragOver(over);
      }
    });
    const finish = (e, cancelled) => {
      if (!down || e.pointerId !== down.id) return;
      const d = down;
      down = null;
      this.setDragOver(-1);
      try { root.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
      const sq = this.sqFromPoint(e.clientX, e.clientY);
      if (d.drag) {
        d.el.classList.remove('dragging');
        if (!cancelled && sq >= 0 && sq !== d.sq) this.opts.onDrop?.(d.sq, sq);
        if (this.model) this.render(this.model); // snap back if the drop did nothing
      } else if (!cancelled && sq >= 0) {
        this.opts.onTap?.(sq);
      }
    };
    root.addEventListener('pointerup', (e) => finish(e, false));
    root.addEventListener('pointercancel', (e) => finish(e, true));
    root.addEventListener('pointerleave', () => { if (!down) this.opts.onHover?.(-1); });
  }

  setDragOver(sq) {
    if (this.dragOverEl) this.dragOverEl.remove();
    this.dragOverEl = null;
    if (sq >= 0) {
      this.dragOverEl = this.place(h('div.mk.dragover'), sq);
      this.topLayer.appendChild(this.dragOverEl);
    }
  }

  pieceElAt(sq) {
    const id = this.model?.state?.board?.[sq];
    return id == null ? null : this.pieceEls.get(id) || null;
  }

  /**
   * model: { state, selected:[sq], targets:[{sq, kind}], last:{from,to,blast}, zone:[sq],
   *          hint:[sq], ghost:{type,color,squares}, showCenter, interactiveColor }
   */
  render(model) {
    this.model = model;
    const s = model.state;
    this.root.classList.toggle('flipped', this.flipped);
    // marks
    const ml = this.markLayer;
    while (ml.firstChild) ml.removeChild(ml.firstChild);
    const top = this.topLayer;
    for (const el of [...top.children]) if (el !== this.dragOverEl) el.remove();
    const mark = (sq, cls, layer = ml) => layer.appendChild(this.place(h('div.mk.' + cls), sq));
    if (model.showCenter !== false) for (let i = 0; i < W * H; i++) if (isCenter(i)) mark(i, 'center');
    for (const sq of model.zone || []) mark(sq, 'zone');
    if (model.last) {
      for (const sq of model.last.from || []) mark(sq, 'last');
      for (const sq of model.last.to || []) mark(sq, 'last');
      for (const sq of model.last.blast || []) mark(sq, 'blasted');
    }
    for (const sq of model.selected || []) mark(sq, 'sel');
    let checkSq = -1;
    if (s.check) {
      const k = findKing(s, s.check);
      if (k) checkSq = k.sq;
    }
    if (checkSq >= 0) mark(checkSq, 'check');
    for (const sq of model.hint || []) mark(sq, 'hint', top);
    if (settings.showDots !== false || model.forceDots) {
      for (const t of model.targets || []) mark(t.sq, 'tgt.' + t.kind, top);
    }
    // disks
    for (const d of s.disks || []) mark(d.sq, 'disk-token.' + d.color + (model.highlightDisk === d.owner ? '.mine' : ''), top);
    // pieces
    const frozen = s.phase === 'play' || s.phase === 'over' ? frozenSet(s) : new Set();
    const seen = new Set();
    for (const p of Object.values(s.pieces)) {
      seen.add(p.id);
      let el = this.pieceEls.get(p.id);
      const horiz = p.type === 'domino' && rankOf(p.sq) === rankOf(p.sq2);
      const key = `${p.type}|${p.color}|${p.type === 'discus' ? p.hasDisk : ''}|${p.type === 'domino' ? (horiz ? 'h' : 'v') : ''}`;
      if (!el) {
        el = h('div.pc');
        this.pieceEls.set(p.id, el);
        this.pieceLayer.appendChild(el);
      }
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        el.innerHTML = '';
        el.appendChild(svgEl(pieceMarkup(p.type, p.color, { hasDisk: p.hasDisk, domino: p.type === 'domino' ? (horiz ? 'h' : 'v') : null })));
      }
      el.className = 'pc ' + p.color + ' t-' + p.type;
      el.setAttribute('aria-label', `${p.color === 'w' ? 'White' : 'Black'} ${PIECE_META[p.type].name} on ${sqName(p.sq)}`);
      if (frozen.has(p.id)) el.classList.add('frozen');
      if (p.type === 'centurion' && isCenter(p.sq)) el.classList.add('empowered');
      let badge = el.querySelector('.badge');
      if (p.type === 'hunter') {
        if (!badge) badge = el.appendChild(h('span.badge'));
        badge.textContent = String(hunterRange(p));
      } else if (badge) badge.remove();
      if (p.type === 'domino') {
        let a;
        if (horiz) {
          const left = this.pos(p.sq).x < this.pos(p.sq2).x ? p.sq : p.sq2;
          a = left;
          this.place(el, a, 2, 1);
        } else {
          const upper = this.pos(p.sq).y < this.pos(p.sq2).y ? p.sq : p.sq2;
          this.place(el, upper, 1, 2);
        }
      } else {
        this.place(el, p.sq);
      }
    }
    for (const [id, el] of this.pieceEls) {
      if (!seen.has(id)) {
        el.remove();
        this.pieceEls.delete(id);
      }
    }
    // ghost (placement preview)
    if (model.ghost) {
      const g = model.ghost;
      let el;
      if (g.type === 'domino' && g.squares.length === 2) {
        const horiz = rankOf(g.squares[0]) === rankOf(g.squares[1]);
        const a = horiz
          ? (this.pos(g.squares[0]).x < this.pos(g.squares[1]).x ? g.squares[0] : g.squares[1])
          : (this.pos(g.squares[0]).y < this.pos(g.squares[1]).y ? g.squares[0] : g.squares[1]);
        el = this.place(h('div.pc.ghost'), a, horiz ? 2 : 1, horiz ? 1 : 2);
        el.appendChild(svgEl(pieceMarkup('domino', g.color, { domino: horiz ? 'h' : 'v' })));
      } else {
        el = this.place(h('div.pc.ghost'), g.squares[0]);
        el.appendChild(svgEl(pieceMarkup(g.type, g.color)));
      }
      top.appendChild(el);
    }
  }

  flash(squares, cls = 'boom') {
    for (const sq of squares) {
      const el = this.place(h('div.fx.' + cls), sq);
      this.fxLayer.appendChild(el);
      setTimeout(() => el.remove(), 700);
    }
  }
}
