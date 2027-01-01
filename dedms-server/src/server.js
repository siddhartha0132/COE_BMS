/* Starts the DEDMS backend. Settings come from the environment; see .env.example. */
import { mkdirSync, readFileSync } from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { isLocal } from '../../dedms-reader/src/env.js';
import { isDamaged, openDatabase } from './db.js';
import { createBackup } from './backup.js';
import { keepPrivate, openFiles } from './files.js';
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
process.umask(0o077);                                  // what the server writes is for its own account only
const inBackup = [config.keyFile, config.backupKeyFile].find((file) => !path.relative(path.resolve(config.backupDir), path.resolve(file)).match(/^\.\.|^[a-z]:/i));
if (inBackup) {
  console.error(`The key ${path.resolve(inBackup)} is in the backup folder, so whoever gets the backup can open it. Keep KEY_FILE and BACKUP_KEY_FILE outside BACKUP_DIR.`);
  process.exit(1);
}
let db;
try { db = openDatabase(path.join(config.dataDir, 'dedms.sqlite')); } catch (err) {
  if (err.newer) { console.error(err.message); process.exit(1); }
  if (!isDamaged(err)) throw err;
  console.error(`The database ${path.resolve(config.dataDir, 'dedms.sqlite')} is damaged (${err.message}). Move the folder ${path.resolve(config.dataDir)} away, do not delete it, and bring back the newest backup:\n  npm run restore -- <backup folder>/dedms-<date>.sqlite.enc\nWhat was done since that backup has to be entered again.`);
  process.exit(1);
}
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
if ((!isLocal(config.host) || config.trustProxy) && !config.tlsCert && !(config.trustProxy && config.cookieSecure)) {
  console.error('Others can reach this server (HOST or TRUST_PROXY), and it is not set up for HTTPS: passwords and documents would cross the network readable. Set TLS_CERT and TLS_KEY, or, if a proxy handles HTTPS, TRUST_PROXY=true and COOKIE_SECURE=true.');
  process.exit(1);
}
const files = openFiles(path.join(config.dataDir, 'files'), config.keyFile);
try { mkdirSync(config.backupDir, { recursive: true }); } catch (err) {
  // People can work without it; every backup until then fails, which the Dashboard and the alerts say.
  console.warn(`WARNING: the backup folder ${path.resolve(config.backupDir)} cannot be reached, so no backup is made (${err.message}). Connect the drive, or set BACKUP_DIR, then start again.`);
}
const backup = createBackup({ db, files, dir: config.backupDir, keyFile: config.backupKeyFile });
[config.dataDir, config.backupDir, config.keyFile, config.backupKeyFile].forEach(keepPrivate);
const llm = openLlm(config);
const index = createIndex({ db, llm });
const app = createApp({ db, config, files, backup, llm, index, mailer: config.smtpUrl ? smtpMailer(config) : config.allowLogMfa ? logMailer : undefined });
backup.schedule();
index.schedule();
app.watch.schedule();

const web = config.tlsCert ? https.createServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, app) : app;
const server = web.listen(config.port, config.host, () => {
  console.log(`DEDMS backend on ${config.tlsCert ? 'https' : 'http'}://${config.host}:${server.address().port}  (data in ${path.resolve(config.dataDir)})`);
  if (!db.get("SELECT 1 AS x FROM users WHERE role = 'super' AND active = 1 AND until IS NULL")) {
    console.log('No Super Administrator exists yet. Create one with:  npm run setup -- --email you@college --name "Your Name"');
  }
  if (config.openSignIn) console.warn('WARNING: OPEN_SIGNIN is on. Anyone who can reach this server can enter as Super Administrator. Never use this with real records.');
  if (!config.readerSecret) console.warn('WARNING: READER_SECRET is not set, so the reading service refuses this server and nothing can be uploaded. Set the same value here and in dedms-reader/.env.');
  if (!config.smtpUrl) {
    console.warn(config.allowLogMfa ? 'WARNING: ALLOW_LOG_MFA is on. Sign-in codes are written to this log. Never use this with real records.'
      : 'WARNING: no mail server is set up (SMTP_URL). Accounts that need an emailed code, at first every Super Administrator, cannot sign in.');
  }
  if (!config.cookieSecure) console.log('Note: COOKIE_SECURE is off, which is right only for http://localhost.');
});

// Finish what is in progress, then close the database cleanly.
['SIGINT', 'SIGTERM'].forEach((signal) => process.on(signal, () => server.close(() => { db.close(); process.exit(0); })));
