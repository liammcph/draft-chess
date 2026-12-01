// Pass & play: both sides on one device. Runs entirely in the browser (not recorded).
import { h, clear, toast, confirmDialog, add } from '../dom.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceCard } from '../pieces.js';
import { listArmies, armyCost } from '../presets.js';
import { play, soundForMove } from '../sound.js';
import { settings } from '../settings.js';
import { moveLabel, REASON_TEXT, COLOR_NAME } from './game.js';
import * as E from '/shared/engine.js';

export function mount(root) {
  let state = null;
  let history = [];
  let records = [];
  let inspected = null;
  let manualFlip = false;

  add(root, h('section.hero', h('h1', 'Pass & play'), h('p.tagline', 'Two players, one device. Handy for trying out pieces and rules. These games are not recorded.')));
  const setupCard = h('section.card.narrow');
  const gameWrap = h('div');
  add(root, setupCard, gameWrap);

  // ---------------------------------------------------------------- setup
  function renderSetup() {
    gameWrap.hidden = true;
    setupCard.hidden = false;
    const armies = listArmies();
    const mk = () => h('select', armies.map((a) => h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)`)));
    const wSel = mk();
    const bSel = mk();
    bSel.selectedIndex = Math.min(1, armies.length - 1);
    let mode = 'draft';
    const presetRow = h('div', { hidden: true },
      h('p', h('label', 'White army ', wSel)), h('p', h('label', 'Black army ', bSel)));
    const modeSel = h('select', h('option', { value: 'draft' }, 'Draft (take turns buying)'), h('option', { value: 'preset' }, 'Preset armies'));
    modeSel.addEventListener('change', () => { mode = modeSel.value; presetRow.hidden = mode !== 'preset'; });
    add(clear(setupCard), h('h2', 'New local game'), h('p', h('label', 'Mode ', modeSel)), presetRow,
      h('button.btn.primary.big.block', {
        onclick: () => {
          if (mode === 'draft') start(E.newGameState('draft', Math.random() < 0.5 ? 'w' : 'b'));
          else {
            const s = E.newGameState('preset');
            const wa = armies.find((a) => a.id === wSel.value);
            const ba = armies.find((a) => a.id === bSel.value);
            const w = E.validateArmy(s, 'w', wa.items);
            const b = E.validateArmy(s, 'b', ba.items);
            if (!w.ok || !b.ok) return toast('One of those armies is not valid.', 'error');
            start(E.applyArmies(s, { w: w.placements, b: b.placements }));
          }
        },
      }, 'Start'));
  }

  // ----------------------------------------------------------------- game
  const boardHost = h('div');
  const status = h('section.card');
  const phase = h('section.card');
  const info = h('section.card');
  add(gameWrap, h('div.game', h('div.board-col', boardHost), h('div.side-col', status, phase,
    h('section.card', h('div.controls',
      h('button.btn', { onclick: undo }, 'Undo'),
      h('button.btn', { onclick: () => { manualFlip = !manualFlip; render(); } }, 'Flip'),
      h('button.btn', { onclick: async () => { if (await confirmDialog('Abandon this game and start a new one?', { ok: 'New game' })) renderSetup(); } }, 'New game'))),
    info)));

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
      play(soundForMove(r.record));
      if (r.record.kind === 'explode') board.flash(r.state.last.blast);
      if (state.phase === 'over') play('end');
      render();
    },
    onInspect: (p) => { inspected = p; renderInfo(); },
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
      play('place');
      render();
    },
    onChange: () => { renderBoard(); shopUi.update(); },
  });
  const shopUi = shop({
    getBudget: () => (state?.draft?.turn ? E.budgetLeft(state, state.draft.turn) : 0),
    getSelected: () => placeCtl.type,
    onSelect: (t) => placeCtl.setType(t),
    enabled: () => state?.phase === 'draft',
    color: () => state?.draft?.turn || 'w',
  });
  const board = new BoardView(boardHost, {
    onTap: (sq) => {
      if (state.phase === 'draft') {
        if (!placeCtl.tap(sq)) {
          const pid = state.board[sq];
          if (pid != null) { inspected = state.pieces[pid]; renderInfo(); }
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
    setupCard.hidden = true;
    gameWrap.hidden = false;
    render();
  }

  function undo() {
    if (!history.length) return;
    const prev = history.pop();
    if (state.phase !== 'draft' && prev.phase !== 'draft' && records.length) records.pop();
    state = prev;
    playCtl.reset();
    render();
  }

  function render() {
    renderBoard();
    renderStatus();
    renderPhase();
    renderInfo();
  }

  function renderBoard() {
    const side = state.phase === 'over' ? 'w' : toMove() || 'w';
    board.setFlipped(((settings.autoFlipLocal ? side : 'w') === 'b') !== manualFlip);
    const model = { state, last: state.last };
    Object.assign(model, state.phase === 'draft' ? placeCtl.model() : playCtl.model());
    board.render(model);
  }

  function renderStatus() {
    let text;
    if (state.phase === 'draft') text = `${COLOR_NAME[state.draft.turn]}: pick a piece (${E.budgetLeft(state, state.draft.turn)} pts left)`;
    else if (state.phase === 'play') text = `${COLOR_NAME[state.turn]} to move${state.check ? ': check!' : ''}`;
    else {
      const r = state.result;
      text = (r.winner ? `${COLOR_NAME[r.winner]} wins ` : 'Draw ') + (REASON_TEXT[r.reason] || r.reason);
    }
    add(clear(status), h('div.status' + (state.check ? '.check' : ''), text), settings.autoFlipLocal ? h('div.substatus', 'The board turns to face whoever is to move.') : null);
  }

  function renderPhase() {
    clear(phase);
    if (state.phase === 'draft') {
      const c = state.draft.turn;
      shopUi.update();
      add(phase, h('h3', `${COLOR_NAME[c]} is buying`), shopUi.el,
        h('button.btn.block', { style: { marginTop: '10px' }, onclick: () => {
          const r = E.draftDone(state, c);
          if (!r.ok) return;
          history.push(state);
          state = r.state;
          placeCtl.type = null;
          render();
        } }, `${COLOR_NAME[c]}: done buying`));
      return;
    }
    const rows = [];
    for (let i = 0; i < records.length; i += 2) {
      rows.push(h('tr', h('td.num', `${i / 2 + 1}.`), h('td', moveLabel(records[i])), h('td', records[i + 1] ? moveLabel(records[i + 1]) : '')));
    }
    add(phase, h('h3', 'Moves'), h('div.move-list', rows.length ? h('table', h('tbody', rows)) : h('div.empty', 'No moves yet.')));
  }

  function renderInfo() {
    clear(info);
    if (!inspected || !state.pieces[inspected.id]) {
      add(info, h('p.muted', 'Tap any piece to see how it moves.'));
      return;
    }
    const live = state.pieces[inspected.id];
    const frozen = state.phase !== 'draft' && E.frozenSet(state).has(live.id);
    add(info, pieceCard(live.type, { ...live, frozen }, { compact: true }));
  }

  renderSetup();
}
