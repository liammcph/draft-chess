// Interactive tutorial runner (both tracks). Fully local: nothing is sent to the server.
import { h, clear, store, add, icon } from '../dom.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceIcon, pieceName, renderDiagram, showPieceInfo, DIAGRAMS, PIECE_INFO } from '../pieces.js';
import { TUTORIALS, costTable } from '../tutorial-steps.js';
import { play, soundForMove } from '../sound.js';
import { navigate } from '../nav.js';
import { SAMPLE_ARMIES } from '../presets.js';
import { tableLayout, infoButton } from '../ui.js';
import * as E from '/shared/engine.js';
import { GAME_TITLE, RULES, pieceCost } from '/shared/config.js';

export const layout = 'fit';

export function mount(root, [which]) {
  const tut = TUTORIALS[which];
  document.title = `Tutorial: ${tut.title} · ${GAME_TITLE}`;
  const steps = tut.steps;
  let i = Math.min(store.get('dc.tutpos.' + which, 0) || 0, steps.length - 1);
  let state = null;
  let taskIdx = 0;
  let completed = false;
  let feedback = null;
  let locked = false;
  let hint = [];
  let timers = [];
  let staticBoard = null;
  let freshPosition = true; // next board render shows a new position: don't slide pieces

  const count = h('span.count');
  const bar = h('div.tut-progress', h('div'));
  const top = h('div.tut-top',
    h('a.plate-home', { href: '/', 'data-link': '', 'aria-label': 'Exit the tutorial', onclick: () => store.set('dc.seenWelcome', true) }, icon('back')),
    h('span.title', tut.title), bar, count,
    h('a.btn.small.desk-only', { href: '/', 'data-link': '', onclick: () => store.set('dc.seenWelcome', true) }, 'Exit'));
  const T = tableLayout({ plates: false });
  const card = h('section.panel.tut-card');
  add(T.side, card);
  T.side.classList.add('tut-side');
  const wrap = h('div.tut-wrap', T.el);
  add(root, top, wrap);

  const step = () => steps[i];
  const later = (fn, ms) => timers.push(setTimeout(fn, ms));
  const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

  const playCtl = new PlayController({
    getState: () => state,
    canMove: (c) => c === 'w' && !locked && !completed && step().kind === 'task',
    canMovePiece: (p) => !step().only || p.type === step().only,
    onMove: (input) => onPlayerMove(input),
    onInspect: () => {},
    onChange: () => renderBoard(),
  });
  const canDraft = () => step().kind === 'draft' && state?.phase === 'draft' && state.draft.turn === 'w' && !locked;
  const placeCtl = new PlacementController({
    getState: () => state,
    color: () => 'w',
    canPlace: canDraft,
    onPlace: (type, squares) => onPlace(type, squares),
    onChange: () => { renderBoard(); shopUi.update(); render(); },
  });
  const shopUi = shop({
    getBudget: () => (state?.draft ? E.budgetLeft(state, 'w') : 0),
    getSelected: () => placeCtl.type,
    canBuy: canDraft,
    onPick: (t) => {
      if (canDraft() && pieceCost(t) <= E.budgetLeft(state, 'w')) placeCtl.setType(t);
      else showPieceInfo(t);
    },
  });
  const board = new BoardView(T.boardHost, {
    onTap: (sq) => {
      const st = step();
      if (st.kind === 'draft') {
        placeCtl.tap(sq);
        return;
      }
      if (st.kind === 'task') {
        playCtl.tap(sq);
        return;
      }
      const pid = staticBoard?.board[sq];
      if (pid != null) showPieceInfo(staticBoard.pieces[pid].type);
    },
    onDrop: (a, b) => step().kind === 'task' && playCtl.drop(a, b),
    canDrag: (sq) => step().kind === 'task' && playCtl.canDrag(sq),
    onDragStart: (sq) => playCtl.dragStart(sq),
  });

  function passTurn(s) {
    const n = E.cloneState(s);
    n.turn = 'w';
    n.check = E.kingThreatened(n, 'w') ? 'w' : null;
    return n;
  }
  const keepPlaying = (s) => {
    if (s.phase !== 'over') return s;
    const n = E.cloneState(s);
    n.phase = 'play';
    n.result = null;
    return n;
  };

  function onPlayerMove(input) {
    const st = step();
    const before = state;
    const r = E.playMove(state, input);
    if (!r.ok) return;
    state = keepPlaying(r.state);
    play(soundForMove(r.record));
    if (r.record.kind === 'explode') board.flash(r.state.last.blast);
    hint = [];
    const t = st.tasks[taskIdx];
    if (t.check(r.record, state)) {
      if (taskIdx < st.tasks.length - 1) {
        feedback = { kind: 'ok', text: 'Good!' };
        locked = true;
        render();
        later(() => {
          if (t.reply) {
            const rr = E.playMove(state, t.reply);
            state = rr.ok ? keepPlaying(rr.state) : passTurn(state);
            if (rr.ok) play(soundForMove(rr.record));
          } else state = passTurn(state);
          if (state.turn !== 'w') state = passTurn(state);
          taskIdx += 1;
          feedback = null;
          locked = false;
          render();
        }, 750);
      } else {
        completed = true;
        feedback = { kind: 'ok', text: st.done || 'Well done!' };
        play('turn');
        render();
      }
    } else {
      feedback = { kind: 'bad', text: t.wrong || 'Not quite. Try again!' };
      play('error');
      locked = true;
      render();
      later(() => {
        state = before;
        feedback = null;
        locked = false;
        render();
      }, 1400);
    }
  }

  // ----------------------------------------------------- practice draft --
  function onPlace(type, squares) {
    const r = E.draftPlace(state, 'w', type, squares.map(E.sqName));
    if (!r.ok) return;
    state = r.state;
    play('place');
    afterDraftAction();
  }
  function whiteDone() {
    const r = E.draftDone(state, 'w');
    if (!r.ok) return;
    state = r.state;
    placeCtl.clear();
    afterDraftAction();
  }
  function afterDraftAction() {
    if (state.phase === 'play') {
      completed = true;
      feedback = { kind: 'ok', text: step().done };
      play('turn');
    } else if (state.draft.turn === 'b') {
      locked = true;
      later(botPick, 650);
    }
    render();
  }
  function botPick() {
    const opts = E.affordableTypes(state, 'b');
    const spent = state.draft.spent.b;
    let r;
    if (!opts.length || (spent >= 55 && Math.random() < 0.45) || state.draft.count.b >= 7) r = E.draftDone(state, 'b');
    else {
      const type = opts[Math.floor(Math.random() * opts.length)];
      const places = E.placementOptions(state, 'b', type);
      r = E.draftPlace(state, 'b', type, places[Math.floor(Math.random() * places.length)].map(E.sqName));
      play('place');
    }
    state = r.state;
    locked = false;
    afterDraftAction();
  }

  // ------------------------------------------------------------ staging --
  function loadStep() {
    clearTimers();
    const st = step();
    taskIdx = 0;
    completed = st.kind === 'info';
    feedback = null;
    locked = false;
    hint = [];
    staticBoard = null;
    playCtl.reset();
    placeCtl.clear();
    state = null;
    if (st.kind === 'task') state = E.positionFromPieces(st.position, { turn: 'w' });
    else if (st.kind === 'draft') state = E.newGameState('draft', 'w');
    else if (st.board) staticBoard = buildStatic(st.board);
    freshPosition = true;
    if (i === steps.length - 1) {
      store.set('dc.' + tut.key, true);
      store.set('dc.tutpos.' + which, 0); // replaying starts from the beginning
    }
    render();
  }

  function buildStatic(spec) {
    if (spec.pieces) return E.positionFromPieces(spec.pieces, { turn: spec.turn || 'w' });
    if (spec.preset) {
      const s = E.newGameState('preset');
      const items = SAMPLE_ARMIES[1].items;
      const w = E.validateArmy(s, 'w', items);
      const b = E.validateArmy(s, 'b', items);
      return E.applyArmies(s, { w: w.placements, b: b.placements });
    }
    return E.newGameState('draft', 'w');
  }

  function go(d) {
    i = Math.max(0, Math.min(steps.length - 1, i + d));
    store.set('dc.tutpos.' + which, i);
    loadStep();
    window.scrollTo({ top: 0 });
  }

  function finish() {
    store.set('dc.' + tut.key, true);
    store.set('dc.seenWelcome', true);
    store.set('dc.tutpos.' + which, 0);
    navigate('/');
  }

  function renderBoard() {
    const st = step();
    const instant = freshPosition;
    if (st.kind === 'task') {
      board.render({ state, ...playCtl.model(), last: state.last, hint, forceDots: true, showCenter: st.piece === 'centurion', instant });
    } else if (st.kind === 'draft') {
      board.render({ state, ...placeCtl.model(), last: state.last, forceDots: true, showCenter: false, instant });
    } else if (st.board) {
      const zone = st.board.zone ? [...E.deployZone('w'), ...E.deployZone('b')] : [];
      board.render({ state: staticBoard, zone, showCenter: false, instant });
    } else return;
    freshPosition = false;
  }

  function render() {
    const st = step();
    const hasBoard = st.kind !== 'info' || !!st.board;
    count.textContent = `${i + 1} / ${steps.length}`;
    bar.firstChild.style.width = ((i + (completed ? 1 : 0.5)) / steps.length) * 100 + '%';
    T.stage.hidden = !hasBoard;
    wrap.className = 'tut-wrap' + (!hasBoard ? ' tut-solo' : st.kind === 'info' ? ' tut-info' : '');
    const task = st.kind === 'task' ? st.tasks[taskIdx] : null;
    const extras = [];
    if (st.cards) {
      extras.push(h('div.mini-cards', st.cards.map((t) => h('div.mini', h('h4', pieceIcon(t, 'w'), pieceName(t)), h('div', PIECE_INFO[t].summary), renderDiagram(DIAGRAMS[t][0])))));
    }
    if (st.costTable) extras.push(costTable());
    if (st.caption) extras.push(h('p.muted.small', st.caption));
    if (st.kind === 'draft' && state) {
      const left = E.budgetLeft(state, 'w');
      const drafting = state.phase === 'draft' && !state.draft.done.w;
      extras.push(
        h('div.budget', h('div.budget-bar', h('div', { style: { width: (left / RULES.budget) * 100 + '%' } })), h('strong', `${left} pts left`)),
        drafting ? shopUi.el : null,
        state.phase === 'draft' && state.draft.turn === 'b' ? h('p.muted', { style: { margin: '8px 0 0' } }, h('span.spinner'), 'Your opponent is picking…') : null,
      );
      shopUi.update();
    }
    const actions = [];
    if (i > 0) actions.push(h('button.btn', { onclick: () => go(-1) }, 'Back'));
    if (st.kind === 'task' && !completed) {
      actions.push(h('button.btn', { onclick: () => { hint = task.hint || []; renderBoard(); } }, 'Hint'));
      actions.push(h('button.btn', { onclick: loadStep }, 'Reset'));
    }
    if (st.kind === 'draft' && !completed && state?.phase === 'draft' && !state.draft.done.w) {
      const need = 2 - state.draft.count.w;
      actions.push(h('button.btn', { disabled: state.draft.turn !== 'w' || locked || need > 0, onclick: whiteDone }, need > 0 ? `Buy ${need} more` : 'Done buying'));
    }
    if (st.finale) {
      actions.push(h('a.btn.primary', { href: '/', 'data-link': '', onclick: finish }, 'Play now'));
      actions.push(h('button.btn', { onclick: () => { i = 0; store.set('dc.tutpos.' + which, 0); loadStep(); } }, 'Start over'));
    } else if (completed) {
      actions.push(h('button.btn.primary', { onclick: () => go(1) }, 'Next'));
    } else {
      actions.push(h('button.btn.ghost', { onclick: () => go(1) }, 'Skip'));
    }
    const prompt = task?.prompt || (st.kind === 'draft' ? st.prompt : null);
    add(clear(card),
      h('div.row', { style: { flexWrap: 'nowrap', alignItems: 'flex-start' } },
        h('h2.grow', st.title),
        st.piece ? infoButton(st.piece) : null),
      h('div.tut-text', st.text.map((t) => (typeof t === 'string' ? h('p', t) : t))),
      prompt && !completed ? h('p.tut-prompt', prompt) : null,
      feedback ? h('div.tut-feedback.' + feedback.kind, { role: 'status' }, feedback.text) : null,
      extras,
      h('div.tut-actions', actions),
    );
    renderBoard();
  }

  const onKey = (e) => {
    if (e.target.closest('input, textarea, select') || document.querySelector('.modal-backdrop')) return;
    if (e.key === 'ArrowRight' && completed && !step().finale) go(1);
    else if (e.key === 'ArrowLeft' && i > 0) go(-1);
  };
  document.addEventListener('keydown', onKey);

  loadStep();
  return () => {
    clearTimers();
    document.removeEventListener('keydown', onKey);
  };
}
