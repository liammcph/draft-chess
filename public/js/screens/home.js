// Home: Find an opponent / Invite a friend, your games, learning links.
import { h, clear, store, modal, fmtClock, timeAgo, add, toast } from '../dom.js';
import { net } from '../net.js';
import { navigate } from '../nav.js';
import { GAME_TITLE, RULES_VERSION, RULES } from '/shared/config.js';
import { listArmies, selectedArmy, selectArmy, armyCost, armyValid } from '../presets.js';
import { pieceIcon } from '../pieces.js';

const REASON_SHORT = {
  checkmate: 'checkmate', resign: 'resignation', stalemate: 'stalemate', agreement: 'agreement',
  insufficient_material: 'insufficient material', fifty_move_rule: '50-move rule', threefold_repetition: 'repetition',
  opponent_disconnected: 'opponent left', opponent_idle: 'opponent idle', inactive: 'abandoned', invite_expired: 'expired', cancelled: 'cancelled',
};

export function mount(root) {
  document.title = GAME_TITLE;
  let mode = store.get('dc.mode', 'draft');
  let queuedAt = null;
  let tick = null;
  const offs = [];

  const findBtn = h('button.btn.primary.big', { onclick: find }, 'Find an opponent');
  const inviteBtn = h('button.btn.big', { onclick: inviteDialog }, 'Invite a friend');
  const queueBox = h('div.queue-box', { hidden: true });
  const lobbyLine = h('div.lobby-line.muted', ' ');
  const armyRow = h('div.army-row');
  const modeBtns = {};
  const modeBtn = (m, title, sub) => {
    modeBtns[m] = h('button.mode-btn', { type: 'button', onclick: () => setMode(m), 'aria-pressed': 'false' }, h('strong', title), h('span', sub));
    return modeBtns[m];
  };
  const gamesBox = h('div');

  const welcome = store.get('dc.seenWelcome', false) ? null : h('section.card.welcome-card',
    h('h2', 'Welcome! First time here?'),
    h('p', 'Take a quick interactive tutorial. You can skip it or replay it any time from the Learn tab.'),
    h('div.row',
      h('a.btn.primary', { href: '/learn/chess', 'data-link': '', onclick: () => store.set('dc.seenWelcome', true) }, 'I know chess (3 min)'),
      h('a.btn', { href: '/learn/beginner', 'data-link': '', onclick: () => store.set('dc.seenWelcome', true) }, 'I’m new to chess (6 min)'),
      h('button.btn.ghost', { onclick: (e) => { store.set('dc.seenWelcome', true); e.target.closest('section').remove(); } }, 'Skip'),
    ));

  add(root, 
    h('section.hero', h('h1', GAME_TITLE),
      h('p.tagline', `Chess on an 8×10 board. Spend ${RULES.budget} points on an army of classic and brand-new pieces, then play.`)),
    welcome,
    h('div.home-grid',
      h('div',
        h('section.card.play-card',
          h('h2', 'Play online'),
          h('div.mode-toggle', modeBtn('draft', 'Draft', 'Take turns buying pieces before the game'), modeBtn('preset', 'Preset armies', 'Bring an army you built in advance')),
          armyRow,
          h('div.play-buttons', findBtn, inviteBtn),
          queueBox,
          lobbyLine,
        ),
        h('section.card', h('h2', 'Your games'), gamesBox),
      ),
      h('div',
        h('section.learn-grid',
          learnCard('/learn/chess', 'Tutorial: I know chess', 'Jump straight to the draft and the 8 new pieces.', 'tut-chess'),
          learnCard('/learn/beginner', 'Tutorial: New to chess', 'Moves, captures and check first, then the new stuff.', 'tut-beginner'),
          learnCard('/pieces', 'Pieces guide', 'Every piece, its cost and a movement diagram.'),
          learnCard('/army', 'Army builder', 'Build and save armies for Preset mode.'),
          learnCard('/local', 'Pass & play', 'Two players, one device. Great for testing.'),
        ),
        h('p.muted.small', { style: { marginTop: '12px' } }, `Rules version ${RULES_VERSION}. No account needed: you play as an anonymous guest on this browser.`),
      ),
    ),
  );

  function learnCard(href, title, text, doneKey) {
    const done = doneKey && store.get('dc.' + doneKey, false);
    return h('a.learn-card', { href, 'data-link': '' }, h('h3', title, done ? h('span.done-tag', '✓ done') : null), h('p', text));
  }

  function setMode(m) {
    mode = m;
    store.set('dc.mode', m);
    for (const [k, b] of Object.entries(modeBtns)) {
      b.classList.toggle('active', k === m);
      b.setAttribute('aria-pressed', String(k === m));
    }
    renderArmyRow();
    if (queuedAt) net.send({ t: 'unqueue' });
  }

  function renderArmyRow() {
    clear(armyRow);
    armyRow.hidden = mode !== 'preset';
    if (mode !== 'preset') return;
    const armies = listArmies();
    const sel = h('select', { 'aria-label': 'Army to bring' }, armies.map((a) => h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)${armyValid(a.items) ? '' : ' \u2013 needs fixing'}`)));
    sel.value = selectedArmy()?.id;
    sel.addEventListener('change', () => selectArmy(sel.value));
    add(armyRow, h('span.muted', 'Your army:'), sel, h('a.btn.small', { href: '/army', 'data-link': '' }, 'Edit armies'));
  }

  let lastQueueMsg = null;
  function find() {
    if (queuedAt) return;
    const msg = { t: 'queue', mode };
    if (mode === 'preset') {
      if (!armyValid(selectedArmy().items)) {
        toast('That army no longer fits the current rules. Fix it in the Army builder or pick another one.', 'error');
        return;
      }
      msg.army = selectedArmy().items;
    }
    lastQueueMsg = msg;
    net.send(msg);
    findBtn.disabled = true;
  }

  function inviteDialog() {
    let color = 'random';
    const opts = [['random', 'Random'], ['w', 'White'], ['b', 'Black']];
    const btns = opts.map(([v, l]) => h('button.btn' + (v === color ? '.primary' : ''), {
      onclick: () => {
        color = v;
        btns.forEach((b, i) => b.classList.toggle('primary', opts[i][0] === v));
      },
    }, l));
    modal({
      title: 'Invite a friend',
      body: h('div',
        h('p', `Mode: `, h('strong', mode === 'draft' ? 'Draft' : 'Preset armies'), '. You’ll get a link to send. The game starts when your friend opens it.'),
        h('p.muted', 'You play as:'), h('div.row', btns)),
      actions: [{ label: 'Cancel' }, { label: 'Create link', primary: true, onClick: () => net.send({ t: 'invite', mode, color: color === 'random' ? null : color }) }],
    });
  }

  function renderQueue() {
    queueBox.hidden = !queuedAt;
    findBtn.disabled = !!queuedAt;
    if (!queuedAt) return;
    add(clear(queueBox), 
      h('div', h('span.spinner'), h('strong', 'Looking for an opponent… '), h('span.muted', fmtClock(Date.now() - queuedAt))),
      h('button.btn.small', { onclick: () => net.send({ t: 'unqueue' }) }, 'Cancel'),
    );
    if (Date.now() - queuedAt > 45_000) {
      add(queueBox, h('div.muted.small', { style: { width: '100%' } }, 'Nobody else is searching right now. Try inviting a friend with a link, or keep waiting.'));
    }
  }

  function renderGames(games) {
    clear(gamesBox);
    if (!games.length) {
      add(gamesBox, h('p.muted', 'No games yet. Your in-progress and recent games will appear here.'));
      return;
    }
    const label = (g) => {
      if (g.status === 'waiting') return h('span.pill.warn', 'Waiting for opponent');
      if (g.status === 'active') return h('span.pill.ok', 'In progress');
      if (g.status === 'finished') {
        const r = g.result === 'draw' ? 'Draw' : (g.result === 'white') === (g.you === 'w') ? 'Won' : 'Lost';
        return h('span.pill', `${r} · ${REASON_SHORT[g.reason] || g.reason}`);
      }
      return h('span.pill', REASON_SHORT[g.reason] || g.status);
    };
    add(gamesBox, h('ul.games-list', games.map((g) => h('li', h('a', { href: '/g/' + g.id, 'data-link': '' },
      h('span', pieceIcon('king', g.you), ' vs ', h('strong', g.opponent || '…'), h('span.muted.small', ` · ${g.mode === 'draft' ? 'Draft' : 'Preset'} · ${timeAgo(g.updatedAt)}`)),
      label(g))))));
  }

  offs.push(net.on('queued', () => { queuedAt = Date.now(); renderQueue(); }));
  offs.push(net.on('unqueued', () => { queuedAt = null; renderQueue(); }));
  offs.push(net.on('matched', (m) => { queuedAt = null; navigate('/g/' + m.gameId); }));
  offs.push(net.on('invited', (m) => navigate('/g/' + m.gameId)));
  offs.push(net.on('error', () => { if (!queuedAt) findBtn.disabled = false; }));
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
  add(gamesBox, h('p.muted', 'Loading…'));
  tick = setInterval(() => {
    if (queuedAt) renderQueue();
  }, 1000);
  const poll = setInterval(() => net.status === 'open' && net.send({ t: 'lobby' }), 15_000);

  return () => {
    clearInterval(tick);
    clearInterval(poll);
    offs.forEach((f) => f());
    if (queuedAt) net.send({ t: 'unqueue' });
  };
}
