/* Starting the real server as its own process: open sign-in must not be possible where others, or real records, are,
   and sign-in codes must not end up in the log by default. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';
import { PASSWORD } from './helper.js';

const hashed = await hashPassword(PASSWORD);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Starts the server on a database holding one document for each cross-check mark given. Resolves once it listens or has stopped. */
async function run(t, env, marks = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-start-'));
  const file = path.join(dir, 'data', 'dedms.sqlite');
  const db = openDatabase(file);
  const { lastInsertRowid: id } = db.run("INSERT INTO users (name, email, role, password_hash, must_change_password) VALUES ('Coe', 'coe@college.example', 'super', ?, 0)", hashed);
  marks.forEach((xcheck) => db.run(`INSERT INTO documents (type, pages, fmt, size_kb, xcheck, status, uploaded_at, uploaded_by, file, sha256)
                                    VALUES ('GC', 1, 'PNG', 1, ?, 'Pending', '2026-01-01', ?, 'none', 'none')`, xcheck, id));
  db.close();
  const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: '0', PORTAL_DIR: path.join(dir, 'none'),
    DATA_DIR: path.join(dir, 'data'), KEY_FILE: path.join(dir, 'key'), BACKUP_DIR: path.join(dir, 'backups'), ...env } });
  const s = { out: '', file };
  [child.stdout, child.stderr].forEach((x) => x.on('data', (d) => { s.out += d; }));
  const closed = once(child, 'close').then(([code]) => { s.code = code; });
  /** Waits for a line in its output, which can arrive a little after the thing it is about. */
  s.says = async (line) => { while (!line.test(s.out) && s.code === undefined) await new Promise((ok) => { setTimeout(ok, 20); }); assert.match(s.out, line); };
  s.stop = () => { child.kill(); return closed; };
  t.after(async () => { await s.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  while (s.code === undefined && !/backend on /.test(s.out)) await new Promise((ok) => { setTimeout(ok, 20); });
  s.url = `http://127.0.0.1:${(s.out.match(/backend on \S+:(\d+)/) || [])[1]}/api`;
  return s;
}
const OPEN = { OPEN_SIGNIN: 'true' };

test('open sign-in stops the server where others can reach it, or with real documents', { timeout: 20000 }, async (t) => {
  const cases = [[{ HOST: '0.0.0.0' }, [], /HOST/], [{ TRUST_PROXY: 'true' }, [], /TRUST_PROXY/], [{}, ['Sample', 'Verified'], /documents/]];
  await Promise.all(cases.map(async ([env, marks, why]) => {
    const s = await run(t, { ...OPEN, ...env }, marks);
    assert.equal(s.code, 1, `${why}: ${s.out}`);
    assert.match(s.out, /OPEN_SIGNIN/);
    assert.match(s.out, why);
    assert.doesNotMatch(s.out, /\n\s+at |backend on/);
  }));
});

test('open sign-in works on this machine without real documents, with a warning each time', { timeout: 20000 }, async (t) => {
  await Promise.all([[], ['Sample']].map(async (marks) => {
    const s = await run(t, OPEN, marks);
    assert.equal(s.code, undefined, s.out);
    await s.says(/WARNING: OPEN_SIGNIN is on/);
    const res = await fetch(`${s.url}/auth/open`, { method: 'POST', headers: { 'x-requested-with': 'dedms' } });
    assert.equal(res.status, 200);
    await s.says(/WARNING: open sign-in.*coe@college\.example.*127\.0\.0\.1/);
    await s.stop();
    const db = openDatabase(s.file);
    assert.equal(db.get("SELECT detail FROM audit WHERE action = 'Sign in'").detail, 'Open sign-in (development setting)');
    db.close();
  }));
});

test('without open sign-in none of this stops the server', { timeout: 20000 }, async (t) => {
  const s = await run(t, { HOST: '0.0.0.0', TRUST_PROXY: 'true' }, ['Verified']);
  assert.equal(s.code, undefined, s.out);
  assert.equal((await fetch(`${s.url}/health`)).status, 200);
});

test('a sign-in code reaches the log only with ALLOW_LOG_MFA, never because there is no mail server', { timeout: 20000 }, async (t) => {
  const cases = [[{}, 503, /SMTP_URL/], [{ ALLOW_LOG_MFA: 'true' }, 200, /"step":"code"/], [{ ALLOW_LOG_MFA: 'true', SMTP_URL: 'smtp://127.0.0.1:9' }, 503, /could not be emailed/]];
  await Promise.all(cases.map(async ([env, status, says]) => {
    const s = await run(t, env);
    const res = await fetch(`${s.url}/auth/login`, { method: 'POST', headers: { 'x-requested-with': 'dedms', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'coe@college.example', password: PASSWORD }) });
    assert.equal(res.status, status);
    assert.match(await res.text(), says);
    if (!env.SMTP_URL) await s.says(/WARNING: (no mail server|ALLOW_LOG_MFA)/);
    if (status === 200) await s.says(/sign-in code is \d{6}/);
    await s.stop();
    assert.equal(/sign-in code is \d{6}/.test(s.out), status === 200, JSON.stringify(env));
  }));
});

test('missing packages of the reader stop the server with what to do', { timeout: 20000 }, async (t) => {
  const url = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
  await Promise.all(['sharp', 'pdfjs-dist', '@napi-rs/canvas'].map(async (name) => {
    const hook = `export const resolve = (s, c, next) => { if (s === '${name}' || s.startsWith('${name}/')) throw new Error('No package ' + s); return next(s, c); };`;
    const s = await run(t, { NODE_OPTIONS: `--import=${url(`import { register } from 'node:module'; register(${JSON.stringify(url(hook))});`)}` });
    assert.equal(s.code, 1, `${name}: ${s.out}`);
    assert.match(s.out, /npm install.*dedms-reader/);
    assert.ok(s.out.includes(`No package ${name}`), s.out);
    assert.doesNotMatch(s.out, /\n\s+at |backend on/);
  }));
});
