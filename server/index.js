// HTTP + WebSocket server. Serves the web app, the shared rules engine, the
// realtime game hub (/ws) and the owner dashboard API (/api/admin/*).
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import express from 'express';
import { openDb } from './db.js';
import { createStore } from './store.js';
import { Hub } from './hub.js';
import { mountAdmin } from './admin.js';
import { GAME_TITLE, RULES_VERSION, RULES_HASH, TIMERS } from '../shared/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function computeBuildId() {
  const h = crypto.createHash('sha256');
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else {
        h.update(p.slice(ROOT.length));
        h.update(fs.readFileSync(p));
      }
    }
  };
  walk(path.join(ROOT, 'public'));
  walk(path.join(ROOT, 'shared'));
  return h.digest('hex').slice(0, 12);
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
      "connect-src 'self' ws: wss:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  next();
}

export async function startServer({ port = Number(process.env.PORT) || 3000, db: dbOptions = {}, adminToken, logger = console } = {}) {
  const db = await openDb(dbOptions);
  const store = createStore(db);
  const buildId = computeBuildId();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: '32kb' }));

  app.get('/healthz', (req, res) => res.json({ ok: true, build: buildId }));
  app.get('/api/config', (req, res) => res.json({ title: GAME_TITLE, rulesVersion: RULES_VERSION, rulesHash: RULES_HASH, timers: TIMERS, build: buildId }));
  const localDev = process.env.NODE_ENV !== 'production' && !process.env.DATABASE_URL;
  mountAdmin(app, store, { adminToken: adminToken ?? process.env.ADMIN_TOKEN ?? (localDev ? 'dev' : undefined), logger });

  const staticOpts = { etag: true, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') };
  app.use('/shared', express.static(path.join(ROOT, 'shared'), staticOpts));
  app.use(express.static(path.join(ROOT, 'public'), { ...staticOpts, index: false }));
  const indexHtml = path.join(ROOT, 'public', 'index.html');
  app.get(['/', '/g/:id', '/learn', '/learn/:which', '/pieces', '/army', '/local', '/admin', '/history'], (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
  app.use((req, res) => res.status(404).type('text').send('Not found'));

  const server = http.createServer(app);
  const hub = new Hub({ store, buildId, logger });
  server.on('upgrade', (req, socket, head) => {
    let pathname = null;
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      // malformed request line: ignore it rather than crash
    }
    if (pathname === '/ws') hub.handleUpgrade(req, socket, head);
    else socket.destroy();
  });
  await new Promise((resolve) => server.listen(port, resolve));
  const actualPort = server.address().port;

  async function close() {
    await hub.close();
    await new Promise((r) => server.close(() => r()));
    await db.close();
  }

  // Close stale games left over from before a restart.
  hub.sweep().catch((e) => logger.error('[sweep]', e));

  return { app, server, hub, db, store, port: actualPort, buildId, close };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const srv = await startServer();
  console.log(`${GAME_TITLE} running on http://localhost:${srv.port}  (rules v${RULES_VERSION}, build ${srv.buildId}, db: ${srv.db.kind})`);
  if (srv.db.kind === 'pglite') {
    const note = process.env.NODE_ENV === 'production'
      ? 'WARNING: DATABASE_URL is not set — data is stored on local disk and will be lost on redeploy!'
      : `Local database: ${srv.db.dir}`;
    console.log(note);
  }
  if (!process.env.ADMIN_TOKEN && process.env.NODE_ENV !== 'production' && !process.env.DATABASE_URL) {
    console.log('Owner dashboard: http://localhost:' + srv.port + '/admin  (dev token: "dev")');
  }
  process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
  let closing = false;
  const shutdown = async (sig) => {
    if (closing) return;
    closing = true;
    console.log(`${sig} received, shutting down...`);
    const timer = setTimeout(() => process.exit(1), 10_000);
    try {
      await srv.close();
    } finally {
      clearTimeout(timer);
      process.exit(0);
    }
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
