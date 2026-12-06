# Draft Chess (prototype)

A chess variant on an **8×10 board** where each player spends **100 points** drafting an army from the classic pieces and **seven new ones**, then plays normal chess with them. Built to playtest mechanics with many people online and to collect the data needed to balance piece costs.

- **Deploying for a playtest:** [docs/DEPLOY.md](docs/DEPLOY.md) (Render, about $13/month, about 15 minutes)
- **Exact rules and the open questions I resolved:** [docs/RULES.md](docs/RULES.md)

## What's in it

**Playing**
- One public URL. **Find an opponent** (matchmaking) or **Invite a friend** (one tap makes a shareable link; colours are random).
- **Draft mode** (take turns buying pieces) or **Preset mode** (bring an army from the Army builder; both armies are revealed at once).
- Anonymous guest identity per browser, no sign-up. Display names can be changed in Settings.
- Refresh, a closed tab or a dropped connection restores the same seat, draft, board and turn.
- Tap-tap or click-click to move, plus drag and drop. Works on phones and desktops.
- Legal-move dots, last-move highlight, red check glow, whose-turn status and tab title, Bomber blast preview, frozen-piece markers, thrown-disk markers, Hunter range badges, and centre squares outlined for the Centurion.
- Tap any piece (yours or theirs) for its rules and an engine-generated **movement diagram**. A full Pieces guide page has every piece.
- Move list with replay (arrow keys), board flip, resign, draw offers, **rematch** (colours swap), claim the win when the opponent leaves, sounds, and a post-game rating/feedback form.
- **Two tutorials** (skippable and replayable): *I know chess* goes straight to the board differences, the draft and a hands-on move with each new piece. *New to chess* first covers making a move, capturing and getting out of check (by moving, blocking and capturing).
- **Pass & play** on one device for quick local testing (not recorded).
- Phone layout: in games, the tutorial and the army builder, the board shrinks to fit so the board and the piece shop are on screen together.

**Server and data**
- The server validates every purchase and move with the same rules engine the browser uses. Every action carries a unique id, so a retried action is applied **at most once**.
- Postgres stores everything needed to reconstruct any game and compare balance across rule changes: rules version + rules hash + full rules config, mode, guest ids, names, colours, who drafted first, every purchase (cost, squares, budget left, pick order), the full starting layout, every move and special action (explosions, throws, promotions, captures), all with timestamps, plus result, reason, presence (connect/disconnect) events and feedback. Unfinished games are kept.
- **Owner dashboard** at `/admin` (password = `ADMIN_TOKEN`): pick rate and win rate per piece, White/first-drafter advantage, how games ended, filterable by rules version, mode and date. CSV/JSON downloads.

## Run it locally

Requires Node.js 20+.

```bash
npm install
npm start          # → http://localhost:3000   (owner dashboard: /admin, token "dev")
npm test           # 33 tests: rules engine + full server flows
```

Open two different browsers (or a normal and a private window) to play yourself. Local data is stored in `./data/` (delete it to reset).

## Tuning the game

All rules and costs are in **`shared/config.js`**: board, budget, costs, piece options, timers. Change a value and **bump `RULES_VERSION`**, and every new game is tagged with it. Each game also stores a hash of the full rules, so data from different rule sets can never be mixed up by accident.

## Answering balance questions

Download **`sides.csv`** from `/admin`. It has one row per player per game, with an `n_<piece>` count for every piece, the `outcome` (win/loss/draw/abandoned…) and `counted_for_balance` (finished on the board, excluding abandonment wins).

*"How often was Medusa picked, and how often did its side win?"* is answered directly by the dashboard's **Pieces** table. In a spreadsheet, filter `sides.csv` to `counted_for_balance = true`:
- pick rate = rows with `n_medusa > 0` ÷ all rows
- win rate = rows with `n_medusa > 0` and `outcome = win` ÷ rows with `n_medusa > 0`

Other files: `purchases.csv` (every buy, in order, with cost, squares and budget left), `actions.csv` (every move and special action, with notation and full detail in JSON), `games.csv` (one row per game), `feedback.csv`, `presence.csv` and `full.json` (everything, nested per game). Exports accept the dashboard filters, and scripts can call them with `Authorization: Bearer <ADMIN_TOKEN>`:

```bash
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<your-url>/api/admin/export/sides.csv?rules=0.2.0" -o sides.csv
```

Move notation is long algebraic with letters K Q R B N, X (Bomber), C (Centurion), D (Discus), M (Medusa), S (Skirmisher), W (Warden) and H (Hunter). Suffixes: `x` capture, `>` Discus throw, `*` Bomber explosion, `^` disk pick-up, `=Q` promotion, `+`/`#` check/mate.

## Project layout

```
shared/   config.js (rules & costs), engine.js (rules engine: used by server AND browser)
server/   index.js (HTTP + WebSocket), hub.js (connections, matchmaking, presence, idempotency),
          room.js (one game: validate, log, persist), store.js (SQL), db.js (Postgres / embedded),
          admin.js (stats + exports)
public/   index.html, css/app.css, js/ (board, controllers, pieces & diagrams, tutorials, screens/)
test/     engine.test.js, server.test.js
docs/     DEPLOY.md, RULES.md
render.yaml  one-click Render Blueprint (web service + Postgres)
```

No build step: the browser loads the ES modules directly, including the shared engine.
