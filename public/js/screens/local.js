// Pass & play: both sides on one device. Runs entirely in the browser (not recorded).
import { h, clear, toast, confirmDialog, add, icon } from '../dom.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceCard, pieceName } from '../pieces.js';
import { listArmies, armyCost, armyValid } from '../presets.js';
import { play, soundForMove } from '../sound.js';
import { settings } from '../settings.js';
import { REASON_TEXT } from './game.js';
import {
  COLOR_NAME, tableLayout, homeButton, renderPlate, statusRow, pieceBrief, infoButton, movesList, capitalize,
} from '../ui.js';
import * as E from '/shared/engine.js';
import { pieceCost } from '/shared/config.js';

export const layout = 'fit';

export function mount(root) {
  let state = null;
  let history = [];
  let records = [];
  let inspected = null; // { type, pid }
  let manualFlip = false;
  let freshPosition = false;

  const setupPanel = h('section.panel.trim.narrow');
  const T = tableLayout();
  const statusSec = h('section');
  const phaseSec = h('section');
  const controlsSec = h('section');
  const dock = h('div.panel.dock', statusSec, phaseSec, controlsSec);
  const infoPanel = h('section.panel.desk-only');
  add(T.side, dock, infoPanel);
  add(root, setupPanel, T.el);

  // ---------------------------------------------------------------- setup
  function renderSetup() {
    T.el.hidden = true;
    setupPanel.hidden = false;
    root.classList.remove('screen-fit');
    document.body.classList.remove('fit');
    const armies = listArmies().filter((a) => armyValid(a.items));
    const mk = () => h('select', armies.map((a) => h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)`)));
    const wSel = mk();
    const bSel = mk();
    bSel.selectedIndex = Math.min(1, armies.length - 1);
    let mode = 'draft';
    const presetRows = h('div', { hidden: true },
      h('div.army-row', h('span.swatch.w'), h('span', { style: { width: '48px' } }, 'White'), wSel),
      h('div.army-row', h('span.swatch.b'), h('span', { style: { width: '48px' } }, 'Black'), bSel));
    const seg = h('div.seg', { role: 'group', 'aria-label': 'Game mode', style: { marginBottom: '14px' } },
      ['draft', 'preset'].map((m) => h('button', { type: 'button', 'aria-pressed': String(m === mode), onclick: () => {
        mode = m;
        for (const b of seg.children) b.setAttribute('aria-pressed', String(b.textContent.toLowerCase() === m));
        presetRows.hidden = m !== 'preset';
      } }, m === 'draft' ? 'Draft' : 'Preset')));
    add(clear(setupPanel),
      h('h1', 'Pass & play'),
      h('p.muted', 'Two players, one device. Good for trying out pieces. These games aren’t recorded.'),
      seg, presetRows,
      h('button.btn.primary.big.block', {
        onclick: () => {
          if (mode === 'draft') return start(E.newGameState('draft', Math.random() < 0.5 ? 'w' : 'b'));
          const s = E.newGameState('preset');
          const w = E.validateArmy(s, 'w', armies.find((a) => a.id === wSel.value).items);
          const b = E.validateArmy(s, 'b', armies.find((a) => a.id === bSel.value).items);
          if (!w.ok || !b.ok) return toast('One of those armies isn’t valid.', 'error');
          start(E.applyArmies(s, { w: w.placements, b: b.placements }));
        },
      }, 'Start'),
      h('p.links', h('a', { href: '/', 'data-link': '' }, 'Back to the home page')));
  }

  // ----------------------------------------------------------------- game
  const toMove = () => (state.phase === 'draft' ? state.draft.turn : state.turn);
  const playCtl = new PlayController({
    getState: () => state,
    canMove: (c) => state.phase === 'play' && c === state.turn,
    onMove: (input) => {
      const r = E.playMove(state, input);
      if (!r.ok) return toast(r.error, 'error');
      history.push(state);
      records.push(r.record);
      state = r.state;
      inspected = null;
      play(soundForMove(r.record));
      if (r.record.kind === 'explode') board.flash(r.state.last.blast);
      if (state.phase === 'over') play('end');
      render();
    },
    onInspect: (p) => { inspected = { type: p.type, pid: p.id }; renderStatus(); renderInfo(); },
    onChange: () => renderBoard(),
  });
  const placeCtl = new PlacementController({
    getState: () => state,
    color: () => state.draft.turn,
    canPlace: () => state.phase === 'draft',
    onPlace: (type, squares) => {
      const r = E.draftPlace(state, state.draft.turn, type, squares.map(E.sqName));
      if (!r.ok) return toast(r.error, 'error');
      history.push(state);
      state = r.state;
      inspected = null;
      play('place');
      render();
    },
    onChange: () => { renderBoard(); shopUi.update(); renderStatus(); renderInfo(); },
  });
  const budget = () => (state?.draft?.turn ? E.budgetLeft(state, state.draft.turn) : 0);
  const shopUi = shop({
    getBudget: budget,
    getSelected: () => placeCtl.type,
    canBuy: () => state?.phase === 'draft',
    color: () => state?.draft?.turn || 'w',
    onPick: (t) => {
      if (state.phase === 'draft' && pieceCost(t) <= budget()) {
        placeCtl.setType(t);
        inspected = placeCtl.type ? { type: t, pid: null } : null;
      } else {
        inspected = { type: t, pid: null };
        toast(`Not enough points for a ${pieceName(t)}.`);
      }
      shopUi.update();
      renderStatus();
      renderInfo();
    },
  });
  const board = new BoardView(T.boardHost, {
    onTap: (sq) => {
      if (state.phase === 'draft') {
        if (!placeCtl.tap(sq)) {
          const pid = state.board[sq];
          if (pid != null) { inspected = { type: state.pieces[pid].type, pid }; renderStatus(); renderInfo(); }
        }
        return;
      }
      playCtl.tap(sq);
    },
    onDrop: (a, b) => playCtl.drop(a, b),
    canDrag: (sq) => state.phase === 'play' && playCtl.canDrag(sq),
    onDragStart: (sq) => playCtl.dragStart(sq),
  });

  function start(s) {
    state = s;
    history = [];
    records = [];
    inspected = null;
    manualFlip = false;
    freshPosition = true;
    setupPanel.hidden = true;
    T.el.hidden = false;
    root.classList.add('screen-fit');
    document.body.classList.add('fit');
    render();
  }

  function undo() {
    if (!history.length) return;
    const prev = history.pop();
    if (state.phase !== 'draft' && prev.phase !== 'draft' && records.length) records.pop();
    state = prev;
    playCtl.reset();
    placeCtl.clear();
    inspected = null;
    render();
  }

  function render() {
    dock.dataset.phase = state.phase;
    renderBoard();
    renderPlates();
    renderStatus();
    renderPhase();
    renderControls();
    renderInfo();
  }

  const facing = () => {
    const side = state.phase === 'over' ? 'w' : toMove() || 'w';
    return ((settings.autoFlipLocal ? side : 'w') === 'b') !== manualFlip ? 'b' : 'w';
  };

  function renderBoard() {
    board.setFlipped(facing() === 'b');
    const model = { state, last: state.last, instant: freshPosition };
    Object.assign(model, state.phase === 'draft' ? placeCtl.model() : playCtl.model());
    board.render(model);
    freshPosition = false;
  }

  function renderPlates() {
    const bottom = facing();
    for (const color of ['w', 'b']) {
      const el = color === bottom ? T.bottom : T.top;
      let meter = null;
      if (state.phase === 'draft') meter = state.draft.done[color] ? `Done · ${E.budgetLeft(state, color)}` : `${E.budgetLeft(state, color)} pts`;
      renderPlate(el, {
        color, name: COLOR_NAME[color],
        captured: (state.graveyard || []).filter((g) => g.color !== color),
        meter, active: state.phase !== 'over' && toMove() === color,
        lead: el === T.top ? homeButton() : null,
      });
    }
  }

  function renderStatus() {
    clear(statusSec);
    let headline;
    let cls = 'your-turn';
    let fallback;
    if (state.phase === 'draft') {
      headline = `${COLOR_NAME[state.draft.turn]}’s pick`;
      fallback = placeCtl.type ? `Tap a gold dot to place the ${pieceName(placeCtl.type)}.` : 'Pick a piece, then tap a gold dot.';
    } else if (state.phase === 'play') {
      headline = state.check ? `Check! ${COLOR_NAME[state.turn]} to move` : `${COLOR_NAME[state.turn]} to move`;
      if (state.check) cls = 'check';
      fallback = settings.autoFlipLocal ? 'The board turns to face whoever is to move.' : 'Tap a piece to see its moves.';
    } else {
      const r = state.result;
      headline = r.winner ? `${COLOR_NAME[r.winner]} wins` : 'Draw';
      fallback = capitalize(REASON_TEXT[r.reason] || r.reason) + '.';
    }
    const ins = inspected && (inspected.pid == null || state.pieces[inspected.pid]) ? inspected : null;
    const live = ins?.pid != null ? state.pieces[ins.pid] : null;
    const sub = ins
      ? [h('span.mob-only', pieceBrief(ins.type, { color: live?.color || 'w', owner: live ? COLOR_NAME[live.color] : '' })), h('span.desk-only', fallback)]
      : fallback;
    const actions = [];
    if (ins) actions.push(h('span.mob-only', infoButton(ins.type, live)));
    if (state.phase === 'draft') {
      const c = state.draft.turn;
      actions.push(h('button.btn.primary', {
        onclick: () => {
          const r = E.draftDone(state, c);
          if (!r.ok) return;
          history.push(state);
          state = r.state;
          placeCtl.clear();
          render();
        },
      }, 'Done buying'));
    }
    add(statusSec, statusRow({ headline, cls, sub, actions }));
  }

  function renderPhase() {
    clear(phaseSec);
    if (state.phase === 'draft') {
      shopUi.update();
      add(phaseSec, shopUi.el);
      return;
    }
    add(phaseSec, h('div.moves-head.desk-only', h('h3', 'Moves')), movesList(records));
  }

  function renderControls() {
    add(clear(controlsSec), h('div.controls',
      h('button.btn', { onclick: undo, disabled: !history.length }, 'Undo'),
      h('button.btn', { onclick: () => { manualFlip = !manualFlip; render(); } }, icon('flip'), 'Flip'),
      h('button.btn', { onclick: async () => { if (await confirmDialog('Abandon this game and set up a new one?', { ok: 'New game', title: 'New game?' })) renderSetup(); } }, 'New game')));
  }

  function renderInfo() {
    clear(infoPanel);
    const live = inspected?.pid != null ? state.pieces[inspected.pid] : null;
    if (!inspected || (inspected.pid != null && !live)) {
      add(infoPanel, h('p.muted', { style: { margin: 0 } }, 'Tap any piece to see how it moves.'));
      return;
    }
    const frozen = live && state.phase !== 'draft' && E.frozenSet(state).has(live.id);
    add(infoPanel, pieceCard(inspected.type, live ? { ...live, frozen } : null));
  }

  renderSetup();
}
