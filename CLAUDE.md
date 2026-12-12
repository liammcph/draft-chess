# Draft Chess

A chess-variant prototype being playtested online: 8×10 board, each player drafts an army with 100 points, then plays chess with it. Every game is recorded so piece costs can be balanced. Read `README.md` for features, `docs/RULES.md` for the exact rules and their changelog, and `docs/DEPLOY.md` for hosting.

## Current status (as of 2026-12-08)

- Live on Render, deployed from GitHub `liammcph/draft-chess` (branch `main`). Rules version **0.2.0**: Domino removed, Medusa moves like a rook and costs 23.
- Piece names follow a mythical-creature theme: well-known creatures whose lore hints at the ability. The ids `centurion`, `skirmisher` and `hunter` are shown as **Werewolf**, **Goblin** and **Vampire** (display names only, in `PIECE_META`). Bomber, Discus and Warden keep their names for now.
- The owner is playtesting to settle the piece set and costs. **The AI opponent is on hold until then.** The research for it is in `reports/Variant chess engines for Draft Chess.md`. Its conclusion: build an alpha-beta bot on `shared/engine.js`, and use Fairy-Stockfish only as a reference opponent for armies made of Queen, Rook, Bishop, Knight, Goblin and Warden.
- The owner has the domain "mythocheck"; the custom domain isn't connected yet (steps in `docs/DEPLOY.md`).
- `reports/` and `research_notes/` are untracked on purpose. Don't commit them unless asked.

## Commands

```bash
npm install
npm test                                            # node:test, engine + server (33 tests)
npm start                                           # http://localhost:3000, admin at /admin with token "dev"
PORT=3210 PGLITE_DIR=memory:// node server/index.js # throwaway server with an in-memory DB
```

Without `DATABASE_URL` the server uses embedded Postgres (PGlite) in `./data/`. Other env vars: `ADMIN_TOKEN`, `DATABASE_SSL`, `NODE_ENV`, `PORT`, `PGLITE_DIR`.

## Architecture

- `shared/config.js`: the single place to tune rules: `RULES` (costs, budget, squares, options), `RULES_VERSION`, `PIECE_META` (names, notation letters), `VARIANT_TYPES`, `TIMERS`.
- `shared/engine.js`: the pure rules engine, loaded unchanged by both the server (authoritative) and the browser. It covers the draft, legal moves, every special mechanic, and end conditions. Squares are indices `rank * 8 + file` (0–79).
- `server/`:
  - `index.js`: Express plus WebSocket at `/ws`. It also lists the SPA routes, and **a new client route must be added to that list too.**
  - `hub.js`: matchmaking, invites, presence and claims.
  - `room.js`: one game, applying actions once each by `actionId` and checking `seq`.
  - `store.js` and `db.js`: Postgres or PGlite.
  - `admin.js`: owner dashboard and CSV/JSON exports.
- `public/`: no build step, plain ES modules.
  - `js/main.js`: the router. A screen module exports `mount(root, params)` and, optionally, `layout = 'fit'`.
  - `js/screens/*`: one file per page: home, game, tutorial, pieces, army builder, local pass & play, admin.
  - Shared UI pieces:
    - `js/ui.js`: table layout, player plates, status row, move list.
    - `js/controllers.js`: tap/drag to move, placement, the shop.
    - `js/board.js`: the board view.
    - `js/pieces.js`: piece art, rules text, diagrams.
    - `js/dom.js`: `h()` element builder, modals, toasts, `icon()`.
  - `css/app.css`: all styles; design tokens live on `:root`.

## Changing pieces or costs

- **Any change to `RULES` means bumping `RULES_VERSION`** and adding a row to the changelog at the end of `docs/RULES.md`. Games store the version and a rules hash, so balance data stays separable.
- **Cost-only change:**
  1. Edit `RULES.costs`.
  2. Update the costs table in `docs/RULES.md`.
  3. Run `npm test`: the sample armies in `public/js/presets.js` must stay within 100 points, and some tests assert exact costs.
- **Adding or removing a piece** touches all of these:
  - `config.js`: costs, `VARIANT_TYPES`, `PIECE_META`.
  - `engine.js`: the `genMoves` case, plus any special effects in `applyMoveRaw`, check detection and `positionKey`.
  - `pieces.js`: `ART`, `PIECE_INFO` (`short`, `summary`, `rules`), `DIAGRAMS`.
  - `tutorial-steps.js`: one hands-on step per new piece.
  - `presets.js`: sample armies.
  - `docs/RULES.md` and the README piece count.
  - Tests in `test/engine.test.js`.
- Code must tolerate piece types from older rule versions (stored games, saved armies). Use `pieceName()` rather than `PIECE_META[type].name`.

## UI conventions (the owner's preferences)

- **Streamlined:** no menus that only open more menus (no hub pages, pop-ups or tabs that just lead elsewhere). Prefer one-tap actions.
- **Look:**
  - Warm "game table" theme: walnut surfaces, brass trim, gold primary buttons, a gold glow on the player to move.
  - Inspired by Hearthstone but more minimal. **No green.**
  - The board stays a plain brown chess board.
  - Display font is Cinzel, self-hosted in `public/fonts/`.
  - Icons come from `icon()` in `dom.js`, never emoji.
- **Phones first:** on game-like screens (game, tutorial, army builder, pass & play) the board **and** the piece shop must fit on screen together.
  - Those screens export `layout = 'fit'`. On phones the site header hides and a back arrow sits in the top player plate.
  - `.stage` is a CSS size container, and the board takes whatever height the dock leaves.
  - Use the `.desk-only` and `.mob-only` classes for content that differs by device.
- **Copy:** short and plain. You may rewrite the owner's wording for clarity as long as the meaning stays the same.

## Verifying changes

- Run `npm test` after any engine, config or server change.
- For UI changes, look at the real pages.
  - Start a throwaway server on a spare port (above).
  - Drive it with `playwright-core` and the system Chrome (`/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`), installed in a scratch folder rather than in this project.
  - Check phone sizes 390×844 and **390×664** (Safari with its bars showing) plus desktop 1440×900. For online games, use two browser contexts: one invites, the other opens the link.
- Stop only the servers you started, by PID (`lsof -ti tcp:<port>`). Never use `pkill`.

## Gotchas

- `BoardView` keys piece elements by piece id. Showing a whole new position (rebuilt army, new tutorial step, revealed armies) must pass `instant: true` to `render()`, or reused ids make pieces slide across the board.
- In flex/grid layouts, an element with `container-type: size` needs stretch alignment, or it collapses to zero width.
- Scroll lists with `scrollTop` or `scrollLeft`, not `scrollIntoView`, which scrolls the whole page on phones.
- After a deploy, open pages show a "new version available" bar, because the server's build id (a hash of `public/` and `shared/`) changed. Deploys don't break open games: players reconnect and resume.

## Deployment and git

- Pushing to `main` makes Render redeploy automatically (Blueprint in `render.yaml`: web service and Postgres, about $13/month). The Render instance is small (0.5 CPU, 512 MB), so never run self-play or other heavy jobs there.
- **Commit or push only when the owner asks.** Pushing changes the live site. If a rules change goes out mid-game, those games continue under the new rules.
- End commit messages with the Co-Authored-By line the session provides.

## Working with the owner

- The owner opens VS Code on this folder, so link files relative to the repo root (e.g. `shared/engine.js`).
- The owner is new to git and hosting. Explain those steps plainly, and confirm before anything that affects the live site or deletes data.
