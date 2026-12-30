/* Starts the DEDMS backend. Settings come from the environment; see .env.example. */
import path from 'node:path';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { readConfig } from './util.js';

const config = readConfig();
const db = openDatabase(path.join(config.dataDir, 'dedms.sqlite'));
const app = createApp({ db, config });

const server = app.listen(config.port, config.host, () => {
  console.log(`DEDMS backend on http://${config.host}:${config.port}  (data in ${path.resolve(config.dataDir)})`);
  if (!db.get("SELECT 1 AS x FROM users WHERE role = 'super' AND active = 1")) {
    console.log('No Super Administrator exists yet. Create one with:  npm run setup -- --email you@college --name "Your Name"');
  }
  if (config.openSignIn) console.warn('WARNING: OPEN_SIGNIN is on. Anyone who can reach this server can enter as Super Administrator. Never use this with real records.');
  if (!config.cookieSecure) console.log('Note: COOKIE_SECURE is off, which is right for http://localhost. Turn it on when the portal is served over HTTPS.');
});

// Finish what is in progress, then close the database cleanly.
['SIGINT', 'SIGTERM'].forEach((signal) => process.on(signal, () => server.close(() => { db.close(); process.exit(0); })));
