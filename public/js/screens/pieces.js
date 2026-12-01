// Pieces guide: every piece with cost, rules and movement diagrams.
import { h, clear, add } from '../dom.js';
import { pieceCard } from '../pieces.js';
import { STANDARD_TYPES, VARIANT_TYPES, RULES } from '/shared/config.js';

export function mount(root) {
  let tab = 'new';
  const grid = h('div.pieces-grid');
  const tabs = h('div.tabs');
  const render = () => {
    add(clear(tabs), ...[['new', 'New pieces'], ['classic', 'Classic pieces'], ['all', 'All']].map(([k, l]) =>
      h('button' + (tab === k ? '.active' : ''), { onclick: () => { tab = k; render(); } }, l)));
    const types = tab === 'new' ? VARIANT_TYPES : tab === 'classic' ? STANDARD_TYPES : [...VARIANT_TYPES, ...STANDARD_TYPES];
    add(clear(grid), ...types.map((t) => h('section.card', pieceCard(t))));
  };
  add(root, 
    h('section.hero', h('h1', 'Pieces'),
      h('p.tagline', `Each player has ${RULES.budget} points to spend in the draft. Pawns and the King are free. Duplicates are allowed.`)),
    tabs, grid);
  render();
}
