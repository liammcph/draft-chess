// Army builder for Preset mode. Armies are saved in this browser.
import { h, clear, toast, confirmDialog, add } from '../dom.js';
import { BoardView } from '../board.js';
import { PlacementController, shop } from '../controllers.js';
import { listArmies, saveArmy, deleteArmy, selectArmy, selectedArmy, armyCost } from '../presets.js';
import { pieceName, showPieceInfo } from '../pieces.js';
import { tableLayout, homeButton } from '../ui.js';
import * as E from '/shared/engine.js';
import { RULES, pieceCost } from '/shared/config.js';

export const layout = 'fit';

export function mount(root) {
  let current = clone(selectedArmy());
  let state = build(current.items);

  function clone(a) {
    // Drop pieces that are no longer in the game (e.g. the Domino, removed in rules 0.2.0).
    const items = a.items.filter((it) => RULES.costs[it.type] != null);
    return { id: a.id, name: a.name, sample: !!a.sample, items: items.map((it) => ({ type: it.type, squares: it.squares.slice() })) };
  }
  function build(items) {
    const s = E.newGameState('preset');
    for (const it of items) {
      const sq = E.sqIndex(it.squares[0]);
      if (sq >= 0 && s.board[sq] == null && RULES.costs[it.type] != null) E.addPiece(s, it.type, 'w', [sq]);
    }
    s.phase = 'draft';
    s.draft.turn = 'w';
    s.draft.spent.w = armyCost(items);
    return s;
  }
  const left = () => RULES.budget - armyCost(current.items);

  const nameInput = h('input.text', { type: 'text', maxlength: '30', 'aria-label': 'Army name', placeholder: 'Army name' });
  const budgetBox = h('div');
  const listBox = h('div');

  const placeCtl = new PlacementController({
    getState: () => state,
    color: () => 'w',
    canPlace: () => true,
    budget: left,
    onPlace: (type, squares) => {
      current.items.push({ type, squares: squares.map(E.sqName) });
      refresh();
    },
    onChange: () => { renderBoard(); shopUi.update(); renderBudget(); },
  });
  const shopUi = shop({
    getBudget: left,
    getSelected: () => placeCtl.type,
    onPick: (t) => {
      if (pieceCost(t) <= left()) placeCtl.setType(t);
      else toast(`Not enough points left for a ${pieceName(t)}.`);
    },
  });

  const T = tableLayout({ plates: false });
  const board = new BoardView(T.boardHost, {
    onTap: (sq) => {
      if (placeCtl.tap(sq)) return;
      const pid = state.board[sq];
      if (pid == null) return;
      const p = state.pieces[pid];
      if (p.type === 'pawn' || p.type === 'king') return showPieceInfo(p.type);
      const name = E.sqName(p.sq);
      current.items = current.items.filter((it) => !(it.type === p.type && it.squares[0] === name));
      refresh();
    },
  });

  add(T.side, h('div.panel.dock',
    h('section', h('div.builder-bar', homeButton(), nameInput, h('button.btn.primary', { onclick: () => save(false) }, 'Save'))),
    h('section', budgetBox, shopUi.el),
    h('section',
      h('div.tools',
        h('button.btn.small', { onclick: () => save(true) }, 'Save as new'),
        h('button.btn.small', { onclick: () => { current.items = []; refresh(); } }, 'Clear'),
        h('button.btn.small', { onclick: randomFill }, 'Random fill'),
        h('button.btn.small', { onclick: remove }, 'Delete')),
      h('h3', { style: { margin: '14px 0 4px' } }, 'Saved armies'),
      listBox),
  ));
  add(root, T.el);

  function refresh() {
    state = build(current.items);
    renderBoard();
    shopUi.update();
    renderBudget();
  }
  function renderBoard() {
    // The builder rebuilds the position after every change (piece ids shift when one is
    // removed), so never animate here: pieces should just appear and disappear.
    board.render({ state, ...placeCtl.model(), showCenter: false, instant: true });
  }
  function renderBudget() {
    const l = left();
    add(clear(budgetBox),
      h('div.budget', h('div.budget-bar', h('div', { style: { width: (l / RULES.budget) * 100 + '%' } })), h('strong', `${l} pts left`)),
      h('p.muted.small', { style: { margin: '-4px 0 10px' } }, placeCtl.type
        ? `Tap a gold dot to place a ${pieceName(placeCtl.type)}.`
        : 'Pick a piece, then tap a square in your back two rows. Tap a placed piece to remove it.'),
    );
  }
  function renderList() {
    const armies = listArmies();
    const sel = selectedArmy()?.id;
    add(clear(listBox), h('ul.games-list', armies.map((a) => h('li', h('a', {
      href: '#',
      onclick: (e) => { e.preventDefault(); current = clone(a); nameInput.value = a.name; refresh(); renderList(); },
    }, h('span.who', h('span', h('strong', a.name), h('span.muted.small', ` · ${armyCost(a.items)} pts${a.sample ? ' · sample' : ''}`))),
    h('span.row', a.id === sel ? h('span.pill.live', 'In use') : null, current.id === a.id ? h('span.pill', 'Editing') : null))))));
  }

  function save(asNew) {
    if (!current.items.length) return toast('Add at least one piece first.', 'error');
    const v = E.validateArmy(E.newGameState('preset'), 'w', current.items);
    if (!v.ok) return toast('This army isn’t valid: ' + v.error.replace(/_/g, ' '), 'error');
    const saved = saveArmy({ ...current, id: asNew || current.sample ? null : current.id, name: nameInput.value.trim() || 'My army' });
    current = clone(saved);
    selectArmy(saved.id);
    toast(`Saved “${saved.name}”. It’s now your Preset army.`, 'ok');
    renderList();
  }

  async function remove() {
    if (current.sample || !current.id) return toast('Sample armies can’t be deleted.', 'error');
    if (await confirmDialog(`Delete “${current.name}”?`, { ok: 'Delete', danger: true, title: 'Delete army?' })) {
      deleteArmy(current.id);
      current = clone(listArmies()[0]);
      nameInput.value = current.name;
      refresh();
      renderList();
    }
  }

  function randomFill() {
    let guard = 0;
    while (guard++ < 40) {
      const opts = E.affordableTypes(state, 'w').filter((t) => pieceCost(t) <= left());
      if (!opts.length || (left() < 12 && Math.random() < 0.5)) break;
      const t = opts[Math.floor(Math.random() * opts.length)];
      const places = E.placementOptions(state, 'w', t);
      if (!places.length) continue;
      const pick = places[Math.floor(Math.random() * places.length)];
      current.items.push({ type: t, squares: pick.map(E.sqName) });
      state = build(current.items);
    }
    refresh();
  }

  nameInput.value = current.name;
  refresh();
  renderList();
}
