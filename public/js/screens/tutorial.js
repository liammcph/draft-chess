// Interactive tutorial runner (both tracks). Fully local: nothing is sent to the server.
import { h, clear, store, add } from '../dom.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceIcon, renderDiagram, showPieceInfo, DIAGRAMS, PIECE_INFO } from '../pieces.js';
import { TUTORIALS, costTable } from '../tutorial-steps.js';
import { play, soundForMove } from '../sound.js';
import { navigate } from '../nav.js';
import { SAMPLE_ARMIES } from '../presets.js';
import * as E from '/shared/engine.js';
import { PIECE_META, GAME_TITLE } from '/shared/config.js';

export function mount(root, [which]) {
  const tut = TUTORIALS[which];
  document.title = `${tut.title} · ${GAME_TITLE}`;
  const steps = tut.steps;
  let i = 0;
  let state = null;
  let taskIdx = 0;
  let completed = false;
  let feedback = null;
  let locked = false;
  let hint = [];
  let timers = [];
  let staticBoard = null;

  const head = h('div.tut-head');
  const progress = h('div.tut-progress', h('div'));
  const boardCol = h('div');
  const boardHost = h('div.tut-board');
  add(boardCol, boardHost);
  const textCol = h('div');
  const layout = h('div.tut', boardCol, textCol);
  add(root, head, progress, layout);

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
  const placeCtl = new PlacementController({
    getState: () => state,
    color: () => 'w',
    canPlace: () => step().kind === 'draft' && state?.phase === 'draft' && state.draft.turn === 'w' && !locked,
    onPlace: (type, squares) => onPlace(type, squares),
    onChange: () => { renderBoard(); shopUi.update(); },
  });
  const shopUi = shop({
    getBudget: () => (state?.draft ? E.budgetLeft(state, 'w') : 0),
    getSelected: () => placeCtl.type,
    onSelect: (t) => placeCtl.setType(t),
    enabled: () => step().kind === 'draft' && state?.phase === 'draft' && state.draft.turn === 'w' && !locked,
  });
  const board = new BoardView(boardHost, {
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
      const s = staticBoard;
      const pid = s?.board[sq];
      if (pid != null) showPieceInfo(s.pieces[pid].type);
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

  function onPlayerMove(input) {
    const st = step();
    const before = state;
    const r = E.playMove(state, input);
    if (!r.ok) return;
    state = r.state;
    if (state.phase === 'over') { state = E.cloneState(state); state.phase = 'play'; state.result = null; }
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
            state = rr.ok ? rr.state : passTurn(state);
            if (state.phase === 'over') { state = E.cloneState(state); state.phase = 'play'; state.result = null; }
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
    placeCtl.type = null;
    placeCtl.first = null;
    state = null;
    if (st.kind === 'task') state = E.positionFromPieces(st.position, { turn: 'w' });
    else if (st.kind === 'draft') state = E.newGameState('draft', 'w');
    else if (st.board) staticBoard = buildStatic(st.board);
    if (i === steps.length - 1) store.set('dc.' + tut.key, true);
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function finish() {
    store.set('dc.' + tut.key, true);
    store.set('dc.seenWelcome', true);
    navigate('/');
  }

  function renderBoard() {
    const st = step();
    const hasBoard = st.kind !== 'info' || !!st.board;
    boardCol.hidden = !hasBoard;
    layout.style.gridTemplateColumns = hasBoard ? '' : '1fr';
    if (!hasBoard) return;
    if (st.kind === 'task') {
      board.render({ state, ...playCtl.model(), last: state.last, hint, forceDots: true });
    } else if (st.kind === 'draft') {
      board.render({ state, ...placeCtl.model(), last: state.last, forceDots: true });
    } else {
      const zone = st.board.zone ? [...E.deployZone('w'), ...E.deployZone('b')] : [];
      board.render({ state: staticBoard, zone });
    }
  }

  function render() {
    const st = step();
    add(clear(head), 
      h('div', h('strong', tut.title), h('span.muted', ` · step ${i + 1} of ${steps.length}`)),
      h('div.row', h('button.btn.small', { onclick: finish }, 'Skip tutorial'), h('a.btn.small', { href: '/learn', 'data-link': '' }, 'Exit')),
    );
    progress.firstChild.style.width = ((i + (completed ? 1 : 0.5)) / steps.length) * 100 + '%';
    const task = st.kind === 'task' ? st.tasks[taskIdx] : null;
    const extras = [];
    if (st.cards) extras.push(h('div.mini-cards', st.cards.map((t) => h('div.mini', h('h4', pieceIcon(t, 'w'), PIECE_META[t].name), h('div', PIECE_INFO[t].summary), renderDiagram(DIAGRAMS[t][0])))));
    if (st.costTable) extras.push(costTable());
    if (st.caption) extras.push(h('p.muted.small', st.caption));
    if (st.kind === 'draft' && state) {
      const left = E.budgetLeft(state, 'w');
      extras.push(
        h('div.budget', h('div.budget-bar', h('div', { style: { width: left + '%' } })), h('strong', `${left} / 100 pts`)),
        state.phase === 'draft' && !state.draft.done.w ? shopUi.el : null,
        state.phase === 'draft' && !state.draft.done.w
          ? h('button.btn.block', { style: { marginTop: '8px' }, disabled: state.draft.turn !== 'w' || locked || state.draft.count.w < 2, onclick: whiteDone },
            state.draft.count.w < 2 ? `Buy ${2 - state.draft.count.w} more to finish` : 'Done buying')
          : null,
        state.phase === 'draft' && state.draft.turn === 'b' ? h('p.muted', h('span.spinner'), 'Your opponent is picking…') : null,
      );
      shopUi.update();
    }
    if (st.piece && st.kind === 'task') {
      extras.push(h('button.btn.small', { style: { marginTop: '6px' }, onclick: () => showPieceInfo(st.piece) }, `Full ${PIECE_META[st.piece].name} rules & diagram`));
    }
    const actions = [];
    if (i > 0) actions.push(h('button.btn', { onclick: () => go(-1) }, 'Back'));
    if (st.kind === 'task' && !completed) {
      actions.push(h('button.btn', { onclick: () => { hint = task.hint || []; renderBoard(); } }, 'Hint'));
      actions.push(h('button.btn', { onclick: loadStep }, 'Reset'));
    }
    if (st.kind === 'draft' && !completed) actions.push(h('button.btn', { onclick: loadStep }, 'Restart'));
    if (st.finale) {
      actions.push(h('a.btn.primary', { href: '/', 'data-link': '' }, 'Play now'));
      actions.push(h('a.btn', { href: '/pieces', 'data-link': '' }, 'Pieces guide'));
      actions.push(h('button.btn', { onclick: () => { i = 0; loadStep(); } }, 'Replay tutorial'));
    } else if (completed) {
      actions.push(h('button.btn.primary', { onclick: () => go(1) }, 'Next'));
    } else {
      actions.push(h('button.btn.ghost', { onclick: () => go(1) }, 'Skip step'));
    }
    add(clear(textCol), h('section.card',
      h('h2', st.title),
      h('div.tut-text', st.text.map((t) => (typeof t === 'string' ? h('p', t) : t))),
      task?.prompt ? h('p', h('strong', task.prompt)) : null,
      feedback ? h('div.tut-feedback.' + feedback.kind, feedback.text) : null,
      extras,
      h('div.tut-actions', actions),
    ));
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
