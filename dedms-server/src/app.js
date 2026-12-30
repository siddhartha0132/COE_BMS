/* Builds the web application. Kept apart from server.js so tests can run it on a throwaway database. */
import express from 'express';
import { loadUser, requireOwnRequest } from './auth.js';
import { logMailer } from './util.js';
import { authRoutes } from './routes/auth.js';
import { mastersRoutes } from './routes/masters.js';
import { studentRoutes } from './routes/students.js';
import { adminRoutes } from './routes/admin.js';

export function createApp({ db, config, mailer = logMailer }) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  const api = express.Router();
  api.use((req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  api.use(express.json({ limit: '200kb' }));
  api.use(requireOwnRequest);
  api.use(loadUser(db));

  api.get('/health', (req, res) => res.json({ ok: true, students: db.get('SELECT COUNT(*) AS n FROM students').n }));
  const deps = { db, config, mailer };
  api.use(authRoutes(deps));
  api.use(mastersRoutes(deps));
  api.use(studentRoutes(deps));
  api.use(adminRoutes(deps));
  api.use((req, res) => res.status(404).json({ error: 'Not found' }));

  app.use('/api', api);

  // Every error leaves as { "error": "..." }. Unexpected ones are logged and the caller is told nothing specific.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message;
    if (err.type === 'entity.parse.failed') { status = 400; message = 'The request body is not valid JSON'; }
    if (err.type === 'entity.too.large') { status = 413; message = 'The request is too large'; }
    if (status >= 500) {
      console.error(`[server] ${req.method} ${req.originalUrl} failed:`, err);
      message = 'Something went wrong on the server';
    }
    res.status(status).json({ error: message });
  });

  return app;
}
