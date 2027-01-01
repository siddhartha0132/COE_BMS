/* Starting the real server as its own process: open sign-in must not be possible where others, or real records, are,
   and sign-in codes must not end up in the log by default. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';
import { PASSWORD } from './helper.js';

const hashed = await hashPassword(PASSWORD);
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Starts the server on a database holding one document for each cross-check mark given. Resolves once it listens or has stopped. */
async function run(t, env, marks = [], more = () => ({})) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-start-'));
  const file = path.join(dir, 'data', 'dedms.sqlite');
  const db = openDatabase(file);
  const { lastInsertRowid: id } = db.run("INSERT INTO users (name, email, role, password_hash, must_change_password) VALUES ('Coe', 'coe@college.example', 'super', ?, 0)", hashed);
  marks.forEach((xcheck) => db.run(`INSERT INTO documents (type, pages, fmt, size_kb, xcheck, status, uploaded_at, uploaded_by, file, sha256)
                                    VALUES ('GC', 1, 'PNG', 1, ?, 'Pending', '2026-01-01', ?, 'none', 'none')`, xcheck, id));
  db.close();
  const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: '0', PORTAL_DIR: path.join(dir, 'none'),
    DATA_DIR: path.join(dir, 'data'), KEY_FILE: path.join(dir, 'key'), BACKUP_KEY_FILE: path.join(dir, 'backup-key'), BACKUP_DIR: path.join(dir, 'backups'), ...env, ...more(dir) } });
  const s = { out: '', file, dir };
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
  const s = await run(t, { HOST: '0.0.0.0', TRUST_PROXY: 'true', COOKIE_SECURE: 'true' }, ['Verified']);
  assert.equal(s.code, undefined, s.out);
  assert.deepEqual((await (await fetch(`${s.url}/health`)).json()).problems, ['reader']);      // up, without a reading service here
});

test('the server does not start where others reach it without HTTPS', { timeout: 20000 }, async (t) => {
  // COOKIE_SECURE alone is only a promise: nothing would encrypt the password on its way.
  const cases = [{ HOST: '0.0.0.0' }, { HOST: '0.0.0.0', COOKIE_SECURE: 'true' }, { TRUST_PROXY: 'true' }, { HOST: '192.0.2.1', TRUST_PROXY: 'true' }];
  await Promise.all(cases.map(async (env) => {
    const s = await run(t, env);
    assert.equal(s.code, 1, `${JSON.stringify(env)}: ${s.out}`);
    assert.match(s.out, /HTTPS.*TLS_CERT.*COOKIE_SECURE/);
    assert.doesNotMatch(s.out, /\n\s+at |backend on/);
  }));
});

test('only the account that runs the server can open its folders and keys', { timeout: 20000 }, async (t) => {
  const s = await run(t, {});
  for (const name of ['data', 'backups', 'key', 'backup-key']) {
    const at = path.join(s.dir, name);
    if (process.platform !== 'win32') { assert.equal(statSync(at).mode & 0o077, 0, name); continue; }
    const acl = execFileSync('icacls', [at], { encoding: 'utf8' });
    assert.doesNotMatch(acl, /S-1-1-0|Everyone|BUILTIN\\Users|Authenticated Users|\(I\)/, acl);        // (I): inherited from the folder above
    assert.ok(acl.includes(userInfo().username), acl);
  }
  assert.deepEqual((await (await fetch(`${s.url}/health`)).json()).problems, ['reader']);
});

test('a key kept in the backup folder stops the server', { timeout: 20000 }, async (t) => {
  const s = await run(t, {}, [], (dir) => ({ BACKUP_DIR: dir }));
  assert.equal(s.code, 1);
  assert.match(s.out, /key .* in the backup folder/i);
});

test('without READER_SECRET the server says that nothing can be read', { timeout: 20000 }, async (t) => {
  await (await run(t, {})).says(/WARNING: READER_SECRET is not set/);
  const s = await run(t, { READER_SECRET: 'known-only-here' });
  assert.doesNotMatch(s.out, /READER_SECRET|known-only-here/);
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

test('a damaged database stops the server with what to do, and is left as it is', { timeout: 20000 }, async (t) => {
  let before;
  const s = await run(t, {}, [], (dir) => {
    const file = path.join(dir, 'data', 'dedms.sqlite');
    before = readFileSync(file).fill(0x5a, 4096);                                         // all but the first page
    writeFileSync(file, before);
    return {};
  });
  assert.equal(s.code, 1);
  assert.match(s.out, /The database .*dedms\.sqlite is damaged.*npm run restore/s);
  assert.doesNotMatch(s.out, /at .*\.js:\d+/);                                            // no lines for programmers
  assert.ok(readFileSync(s.file).equals(before));
});

// Like a backup drive that is not plugged in.
test('a backup folder that cannot be reached does not keep the portal down', { timeout: 20000 }, async (t) => {
  const s = await run(t, {}, [], (dir) => {
    writeFileSync(path.join(dir, 'no-drive'), '');
    return { BACKUP_DIR: path.join(dir, 'no-drive', 'backups') };
  });
  assert.match(s.out, /DEDMS backend on/);
  assert.match(s.out, /WARNING: the backup folder .*no-drive.* cannot be reached/);
});

// Somebody goes back to an older version and forgets to restore the backup that belongs to it.
test('a version does not start on a database that a newer one has changed', { timeout: 20000 }, async (t) => {
  let before;
  const s = await run(t, {}, [], (dir) => {
    const db = openDatabase(path.join(dir, 'data', 'dedms.sqlite'));
    db.exec('PRAGMA user_version = 999');
    db.close();
    before = readFileSync(path.join(dir, 'data', 'dedms.sqlite'));
    return {};
  });
  assert.equal(s.code, 1);
  assert.match(s.out, /belongs to a newer version.*restore the backup made before the update/s);
  assert.doesNotMatch(s.out, /at .*\.js:\d+/);
  assert.ok(readFileSync(s.file).equals(before));
});
