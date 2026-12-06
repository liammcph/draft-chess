// Building blocks shared by the game, pass & play, tutorial and army builder screens.
import { h, add, clear, icon } from './dom.js';
import { pieceIcon, pieceName, PIECE_INFO, showPieceInfo } from './pieces.js';
import { BUYABLE_TYPES, PIECE_META, pieceCost } from '/shared/config.js';

export const COLOR_NAME = { w: 'White', b: 'Black' };

/**
 * Board + side panel skeleton. On phones the whole thing is one screen high and
 * the board takes whatever room the side panel leaves (see .table in app.css).
 */
export function tableLayout({ plates = true } = {}) {
  const top = plates ? h('div.plate.top') : null;
  const bottom = plates ? h('div.plate.bottom') : null;
  const boardHost = h('div.board-host');
  const stack = h('div.stack' + (plates ? '' : '.bare'), top, boardHost, bottom);
  const stage = h('div.stage', stack);
  const side = h('aside.side');
  return { el: h('div.table', stage, side), top, bottom, boardHost, stage, stack, side };
}

/** Home button shown at the start of the top plate on phones (the site header is hidden there). */
export const homeButton = () => h('a.plate-home', { href: '/', 'data-link': '', 'aria-label': 'Home', title: 'Home' }, icon('back'));

/** Fill a player plate: colour chip, presence, name, captured pieces and a meter on the right. */
export function renderPlate(el, { color, name, online = null, you = false, captured = [], meter = null, meterAttrs = null, active = false, lead = null }) {
  clear(el);
  el.classList.toggle('active', !!active);
  add(el,
    lead,
    h('span.swatch.' + color, { title: COLOR_NAME[color] }),
    online == null ? null : h('span.presence' + (online ? '.on' : ''), { title: online ? 'Online' : 'Offline' }),
    h('span.pname', name),
    you ? h('span.tag', 'you') : null,
    h('span.captured', captured.map((g) => pieceIcon(g.type, g.color))),
    meter == null ? null : h('span.meter', meterAttrs || {}, meter),
  );
}

/** Big headline + one sub line, with optional buttons on the right. */
export function statusRow({ headline, cls = '', sub = null, actions = [] }) {
  return h('div.status-row',
    h('div.status-text',
      h('div.headline' + (cls ? '.' + cls : ''), { 'data-status': '', role: 'status' }, headline),
      sub ? h('div.sub', sub) : null),
    actions.filter(Boolean).length ? h('div.status-actions', actions) : null);
}

/** "[icon] White Medusa · 23 pts. Rook moves. Never captures…" */
export function pieceBrief(type, { color = 'w', owner = '' } = {}) {
  const info = PIECE_INFO[type];
  return h('span.brief', pieceIcon(type, color),
    h('strong', (owner ? owner + ' ' : '') + pieceName(type)),
    BUYABLE_TYPES.includes(type) ? ` · ${pieceCost(type)} pts. ` : '. ',
    info ? info.short : '');
}

/** Round ⓘ button that opens the full rules + diagram for a piece. */
export function infoButton(type, live = null) {
  return h('button.info-btn', {
    type: 'button', title: 'How it moves', 'aria-label': `How the ${pieceName(type)} moves`,
    onclick: () => showPieceInfo(type, live),
  }, icon('info'));
}

export function moveLabel(rec) {
  const L = rec.piece === 'pawn' ? '' : PIECE_META[rec.piece]?.letter ?? '';
  const t = rec.notation.startsWith(L) ? rec.notation.slice(L.length) : rec.notation;
  return h('span', pieceIcon(rec.piece, rec.color), t,
    rec.kind === 'explode' ? icon('burst', 'fx-icon') : null,
    rec.kind === 'throw' ? icon('disc', 'fx-icon') : null);
}

/** Move list: a 3-column grid on desktop, one scrolling line on phones. */
export function movesList(records, { current = records.length, onPick = null } = {}) {
  const list = h('div.move-list', { role: 'list', 'aria-label': 'Moves' });
  if (!records.length) add(list, h('div.empty', 'No moves yet.'));
  for (let i = 0; i < records.length; i += 2) {
    add(list, h('span.num', `${i / 2 + 1}.`));
    for (const k of [i, i + 1]) {
      const rec = records[k];
      if (!rec) continue;
      add(list, h('span.mv' + (current === k + 1 ? '.current' : ''), { role: 'listitem', onclick: onPick ? () => onPick(k + 1) : null }, moveLabel(rec)));
    }
  }
  // Keep the newest (or reviewed) move in view, scrolling only the list, never the page.
  requestAnimationFrame(() => {
    const c = list.querySelector('.mv.current');
    if (!c) {
      list.scrollTop = list.scrollHeight;
      list.scrollLeft = list.scrollWidth;
      return;
    }
    const b = list.getBoundingClientRect(), r = c.getBoundingClientRect();
    list.scrollTop += r.top - b.top - (b.height - r.height) / 2;
    list.scrollLeft += r.left - b.left - (b.width - r.width) / 2;
  });
  return list;
}

/** First / previous / next / latest buttons for reviewing a game. */
export function reviewButtons({ first, prev, next, last }) {
  const b = (name, label, fn, cls = '') => h('button.btn.small' + cls, { type: 'button', onclick: fn, 'aria-label': label, title: label }, icon(name));
  return h('div.nav-buttons', b('first', 'First position (Home)', first, '.desk-only'), b('prev', 'Previous move (←)', prev), b('next', 'Next move (→)', next), b('last', 'Latest position (End)', last, '.desk-only'));
}

export const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
