/* Starts the DEDMS backend. Settings come from the environment; see .env.example. */
import { readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { openDatabase } from './db.js';
import { createApp } from './app.js';
import { createBackup } from './backup.js';
import { openFiles } from './files.js';
import { openLlm } from './llm.js';
import { createIndex } from './passages.js';
import { logMailer, readConfig, smtpMailer } from './util.js';

const config = readConfig();
const db = openDatabase(path.join(config.dataDir, 'dedms.sqlite'));
const files = openFiles(path.join(config.dataDir, 'files'), config.keyFile);
const backup = createBackup({ db, files, dir: config.backupDir });
const llm = openLlm(config);
const index = createIndex({ db, llm });
const app = createApp({ db, config, files, backup, llm, index, mailer: config.smtpUrl ? smtpMailer(config) : logMailer });
backup.schedule();
index.schedule();

const web = config.tlsCert ? https.createServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, app) : app;
const server = web.listen(config.port, config.host, () => {
  console.log(`DEDMS backend on ${config.tlsCert ? 'https' : 'http'}://${config.host}:${config.port}  (data in ${path.resolve(config.dataDir)})`);
  if (!db.get("SELECT 1 AS x FROM users WHERE role = 'super' AND active = 1")) {
    console.log('No Super Administrator exists yet. Create one with:  npm run setup -- --email you@college --name "Your Name"');
  }
  if (config.openSignIn) console.warn('WARNING: OPEN_SIGNIN is on. Anyone who can reach this server can enter as Super Administrator. Never use this with real records.');
  if (!config.cookieSecure) console.log('Note: COOKIE_SECURE is off, which is right for http://localhost. Turn it on when the portal is served over HTTPS.');
});

// Finish what is in progress, then close the database cleanly.
['SIGINT', 'SIGTERM'].forEach((signal) => process.on(signal, () => server.close(() => { db.close(); process.exit(0); })));
