// Online game screen: invite/waiting, draft, preset setup, play, review, game over.
import { h, clear, toast, modal, confirmDialog, fmtClock, copyText, add } from '../dom.js';
import { net } from '../net.js';
import { navigate } from '../nav.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceIcon, pieceCard, showPieceInfo, renderDiagram } from '../pieces.js';
import { play, soundForMove } from '../sound.js';
import { settings } from '../settings.js';
import { listArmies, selectedArmy, selectArmy, armyCost, armyValid } from '../presets.js';
import * as E from '/shared/engine.js';
import { GAME_TITLE, PIECE_META, BUYABLE_TYPES, STANDARD_TYPES, RULES, pieceCost } from '/shared/config.js';

export const COLOR_NAME = { w: 'White', b: 'Black' };
export const REASON_TEXT = {
  checkmate: 'by checkmate',
  resign: 'by resignation',
  stalemate: 'by stalemate',
  agreement: 'by agreement',
  insufficient_material: 'by insufficient material',
  fifty_move_rule: 'by the 50-move rule',
  threefold_repetition: 'by threefold repetition',
  opponent_disconnected: 'because the opponent left the game',
  opponent_idle: 'because the opponent stopped moving',
  inactive: 'after 24 hours without a move (abandoned)',
  invite_expired: 'because nobody joined within 24 hours',
  cancelled: 'because the invite was cancelled',
  king_destroyed: 'by destroying the king',
};
const ERRORS = {
  stale: 'The game changed in the meantime. Please try again.',
  not_your_turn: 'It’s not your turn.',
  illegal_move: 'That move isn’t allowed.',
  cannot_afford: 'You can’t afford that piece.',
  bad_square: 'You can’t place a piece there.',
  not_a_player: 'You are only watching this game.',
  timeout: 'Could not reach the server. Check your connection and try again.',
  cannot_claim_yet: 'You can’t claim the win yet.',
  game_not_active: 'This game is not in progress.',
  already_submitted: 'Your army is already locked in.',
  over_budget: 'That army costs more than the budget.',
  bad_army: 'That army is not valid.',
  no_offer: 'There is no draw offer to answer.',
  already_offered: 'You already offered a draw.',
  server_error: 'Server error. Please try again.',
};
const errText = (e) => ERRORS[e] || String(e || 'Error').replace(/_/g, ' ');

export function moveLabel(rec) {
  const L = rec.piece === 'pawn' ? '' : PIECE_META[rec.piece].letter;
  let t = rec.notation.startsWith(L) ? rec.notation.slice(L.length) : rec.notation;
  if (rec.kind === 'explode') t += ' \u{1F4A5}';
  if (rec.kind === 'throw') t += ' \u{1F94F}';
  return h('span', pieceIcon(rec.piece, rec.color), t);
}

export function mount(root, [gameId]) {
  root.classList.add('game-main');
  let view = null;
  let receivedAt = Date.now();
  let optimistic = null;
  let review = null;
  let replayCache = null;
  let inspected = null; // { type, pid }
  let manualFlip = false;
  let busy = false;
  let hoverSq = -1;
  let claimWasReady = null;
  const offs = [];

  const topBar = h('div.player-bar');
  const bottomBar = h('div.player-bar');
  const boardHost = h('div.board-host');
  const statusCard = h('section.card', h('div.status', 'Loading game…'));
  const phaseCard = h('section.card');
  const controlsCard = h('section.card');
  const infoCard = h('section.card.info-card');
  add(root, h('div.game', h('div.board-col', topBar, boardHost, bottomBar), h('div.side-col', statusCard, phaseCard, controlsCard, infoCard)));

  const you = () => view?.you ?? null;
  const liveState = () => optimistic || view?.state;
  const isActive = () => view?.status === 'active';
  const myDraftTurn = () => isActive() && liveState().phase === 'draft' && liveState().draft.turn === you();
  const myPlayTurn = () => isActive() && liveState().phase === 'play' && liveState().turn === you();
  const idleNow = () => (view ? view.idleMs + (Date.now() - receivedAt) : 0);

  function moveInputs() {
    return view.log.filter((e) => e.type === 'move').map((e) => ({ from: e.data.from, to: e.data.to, promo: e.data.promo || undefined }));
  }
  function replayStates() {
    if (!replayCache || replayCache.key !== view.seq) {
      replayCache = { key: view.seq, states: view.state.startLayout ? E.replay(view.state.startLayout, moveInputs()) : [] };
    }
    return replayCache.states;
  }
  const shownState = () => (review != null ? replayStates()[review] || liveState() : liveState());

  const playCtl = new PlayController({
    getState: shownState,
    canMove: (color) => review == null && isActive() && color === you() && !busy,
    onMove: (input) => submitMove(input),
    onInspect: (p) => inspect(p),
    onChange: () => renderBoard(),
  });
  const placeCtl = new PlacementController({
    getState: liveState,
    color: () => you() || 'w',
    canPlace: () => review == null && myDraftTurn() && !busy,
    onPlace: (type, squares) => submitPlace(type, squares),
    onChange: () => {
      renderBoard();
      shopUi.update();
      if (placeCtl.type) inspect({ type: placeCtl.type }, true);
    },
  });
  const shopUi = shop({
    getBudget: () => (liveState()?.draft && you() ? E.budgetLeft(liveState(), you()) : 0),
    getSelected: () => placeCtl.type,
    onSelect: (t) => placeCtl.setType(t),
    enabled: () => myDraftTurn(),
    color: () => you() || 'w',
  });

  const board = new BoardView(boardHost, {
    onTap: (sq) => onTap(sq),
    onDrop: (a, b) => playCtl.drop(a, b),
    canDrag: (sq) => review == null && liveState()?.phase === 'play' && playCtl.canDrag(sq),
    onDragStart: (sq) => playCtl.dragStart(sq),
    onHover: (sq) => {
      if (hoverSq === sq) return;
      hoverSq = sq;
      if (placeCtl.type && liveState()?.phase === 'draft') renderBoard();
    },
  });

  function onTap(sq) {
    const s = liveState();
    if (!s) return;
    if (s.phase === 'draft' && review == null) {
      if (placeCtl.tap(sq)) return;
      const pid = s.board[sq];
      if (pid != null) inspect(s.pieces[pid]);
      return;
    }
    playCtl.tap(sq);
  }

  function inspect(p, isType = false) {
    inspected = isType ? { type: p.type, pid: null } : { type: p.type, pid: p.id };
    renderInfo();
  }

  // ------------------------------------------------------------ actions --
  async function sendAction(action, { quiet = false } = {}) {
    busy = true;
    const ack = await net.act(gameId, view.seq, action);
    busy = false;
    if (!ack.ok) {
      optimistic = null;
      if (!quiet) toast(errText(ack.error), 'error');
      play('error');
      renderAll();
    }
    return ack;
  }

  function submitMove(input) {
    const r = E.playMove(view.state, input);
    if (!r.ok) {
      toast(errText(r.error), 'error');
      return;
    }
    optimistic = r.state;
    play(soundForMove(r.record));
    if (r.record.kind === 'explode') board.flash(r.state.last.blast);
    renderAll();
    sendAction({ type: 'move', ...input });
  }

  function submitPlace(type, squares) {
    const names = squares.map(E.sqName);
    const r = E.draftPlace(view.state, you(), type, names);
    if (!r.ok) {
      toast(errText(r.error), 'error');
      return;
    }
    optimistic = r.state;
    play('place');
    renderAll();
    sendAction({ type: 'place', piece: type, squares: names });
  }

  async function finishDraft() {
    const left = E.budgetLeft(liveState(), you());
    if (left >= Math.min(...BUYABLE_TYPES.map(pieceCost))) {
      const ok = await confirmDialog(`You still have ${left} points to spend. Finish buying anyway?`, { ok: 'Done buying', title: 'Finish your draft?' });
      if (!ok) return;
    }
    sendAction({ type: 'done' });
  }

  async function resign() {
    if (settings.confirmResign) {
      const ok = await confirmDialog('Resign this game? Your opponent will be awarded the win.', { ok: 'Resign', danger: true, title: 'Resign?' });
      if (!ok) return;
    }
    sendAction({ type: 'resign' });
  }

  // -------------------------------------------------------- server state --
  function onView(v) {
    const prev = view;
    if (prev && v.seq < prev.seq) return;
    view = v;
    receivedAt = Date.now();
    optimistic = null;
    if (prev && v.seq > prev.seq) {
      const fresh = v.log.filter((e) => e.seq > prev.seq);
      for (const e of fresh) {
        const mine = !!e.color && e.color === v.you;
        if (e.type === 'move' && !mine) {
          play(soundForMove(e.data));
          if (e.data.kind === 'explode' && e.data.blast) board.flash(e.data.blast.map(E.sqIndex));
        } else if (e.type === 'place' && !mine) play('place');
        else if (e.type === 'play_start') {
          play('turn');
          toast(v.mode === 'preset' ? 'Armies revealed! White moves first.' : 'Draft complete! White moves first.', 'ok');
        } else if (e.type === 'game_end') play('end');
        else if (e.type === 'join' && !mine) {
          toast(`${e.data?.name || 'Your opponent'} joined the game`, 'ok');
          play('turn');
        } else if (e.type === 'draw_offer' && !mine) toast('Your opponent offers a draw');
        else if (e.type === 'draw_decline' && !mine) toast('Your draw offer was declined');
        else if (e.type === 'draft_auto_done') toast(`${e.color === v.you ? 'You' : 'Your opponent'} can’t afford anything else, so ${e.color === v.you ? 'your' : 'their'} draft is complete.`);
      }
      const myTurnNow = v.toAct.includes(v.you) && !prev.toAct.includes(v.you);
      if (myTurnNow && document.visibilityState === 'hidden') play('turn');
    }
    if (playCtl.selected != null && !v.state.pieces[playCtl.selected]) playCtl.reset();
    if (review != null && review >= replayStates().length - 1) review = null;
    if (prev && prev.status === 'active' && v.status !== 'active') setTimeout(showGameOver, 600);
    if (!prev && !inspected) inspected = null;
    renderAll();
  }

  // ----------------------------------------------------------- rendering --
  function renderAll() {
    if (!view) return;
    renderBoard();
    renderBars();
    renderStatus();
    renderPhase();
    renderControls();
    renderInfo();
    updateTitle();
  }

  function renderBoard() {
    if (!view) return;
    const bottom = you() || 'w';
    board.setFlipped((bottom === 'b') !== manualFlip);
    const s = shownState();
    const model = { state: s, last: s.last ? { from: s.last.from, to: s.last.to, blast: s.last.blast } : null };
    if (review == null && s.phase === 'draft') {
      const pm = placeCtl.model();
      Object.assign(model, pm);
      if (!myDraftTurn()) model.zone = [];
      if (placeCtl.type && hoverSq >= 0 && pm.targets.some((t) => t.sq === hoverSq)) {
        model.ghost = { type: placeCtl.type, color: you(), squares: placeCtl.first != null ? [placeCtl.first, hoverSq] : [hoverSq] };
        if (placeCtl.type === 'domino' && placeCtl.first == null) model.ghost = null;
      }
    } else {
      Object.assign(model, playCtl.model());
    }
    board.render(model);
  }

  function renderBars() {
    const bottom = (you() || 'w') === 'w' ? !manualFlip : manualFlip;
    bar(bottom ? bottomBar : topBar, 'w');
    bar(bottom ? topBar : bottomBar, 'b');
  }

  function bar(el, color) {
    clear(el);
    const p = view.players[color];
    const s = liveState();
    add(el, 
      h('span.swatch.' + color, { title: COLOR_NAME[color] }),
      p ? h('span.presence' + (p.online ? '.on' : ''), { title: p.online ? 'Online' : 'Offline' }) : null,
      h('span.pname', p ? p.name : 'Waiting for a player…'),
      p?.you ? h('span.tag', '(you)') : null,
      h('span.captured', (s.graveyard || []).filter((g) => g.color !== color).map((g) => pieceIcon(g.type, g.color))),
    );
    if (view.status === 'waiting') return;
    const acting = view.toAct.includes(color);
    if (s.phase === 'draft' && s.draft) {
      const left = E.budgetLeft(s, color);
      add(el, h('span.clock' + (acting ? '.active' : ''), s.draft.done[color] ? `Done · ${left} left` : `${left} pts`));
    } else if (s.phase === 'setup') {
      add(el, h('span.clock' + (acting ? '.active' : ''), view.setup?.ready?.[color] ? 'Ready' : 'Choosing…'));
    } else if (s.phase === 'play' && isActive()) {
      add(el, h('span.clock' + (acting ? '.active' : ''), { dataset: { clock: color }, title: 'Time spent on this move' }, acting ? fmtClock(idleNow()) : '–'));
    }
  }

  function claimRemaining() {
    if (!view?.claim) return null;
    return Math.max(0, view.claim.inMs - (Date.now() - receivedAt));
  }

  function renderStatus() {
    clear(statusCard);
    const v = view;
    const s = liveState();
    const me = you();
    let main = '';
    let sub = null;
    let cls = '';
    if (v.status === 'waiting') {
      main = me ? 'Waiting for your friend to join' : 'This game needs one more player';
    } else if (v.status === 'active') {
      if (s.phase === 'draft') {
        const t = s.draft.turn;
        if (t === me) {
          main = 'Your pick';
          cls = 'your-turn';
          sub = 'Choose a piece below, then tap a highlighted square in your back two rows.';
        } else if (me) {
          main = s.draft.done[me] ? 'You’re done buying' : 'Opponent is picking…';
          sub = s.draft.done[me] ? 'Your opponent is still buying pieces.' : 'You can tap any piece to read how it moves while you wait.';
        } else main = `${COLOR_NAME[t]} is picking`;
      } else if (s.phase === 'setup') {
        main = me ? (v.setup.ready[me] ? 'Waiting for your opponent’s army' : 'Choose your army') : 'Players are choosing armies';
        cls = me && !v.setup.ready[me] ? 'your-turn' : '';
      } else if (s.phase === 'play') {
        if (s.turn === me) {
          main = 'Your move';
          cls = 'your-turn';
        } else main = me ? 'Opponent’s move' : `${COLOR_NAME[s.turn]} to move`;
        if (s.check) {
          main += s.check === me ? ': you’re in check!' : ': check!';
          cls = 'check';
        }
      }
    } else {
      const r = v.result || {};
      if (!r.winner) main = v.status === 'finished' ? 'Draw' : v.status === 'abandoned' ? 'Game abandoned' : 'Game closed';
      else if (me) main = r.winner === me ? 'You won' : 'You lost';
      else main = `${COLOR_NAME[r.winner]} won`;
      sub = REASON_TEXT[r.reason] ? capitalize(REASON_TEXT[r.reason]) + '.' : r.reason;
    }
    add(statusCard, h('div.status' + (cls ? '.' + cls : ''), main), sub ? h('div.substatus', sub) : null);
    if (!me && v.status !== 'waiting') add(statusCard, h('div.spectating', `You are watching${v.spectators > 1 ? ` with ${v.spectators - 1} other${v.spectators > 2 ? 's' : ''}` : ''}.`));

    // claim
    const rem = claimRemaining();
    if (me && v.claim && isActive()) {
      const gone = v.claim.reason === 'opponent_disconnected';
      if (gone || idleNow() > 120_000) {
        claimWasReady = rem === 0;
        add(statusCard, h('div.notice.warn',
          h('div', gone ? 'Your opponent has disconnected.' : 'Your opponent hasn’t moved for a while.', ' ',
            rem > 0 ? h('span', 'You can claim the win in ', h('strong', { dataset: { countdown: '1' } }, fmtClock(rem)), '.') : 'You can claim the win now, or keep waiting.'),
          h('div.row', h('button.btn.small.primary', { disabled: rem > 0, onclick: () => sendAction({ type: 'claim' }) }, 'Claim win'))));
      }
    }
    if (me && isActive() && v.toAct.includes(me) && v.toAct.length === 1) {
      const left = v.timers.idleClaimSeconds * 1000 - idleNow();
      if (left < v.timers.idleClaimSeconds * 500) {
        add(statusCard, h('div.notice.warn', 'Still there? If you don’t act within ', h('strong', { dataset: { idlewarn: '1' } }, fmtClock(left)), ', your opponent may claim the win.'));
      }
    }
    // draw offers
    if (me && isActive() && v.drawOffer) {
      if (v.drawOffer !== me) {
        add(statusCard, h('div.notice', 'Your opponent offers a draw.',
          h('div.row', h('button.btn.small.primary', { onclick: () => sendAction({ type: 'draw_accept' }) }, 'Accept draw'),
            h('button.btn.small', { onclick: () => sendAction({ type: 'draw_decline' }) }, 'Decline'))));
      } else add(statusCard, h('div.notice', 'You offered a draw. Waiting for a reply…'));
    }
    // rematch
    if (me && !isActive() && v.status !== 'waiting' && v.rematch && !v.rematch.nextId) {
      if (v.rematch.offeredBy !== me && !v.rematch.declined) {
        add(statusCard, h('div.notice', 'Your opponent wants a rematch.',
          h('div.row', h('button.btn.small.primary', { onclick: () => net.send({ t: 'rematch', gameId }) }, 'Accept rematch'),
            h('button.btn.small', { onclick: () => net.send({ t: 'rematch', gameId, decline: true }) }, 'Decline'))));
      } else if (v.rematch.offeredBy === me) {
        add(statusCard, h('div.notice', v.rematch.declined ? 'Your opponent declined the rematch.' : 'Rematch offered. Waiting for your opponent…'));
      }
    }
  }

  function renderPhase() {
    clear(phaseCard);
    const v = view;
    const s = liveState();
    if (v.status === 'waiting') return renderWaiting();
    if (s.phase === 'draft' || (s.phase === 'over' && s.endedInPhase === 'draft')) return renderDraft();
    if (s.phase === 'setup' || (s.phase === 'over' && s.endedInPhase === 'setup')) return renderSetup();
    return renderMoves();
  }

  function renderWaiting() {
    const v = view;
    const url = `${location.origin}/g/${gameId}`;
    const modeName = v.mode === 'draft' ? 'Draft' : 'Preset armies';
    if (you()) {
      const input = h('input.text', { value: url, readonly: true, 'aria-label': 'Invite link', onfocus: (e) => e.target.select() });
      add(phaseCard, 
        h('h3', 'Invite a friend'),
        h('p', 'Send this link to a friend. The game starts as soon as they open it and tap Join.'),
        h('div.share-box', input,
          h('button.btn.primary', { onclick: async () => toast((await copyText(url)) ? 'Link copied' : 'Copy failed. Select the link and copy it.', 'ok') }, 'Copy'),
          navigator.share ? h('button.btn', { onclick: () => navigator.share({ title: GAME_TITLE, text: `Play ${GAME_TITLE} with me!`, url }).catch(() => {}) }, 'Share') : null),
        h('p.muted.small', `Mode: ${modeName}. You play ${COLOR_NAME[you()]}. Keep this page open, or come back to it from the home page.`),
      );
    } else {
      const host = v.players.w || v.players.b;
      const openColor = v.players.w ? 'b' : 'w';
      add(phaseCard, 
        h('h3', `${host?.name || 'Someone'} invited you to play`),
        h('p', `Mode: ${modeName}. You will play ${COLOR_NAME[openColor]}.`),
        h('button.btn.primary.big.block', { onclick: () => net.send({ t: 'sit', gameId }) }, `Join as ${COLOR_NAME[openColor]}`),
        h('p.muted.small', { style: { marginTop: '8px' } }, 'New to the game? ', h('a', { href: '/learn/chess', 'data-link': '' }, 'Take the 3-minute tutorial'), ' first. The invite stays open for 24 hours.'),
      );
    }
  }

  function draftLog() {
    const entries = view.log.filter((e) => e.type === 'place' || e.type === 'draft_done' || e.type === 'draft_auto_done');
    if (!entries.length) return h('div.draft-log', h('div.muted', 'No pieces bought yet.'));
    return h('div.draft-log', entries.slice().reverse().map((e) => {
      const who = e.color === you() ? 'You' : COLOR_NAME[e.color];
      if (e.type === 'place') return h('div', h('span.swatch.' + e.color), pieceIcon(e.data.piece, e.color), `${who}: ${PIECE_META[e.data.piece].name} on ${e.data.squares.join('–')}`, h('span.muted', ` (${e.data.cost})`));
      return h('div', h('span.swatch.' + e.color), `${who} finished buying (${e.data?.budgetLeft ?? 0} left)${e.type === 'draft_auto_done' ? ', nothing else affordable' : ''}`);
    }));
  }

  function renderDraft() {
    const s = liveState();
    const me = you();
    if (!me || s.phase !== 'draft') {
      add(phaseCard, h('h3', 'Draft'), draftLog());
      return;
    }
    const left = E.budgetLeft(s, me);
    const done = s.draft.done[me];
    shopUi.update();
    const hint = placeCtl.type
      ? placeCtl.type === 'domino'
        ? (placeCtl.first == null ? 'Domino: tap the first of two side-by-side squares.' : 'Now tap a square next to it for the other half.')
        : `Tap a highlighted square on the board to place your ${PIECE_META[placeCtl.type].name}.`
      : myDraftTurn() ? 'Pick a piece to buy. Tap ⓘ to see how it moves.' : '';
    add(phaseCard, 
      h('div.row', h('h3.grow', done ? 'Your army is ready' : 'Buy your army'),
        h('span.muted.small', s.draft.first === me ? 'You picked first' : 'Opponent picked first')),
      h('div.budget', h('div.budget-bar', h('div', { style: { width: (left / s.draft.budget) * 100 + '%' } })), h('strong', `${left} / ${s.draft.budget} pts`)),
      done ? null : shopUi.el,
      hint ? h('p.muted.small', { style: { margin: '8px 0 0' } }, hint) : null,
      done ? null : h('div.row', { style: { marginTop: '10px' } },
        h('button.btn.block', { disabled: !myDraftTurn() || busy, onclick: finishDraft }, 'Done buying')),
      h('details', { style: { marginTop: '10px' }, open: done || undefined }, h('summary', 'Draft log'), draftLog()),
    );
  }

  function renderSetup() {
    const v = view;
    const me = you();
    const s = liveState();
    if (!me || s.phase !== 'setup') {
      add(phaseCard, h('h3', 'Army selection'), h('p.muted', `White: ${v.setup?.ready?.w ? 'ready' : 'choosing…'} · Black: ${v.setup?.ready?.b ? 'ready' : 'choosing…'}`));
      return;
    }
    if (v.setup.ready[me]) {
      add(phaseCard, h('h3', 'Army locked in'),
        h('p.muted', 'Both armies are revealed at the same moment once your opponent is ready.'),
        armyPreview(v.setup.mine));
      return;
    }
    const armies = listArmies();
    let chosen = selectedArmy();
    const preview = h('div.army-preview');
    const sel = h('select', { 'aria-label': 'Army' }, armies.map((a) => h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)${armyValid(a.items) ? '' : ' \u2013 needs fixing'}`)));
    sel.value = chosen.id;
    const readyBtn = h('button.btn.primary.block', { onclick: () => sendAction({ type: 'army', items: chosen.items }) }, 'Ready');
    const showPreview = () => {
      const ok = armyValid(chosen.items);
      readyBtn.disabled = busy || !ok;
      add(clear(preview), ok ? armyPreview(chosen.items) : h('p.notice.warn', 'This army no longer fits the current rules (budget or squares changed). Fix it in the Army builder, or pick another.'));
    };
    sel.addEventListener('change', () => {
      chosen = armies.find((a) => a.id === sel.value);
      selectArmy(chosen.id);
      showPreview();
    });
    showPreview();
    add(phaseCard, 
      h('h3', 'Choose your army'),
      h('p.muted.small', 'Your opponent can’t see it until both of you are ready.'),
      h('div.row', sel, h('a.btn.small', { href: '/army', 'data-link': '' }, 'Build a new army')),
      preview,
      readyBtn,
    );
  }

  function renderMoves() {
    const moves = view.log.filter((e) => e.type === 'move');
    const cur = review ?? moves.length;
    const rows = [];
    for (let i = 0; i < moves.length; i += 2) {
      const cell = (k) => {
        const e = moves[k];
        if (!e) return h('td');
        return h('td.mv' + (cur === k + 1 ? '.current' : ''), { onclick: () => setReview(k + 1) }, moveLabel(e.data));
      };
      rows.push(h('tr', h('td.num', `${i / 2 + 1}.`), cell(i), cell(i + 1)));
    }
    const list = h('div.move-list', moves.length ? h('table', h('tbody', rows)) : h('div.empty', 'No moves yet.'));
    const nav = h('div.nav-buttons',
      h('button.btn.small', { onclick: () => setReview(0), 'aria-label': 'First position', title: 'First (Home)' }, '⏮'),
      h('button.btn.small', { onclick: () => step(-1), 'aria-label': 'Previous move', title: 'Previous (←)' }, '◀'),
      h('button.btn.small', { onclick: () => step(1), 'aria-label': 'Next move', title: 'Next (→)' }, '▶'),
      h('button.btn.small', { onclick: () => setReview(null), 'aria-label': 'Latest position', title: 'Latest (End)' }, '⏭'));
    add(phaseCard, h('h3', 'Moves'), list, nav,
      review != null ? h('div.notice', `Viewing the position after move ${review} of ${moves.length}. `, h('button.btn.small', { onclick: () => setReview(null) }, 'Back to the game')) : null,
      h('details', { style: { marginTop: '10px' } }, h('summary', 'Draft log'), draftLog()));
    requestAnimationFrame(() => {
      const c = list.querySelector('.current');
      if (c) c.scrollIntoView({ block: 'nearest' });
      else list.scrollTop = list.scrollHeight;
    });
  }

  function setReview(k) {
    const n = replayStates().length - 1;
    review = k == null || k >= n ? null : Math.max(0, k);
    playCtl.reset();
    renderBoard();
    renderPhase();
  }
  function step(d) {
    const n = replayStates().length - 1;
    const cur = review ?? n;
    setReview(Math.min(n, Math.max(0, cur + d)));
  }

  function renderControls() {
    clear(controlsCard);
    const v = view;
    const me = you();
    const s = liveState();
    const btns = [h('button.btn', { onclick: () => { manualFlip = !manualFlip; renderAll(); }, title: 'Flip board (F)' }, 'Flip board')];
    if (me && isActive()) {
      if (s.phase === 'play') btns.push(h('button.btn', { disabled: v.drawOffer === me, onclick: () => sendAction({ type: 'draw_offer' }) }, v.drawOffer === me ? 'Draw offered' : 'Offer draw'));
      btns.push(h('button.btn', { onclick: resign }, 'Resign'));
    }
    if (me && v.status === 'waiting' && v.isCreator) btns.push(h('button.btn', { onclick: () => net.send({ t: 'cancel', gameId }) }, 'Cancel invite'));
    if (me && !isActive() && v.status !== 'waiting' && v.players.w && v.players.b) {
      if (v.rematch?.nextId) btns.push(h('button.btn.primary', { onclick: () => navigate('/g/' + v.rematch.nextId) }, 'Go to rematch'));
      else if (!v.rematch || v.rematch.offeredBy !== me) btns.push(h('button.btn.primary', { onclick: () => net.send({ t: 'rematch', gameId }) }, 'Rematch'));
      btns.push(h('button.btn', { onclick: () => showGameOver() }, 'Summary'));
    }
    if (!isActive() && v.status !== 'waiting') btns.push(h('a.btn', { href: '/', 'data-link': '' }, 'New game'));
    add(controlsCard, h('div.controls', btns),
      h('p.muted.small', { style: { margin: '10px 0 0' } }, `Rules v${v.rulesVersion} · ${v.mode === 'draft' ? 'Draft' : 'Preset'} mode · game ${v.id}`));
  }

  function renderInfo() {
    clear(infoCard);
    if (!view) return;
    const s = shownState();
    let live = null;
    if (inspected?.pid != null) live = s.pieces[inspected.pid] || null;
    if (!inspected || (inspected.pid != null && !live)) {
      add(infoCard, h('h3', 'Piece info'), h('p.muted', 'Tap any piece on the board to see how it moves.'),
        h('div.row', [...STANDARD_TYPES, ...BUYABLE_TYPES.filter((t) => !STANDARD_TYPES.includes(t))].map((t) =>
          h('button.icon-btn', { title: PIECE_META[t].name, 'aria-label': PIECE_META[t].name, onclick: () => showPieceInfo(t) }, pieceIcon(t, you() || 'w')))));
      return;
    }
    const frozen = live && (s.phase === 'play' || s.phase === 'over') && E.frozenSet(s).has(live.id);
    add(infoCard, pieceCard(inspected.type, live ? { ...live, frozen } : null, { compact: true }));
  }

  function updateTitle() {
    if (!view) return;
    const mine = isActive() && view.toAct.includes(you());
    const phase = liveState().phase;
    document.title = mine ? `(${phase === 'draft' ? 'Your pick' : phase === 'setup' ? 'Choose army' : 'Your move'}) ${GAME_TITLE}` : GAME_TITLE;
  }

  function showGameOver() {
    const v = view;
    if (!v || v.status === 'active' || v.status === 'waiting') return;
    const r = v.result || {};
    const me = you();
    let title;
    if (!r.winner) title = v.status === 'finished' ? 'Draw' : 'Game over';
    else if (me) title = r.winner === me ? 'You won!' : 'You lost';
    else title = `${COLOR_NAME[r.winner]} won`;
    let rating = 0;
    const stars = h('div.stars', [1, 2, 3, 4, 5].map((n) => h('button', {
      'aria-label': `${n} star${n > 1 ? 's' : ''}`,
      onclick: () => {
        rating = n;
        [...stars.children].forEach((b, i) => b.classList.toggle('on', i < n));
      },
    }, '★')));
    const comment = h('textarea', { maxlength: '2000', placeholder: 'Anything feel unbalanced, confusing or fun? (optional)' });
    const body = h('div',
      h('div.result-big', title),
      h('p', { style: { textAlign: 'center' } }, capitalize(REASON_TEXT[r.reason] || r.reason || '') + '.'),
      me ? h('div', h('p.muted.small', { style: { textAlign: 'center', marginBottom: '0' } }, 'How was this game? Your feedback helps balance the pieces.'), stars, comment) : null);
    const actions = [];
    if (me) {
      actions.push({
        label: 'Send feedback',
        onClick: (btn) => {
          if (!rating && !comment.value.trim()) {
            toast('Pick a star rating or write a comment first.');
            return true;
          }
          net.send({ t: 'feedback', gameId, rating: rating || null, comment: comment.value.trim() || null });
          toast('Thanks for the feedback!', 'ok');
          btn.disabled = true;
          btn.textContent = 'Feedback sent \u2713';
          return true;
        },
      });
      if (v.players.w && v.players.b && !v.rematch?.nextId) actions.push({ label: 'Rematch', primary: true, onClick: () => net.send({ t: 'rematch', gameId }) });
    }
    actions.push({ label: 'Review game' });
    actions.push({ label: 'New game', onClick: () => navigate('/') });
    modal({ title: 'Game over', body, actions });
  }

  // ------------------------------------------------------------- wiring --
  offs.push(net.on('state', (m) => { if (m.game.id === gameId) onView(m.game); }));
  offs.push(net.on('missing', (m) => {
    if (m.gameId !== gameId) return;
    add(clear(root), h('div.card.narrow', h('h2', 'Game not found'), h('p', 'This link doesn’t match any game. It may have been mistyped.'), h('a.btn.primary', { href: '/', 'data-link': '' }, 'Go to the home page')));
  }));
  offs.push(net.on('redirect', (m) => { if (m.from === gameId) navigate('/g/' + m.to); }));
  offs.push(net.on('feedback_saved', () => {}));

  const onKey = (e) => {
    if (e.target.closest('input, textarea, select') || document.querySelector('.modal-backdrop')) return;
    if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (e.key === 'Home') setReview(0);
    else if (e.key === 'End') setReview(null);
    else if (e.key === 'f' || e.key === 'F') { manualFlip = !manualFlip; renderAll(); }
    else if (e.key === 'Escape') { playCtl.select(null); placeCtl.type = null; placeCtl.first = null; renderBoard(); shopUi.update(); }
  };
  document.addEventListener('keydown', onKey);

  const ticker = setInterval(() => {
    if (!view || !isActive()) return;
    for (const el of root.querySelectorAll('[data-clock]')) {
      if (liveState().turn === el.dataset.clock) el.textContent = fmtClock(idleNow());
    }
    const rem = claimRemaining();
    const cd = root.querySelector('[data-countdown]');
    if (cd && rem != null) cd.textContent = fmtClock(rem);
    const iw = root.querySelector('[data-idlewarn]');
    if (iw) iw.textContent = fmtClock(view.timers.idleClaimSeconds * 1000 - idleNow());
    const readyNow = rem === 0;
    const shouldShowIdle = view.claim && view.claim.reason === 'opponent_idle' && idleNow() > 120_000;
    if ((rem != null && readyNow !== claimWasReady) || (shouldShowIdle && !root.querySelector('[data-countdown]') && claimWasReady == null)) {
      renderStatus();
    }
  }, 1000);

  net.watch(gameId);

  return () => {
    clearInterval(ticker);
    document.removeEventListener('keydown', onKey);
    offs.forEach((f) => f());
    net.unwatch(gameId);
    document.title = GAME_TITLE;
  };
}

function capitalize(s) {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Mini board of ranks 1–3 showing a preset army (White's point of view). */
export function armyPreview(items) {
  const pieces = [['w', 'king', RULES.kingSquare.w], ...'abcdefgh'.split('').map((f) => ['w', 'pawn', f + RULES.pawnRank.w])];
  for (const it of items || []) pieces.push(['w', it.type, it.squares.length === 2 ? it.squares : it.squares[0]]);
  return renderDiagram({ pieces, focus: null, area: ['a1', 'h3'] });
}
