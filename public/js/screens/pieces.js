// Pieces guide: every piece with its cost, rules and movement diagrams, on one page.
import { h, add } from '../dom.js';
import { pieceCard, pieceIcon, pieceName } from '../pieces.js';
import { STANDARD_TYPES, VARIANT_TYPES, RULES } from '/shared/config.js';

export function mount(root) {
  const card = (t) => h('section.panel', { id: t }, pieceCard(t));
  add(root, h('div.pieces-page',
    h('section.hero',
      h('h1', 'Pieces'),
      h('p.tagline', `${RULES.budget} points to spend. King and pawns are free. Buy as many of a piece as you like.`)),
    h('nav.piece-index', { 'aria-label': 'Jump to a piece' }, [...VARIANT_TYPES, ...STANDARD_TYPES].map((t) =>
      h('a', { href: '#' + t, onclick: (e) => { e.preventDefault(); document.getElementById(t)?.scrollIntoView({ behavior: 'smooth' }); } }, pieceIcon(t, 'w'), pieceName(t)))),
    h('h2.section-title', 'New pieces'),
    h('div.pieces-grid', VARIANT_TYPES.map(card)),
    h('h2.section-title', 'Classic pieces'),
    h('div.pieces-grid', STANDARD_TYPES.map(card)),
  ));
  // Deep links from the home page medallions: /pieces#medusa
  const target = location.hash.slice(1);
  if (target) requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView());
}
