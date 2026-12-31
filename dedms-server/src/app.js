/* Builds the web application. Kept apart from server.js so tests can run it on a throwaway database. */
import express from 'express';
import { loadUser, requireOwnRequest } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { mastersRoutes } from './routes/masters.js';
import { studentRoutes } from './routes/students.js';
import { adminRoutes } from './routes/admin.js';
import { documentRoutes } from './routes/documents.js';
import { assistantRoutes } from './routes/assistant.js';
import { changes, reportRoutes } from './routes/reports.js';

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
  api.use(requireOwnRequest);
  api.use(loadUser(db));

  api.get('/health', (req, res) => res.json({ ok: true }));
  const deps = { db, config, mailer, files, backup, llm, index, changed: changes(db) };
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
  if (config.portalDir) app.use(express.static(config.portalDir));

  // Every error leaves as { "error": "..." }. Unexpected ones are logged and the caller is told nothing specific.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request body is not valid JSON'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; }
    if (status >= 500 && ![502, 503, 504, 507].includes(status)) {
      console.error(`[server] ${req.method} ${req.originalUrl} failed:`, err);
      message = 'Something went wrong on the server';
    }
    if (!res.headersSent) res.status(status).json({ error: message });
  });

  return app;
}
