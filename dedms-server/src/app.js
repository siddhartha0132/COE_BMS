/* Builds the web application. Kept apart from server.js so tests can run it on a throwaway database. */
import { statfs } from 'node:fs/promises';
import express from 'express';
import { isDamaged } from './db.js';
import { loadUser, requireOwnRequest } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { mastersRoutes } from './routes/masters.js';
import { studentRoutes } from './routes/students.js';
import { adminRoutes } from './routes/admin.js';
import { documentRoutes, openReader } from './routes/documents.js';
import { assistantRoutes } from './routes/assistant.js';
import { changes, reportRoutes } from './routes/reports.js';
import { createWatch } from './watch.js';

// The portal loads only its own files. Printing (printPages.js) needs the inline style, the arrows in lists are data: pictures.
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Without a `mailer`, accounts that need an emailed code cannot sign in. */
export function createApp({ db, config, files, backup, llm, index, mailer }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.set({ 'Content-Security-Policy': CSP, 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    if (config.cookieSecure) res.set('Strict-Transport-Security', 'max-age=31536000');      // cookieSecure: served over HTTPS
    next();
  });
  const api = express.Router();
  api.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.use(express.json({ limit: '200kb' }));
  api.use((req, res, next) => { req.body ??= {}; next(); });      // sent without one
  api.use(requireOwnRequest);
  api.use(loadUser(db));

  const reader = openReader(config);
  const changed = changes(db);
  const watch = createWatch({ db, files, backup, llm, reader, mailer, changed });
  app.watch = watch;                                   // server.js starts it
  // For a monitoring program, without signing in: only which part is in trouble, and 503 if any is.
  api.get('/health', async (req, res) => {
    const fails = (work) => Promise.resolve().then(work).then((good) => !good, () => true);
    const checks = {
      database: () => db.get('SELECT 1 AS x').x,
      disk: () => statfs(files.dir).then((s) => s.bavail * s.bsize > 1e9),
      reader: () => reader('/health'),
      backup: () => !backup.last() || backup.last().ok,
    };
    const failed = await Promise.all(Object.values(checks).map(fails));
    const problems = Object.keys(checks).filter((_, i) => failed[i]);
    res.status(problems.length ? 503 : 200).json({ ok: !problems.length, problems });
  });
  const deps = { db, config, mailer, files, backup, llm, index, reader, changed, watch };
  api.use(authRoutes(deps));
  api.use(mastersRoutes(deps));
  api.use(studentRoutes(deps));
  api.use(adminRoutes(deps));
  api.use(assistantRoutes(deps));                      // before documents: /documents/similar is not a document ID
  api.use(documentRoutes(deps));
  api.use(reportRoutes(deps));
  api.use((req, res) => res.status(404).json({ error: 'Not found' }));

  app.use('/api', api);
  // The built portal, if there is one: one address for both, which the sign-in cookie needs.
  if (config.portalDir) {
    app.use(express.static(config.portalDir));
    // The portal's addresses come after a #. One typed or pasted without it, such as /search?kw=asha, is sent there.
    app.get(/^\/[^.]+$/, (req, res) => res.redirect(`/#${req.originalUrl}`));
  }

  // Every error leaves as { "error": "..." }. Unexpected ones are logged and the caller is told nothing specific.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request body is not valid JSON'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; }
    if (err.code === 'ENOSPC' || err.errcode === 13) {       // 13: SQLITE_FULL
      console.error(`[server] ${req.method} ${req.originalUrl} failed:`, err);
      status = 507;
      message = 'The disk of the server is full, so nothing was saved. Tell the person who looks after the server.';
    }
    if (isDamaged(err)) {
      console.error(`[server] ${req.method} ${req.originalUrl}: THE DATABASE IS DAMAGED. Stop the server and bring back the newest backup:`, err);
      status = 503;
      message = 'The database of the server is damaged. Stop working and tell the person who looks after the server.';
    }
    if (status >= 500 && ![502, 503, 504, 507].includes(status)) {
      console.error(`[server] ${req.method} ${req.originalUrl} failed:`, err);
      message = 'Something went wrong on the server';
    }
    if (!res.headersSent) res.status(status).json({ error: message });
  });

  return app;
}
