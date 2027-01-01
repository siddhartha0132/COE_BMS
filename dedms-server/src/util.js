/* Small shared pieces: settings from the environment, input checks, the audit writer, mail, CSV. */
import nodemailer from 'nodemailer';
import { now } from './db.js';

/* ── Settings from the environment (see .env.example) ── */
export function readConfig(env = process.env) {
  return {
    port: Number(env.PORT || 8080),
    host: env.HOST || '127.0.0.1',
    dataDir: env.DATA_DIR || './data',
    cookieSecure: env.COOKIE_SECURE === 'true' || Boolean(env.TLS_CERT),      // set to true once the portal is served over HTTPS
    trustProxy: env.TRUST_PROXY === 'true',           // set to true behind nginx or another reverse proxy
    openSignIn: env.OPEN_SIGNIN === 'true',           // development only: sign in without a password
    keyFile: env.KEY_FILE || './dedms.key',           // encrypts the scans; keep it out of DATA_DIR and BACKUP_DIR
    backupDir: env.BACKUP_DIR || './backups',
    backupKeyFile: env.BACKUP_KEY_FILE || './dedms-backup.key',      // encrypts the copies of the database in the backup
    readerUrl: (env.READER_URL || 'http://127.0.0.1:8787').replace(/\/$/, ''),
    readerSecret: env.READER_SECRET || '',            // the same value as in dedms-reader
    chatModel: env.CHAT_MODEL || 'qwen3.5:2b',        // both run in Ollama on this machine (OLLAMA_URL)
    embedModel: env.EMBED_MODEL || 'qwen3-embedding:0.6b',
    trainingFile: './training.md',                    // what the assistant is taught
    portalDir: env.PORTAL_DIR || '../dedms-react/dist',
    tlsCert: env.TLS_CERT || '', tlsKey: env.TLS_KEY || '',
    allowLogMfa: env.ALLOW_LOG_MFA === 'true',        // development only: write sign-in codes to the server log
    smtpUrl: env.SMTP_URL || '', mailFrom: env.MAIL_FROM || '',
  };
}

/* ── Input checks. Each returns the cleaned value or throws a 400 with a message fit to show. ── */
export class Invalid extends Error {
  constructor(message) { super(message); this.status = 400; }
}
export function text(value, label, { min = 1, max = 200 } = {}) {
  const s = typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
  if (s.length < min) throw new Invalid(`${label} is required`);
  if (s.length > max) throw new Invalid(`${label} is too long (at most ${max} characters)`);
  return s;
}
export const optionalText = (value, label, max = 200) => text(value ?? '', label, { min: 0, max });
export function email(value) {
  const s = text(value, 'Email address', { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new Invalid('Enter a valid email address');
  return s;
}
export function choice(value, label, options) {
  if (!options.includes(value)) throw new Invalid(`${label} must be one of: ${options.join(', ')}`);
  return value;
}
export function code(value, label, max = 12) {
  const s = text(value, label, { max }).toUpperCase();
  if (!/^[A-Z0-9]+$/.test(s)) throw new Invalid(`${label} may contain only letters and digits`);
  return s;
}
export function whole(value, label, { min = 0, max = 1e9 } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Invalid(`${label} must be a whole number from ${min} to ${max}`);
  return n;
}
export const flag = (value) => (value === true || value === 1 || value === 'true' || value === '1' ? 1 : 0);

/** Page number and size from the query string, kept within sensible bounds. */
export function paging(query, defaultSize = 25) {
  const size = Math.min(200, Math.max(1, Number.parseInt(query.size, 10) || defaultSize));
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  return { size, page, offset: (page - 1) * size };
}

/* ── Audit log ── */
/** Adds one line to the audit log. `user` defaults to the signed-in user; pass null for the system. */
export function audit(db, req, action, { target = '', detail = '', user = req && req.user } = {}) {
  db.run('INSERT INTO audit (at, user_id, actor, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
    now(), user ? user.id : null, user ? user.email : 'system', action, String(target), String(detail).slice(0, 2000), (req && req.ip) || '');
}

/* ── Mail ── */
/* Development only (ALLOW_LOG_MFA=true): messages are written to the server log, where whoever reads it can sign in with them. */
export const logMailer = {
  async send({ to, subject, text: body }) {
    console.log(`[mail not sent: no mail server configured]\n  To: ${to}\n  Subject: ${subject}\n  ${body}`);
  },
};

export function smtpMailer({ smtpUrl, mailFrom }) {
  const transport = nodemailer.createTransport({ url: smtpUrl, connectionTimeout: 30000, socketTimeout: 30000 });      // by itself it waits up to 10 minutes, and so does whoever signs in
  return {
    async send(message) {
      try { await transport.sendMail({ from: mailFrom, ...message }); } catch (err) {
        console.error('[mail] failed:', err.message);
        throw Object.assign(new Error('The code could not be emailed. Try again, or tell an administrator.'), { status: 503 });
      }
    },
  };
}

/* ── CSV ── */
/** Parses CSV text into objects keyed by the lower-cased header row. Handles quotes and commas inside quotes. */
export function parseCsv(input) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const source = String(input).replace(/^\ufeff/, '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"' && source[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const filled = rows.map((cells, i) => ({ line: i + 1, cells })).filter((r) => r.cells.some((c) => c.trim() !== ''));
  if (!filled.length) return { head: [], records: [] };
  const head = filled[0].cells.map((h) => h.trim().toLowerCase());
  const records = filled.slice(1).map(({ line, cells }) => ({ line, ...Object.fromEntries(head.map((h, j) => [h, (cells[j] ?? '').trim()])) }));
  return { head, records };
}
