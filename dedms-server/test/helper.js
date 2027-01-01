/* What the test files share. Each test starts the real application on a throwaway in-memory database
   and talks to it over HTTP, the way the portal does. */
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createBackup } from '../src/backup.js';
import { openFiles } from '../src/files.js';
import { createIndex } from '../src/passages.js';

export const PASSWORD = 'Correct-Horse-9';
const hashed = await hashPassword(PASSWORD);          // hashed once; hashing is deliberately slow

/** Stands in for dedms-reader. `form` below says what is on each scan; `seen` collects what the reader was sent. */
const onScan = new Map();                              // the file's bytes -> { text, confidence }
const key = (bytes) => Buffer.from(bytes).toString('base64');
async function startReader(secret) {
  const seen = [];
  const state = { ok: false, busy: 0 };
  const reader = http.createServer(async (req, res) => {
    const answer = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (secret && req.headers['x-reader-secret'] !== secret) { req.resume(); return answer(401, { error: 'Wrong secret' }); }
    if (req.url === '/health') return state.ok ? answer(200, { ok: true, model: 'built-in OCR' }) : answer(503, { ok: false, message: 'The model is not installed' });
    if (state.busy > 0) { state.busy -= 1; req.resume(); return answer(429, { error: 'The reading service is busy. Try again in a moment.' }); }
    const sent = await new Request('http://reader.local/', { method: 'POST', headers: req.headers, body: Readable.toWeb(req), duplex: 'half' }).formData();
    seen.push(JSON.parse(sent.get('context')));
    const reading = onScan.get(key(await sent.get('file').arrayBuffer()));
    return reading ? answer(200, { fields: {}, sources: {}, ...reading }) : answer(422, { error: 'Nothing could be read' });
  });
  await new Promise((ok) => { reader.listen(0, '127.0.0.1', ok); });
  return { seen, state, url: `http://127.0.0.1:${reader.address().port}`, stop: () => { reader.close(); reader.closeAllConnections(); } };
}

/** A running server plus helpers. `mail` collects what would have been emailed. */
export async function start(t, configOver = {}, llm = undefined) {
  const db = openDatabase(':memory:');
  const mail = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-'));
  const files = openFiles(path.join(dir, 'files'), path.join(dir, 'key'));
  const backup = createBackup({ db, files, dir: path.join(dir, 'backup'), keyFile: path.join(dir, 'backup-key') });
  const index = llm && createIndex({ db, llm });
  const reader = await startReader(configOver.wantsSecret);
  const app = createApp({ db, files, backup, llm, index, config: { cookieSecure: false, trustProxy: false, openSignIn: false, readerUrl: reader.url, ...configOver }, mailer: 'mailer' in configOver ? configOver.mailer : { send: async (m) => { if (mail.broken) throw new Error('no connection'); await mail.wait; mail.push(m); } } });
  const server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const addUser = (email, role, over = {}) => db.run(
    'INSERT INTO users (name, email, role, dept, mfa, active, password_hash, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    over.name || email.split('@')[0], email, role, '', over.mfa || 0, over.active ?? 1, hashed, over.mustChange || 0).lastInsertRowid;

  /** A browser: remembers its cookie, sends the header the portal sends. */
  const browser = () => {
    let cookie = '';
    const call = async (method, path, body, { own = true, type = 'application/json' } = {}) => {
      const res = await fetch(base + path, {
        method,
        headers: { ...(cookie && { cookie }), ...(own && { 'x-requested-with': 'dedms' }), ...(body !== undefined && !(body instanceof FormData) && { 'content-type': type }) },
        body: body === undefined || body instanceof FormData ? body : type === 'application/json' ? JSON.stringify(body) : body,
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const bytes = Buffer.from(await res.arrayBuffer());
      let parsed = null;
      try { parsed = JSON.parse(bytes); } catch { /* not JSON: a page or a file */ }
      return { status: res.status, body: parsed, bytes, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), setCookie: set || '' };
    };
    /** An edit carries the version it was read with, as in the portal. Give `version` to send another one, or undefined for none. */
    const patch = async (p, b) => call('PATCH', p, p.startsWith('/documents/') && !('version' in b) ? { ...b, version: ((await call('GET', p)).body || {}).version } : b);
    return {
      get: (p) => call('GET', p), post: (p, b, o) => call('POST', p, b, o), patch, put: (p, b) => call('PUT', p, b), del: (p, b) => call('DELETE', p, b),
      signIn: (email, password = PASSWORD) => call('POST', '/auth/login', { email, password }),
    };
  };
  t.after(() => new Promise((ok) => { reader.stop(); server.closeAllConnections(); server.close(() => { db.close(); rmSync(dir, { recursive: true, force: true }); ok(); }); }));
  return { dir, files, backup, index, watch: app.watch, reader, db, mail, base, addUser, browser };
}

/* ── Documents ── */
const sharp = createRequire(new URL('../../dedms-reader/package.json', import.meta.url))('sharp');
let shade = 0;
/** A small picture, different each time, in the format asked for. */
export const scan = (format = 'png') => { shade += 1; return sharp({ create: { width: 60 + shade, height: 80, channels: 3, background: { r: shade, g: 90, b: 90 } } }).toFormat(format).toBuffer(); };
export const GRADE_CARD = { type: 'GC', name: 'Asha Rao', usn: '1BM20CS001', dept: 'CS', prog: 'UG', batch: 2020, sem: 6, ay: '2022-23' };
/** An upload. `text`, `conf` and `fields` are what the reader finds on the scan; `claim` is anything else the browser says. */
export const form = async (meta, { accepted = true, conf = 95, text = '', file, fields = meta, claim = {} } = {}) => {
  const body = new FormData();
  const bytes = file || await scan();
  onScan.set(key(bytes), { text, confidence: conf, fields });
  body.append('file', new Blob([bytes]), 'scan.png');
  body.append('meta', JSON.stringify({ meta, conf, override: accepted ? 'Compared with the scan' : '', ...claim }));
  return body;
};
export async function withStaff(t, llm, config = {}) {
  const s = await start(t, config, llm);
  s.db.run("UPDATE settings SET value = json_set(value, '$.mfa', 'off') WHERE key = 'security'");
  s.db.run("UPDATE role_permissions SET allowed = 1 WHERE role = 'admin' AND perm IN ('override', 'wide')");       // off by default; most tests file things that are not in the register
  s.db.run("INSERT INTO students VALUES ('1BM20CS001', 'Asha Rao', 'asha@college.example', 'CS', 'UG', 2020, '')");
  const as = async (email, role, dept = '') => {
    const id = s.addUser(email, role);
    s.db.run('UPDATE users SET dept = ? WHERE id = ?', dept, id);
    const b = s.browser(); await b.signIn(email); b.id = id; return b;
  };
  return { ...s, as, boss: await as('coe@college.example', 'super'), staff: await as('staff@college.example', 'admin'), viewer: await as('viewer@college.example', 'viewer') };
}
