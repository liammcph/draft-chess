# Deploying Draft Chess for a playtest

You need **two things running in the cloud**:

| Piece | What it does | Service |
|---|---|---|
| **Web service** | One Node.js server. It serves the public web app (the URL you send people), runs the shared realtime backend (WebSockets for matchmaking, invites, moves), validates every purchase and move, and hosts the owner dashboard. | Render web service |
| **Postgres database** | Stores every guest, game, purchase, move, result and piece of feedback, so you can analyse balance later and games survive restarts. | Render Postgres |

The web app and the backend are the same process, so there is only one thing to deploy. The `render.yaml` file in this repo describes both pieces, and Render creates them in one go.

## Expected cost

Prices are from Render's pricing page (checked 30 Nov 2026):

| Item | Plan | Monthly |
|---|---|---|
| Render workspace | Hobby | $0 |
| Web service | Starter (`0.5c-512mb`: 0.5 CPU, 512 MB, always on) | $7.00 |
| Postgres | Basic-256mb (`0.1c-256mb`) | $6.00 |
| Postgres storage | 1 GB at $0.30/GB | $0.30 |
| **Total** | | **≈ $13.30 / month** |

- Billing is prorated, so a two-week playtest costs about half that. Delete both services afterwards to stop billing (export your data first).
- **Load:** a turn-based game is very light. The $7 instance comfortably handles hundreds of people playing at once.
- **Storage:** a complete game (draft + ~100 moves) is about 50 KB, so 1 GB holds roughly 20,000 games. You can grow the disk later; it can't shrink.
- **Bandwidth:** a 100-move game transfers about 0.5 MB in total (WebSocket messages are compressed), so even thousands of games are only a few GB.
- **Your own domain (mythocheck):** no extra cost. Render's Hobby plan includes 2 custom domains, and each extra one is $0.25/month. See [Using your own domain](#using-your-own-domain-mythocheck) below.

### Cheaper or free options (with trade-offs)

| Option | Cost | Catch |
|---|---|---|
| Render web Starter + **Neon** free Postgres | $7/month | Neon's free plan (1 GB storage, 100 compute-hours/month) is enough for a playtest. You create the Neon database yourself and paste its connection string into `DATABASE_URL`. |
| Render **free** web + Render free Postgres | $0 | **Not recommended.** The free web service sleeps after 15 minutes without traffic, which disconnects games, and takes about a minute to wake. Free Postgres is **deleted 30 days** after creation. |
| Railway (Hobby) | $5/month minimum, usage-based | Works too: one Node service + Postgres. Set `DATABASE_URL`, `ADMIN_TOKEN` and `NODE_ENV=production`. |

## Step by step (Render, about 15 minutes)

1. **Put the code on GitHub.** Create an empty private repository on github.com, then run these in Terminal. The first line matters: git must run *inside* the project folder, never in your home folder.
   ```bash
   cd ~/draft-chess
   git init
   git add .
   git commit -m "Draft Chess prototype"
   git branch -M main
   git remote add origin https://github.com/<you>/draft-chess.git
   git push -u origin main
   ```
2. **Create a Render account** at render.com (sign in with GitHub) and add a payment card.
3. **Create the services from the Blueprint:** in the dashboard click **New → Blueprint**, pick your repository, and click **Apply**. Render reads `render.yaml` and creates:
   - `draft-chess` (web service), and
   - `draft-chess-db` (Postgres), already wired together through `DATABASE_URL`.

   To host closer to your players, change `region:` in `render.yaml` (both entries, to the same value) **before** this step. It can't be changed later.
4. **Wait for the first deploy** (2–4 minutes). The service page shows the public URL, e.g. `https://draft-chess-xxxx.onrender.com`. Open it: you should see the home page with a green connection dot.
5. **Get your admin password:** open the `draft-chess` service → **Environment** and copy `ADMIN_TOKEN`. You can replace it with your own long random string.
6. **Check the owner dashboard:** go to `https://<your-url>/admin` and paste the token. You'll see live stats and the CSV/JSON download buttons.
7. **Smoke-test:** open the URL in two different browsers (or one normal window plus one private window), click *Invite a friend* in one, open the link in the other, and play a few moves.
8. **Connect your domain** (next section), then **send that URL to your playtesters.** They can choose *Find an opponent* or *Invite a friend*. No sign-up is needed.

### Using your own domain (mythocheck)

The game needs no code changes for this: links and live connections always use whatever address the page was opened on.

**Recommended: a subdomain such as `play.mythocheck.com`.** It needs a single DNS record and leaves the main domain free for anything else. Below, swap `.com` for your domain's actual ending, and `draft-chess-xxxx.onrender.com` for your service's Render address (step 4).

1. In Render, open the `draft-chess` service → **Settings → Custom Domains → Add Custom Domain**, and enter `play.mythocheck.com`.
2. Wherever your domain's DNS is managed (usually the company you bought it from, or Cloudflare), add this record:

   | Type | Name / Host | Value / Points to |
   |---|---|---|
   | CNAME | `play` | `draft-chess-xxxx.onrender.com` |

   If an `AAAA` record exists for the same name, delete it.
3. Back in Render, click **Verify**. Once DNS has spread (usually minutes, sometimes a few hours), Render issues the HTTPS certificate automatically and redirects `http://` to `https://`.
4. When `https://play.mythocheck.com` loads the game, **turn off the old address:** Custom Domains → **Render Subdomain → Disabled**. Do this *before* sending links out. Each address keeps its own guest identities and saved armies in the browser, so everyone should use the same one.
5. Share `https://play.mythocheck.com`. The owner dashboard is at `https://play.mythocheck.com/admin`.

**To use the whole domain (`mythocheck.com`) instead:** add `mythocheck.com` in step 1. Render then also adds `www.mythocheck.com` and redirects it to the root. For DNS:
- **Root:** point it at `draft-chess-xxxx.onrender.com` with an `ALIAS` or `ANAME` record if your provider offers one. Otherwise use an `A` record with value `216.24.57.1`.
- **www:** add a `CNAME` for `www` pointing to `draft-chess-xxxx.onrender.com`.
- Remove any `AAAA` records.

**If your DNS is on Cloudflare:**
- Use `CNAME` records, including for the root. Cloudflare allows that.
- Leave **Proxy status** on **DNS only** (grey cloud) so Render can verify the domain and players connect directly.
- If you later switch it to *Proxied*, set Cloudflare's SSL/TLS mode to **Full**.

Prefer configuration in code? You can list the domain under the web service in `render.yaml` instead of step 1. There's a commented example in that file.

### Updating the game (for example, after changing costs)

1. Edit `shared/config.js` and **bump `RULES_VERSION`** (e.g. `0.1.0` → `0.2.0`) so balance data from the two rule sets stays separate. (Each game also stores a fingerprint of the exact rules. The dashboard's *Rule set* filter uses both, defaults to the rules currently live, and warns you if you changed rules without bumping the version.)
2. Commit and push to GitHub. Render redeploys automatically.
3. Games in progress survive the restart: players reconnect within a few seconds and resume. Each game keeps the rules version it started with in its record, but the server always plays with the current rules. Avoid changing rules in the middle of a busy evening.

## Operating notes

- **Single instance only.** Matchmaking and live game rooms are held in the server's memory (and saved to Postgres after every action). Don't scale the service above one instance. Upgrading to a bigger single instance is fine.
- **Health check:** `GET /healthz`. Render restarts the service if it stops answering.
- **Logs:** Render dashboard → `draft-chess` → Logs.
- **Backups:** paid Render Postgres has point-in-time recovery (3 days on the Hobby workspace). For your own archive, download `full.json` from `/admin` now and then.
- **Direct SQL access (optional):** the database only accepts connections from the web service (`ipAllowList: []`). To use a SQL client, add your IP address to the database's access control in the Render dashboard and use its *External Database URL*.
- **Security:** the only secret is `ADMIN_TOKEN`. Guest identities are random tokens stored in each player's browser. The server stores only a hash of each token.

## Running it on your own computer

```bash
npm install
npm start            # http://localhost:3000 , owner dashboard at /admin with token "dev"
npm test             # rules engine + server tests
```

Without `DATABASE_URL`, the server uses an embedded Postgres stored in `./data/` (delete that folder to start fresh). To use a real Postgres locally, set `DATABASE_URL=postgres://...` before `npm start`.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port (Render sets this) |
| `DATABASE_URL` | unset → embedded DB in `./data` | Postgres connection string |
| `ADMIN_TOKEN` | `dev` only when running locally without `DATABASE_URL`; otherwise **required** (the dashboard stays off until it's set) | Password for `/admin` and the export API |
| `DATABASE_SSL` | unset | `no-verify` for providers with self-signed certificates, `true` to force TLS |
| `PGLITE_DIR` | `./data/pglite` | Where the embedded DB lives (local only) |
