// Owner dashboard: balance stats + data exports. Requires the server's ADMIN_TOKEN.
import { h, clear, toast, add } from '../dom.js';
import { pieceIcon } from '../pieces.js';

export function mount(root) {
  document.title = 'Owner dashboard';
  root.classList.add('admin');
  add(root, h('section.hero', h('h1', 'Owner dashboard'), h('p.tagline', 'Balance stats and raw data exports. Only visible with the admin token.')));
  const box = h('div');
  add(root, box);
  // rules = "version|hash" of one exact rule set, or '' for all. Defaults to the rules currently live.
  let filter = { rules: null, mode: '', forfeits: 'exclude', since: '' };
  let sortKey = 'pickRatePct';
  let sortDir = -1;
  let last = null;

  async function start() {
    const me = await fetch('/api/admin/me').then((r) => r.json()).catch(() => ({ enabled: false }));
    if (!me.enabled) {
      add(clear(box), h('section.card.narrow', h('h2', 'Dashboard disabled'), h('p', 'Set the ADMIN_TOKEN environment variable on the server to enable it.')));
      return;
    }
    if (!me.admin) return renderLogin();
    load();
  }

  function renderLogin() {
    const input = h('input.text', { type: 'password', placeholder: 'Admin token', autocomplete: 'current-password', 'aria-label': 'Admin token' });
    const submit = async (e) => {
      e?.preventDefault();
      const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: input.value }) });
      if (r.ok) load();
      else toast((await r.json().catch(() => ({}))).error || 'Login failed', 'error');
    };
    add(clear(box), h('section.card.narrow', h('h2', 'Sign in'), h('form', { onsubmit: submit }, h('div.row', input, h('button.btn.primary', { type: 'submit' }, 'Sign in')))));
    input.focus();
  }

  const qs = () => {
    const p = new URLSearchParams();
    if (filter.rules) {
      const [version, hash] = filter.rules.split('|');
      p.set('rules', version);
      if (hash) p.set('hash', hash);
    }
    if (filter.mode) p.set('mode', filter.mode);
    if (filter.since) p.set('since', filter.since);
    p.set('forfeits', filter.forfeits);
    return p.toString();
  };

  async function load() {
    if (filter.rules === null) {
      const cfg = await fetch('/api/config').then((x) => x.json()).catch(() => null);
      filter.rules = cfg ? `${cfg.rulesVersion}|${cfg.rulesHash}` : '';
    }
    const r = await fetch('/api/admin/stats?' + qs());
    if (r.status === 401) return renderLogin();
    last = await r.json();
    render();
  }

  function render() {
    const d = last;
    const t = d.totals;
    const cur = `${d.current.version}|${d.current.hash}`;
    const sets = d.versions.map((v) => `${v.rules_version}|${v.rules_hash}`);
    if (!sets.includes(cur)) sets.push(cur);
    const label = (key) => {
      const [ver, hash] = key.split('|');
      const row = d.versions.find((v) => v.rules_version === ver && v.rules_hash === hash);
      return `v${ver} \u00b7 ${hash.slice(0, 6)}${key === cur ? ' (live)' : ''} \u2013 ${row ? row.games : 0} games`;
    };
    const versionSel = h('select', h('option', { value: '' }, 'All rule sets (mixed!)'), sets.map((k) => h('option', { value: k }, label(k))));
    versionSel.value = filter.rules;
    const byVersion = {};
    for (const v of d.versions) (byVersion[v.rules_version] ||= []).push(v.rules_hash);
    const mixed = Object.entries(byVersion).filter(([, hashes]) => hashes.length > 1).map(([v]) => 'v' + v);
    const modeSel = h('select', h('option', { value: '' }, 'All modes'), h('option', { value: 'draft' }, 'Draft'), h('option', { value: 'preset' }, 'Preset'));
    modeSel.value = filter.mode;
    const forfeitSel = h('select', h('option', { value: 'exclude' }, 'Exclude wins by abandonment'), h('option', { value: 'include' }, 'Include wins by abandonment'));
    forfeitSel.value = filter.forfeits;
    const since = h('input.text', { type: 'date', value: filter.since });
    const apply = () => {
      filter = { rules: versionSel.value, mode: modeSel.value, forfeits: forfeitSel.value, since: since.value };
      load();
    };
    [versionSel, modeSel, forfeitSel, since].forEach((el) => el.addEventListener('change', apply));

    const tile = (v, l) => h('div.stat-tile', h('div.v', v ?? '–'), h('div.l', l));
    const cols = [
      ['name', 'Piece'], ['cost', 'Cost'], ['pickRatePct', 'Picked by % of sides'], ['gamesWithPiece', 'Games with it'],
      ['avgCopiesWhenPicked', 'Avg copies'], ['finishedSidesWithPiece', 'Finished sides'], ['wins', 'W'], ['losses', 'L'], ['draws', 'D'],
      ['winRatePct', 'Win %'], ['scorePct', 'Score %'], ['scoreWithoutPct', 'Score % without it'],
    ];
    const rows = [...d.pieces].sort((a, b) => {
      const x = a[sortKey] ?? -1, y = b[sortKey] ?? -1;
      return (x > y ? 1 : x < y ? -1 : 0) * sortDir;
    });
    const table = h('table.admin-table',
      h('thead', h('tr', cols.map(([k, l]) => h('th', { onclick: () => { sortDir = sortKey === k ? -sortDir : -1; sortKey = k; render(); } }, l + (sortKey === k ? (sortDir < 0 ? ' ▾' : ' ▴') : ''))))),
      h('tbody', rows.map((p) => h('tr', cols.map(([k]) => h('td', k === 'name' ? h('span', pieceIcon(p.type, 'w'), ' ', p.name) : p[k] ?? '–'))))));

    const dl = (file, label) => h('a.btn.small', { href: `/api/admin/export/${file}?${qs()}` }, label);
    add(clear(box),
      mixed.length ? h('section.card', h('p', h('strong', 'Heads up: '), `${mixed.join(', ')} contains games played under different rules (costs or options changed without bumping RULES_VERSION). Each rule set is listed separately above.`)) : null,
      h('section.card', h('div.filters',
        h('label', 'Rule set', versionSel), h('label', 'Mode', modeSel), h('label', 'Balance stats', forfeitSel), h('label', 'Games since', since),
        h('button.btn.small', { onclick: load }, 'Refresh'),
        h('button.btn.small', { onclick: async () => { await fetch('/api/admin/logout', { method: 'POST' }); renderLogin(); } }, 'Sign out'))),
      h('div.stat-tiles',
        tile(t.games, 'Games (all statuses)'), tile(t.reachedPlay, 'Reached the board'), tile(t.counted, 'Finished & counted'),
        tile(t.whiteScorePct != null ? t.whiteScorePct + '%' : null, 'White score'),
        tile(t.firstDrafterScorePct != null ? t.firstDrafterScorePct + '%' : null, 'First drafter score'),
        tile(t.avgPlies, 'Avg plies'), tile(t.avgSpent, 'Avg points spent'),
        tile(`${t.whiteWins}/${t.blackWins}/${t.draws}`, 'White wins / Black wins / Draws')),
      h('section.card', h('h2', 'Pieces'),
        h('p.muted.small', '“Picked” counts sides whose starting army had at least one. Win % and Score % (win = 1, draw = ½) cover finished games for sides that had the piece; the last column is the same score for sides without it. Click a column to sort.'),
        h('div.table-wrap', table)),
      h('section.card', h('h2', 'How games ended'),
        h('p', Object.entries(t.byReason).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ') || 'No finished games yet.'),
        h('p.muted.small', 'Statuses: ' + Object.entries(t.byStatus).map(([k, v]) => `${k}: ${v}`).join(' · '))),
      h('section.card', h('h2', 'Download data'),
        h('p.muted.small', 'Exports use the filters above. CSV opens in Excel, Numbers or Google Sheets. sides.csv has one row per player per game, with piece counts and the outcome: the easiest file for balance questions.'),
        h('div.downloads', dl('sides.csv', 'sides.csv'), dl('games.csv', 'games.csv'), dl('purchases.csv', 'purchases.csv'), dl('actions.csv', 'actions.csv (every move)'),
          dl('piece_stats.csv', 'piece_stats.csv'), dl('feedback.csv', 'feedback.csv'), dl('presence.csv', 'presence.csv'), dl('full.json', 'full.json (everything)'))),
    );
  }

  start();
}
