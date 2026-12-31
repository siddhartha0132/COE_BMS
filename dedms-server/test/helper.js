/* What the test files share. Each test starts the real application on a throwaway in-memory database
   and talks to it over HTTP, the way the portal does. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { openDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { createBackup } from '../src/backup.js';
import { openFiles } from '../src/files.js';
import { createIndex } from '../src/passages.js';

export const PASSWORD = 'Correct-Horse-9';
const hashed = await hashPassword(PASSWORD);          // hashed once; hashing is deliberately slow

/** A running server plus helpers. `mail` collects what would have been emailed. */
export async function start(t, configOver = {}, llm = undefined) {
  const db = openDatabase(':memory:');
  const mail = [];
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-'));
  const files = openFiles(path.join(dir, 'files'), path.join(dir, 'key'));
  const backup = createBackup({ db, files, dir: path.join(dir, 'backup') });
  const index = llm && createIndex({ db, llm });
  const app = createApp({ db, files, backup, llm, index, config: { cookieSecure: false, trustProxy: false, openSignIn: false, ...configOver }, mailer: { send: async (m) => { mail.push(m); } } });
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
      return { status: res.status, body: parsed, bytes, type: res.headers.get('content-type'), setCookie: set || '' };
    };
    return {
      get: (p) => call('GET', p), post: (p, b, o) => call('POST', p, b, o), patch: (p, b) => call('PATCH', p, b), put: (p, b) => call('PUT', p, b), del: (p, b) => call('DELETE', p, b),
      signIn: (email, password = PASSWORD) => call('POST', '/auth/login', { email, password }),
    };
  };
  t.after(() => new Promise((ok) => { server.closeAllConnections(); server.close(() => { db.close(); rmSync(dir, { recursive: true, force: true }); ok(); }); }));
  return { dir, files, backup, index, db, mail, base, addUser, browser };
}

/* ── Documents ── */
const sharp = createRequire(new URL('../../dedms-reader/package.json', import.meta.url))('sharp');
let shade = 0;
/** A small picture, different each time, in the format asked for. */
export const scan = (format = 'png') => { shade += 1; return sharp({ create: { width: 60 + shade, height: 80, channels: 3, background: { r: shade, g: 90, b: 90 } } }).toFormat(format).toBuffer(); };
export const GRADE_CARD = { type: 'GC', name: 'Asha Rao', usn: '1BM20CS001', dept: 'CS', prog: 'UG', batch: 2020, sem: 6, ay: '2022-23' };
export const form = async (meta, { accepted = true, conf = 95, text = '', file } = {}) => {
  const body = new FormData();
  body.append('file', new Blob([file || await scan()]), 'scan.png');
  body.append('meta', JSON.stringify({ meta, conf, accepted, text }));
  return body;
};
export async function withStaff(t, llm) {
  const s = await start(t, {}, llm);
  s.db.run("UPDATE settings SET value = json_set(value, '$.mfa', 'off') WHERE key = 'security'");
  s.db.run("INSERT INTO students VALUES ('1BM20CS001', 'Asha Rao', 'asha@college.example', 'CS', 'UG', 2020, '')");
  const as = async (email, role, dept = '') => {
    const id = s.addUser(email, role);
    s.db.run('UPDATE users SET dept = ? WHERE id = ?', dept, id);
    const b = s.browser(); await b.signIn(email); b.id = id; return b;
  };
  return { ...s, as, boss: await as('coe@college.example', 'super'), staff: await as('staff@college.example', 'admin'), viewer: await as('viewer@college.example', 'viewer') };
}
