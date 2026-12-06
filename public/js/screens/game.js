// Online game screen: invite/waiting, draft, preset setup, play, review, game over.
import { h, clear, toast, modal, confirmDialog, fmtClock, copyText, add, icon } from '../dom.js';
import { net } from '../net.js';
import { navigate } from '../nav.js';
import { BoardView } from '../board.js';
import { PlayController, PlacementController, shop } from '../controllers.js';
import { pieceCard, pieceName } from '../pieces.js';
import { play, soundForMove } from '../sound.js';
import { settings, openSettings } from '../settings.js';
import { listArmies, selectedArmy, selectArmy, armyCost, armyValid } from '../presets.js';
import {
  COLOR_NAME, tableLayout, homeButton, renderPlate, statusRow, pieceBrief, infoButton, movesList, reviewButtons, moveLabel, capitalize,
} from '../ui.js';
import * as E from '/shared/engine.js';
import { GAME_TITLE, BUYABLE_TYPES, pieceCost } from '/shared/config.js';

export const layout = 'fit';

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

export function mount(root, [gameId]) {
  let view = null;
  let receivedAt = Date.now();
  let optimistic = null;
  let review = null;
  let replayCache = null;
  let inspected = null; // { type, pid } — a board piece (pid) or a shop type (pid null)
  let manualFlip = false;
  let busy = false;
  let hoverSq = -1;
  let claimWasReady = null;
  let setupChoice = selectedArmy();
  let renderedPhase = null; // phase shown by the last board render
  const offs = [];

  const T = tableLayout();
  const statusSec = h('section.status-sec');
  const phaseSec = h('section.phase-sec');
  const controlsSec = h('section.controls-sec');
  const dock = h('div.panel.dock', statusSec, phaseSec, controlsSec);
  const infoPanel = h('section.panel.info-panel.desk-only');
  add(T.side, dock, infoPanel);
  add(root, T.el);
  add(statusSec, statusRow({ headline: 'Loading game…' }));

  const you = () => view?.you ?? null;
  const liveState = () => optimistic || view?.state;
  const isActive = () => view?.status === 'active';
  const myDraftTurn = () => isActive() && liveState().phase === 'draft' && liveState().draft.turn === you();
  const idleNow = () => (view ? view.idleMs + (Date.now() - receivedAt) : 0);
  const budgetLeft = () => (liveState()?.draft && you() ? E.budgetLeft(liveState(), you()) : 0);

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
      renderStatus();
      renderInfo();
    },
  });
  const shopUi = shop({
    getBudget: budgetLeft,
    getSelected: () => placeCtl.type,
    canBuy: () => myDraftTurn(),
    color: () => you() || 'w',
    onPick: (t) => {
      if (myDraftTurn() && !busy && pieceCost(t) <= budgetLeft()) {
        placeCtl.setType(t);
        inspected = placeCtl.type ? { type: t, pid: null } : null;
      } else {
        placeCtl.clear();
        inspected = { type: t, pid: null };
        if (myDraftTurn()) toast(`Not enough points for a ${pieceName(t)}.`);
      }
      shopUi.update();
      renderBoard();
      renderStatus();
      renderInfo();
    },
  });

  const board = new BoardView(T.boardHost, {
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

  function inspect(p) {
    inspected = p ? { type: p.type, pid: p.id ?? null } : null;
    renderStatus();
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
    inspected = null;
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
    inspected = null;
    play('place');
    renderAll();
    sendAction({ type: 'place', piece: type, squares: names });
  }

  async function finishDraft() {
    const left = E.budgetLeft(liveState(), you());
    if (left >= Math.min(...BUYABLE_TYPES.map(pieceCost))) {
      const ok = await confirmDialog(`You still have ${left} points. Finish buying anyway?`, { ok: 'Done buying', title: 'Finish your draft?' });
      if (!ok) return;
    }
    placeCtl.clear();
    sendAction({ type: 'done' });
  }

  async function resign() {
    if (settings.confirmResign) {
      const ok = await confirmDialog('Your opponent will be awarded the win.', { ok: 'Resign', danger: true, title: 'Resign this game?' });
      if (!ok) return;
    }
    sendAction({ type: 'resign' });
  }

  function flip() {
    manualFlip = !manualFlip;
    renderAll();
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
          inspected = null;
        } else if (e.type === 'place' && !mine) play('place');
        else if (e.type === 'play_start') {
          play('turn');
          inspected = null;
          toast(v.mode === 'preset' ? 'Armies revealed. White moves first.' : 'Draft complete. White moves first.', 'ok');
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
    if (placeCtl.type && !myDraftTurn()) placeCtl.clear();
    if (review != null && review >= replayStates().length - 1) review = null;
    if (prev && prev.status === 'active' && v.status !== 'active') setTimeout(showGameOver, 600);
    renderAll();
  }

  // ----------------------------------------------------------- rendering --
  function renderAll() {
    if (!view) return;
    dock.dataset.phase = view.status === 'active' ? liveState().phase : view.status;
    renderBoard();
    renderPlates();
    renderStatus();
    renderPhase();
    renderControls();
    renderInfo();
    updateTitle();
  }

  /** In preset setup, show the army you're about to bring on your own back ranks. */
  function setupPreview(s) {
    const me = you();
    if (!me || s.phase !== 'setup') return s;
    const items = view.setup?.ready?.[me] ? view.setup.mine : setupChoice?.items;
    if (!items || !armyValid(items)) return s;
    const v = E.validateArmy(s, me, items);
    if (!v.ok) return s;
    const p = E.cloneState(s);
    for (const pl of v.placements) E.addPiece(p, pl.type, me, pl.squares);
    return p;
  }

  function renderBoard() {
    if (!view) return;
    const bottom = you() || 'w';
    board.setFlipped((bottom === 'b') !== manualFlip);
    const s = setupPreview(shownState());
    // A new phase (e.g. the preset armies being revealed) or a different preview army is a
    // new position, not a move: place pieces without sliding them.
    const phase = s.phase === 'over' ? 'play' : s.phase; // a mating move should still animate
    const instant = phase !== renderedPhase || phase === 'setup';
    renderedPhase = phase;
    const model = { state: s, instant, last: s.last ? { from: s.last.from, to: s.last.to, blast: s.last.blast } : null };
    if (review == null && s.phase === 'draft') {
      const pm = placeCtl.model();
      Object.assign(model, pm);
      if (!myDraftTurn()) model.zone = [];
      if (placeCtl.type && hoverSq >= 0 && pm.targets.some((t) => t.sq === hoverSq)) {
        model.ghost = { type: placeCtl.type, color: you(), squares: [hoverSq] };
      }
    } else {
      Object.assign(model, playCtl.model());
    }
    board.render(model);
  }

  function renderPlates() {
    const bottomIsWhite = (you() || 'w') === 'w' ? !manualFlip : manualFlip;
    plate(bottomIsWhite ? T.bottom : T.top, 'w', !bottomIsWhite);
    plate(bottomIsWhite ? T.top : T.bottom, 'b', bottomIsWhite);
  }

  function plate(el, color, isTop) {
    const p = view.players[color];
    const s = liveState();
    let meter = null;
    let meterAttrs = null;
    const acting = view.status === 'active' && view.toAct.includes(color);
    if (view.status !== 'waiting') {
      if (s.phase === 'draft' && s.draft) {
        const left = E.budgetLeft(s, color);
        meter = s.draft.done[color] ? `Done · ${left}` : `${left} pts`;
      } else if (s.phase === 'setup') {
        meter = view.setup?.ready?.[color] ? 'Ready' : 'Choosing…';
      } else if (s.phase === 'play' && isActive()) {
        meter = acting ? fmtClock(idleNow()) : '–';
        meterAttrs = { dataset: { clock: color }, title: 'Time spent on this move' };
      }
    }
    renderPlate(el, {
      color,
      name: p ? p.name : 'Waiting for a player…',
      online: p ? !!p.online : null,
      you: !!p?.you,
      captured: (s.graveyard || []).filter((g) => g.color !== color),
      meter, meterAttrs, active: acting,
      lead: isTop ? homeButton() : null,
    });
  }

  function claimRemaining() {
    if (!view?.claim) return null;
    return Math.max(0, view.claim.inMs - (Date.now() - receivedAt));
  }

  function inspectedLive() {
    if (!inspected) return null;
    if (inspected.pid == null) return { type: inspected.type, live: null };
    const p = shownState().pieces[inspected.pid];
    if (!p) return null;
    const s = shownState();
    const frozen = (s.phase === 'play' || s.phase === 'over') && E.frozenSet(s).has(p.id);
    return { type: p.type, live: { ...p, frozen } };
  }

  /** Sub line: the inspected piece (phones), otherwise a hint or the last move. */
  function subLine(fallback) {
    const ins = inspectedLive();
    if (!ins) return fallback;
    const owner = ins.live ? (ins.live.color === you() ? 'Your' : COLOR_NAME[ins.live.color]) : '';
    return [h('span.mob-only', pieceBrief(ins.type, { color: ins.live?.color || you() || 'w', owner })), fallback ? h('span.desk-only', fallback) : null];
  }

  function lastMoveText() {
    if (review != null) return `Viewing move ${review} of ${moveInputs().length}.`;
    const moves = view.log.filter((e) => e.type === 'move');
    const last = moves[moves.length - 1];
    if (!last) return 'White moves first.';
    return h('span', `Last move (${last.color === you() ? 'you' : COLOR_NAME[last.color]}): `, moveLabel(last.data));
  }

  function renderStatus() {
    clear(statusSec);
    const v = view;
    const s = liveState();
    const me = you();
    let headline = '';
    let cls = '';
    let sub = null;
    const actions = [];
    const ins = inspectedLive();
    if (ins) actions.push(h('span.mob-only', infoButton(ins.type, ins.live)));
    if (v.status === 'waiting') {
      if (me) {
        headline = 'Waiting for your friend';
        sub = 'The game starts as soon as they open your link.';
      } else {
        const host = v.players.w || v.players.b;
        headline = `${host?.name || 'Someone'} invited you`;
        sub = `${v.mode === 'draft' ? 'Draft' : 'Preset armies'} · you play ${COLOR_NAME[v.players.w ? 'b' : 'w']}`;
      }
    } else if (v.status === 'active') {
      if (s.phase === 'draft') {
        const t = s.draft.turn;
        if (!me) headline = `${COLOR_NAME[t]} is picking`;
        else if (s.draft.done[me]) headline = 'You’re done buying';
        else if (t === me) { headline = 'Your pick'; cls = 'your-turn'; }
        else headline = 'Opponent is picking…';
        let hint = 'Tap any piece to see how it moves.';
        if (me && s.draft.done[me]) hint = 'Waiting for your opponent to finish buying.';
        else if (myDraftTurn()) hint = placeCtl.type ? `Tap a gold dot to place your ${pieceName(placeCtl.type)}.` : 'Pick a piece, then tap a gold dot in your back two rows.';
        sub = subLine(hint);
        if (me && !s.draft.done[me]) actions.push(h('button.btn.primary', { disabled: !myDraftTurn() || busy, onclick: finishDraft }, 'Done buying'));
      } else if (s.phase === 'setup') {
        const ready = me && v.setup.ready[me];
        headline = !me ? 'Players are choosing armies' : ready ? 'Waiting for your opponent' : 'Choose your army';
        cls = me && !ready ? 'your-turn' : '';
        sub = !me ? null : ready ? 'Both armies are revealed at the same moment.' : 'Your opponent can’t see it until you’re both ready.';
      } else {
        if (s.turn === me) { headline = 'Your move'; cls = 'your-turn'; } else headline = me ? 'Opponent’s move' : `${COLOR_NAME[s.turn]} to move`;
        if (s.check) {
          headline = s.check === me ? 'Check! Your move' : me ? 'Check!' : `${COLOR_NAME[s.check]} is in check`;
          cls = 'check';
        }
        sub = subLine(lastMoveText());
      }
    } else {
      const r = v.result || {};
      if (!r.winner) headline = v.status === 'finished' ? 'Draw' : v.status === 'abandoned' ? 'Game abandoned' : 'Game closed';
      else if (me) headline = r.winner === me ? 'You won' : 'You lost';
      else headline = `${COLOR_NAME[r.winner]} won`;
      cls = me && r.winner === me ? 'your-turn' : '';
      sub = subLine(REASON_TEXT[r.reason] ? capitalize(REASON_TEXT[r.reason]) + '.' : r.reason);
    }
    add(statusSec, statusRow({ headline, cls, sub, actions }));
    if (!me && v.status !== 'waiting') add(statusSec, h('div.spectating', `You’re watching${v.spectators > 1 ? ` with ${v.spectators - 1} other${v.spectators > 2 ? 's' : ''}` : ''}.`));

    // claim the win
    const rem = claimRemaining();
    if (me && v.claim && isActive()) {
      const gone = v.claim.reason === 'opponent_disconnected';
      if (gone || idleNow() > 120_000) {
        claimWasReady = rem === 0;
        add(statusSec, h('div.notice.warn',
          h('div', gone ? 'Your opponent disconnected. ' : 'Your opponent hasn’t moved for a while. ',
            rem > 0 ? h('span', 'You can claim the win in ', h('strong', { dataset: { countdown: '1' } }, fmtClock(rem)), '.') : 'You can claim the win now, or keep waiting.'),
          h('div.row', h('button.btn.small.primary', { disabled: rem > 0, onclick: () => sendAction({ type: 'claim' }) }, 'Claim win'))));
      }
    }
    if (me && isActive() && v.toAct.includes(me) && v.toAct.length === 1) {
      const left = v.timers.idleClaimSeconds * 1000 - idleNow();
      if (left < v.timers.idleClaimSeconds * 500) {
        add(statusSec, h('div.notice.warn', 'Still there? Act within ', h('strong', { dataset: { idlewarn: '1' } }, fmtClock(left)), ' or your opponent may claim the win.'));
      }
    }
    // draw offers
    if (me && isActive() && v.drawOffer) {
      if (v.drawOffer !== me) {
        add(statusSec, h('div.notice', 'Your opponent offers a draw.',
          h('div.row', h('button.btn.small.primary', { onclick: () => sendAction({ type: 'draw_accept' }) }, 'Accept draw'),
            h('button.btn.small', { onclick: () => sendAction({ type: 'draw_decline' }) }, 'Decline'))));
      } else add(statusSec, h('div.notice', 'You offered a draw. Waiting for a reply…'));
    }
    // rematch
    if (me && !isActive() && v.status !== 'waiting' && v.rematch && !v.rematch.nextId) {
      if (v.rematch.offeredBy !== me && !v.rematch.declined) {
        add(statusSec, h('div.notice', 'Your opponent wants a rematch.',
          h('div.row', h('button.btn.small.primary', { onclick: () => net.send({ t: 'rematch', gameId }) }, 'Accept rematch'),
            h('button.btn.small', { onclick: () => net.send({ t: 'rematch', gameId, decline: true }) }, 'Decline'))));
      } else if (v.rematch.offeredBy === me) {
        add(statusSec, h('div.notice', v.rematch.declined ? 'Your opponent declined the rematch.' : 'Rematch offered. Waiting for your opponent…'));
      }
    }
  }

  function renderPhase() {
    clear(phaseSec);
    const v = view;
    const s = liveState();
    if (v.status === 'waiting') return renderWaiting();
    if (s.phase === 'draft') return renderDraft();
    if (s.phase === 'setup') return renderSetup();
    if (s.phase === 'over' && s.endedInPhase !== 'play') return null;
    return renderMoves();
  }

  function renderWaiting() {
    const v = view;
    const url = `${location.origin}/g/${gameId}`;
    if (you()) {
      const input = h('input.text', { value: url, readonly: true, 'aria-label': 'Invite link', onfocus: (e) => e.target.select() });
      add(phaseSec,
        h('div.share-box', input,
          h('button.btn.primary', { onclick: async () => toast((await copyText(url)) ? 'Link copied' : 'Copy failed. Select the link and copy it.', 'ok') }, icon('copy'), 'Copy'),
          navigator.share ? h('button.btn', { 'aria-label': 'Share', onclick: () => navigator.share({ title: GAME_TITLE, text: `Play ${GAME_TITLE} with me!`, url }).catch(() => {}) }, icon('share')) : null),
        h('p.muted.small', { style: { margin: 0 } }, `${v.mode === 'draft' ? 'Draft' : 'Preset armies'} · you play ${COLOR_NAME[you()]} · the link works for 24 hours.`),
      );
    } else {
      const openColor = v.players.w ? 'b' : 'w';
      add(phaseSec,
        h('button.btn.primary.big.block', { onclick: () => net.send({ t: 'sit', gameId }) }, `Join as ${COLOR_NAME[openColor]}`),
        h('p.muted.small', { style: { margin: '8px 0 0', textAlign: 'center' } }, 'New here? ', h('a', { href: '/learn/chess', 'data-link': '' }, 'Take the 3-minute tutorial'), ' first.'),
      );
    }
  }

  function renderDraft() {
    const s = liveState();
    const me = you();
    if (!me || s.draft.done[me]) return;
    shopUi.update();
    add(phaseSec, shopUi.el);
  }

  function renderSetup() {
    const v = view;
    const me = you();
    if (!me || v.setup.ready[me]) return;
    const armies = listArmies();
    if (!armies.some((a) => a.id === setupChoice?.id)) setupChoice = armies[0];
    const sel = h('select', { 'aria-label': 'Army' }, armies.map((a) => h('option', { value: a.id }, `${a.name} (${armyCost(a.items)} pts)${armyValid(a.items) ? '' : ' – needs fixing'}`)));
    sel.value = setupChoice.id;
    const ok = armyValid(setupChoice.items);
    sel.addEventListener('change', () => {
      setupChoice = armies.find((a) => a.id === sel.value);
      selectArmy(setupChoice.id);
      renderPhase();
      renderBoard();
    });
    add(phaseSec,
      h('div.army-row', { style: { margin: 0 } }, sel, h('a.btn.small', { href: '/army', 'data-link': '' }, 'Edit')),
      ok ? null : h('p.notice.warn', 'This army no longer fits the current rules. Fix it in the army builder or pick another.'),
      h('button.btn.primary.block', { style: { marginTop: '10px' }, disabled: busy || !ok, onclick: () => sendAction({ type: 'army', items: setupChoice.items }) }, 'Ready'),
    );
  }

  function renderMoves() {
    const records = view.log.filter((e) => e.type === 'move').map((e) => e.data);
    const list = movesList(records, { current: review ?? records.length, onPick: (k) => setReview(k) });
    const nav = reviewButtons({ first: () => setReview(0), prev: () => step(-1), next: () => step(1), last: () => setReview(null) });
    add(phaseSec,
      h('div.moves-head.desk-only', h('h3', 'Moves')),
      h('div.moves-row', list, nav),
      review != null ? h('div.notice', `Viewing the position after move ${review}. `, h('button.btn.small', { onclick: () => setReview(null) }, 'Back to the game')) : null);
  }

  function setReview(k) {
    const n = replayStates().length - 1;
    review = k == null || k >= n ? null : Math.max(0, k);
    playCtl.reset();
    inspected = null;
    renderBoard();
    renderStatus();
    renderPhase();
  }
  function step(d) {
    const n = replayStates().length - 1;
    const cur = review ?? n;
    setReview(Math.min(n, Math.max(0, cur + d)));
  }

  function renderControls() {
    clear(controlsSec);
    const v = view;
    const me = you();
    const s = liveState();
    const over = !isActive() && v.status !== 'waiting';
    const btns = [h('button.btn' + (over ? '.desk-only' : ''), { onclick: flip, title: 'Flip board (F)' }, icon('flip'), 'Flip')];
    if (me && isActive()) {
      if (s.phase === 'play') btns.push(h('button.btn', { disabled: v.drawOffer === me, onclick: () => sendAction({ type: 'draw_offer' }) }, icon('draw'), v.drawOffer === me ? 'Offered' : 'Draw'));
      btns.push(h('button.btn', { onclick: resign }, icon('flag'), 'Resign'));
    }
    if (me && v.status === 'waiting' && v.isCreator) btns.push(h('button.btn', { onclick: () => net.send({ t: 'cancel', gameId }) }, 'Cancel invite'));
    if (me && !isActive() && v.status !== 'waiting' && v.players.w && v.players.b) {
      if (v.rematch?.nextId) btns.unshift(h('button.btn.primary', { onclick: () => navigate('/g/' + v.rematch.nextId) }, 'Go to rematch'));
      else if (!v.rematch || v.rematch.offeredBy !== me) btns.unshift(h('button.btn.primary', { onclick: () => net.send({ t: 'rematch', gameId }) }, 'Rematch'));
      btns.push(h('button.btn', { onclick: () => showGameOver() }, 'Summary'));
    }
    if (!isActive() && v.status !== 'waiting') btns.push(h('a.btn', { href: '/', 'data-link': '' }, 'New game'));
    btns.push(h('button.btn.mob-only.icon-only', { 'aria-label': 'Settings', title: 'Settings', onclick: () => openSettings({ currentName: net.me?.name, onRename: (name) => net.send({ t: 'rename', name }) }) }, icon('gear')));
    add(controlsSec, h('div.controls', btns),
      h('p.meta.desk-only', `Rules v${v.rulesVersion} · ${v.mode === 'draft' ? 'Draft' : 'Preset'} · game ${v.id}`));
  }

  function renderInfo() {
    clear(infoPanel);
    if (!view) return;
    const ins = inspectedLive();
    if (!ins) {
      add(infoPanel, h('p.muted', { style: { margin: 0 } }, 'Tap any piece, on the board or in the shop, to see how it moves.'));
      return;
    }
    add(infoPanel, pieceCard(ins.type, ins.live));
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
      type: 'button',
      'aria-label': `${n} star${n > 1 ? 's' : ''}`,
      onclick: () => {
        rating = n;
        [...stars.children].forEach((b, i) => b.classList.toggle('on', i < n));
      },
    }, icon('star'))));
    const comment = h('textarea', { maxlength: '2000', placeholder: 'Anything feel unbalanced, confusing or fun? (optional)', 'aria-label': 'Comment' });
    const body = h('div',
      h('div.result-big', title),
      h('p', { style: { textAlign: 'center' } }, capitalize(REASON_TEXT[r.reason] || r.reason || '') + '.'),
      me ? h('div', h('p.muted.small', { style: { textAlign: 'center', marginBottom: '0' } }, 'How was this game? Your rating helps balance the pieces.'), stars, comment) : null);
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
          btn.textContent = 'Feedback sent';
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
    root.classList.remove('screen-fit');
    document.body.classList.remove('fit');
    add(clear(root), h('div.panel.narrow', h('h2', 'Game not found'), h('p', 'This link doesn’t match any game. It may have been mistyped.'), h('a.btn.primary', { href: '/', 'data-link': '' }, 'Go to the home page')));
  }));
  offs.push(net.on('redirect', (m) => { if (m.from === gameId) navigate('/g/' + m.to); }));
  offs.push(net.on('feedback_saved', () => {}));

  const onKey = (e) => {
    if (e.target.closest('input, textarea, select') || document.querySelector('.modal-backdrop')) return;
    if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (e.key === 'Home') setReview(0);
    else if (e.key === 'End') setReview(null);
    else if (e.key === 'f' || e.key === 'F') flip();
    else if (e.key === 'Escape') { playCtl.select(null); placeCtl.clear(); inspected = null; renderAll(); }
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
