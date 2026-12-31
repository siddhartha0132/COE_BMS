/* Starts the DEDMS backend. Settings come from the environment; see .env.example. */
import { readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { isLocal } from '../../dedms-reader/src/env.js';
import { openDatabase } from './db.js';
import { createBackup } from './backup.js';
import { openFiles } from './files.js';
import { openLlm } from './llm.js';
import { createIndex } from './passages.js';
import { logMailer, readConfig, smtpMailer } from './util.js';

// Loaded here and not above, so that a missing package gets this message and not a crash, now or when the first scan is opened.
try { await (await import('../../dedms-reader/src/images.js')).ready(); } catch (err) {
  console.error(`The packages of dedms-reader, which this server uses to open scans, are missing or do not work here. Run "npm install" in the folder dedms-reader, then start again.\n${err.message}`);
  process.exit(1);
}
const { createApp } = await import('./app.js');

const config = readConfig();
const db = openDatabase(path.join(config.dataDir, 'dedms.sqlite'));
if (config.openSignIn) {
  const why = !isLocal(config.host) ? `HOST is ${config.host}, which other machines can reach`
    : config.trustProxy ? 'TRUST_PROXY is on, so others reach this server through a proxy'
      : db.get("SELECT 1 AS x FROM documents WHERE xcheck <> 'Sample' LIMIT 1") ? `${path.resolve(config.dataDir)} holds real documents`      // tools/sample.js marks its own "Sample"
        : '';
  if (why) {
    console.error(`OPEN_SIGNIN lets anyone in as Super Administrator, and ${why}. Set OPEN_SIGNIN=false, or develop on this machine only, with another DATA_DIR.`);
    process.exit(1);
  }
}
const files = openFiles(path.join(config.dataDir, 'files'), config.keyFile);
const backup = createBackup({ db, files, dir: config.backupDir });
const llm = openLlm(config);
const index = createIndex({ db, llm });
const app = createApp({ db, config, files, backup, llm, index, mailer: config.smtpUrl ? smtpMailer(config) : config.allowLogMfa ? logMailer : undefined });
backup.schedule();
index.schedule();

const web = config.tlsCert ? https.createServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, app) : app;
const server = web.listen(config.port, config.host, () => {
  console.log(`DEDMS backend on ${config.tlsCert ? 'https' : 'http'}://${config.host}:${server.address().port}  (data in ${path.resolve(config.dataDir)})`);
  if (!db.get("SELECT 1 AS x FROM users WHERE role = 'super' AND active = 1")) {
    console.log('No Super Administrator exists yet. Create one with:  npm run setup -- --email you@college --name "Your Name"');
  }
  if (config.openSignIn) console.warn('WARNING: OPEN_SIGNIN is on. Anyone who can reach this server can enter as Super Administrator. Never use this with real records.');
  if (!config.smtpUrl) {
    console.warn(config.allowLogMfa ? 'WARNING: ALLOW_LOG_MFA is on. Sign-in codes are written to this log. Never use this with real records.'
      : 'WARNING: no mail server is set up (SMTP_URL). Accounts that need an emailed code, at first every Super Administrator, cannot sign in.');
  }
  if (!config.cookieSecure) console.log('Note: COOKIE_SECURE is off, which is right for http://localhost. Turn it on when the portal is served over HTTPS.');
});

// Finish what is in progress, then close the database cleanly.
['SIGINT', 'SIGTERM'].forEach((signal) => process.on(signal, () => server.close(() => { db.close(); process.exit(0); })));
