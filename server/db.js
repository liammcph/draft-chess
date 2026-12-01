// Database adapter. Uses real Postgres when DATABASE_URL is set (production),
// otherwise an embedded Postgres (PGlite) stored in ./data/pglite so local
// development needs zero setup. Both speak the same SQL.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS schema_info (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS guests (
     id TEXT PRIMARY KEY,
     token_hash TEXT NOT NULL,
     name TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     user_agent TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS games (
     id TEXT PRIMARY KEY,
     rules_version TEXT NOT NULL,
     rules_hash TEXT NOT NULL,
     rules_config JSONB NOT NULL,
     mode TEXT NOT NULL,
     source TEXT NOT NULL,
     status TEXT NOT NULL,
     phase TEXT NOT NULL,
     white_guest_id TEXT,
     black_guest_id TEXT,
     white_name TEXT,
     black_name TEXT,
     first_drafter TEXT,
     creator_guest_id TEXT,
     rematch_of TEXT,
     result TEXT,
     result_reason TEXT,
     initial_layout JSONB,
     start_layout JSONB,
     doc JSONB NOT NULL,
     seq INTEGER NOT NULL DEFAULT 0,
     ply INTEGER NOT NULL DEFAULT 0,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     seated_at TIMESTAMPTZ,
     play_started_at TIMESTAMPTZ,
     ended_at TIMESTAMPTZ,
     last_action_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS games_status_idx ON games (status)`,
  `CREATE INDEX IF NOT EXISTS games_white_idx ON games (white_guest_id)`,
  `CREATE INDEX IF NOT EXISTS games_black_idx ON games (black_guest_id)`,
  `CREATE INDEX IF NOT EXISTS games_rules_idx ON games (rules_version)`,
  `CREATE TABLE IF NOT EXISTS game_actions (
     game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
     seq INTEGER NOT NULL,
     action_id TEXT NOT NULL,
     guest_id TEXT,
     color TEXT,
     phase TEXT,
     type TEXT NOT NULL,
     ply INTEGER,
     piece TEXT,
     cost INTEGER,
     from_sq TEXT,
     to_sq TEXT,
     squares TEXT,
     promotion TEXT,
     captured TEXT,
     notation TEXT,
     data JSONB,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (game_id, seq),
     UNIQUE (game_id, action_id)
   )`,
  `CREATE TABLE IF NOT EXISTS presence_events (
     id BIGSERIAL PRIMARY KEY,
     game_id TEXT NOT NULL,
     guest_id TEXT NOT NULL,
     color TEXT,
     event TEXT NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS presence_game_idx ON presence_events (game_id)`,
  `CREATE TABLE IF NOT EXISTS feedback (
     id BIGSERIAL PRIMARY KEY,
     game_id TEXT,
     guest_id TEXT NOT NULL,
     rating INTEGER,
     comment TEXT,
     rules_version TEXT,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (game_id, guest_id)
   )`,
];

export async function openDb(opts = {}) {
  const url = opts.url ?? process.env.DATABASE_URL;
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const sslEnv = (process.env.DATABASE_SSL || '').toLowerCase();
    const config = { connectionString: url, max: 8, idleTimeoutMillis: 30_000 };
    if (sslEnv === 'no-verify') config.ssl = { rejectUnauthorized: false };
    else if (sslEnv === 'true') config.ssl = true;
    const pool = new pg.Pool(config);
    pool.on('error', (err) => console.error('[db] idle client error', err.message));
    db = {
      kind: 'postgres',
      query: (text, params) => pool.query(text, params),
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          const out = await fn({ query: (t, p) => c.query(t, p) });
          await c.query('COMMIT');
          return out;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = opts.dir ?? process.env.PGLITE_DIR ?? path.join(ROOT, 'data', 'pglite');
    if (dir !== 'memory://') fs.mkdirSync(dir, { recursive: true });
    const lite = dir === 'memory://' ? await PGlite.create() : await PGlite.create(dir);
    db = {
      kind: 'pglite',
      dir,
      query: (text, params) => lite.query(text, params),
      tx: (fn) => lite.transaction((t) => fn({ query: (q, p) => t.query(q, p) })),
      close: () => lite.close(),
    };
  }
  for (const stmt of SCHEMA) await db.query(stmt);
  await db.query(
    `INSERT INTO schema_info (key, value) VALUES ('schema_version', '1') ON CONFLICT (key) DO NOTHING`,
  );
  return db;
}
