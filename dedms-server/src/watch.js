/* Watches the system and tells the person named in Settings when something is wrong. Every signal is a sentence, empty while all is well.
   It cannot tell that this server itself is down: a monitoring program elsewhere asks GET /api/health for that. */
import { statfs } from 'node:fs/promises';
import { audit } from './util.js';

const HOUR = 3600000;
const TOO_LONG = { reading: 3, asking: 2 };            // minutes. A reading is given up after 5, a question after 3
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function createWatch({ db, files, backup, llm, reader, mailer, changed }) {
  const since = { reading: new Map(), asking: new Map() };
  const count = (action, from) => db.get('SELECT COUNT(*) AS n FROM audit WHERE action = ? AND at > ?', action, from.toISOString()).n;
  const slow = (kind, what, at) => {
    const started = [...since[kind].values()];
    const minutes = Math.floor((at - Math.min(...started)) / 60000);
    return started.length && minutes >= TOO_LONG[kind] ? `${many(started.length, what)} in progress, the longest for ${minutes} minutes.` : '';
  };
  /* Each: a name, who is told on the Dashboard and where it is looked after, and the sentence. */
  const SIGNALS = {
    backup: ['Backup', ['storage'], '/settings', (at) => {
      const last = backup.last();
      if (last && !last.ok) return `The last backup failed: ${last.detail}`;
      const from = db.get("SELECT COALESCE((SELECT MAX(at) FROM audit WHERE action = 'Backup'), (SELECT MIN(at) FROM audit)) AS at").at;      // before the first one: since the installation
      return at - Date.parse(from) > 26 * HOUR ? `No backup since ${from.slice(0, 10)}. One is due every day.` : '';
    }],
    disk: ['Disk space', ['storage'], '/settings', async () => {
      const s = await statfs(files.dir);
      const free = Math.floor((s.bavail * s.bsize) / 1e9);
      return free < db.setting('alerts').diskGB ? `Only ${free} GB free on the disk with the scans.` : '';
    }],
    storage: ['Storage set aside', ['storage', 'upload'], '/settings', () => {
      const full = Math.floor((changed.usedKB() / (db.setting('storage').capacityGB * 1048576)) * 100);
      return full >= 90 ? `The storage set aside for documents is ${full}% full. Once it is full, nothing can be uploaded.` : '';
    }],
    reader: ['Reading service', [], '', () => reader('/health').then(() => '', (err) => `${err.message}. No scan can be uploaded until the reading service works.`)],
    reading: ['Scans being read', ['storage'], '', (at) => slow('reading', 'scan', at)],
    logins: ['Sign-ins', ['audit'], '/audit', (at) => {
      const locked = db.get("SELECT COUNT(DISTINCT target) AS n FROM audit WHERE action = 'Account locked' AND at > ?", new Date(at - 24 * HOUR).toISOString()).n;
      const wrong = count('Sign-in failed', new Date(at - HOUR));
      if (locked) return `${locked} ${locked === 1 ? 'account was' : 'accounts were'} locked in the last 24 hours after too many wrong passwords or codes.`;
      return wrong >= 20 ? `${wrong} sign-ins failed in the last hour.` : '';
    }],
    emergency: ['Emergency account', ['users'], '/audit', (at) => db.all("SELECT a.detail FROM audit a JOIN users u ON a.target = 'user:' || u.id WHERE a.action = 'Emergency access' AND u.active = 1 AND u.until > ?", at.toISOString()).map((a) => `An emergency account is open: ${a.detail}.`).join(' ')],
    // Optional: nobody is told that it is off where nobody has used it for a month.
    assistant: ['Assistant', ['storage'], '/assistant', async (at) => (llm && count('Ask', new Date(at - 720 * HOUR)) ? llm.problem() : '')],
    asking: ['Questions being answered', ['storage'], '', (at) => slow('asking', 'question', at)],
  };
  const IDS = Object.keys(SIGNALS);
  const QUICK = ['backup', 'storage', 'logins', 'emergency'];       // from the database, so never out of date on the Dashboard
  let latest = [];
  let before = new Set();                              // what was wrong a minute ago
  const open = new Map();                              // id -> { text, mailed: when }
  let running = null;

  const mail = async (subject, lines) => {
    const to = db.setting('alerts').email;
    if (!to || !mailer) return to ? 'nobody was emailed: no mail server is set up (SMTP_URL)' : 'nobody was emailed: no address in Settings';
    await mailer.send({ to, subject: `DEDMS: ${subject}`, text: `${lines}\n\nDetails: Settings > System status in the portal.` });
    return `emailed to ${to}`;
  };

  const watch = {
    /** Runs `work` and knows from when to when. */
    async during(kind, work) {
      const key = Symbol(kind);
      since[kind].set(key, Date.now());
      try { return await work(); } finally { since[kind].delete(key); }
    },
    signals: (at = new Date()) => Promise.all(IDS.map(async (id) => ({ id, name: SIGNALS[id][0], text: await Promise.resolve().then(() => SIGNALS[id][3](at)).catch((err) => `Cannot be checked: ${err.message}`) }))),
    /** For the Dashboard: what this person can act on. The reading service it asks by itself. */
    forUser: (perms) => IDS.filter((id) => SIGNALS[id][1].some((p) => perms[p])).map((id) => {
      const text = QUICK.includes(id) ? SIGNALS[id][3](new Date()) : (latest.find((s) => s.id === id) || {}).text;
      return { text, to: SIGNALS[id][2] === '/settings' && !perms.storage ? '' : SIGNALS[id][2] };
    }).filter((a) => a.text),
    /** Once a minute. Trouble that is still there a minute later is told; what could not be mailed is tried again. */
    async look(at = new Date()) {
      latest = await watch.signals(at);
      const bad = latest.filter((s) => s.text);
      for (const { id, name, text } of bad) {
        const known = open.get(id);
        if (!known && !before.has(id) && !TOO_LONG[id]) continue;      // those have lasted for minutes already
        if (known && known.mailed && at - known.mailed < 24 * HOUR) continue;
        const how = await mail(name, text).catch((err) => err);
        const mailed = typeof how === 'string' && how.startsWith('emailed') ? at : null;
        if (!known || mailed) audit(db, null, 'Alert', { detail: `${text} (${mailed || typeof how === 'string' ? how : 'the email failed, it is tried again'})` });
        open.set(id, { text, mailed });
      }
      for (const [id, { mailed }] of open) {
        if (bad.some((s) => s.id === id)) continue;
        open.delete(id);
        audit(db, null, 'Alert over', { detail: SIGNALS[id][0] });
        if (mailed) await mail(`${SIGNALS[id][0]}: over`, 'This works again.').catch(() => {});
      }
      before = new Set(bad.map((s) => s.id));
    },
    /** One look at a time: a mail server that hangs can hold it up for longer than a minute. */
    check: (at) => { running ||= watch.look(at).finally(() => { running = null; }); return running; },
    schedule: () => setInterval(() => { watch.check().catch((err) => console.error('[watch] failed:', err)); }, 60000).unref(),
    recent: () => db.all("SELECT at, action, detail FROM audit WHERE action IN ('Alert', 'Alert over') ORDER BY id DESC LIMIT 10"),
  };
  return watch;
}
