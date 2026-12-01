// Learn hub: pick a tutorial, replay it, or browse the pieces.
import { h, store, add } from '../dom.js';

export function mount(root) {
  const card = (href, title, time, text, key) => {
    const done = store.get('dc.' + key, false);
    return h('a.learn-card', { href, 'data-link': '' },
      h('h3', title, done ? h('span.done-tag', '✓ completed') : null),
      h('p', text), h('p.muted.small', { style: { marginTop: '6px' } }, time + (done ? ' · replay any time' : '')));
  };
  add(root, 
    h('section.hero', h('h1', 'Learn to play'), h('p.tagline', 'Two interactive tutorials. Skip any step, quit any time, and replay whenever you like.')),
    h('div.learn-grid',
      card('/learn/chess', 'I know chess', 'About 3 minutes', 'Skips the basics. Covers the 8×10 board, the 100-point draft and each of the 8 new pieces, with a hands-on move for each.', 'tut-chess'),
      card('/learn/beginner', 'I’m new to chess', 'About 6 minutes', 'Starts with how pieces move, making a capture and getting out of check, then continues with the draft and the new pieces.', 'tut-beginner'),
      h('a.learn-card', { href: '/pieces', 'data-link': '' }, h('h3', 'Pieces guide'), h('p', 'Every piece with its cost, rules and a movement diagram.')),
      h('a.learn-card', { href: '/local', 'data-link': '' }, h('h3', 'Practice: pass & play'), h('p', 'Play both sides on one device to try things out. Not recorded.')),
    ),
  );
}
