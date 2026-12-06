// Home: play (draft or preset, find an opponent or invite a friend), your games, tutorials.
import { h, clear, store, fmtClock, timeAgo, add, toast } from '../dom.js';
import { net } from '../net.js';
import { navigate } from '../nav.js';
import { GAME_TITLE, RULES_VERSION, RULES, VARIANT_TYPES } from '/shared/config.js';
import { listArmies, selectedArmy, selectArmy, armyCost, armyValid } from '../presets.js';
import { pieceIcon, pieceName } from '../pieces.js';

const REASON_SHORT = {
  checkmate: 'checkmate', resign: 'resignation', stalemate: 'stalemate', agreement: 'agreement',
  insufficient_material: 'insufficient material', fifty_move_rule: '50-move rule', threefold_repetition: 'repetition',
  opponent_disconnected: 'opponent left', opponent_idle: 'opponent idle', inactive: 'abandoned', invite_expired: 'expired', cancelled: 'cancelled',
  king_destroyed: 'king destroyed',
};
const MODES = {
  draft: { label: 'Draft', desc: 'Take turns buying pieces, then play.' },
  preset: { label: 'Preset', desc: 'Bring an army you built in advance.' },
};

export function mount(root) {
  document.title = GAME_TITLE;
  let mode = store.get('dc.mode', 'draft') === 'preset' ? 'preset' : 'draft';
  let queuedAt = null;
  let lastQueueMsg = null;
  const offs = [];

  const findBtn = h('button.btn.primary.big', { type: 'button', onclick: find }, 'Find an opponent');
  const inviteBtn = h('button.btn', { type: 'button', onclick: invite }, 'Invite a friend');
  const buttons = h('div.play-buttons', findBtn, inviteBtn);
  const queueBox = h('div.queue-box', { hidden: true, role: 'status' });
  const lobbyLine = h('p.lobby-line', ' ');
  const modeDesc = h('p.mode-desc');
  const armyRow = h('div.army-row');
  const seg = h('div.seg', { role: 'group', 'aria-label': 'Game mode' }, Object.entries(MODES).map(([k, m]) =>
    h('button', { type: 'button', 'data-mode': k, onclick: () => setMode(k) }, m.label)));
  const gamesPanel = h('section.panel', { hidden: true });

  const done = (key) => store.get('dc.' + key, false);
  const learnBtn = (href, title, time, key) => h('a.learn-btn', { href, 'data-link': '' },
    h('strong', title), h('span', time, done(key) ? h('span.done', ' · done') : null));

  add(root, h('div.home',
    h('section.hero',
      h('h1', GAME_TITLE),
      h('p.tagline', `Draft an army with ${RULES.budget} points, then battle on an 8×10 board.`),
      h('nav.medallions', { 'aria-label': 'The new pieces' }, VARIANT_TYPES.map((t) =>
        h('a.medallion', { href: '/pieces#' + t, 'data-link': '' }, h('span.disc', pieceIcon(t, 'w')), pieceName(t))))),
    h('section.panel.trim.play-panel', seg, modeDesc, armyRow, buttons, queueBox, lobbyLine),
    gamesPanel,
    h('h2.section-title', 'Learn to play'),
    h('div.learn-row',
      learnBtn('/learn/chess', 'I know chess', 'Tutorial · 3 min', 'tut-chess'),
      learnBtn('/learn/beginner', 'I’m new to chess', 'Tutorial · 6 min', 'tut-beginner')),
    h('p.links', h('a', { href: '/pieces', 'data-link': '' }, 'All pieces'), ' · ', h('a', { href: '/local', 'data-link': '' }, 'Pass & play on one device')),
    h('p.fine', `Rules v${RULES_VERSION} · No account needed: you play as a guest on this browser.`),
  ));

  function setMode(m) {
    mode = m;
    store.set('dc.mode', m);
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
    modeDesc.textContent = MODES[m].desc;
    renderArmyRow();
    if (queuedAt) net.send({ t: 'unqueue' });
  }

  function renderArmyRow() {
    clear(armyRow);
    armyRow.hidden = mode !== 'preset';
    if (mode !== 'preset') return;
    const armies = listArmies();
    const sel = h('select', { 'aria-label': 'Army to bring' }, armies.map((a) =>
      h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)${armyValid(a.items) ? '' : ' – needs fixing'}`)));
    sel.value = selectedArmy()?.id;
    sel.addEventListener('change', () => selectArmy(sel.value));
    add(armyRow, sel, h('a.btn', { href: '/army', 'data-link': '' }, 'Edit armies'));
  }

  function presetArmyOk() {
    if (mode !== 'preset' || armyValid(selectedArmy().items)) return true;
    toast('That army no longer fits the current rules. Fix it in the army builder or pick another.', 'error');
    return false;
  }

  function find() {
    if (queuedAt || !presetArmyOk()) return;
    const msg = { t: 'queue', mode };
    if (mode === 'preset') msg.army = selectedArmy().items;
    lastQueueMsg = msg;
    net.send(msg);
    findBtn.disabled = true;
  }

  // One tap: create the invite and go straight to the page with the link. Colours are random.
  function invite() {
    if (!presetArmyOk()) return;
    inviteBtn.disabled = true;
    net.send({ t: 'invite', mode, color: null });
    setTimeout(() => { inviteBtn.disabled = false; }, 4000);
  }

  function renderQueue() {
    queueBox.hidden = !queuedAt;
    buttons.hidden = !!queuedAt;
    findBtn.disabled = !!queuedAt;
    if (!queuedAt) return;
    add(clear(queueBox),
      h('div', h('span.spinner'), h('strong', 'Looking for an opponent '), h('span.muted', fmtClock(Date.now() - queuedAt))),
      h('button.btn.small', { type: 'button', onclick: () => net.send({ t: 'unqueue' }) }, 'Cancel'));
    if (Date.now() - queuedAt > 45_000) {
      add(queueBox, h('div.muted.small', { style: { width: '100%' } }, 'Nobody else is searching right now. Invite a friend instead, or keep waiting.'));
    }
  }

  function renderGames(games) {
    clear(gamesPanel);
    gamesPanel.hidden = !games.length;
    if (!games.length) return;
    const label = (g) => {
      if (g.status === 'waiting') return h('span.pill.wait', 'Waiting');
      if (g.status === 'active') return h('span.pill.live', 'Your game is on');
      if (g.status === 'finished') {
        const r = g.result === 'draw' ? 'Draw' : (g.result === 'white') === (g.you === 'w') ? 'Won' : 'Lost';
        return h('span.pill' + (r === 'Won' ? '.won' : ''), `${r} · ${REASON_SHORT[g.reason] || g.reason}`);
      }
      return h('span.pill', REASON_SHORT[g.reason] || g.status);
    };
    add(gamesPanel, h('h2', 'Your games'), h('ul.games-list', games.map((g) => h('li', h('a', { href: '/g/' + g.id, 'data-link': '' },
      h('span.who', pieceIcon('king', g.you), h('span', 'vs ', h('strong', g.opponent || '…'), h('span.muted.small', ` · ${g.mode === 'draft' ? 'Draft' : 'Preset'} · ${timeAgo(g.updatedAt)}`))),
      label(g))))));
  }

  offs.push(net.on('queued', () => { queuedAt = Date.now(); renderQueue(); }));
  offs.push(net.on('unqueued', () => { queuedAt = null; renderQueue(); }));
  offs.push(net.on('matched', (m) => { queuedAt = null; navigate('/g/' + m.gameId); }));
  offs.push(net.on('invited', (m) => navigate('/g/' + m.gameId)));
  offs.push(net.on('error', () => { if (!queuedAt) findBtn.disabled = false; inviteBtn.disabled = false; }));
  offs.push(net.on('lobby', (m) => {
    const s = m.searching.draft + m.searching.preset;
    lobbyLine.textContent = `${m.online} online · ${m.activeGames} game${m.activeGames === 1 ? '' : 's'} in progress · ${s} searching`;
  }));
  offs.push(net.on('my_games', (m) => renderGames(m.games)));
  offs.push(net.on('welcome', (m) => {
    if (m.lobby) net.emit('lobby', m.lobby);
    net.send({ t: 'my_games' });
    // The server forgets the matchmaking queue when it restarts: re-join it.
    if (queuedAt && lastQueueMsg) net.send(lastQueueMsg);
  }));

  setMode(mode);
  renderQueue();
  if (net.status === 'open') {
    net.send({ t: 'lobby' });
    net.send({ t: 'my_games' });
  }
  const tick = setInterval(() => { if (queuedAt) renderQueue(); }, 1000);
  const poll = setInterval(() => net.status === 'open' && net.send({ t: 'lobby' }), 15_000);

  return () => {
    clearInterval(tick);
    clearInterval(poll);
    offs.forEach((f) => f());
    if (queuedAt) net.send({ t: 'unqueue' });
  };
}
