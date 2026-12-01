// Army builder for Preset mode. Armies are saved in this browser.
import { h, clear, toast, confirmDialog, add } from '../dom.js';
import { BoardView } from '../board.js';
import { PlacementController, shop } from '../controllers.js';

import { listArmies, saveArmy, deleteArmy, selectArmy, selectedArmy, armyCost } from '../presets.js';
import * as E from '/shared/engine.js';
import { RULES, PIECE_META, pieceCost } from '/shared/config.js';

export function mount(root) {
  let current = clone(selectedArmy());
  let state = build(current.items);

  function clone(a) {
    return { id: a.id, name: a.name, sample: !!a.sample, items: a.items.map((it) => ({ type: it.type, squares: it.squares.slice() })) };
  }
  function build(items) {
    const s = E.newGameState('preset');
    for (const it of items) E.addPiece(s, it.type, 'w', it.squares.map(E.sqIndex));
    s.phase = 'draft';
    s.draft.turn = 'w';
    s.draft.spent.w = armyCost(items);
    return s;
  }
  const left = () => RULES.budget - armyCost(current.items);

  const nameInput = h('input.text', { type: 'text', maxlength: '30', 'aria-label': 'Army name' });
  const budgetBox = h('div');
  const listBox = h('div');
  const boardHost = h('div');

  const placeCtl = new PlacementController({
    getState: () => state,
    color: () => 'w',
    canPlace: () => true,
    budget: left,
    onPlace: (type, squares) => {
      current.items.push({ type, squares: squares.map(E.sqName) });
      refresh();
    },
    onChange: () => { renderBoard(); shopUi.update(); },
  });
  const shopUi = shop({ getBudget: left, getSelected: () => placeCtl.type, onSelect: (t) => placeCtl.setType(t) });
  const board = new BoardView(boardHost, {
    onTap: (sq) => {
      if (placeCtl.tap(sq)) return;
      const pid = state.board[sq];
      if (pid == null) return;
      const p = state.pieces[pid];
      if (p.type === 'pawn' || p.type === 'king') return;
      const names = E.squaresOf(p).map(E.sqName);
      current.items = current.items.filter((it) => !(it.type === p.type && it.squares.every((x) => names.includes(x))));
      refresh();
    },
  });

  function refresh() {
    state = build(current.items);
    renderBoard();
    shopUi.update();
    renderBudget();
  }
  function renderBoard() {
    board.render({ state, ...placeCtl.model(), showCenter: false });
  }
  function renderBudget() {
    const l = left();
    add(clear(budgetBox), 
      h('div.budget', h('div.budget-bar', h('div', { style: { width: (l / RULES.budget) * 100 + '%' } })), h('strong', `${l} / ${RULES.budget} pts left`)),
      h('p.muted.small', placeCtl.type
        ? placeCtl.type === 'domino' ? 'Domino: tap two side-by-side squares.' : `Tap a green square to place a ${PIECE_META[placeCtl.type].name}.`
        : 'Pick a piece below, then tap a square in your two back rows. Tap a placed piece to remove it.'),
    );
  }
  function renderList() {
    const armies = listArmies();
    const sel = selectedArmy()?.id;
    add(clear(listBox), h('ul.games-list', armies.map((a) => h('li', h('a', {
      href: '#',
      onclick: (e) => { e.preventDefault(); current = clone(a); nameInput.value = a.name; refresh(); renderList(); },
    }, h('span', h('strong', a.name), h('span.muted.small', ` · ${armyCost(a.items)} pts${a.sample ? ' · sample' : ''}`)),
    h('span', a.id === sel ? h('span.pill.ok', 'In use') : null, current.id === a.id ? h('span.pill', 'Editing') : null))))));
  }

  function save(asNew) {
    if (!current.items.length) return toast('Add at least one piece first.', 'error');
    const v = E.validateArmy(E.newGameState('preset'), 'w', current.items);
    if (!v.ok) return toast('This army is not valid: ' + v.error.replace(/_/g, ' '), 'error');
    const saved = saveArmy({ ...current, id: asNew || current.sample ? null : current.id, name: nameInput.value.trim() || 'My army' });
    current = clone(saved);
    selectArmy(saved.id);
    toast(`Saved “${saved.name}”. It will be used for Preset games.`, 'ok');
    renderList();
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
  add(root, 
    h('section.hero', h('h1', 'Army builder'), h('p.tagline', 'Build armies for Preset mode. They are saved in this browser and you can pick one when you play.')),
    h('div.game',
      h('div.board-col', boardHost),
      h('div.side-col',
        h('section.card',
          h('div.row', nameInput, h('button.btn.primary', { onclick: () => save(false) }, 'Save'), h('button.btn', { onclick: () => save(true) }, 'Save as new')),
          budgetBox,
          shopUi.el,
          h('div.row', { style: { marginTop: '10px' } },
            h('button.btn.small', { onclick: () => { current.items = []; refresh(); } }, 'Clear'),
            h('button.btn.small', { onclick: randomFill }, 'Random fill'),
            h('button.btn.small', {
              onclick: async () => {
                if (current.sample || !current.id) return toast('Sample armies can’t be deleted.', 'error');
                if (await confirmDialog(`Delete “${current.name}”?`, { ok: 'Delete', danger: true })) {
                  deleteArmy(current.id);
                  current = clone(listArmies()[0]);
                  nameInput.value = current.name;
                  refresh();
                  renderList();
                }
              },
            }, 'Delete')),
        ),
        h('section.card', h('h3', 'Saved armies'), listBox),
      )),
  );
  refresh();
  renderList();
}
