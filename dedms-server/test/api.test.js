/* Sign-in, users, masters, register, settings and audit log, over HTTP the way the portal uses them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createLoginThrottle } from '../src/auth.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PASSWORD, start } from './helper.js';

test('nothing is available without signing in, except the health check', async (t) => {
  const s = await start(t);
  const b = s.browser();
  const health = await b.get('/health');                                             // which part is in trouble, and not how many students there are
  assert.deepEqual([health.status, health.body], [503, { ok: false, problems: ['reader'] }]);
  for (const path of ['/me', '/masters', '/students', '/users', '/audit', '/settings', '/permissions']) {
    assert.equal((await b.get(path)).status, 401, path);
  }
});

test('the portal and the API tell the browser what it may do with them; HTTPS is insisted on only where it is used', async (t) => {
  const portalDir = mkdtempSync(path.join(tmpdir(), 'dedms-portal-'));
  t.after(() => rmSync(portalDir, { recursive: true, force: true }));
  writeFileSync(path.join(portalDir, 'index.html'), '<!DOCTYPE html><title>DEDMS</title>');
  for (const cookieSecure of [false, true]) {
    const s = await start(t, { portalDir, cookieSecure });
    for (const [url, status] of [['/', 200], ['/nothing.txt', 404], ['/api/me', 401], ['/api/masters', 401]]) {
      const res = await fetch(s.base.replace('/api', url));
      const h = (name) => res.headers.get(name);
      assert.equal(res.status, status, url);
      if (url === '/nothing.txt') assert.equal(h('content-security-policy'), "default-src 'none'");      // Express's own page, stricter still
      else assert.match(h('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/, url);
      assert.doesNotMatch(h('content-security-policy'), /script-src|unsafe-eval|https?:/, url);
      assert.deepEqual([h('x-frame-options'), h('x-content-type-options'), h('referrer-policy')], ['DENY', 'nosniff', 'no-referrer'], url);
      assert.equal(h('strict-transport-security'), cookieSecure ? 'max-age=31536000' : null, url);
    }
  }
});

test('sign-in by email: right password gets in, wrong password and unknown address get the same answer', async (t) => {
  const s = await start(t);
  s.addUser('meera@college.example', 'admin');
  const b = s.browser();

  const wrong = await b.signIn('meera@college.example', 'not-the-password');
  const unknown = await b.signIn('nobody@college.example');
  assert.equal(wrong.status, 401);
  assert.deepEqual(unknown.body, wrong.body);                       // does not reveal which addresses have accounts
  assert.equal((await b.get('/me')).status, 401);

  const ok = await b.signIn('  MEERA@College.Example ');            // case and spaces do not matter
  assert.equal(ok.status, 200);
  assert.equal(ok.body.step, 'done');
  assert.match(ok.setCookie, /HttpOnly/i);
  assert.match(ok.setCookie, /SameSite=Strict/i);
  assert.equal('password_hash' in ok.body.user, false);

  const me = await b.get('/me');
  assert.equal(me.body.user.email, 'meera@college.example');
  assert.equal(me.body.user.permissions.upload, true);
  assert.equal(me.body.user.permissions.users, false);

  assert.equal((await b.post('/auth/logout')).status, 200);
  assert.equal((await b.get('/me')).status, 401);
  assert.deepEqual(s.db.all("SELECT action FROM audit ORDER BY id").map((r) => r.action), ['Sign-in failed', 'Sign-in failed', 'Sign in', 'Sign out']);
});

test('accounts with MFA must also enter the emailed code', async (t) => {
  const s = await start(t);
  s.addUser('coe@college.example', 'super');                        // the default policy asks Super Administrators for a code
  const b = s.browser();

  const first = await b.signIn('coe@college.example');
  assert.equal(first.body.step, 'code');
  assert.equal(first.body.sentTo, 'c•••@college.example');
  assert.equal((await b.get('/me')).status, 401);                   // the password alone is not enough
  assert.equal(s.mail.length, 1);
  assert.equal(s.mail[0].to, 'coe@college.example');
  const code = s.mail[0].text.match(/\b(\d{6})\b/)[1];

  const bad = await b.post('/auth/code', { challenge: first.body.challenge, code: code === '000000' ? '111111' : '000000' });
  assert.equal(bad.status, 401);
  const good = await b.post('/auth/code', { challenge: first.body.challenge, code });
  assert.equal(good.body.step, 'done');
  assert.equal((await b.get('/me')).body.user.role, 'super');
  // a code works once
  assert.equal((await s.browser().post('/auth/code', { challenge: first.body.challenge, code })).status, 401);
});

test('an emailed code dies after five wrong tries', async (t) => {
  const s = await start(t);
  s.addUser('coe@college.example', 'super');
  const b = s.browser();
  const { challenge } = (await b.signIn('coe@college.example')).body;
  const code = s.mail[0].text.match(/\b(\d{6})\b/)[1];
  const wrong = code === '999999' ? '888888' : '999999';
  for (let i = 0; i < 5; i += 1) assert.equal((await b.post('/auth/code', { challenge, code: wrong })).status, 401);
  assert.equal((await b.post('/auth/code', { challenge, code })).status, 401);      // even the right code is refused now
});

test('five wrong passwords lock the account', async (t) => {
  const s = await start(t);
  s.addUser('kiran@college.example', 'admin');
  const b = s.browser();
  for (let i = 0; i < 5; i += 1) assert.equal((await b.signIn('kiran@college.example', 'wrong')).status, 401);
  assert.equal((await b.signIn('kiran@college.example')).status, 423);              // the right password, but locked
  assert.ok(s.db.get("SELECT 1 AS x FROM audit WHERE action = 'Account locked'"));
});

test('a temporary password must be changed before anything else, and the new one must meet the policy', async (t) => {
  const s = await start(t);
  s.addUser('new@college.example', 'admin', { mustChange: 1 });
  const b = s.browser();
  assert.equal((await b.signIn('new@college.example')).body.user.mustChangePassword, true);
  for (const p of ['/students', '/masters', '/documents']) assert.equal((await b.get(p)).status, 403, p);
  assert.equal((await b.get('/me')).status, 200);

  const weak = await b.post('/auth/password', { current: PASSWORD, next: 'short' });
  assert.equal(weak.status, 400);
  assert.equal((await b.post('/auth/password', { current: PASSWORD, next: 'alllowercase-123' })).status, 400);
  assert.equal((await b.post('/auth/password', { current: 'wrong', next: 'Brand-New-Pass-7' })).status, 401);
  assert.equal((await b.post('/auth/password', { current: PASSWORD, next: ' Brand-New-Pass-7 ' })).status, 200);      // as at sign-in, spaces around it do not count
  for (const p of ['/students', '/masters']) assert.equal((await b.get(p)).status, 200, p);
  assert.equal((await s.browser().signIn('new@college.example', PASSWORD)).status, 401);       // the old one no longer works
  assert.equal((await s.browser().signIn('new@college.example', 'Brand-New-Pass-7')).status, 200);
});

test('a request that changes something is refused unless it comes from the portal', async (t) => {
  const s = await start(t);
  s.addUser('meera@college.example', 'admin');
  const b = s.browser();
  await b.signIn('meera@college.example');
  assert.equal((await b.post('/auth/logout', {}, { own: false })).status, 403);
  assert.equal((await b.get('/me')).status, 200);                    // still signed in
});

test('an idle session ends, and a deactivated account is signed out at once', async (t) => {
  const s = await start(t);
  const id = s.addUser('meera@college.example', 'admin');
  const b = s.browser();
  await b.signIn('meera@college.example');
  s.db.run('UPDATE sessions SET last_seen = ?', new Date(Date.now() - 21 * 60000).toISOString());      // 21 minutes idle; the limit is 20
  assert.equal((await b.get('/me')).status, 401);

  await b.signIn('meera@college.example');
  s.db.run('UPDATE users SET active = 0 WHERE id = ?', id);
  assert.equal((await b.get('/me')).status, 401);
});

test('each role can do only what it is allowed to', async (t) => {
  const s = await start(t);
  s.addUser('viewer@college.example', 'viewer');
  s.addUser('admin@college.example', 'admin');
  const viewer = s.browser();
  const admin = s.browser();
  await viewer.signIn('viewer@college.example');
  await admin.signIn('admin@college.example');

  assert.equal((await viewer.get('/masters')).status, 200);
  assert.equal((await viewer.get('/students')).status, 200);
  assert.equal((await viewer.post('/masters/departments', { code: 'AE', short: 'AE', name: 'Aerospace' })).status, 403);
  assert.equal((await viewer.post('/students/import', 'usn,name,dept\n', { type: 'text/csv' })).status, 403);
  for (const path of ['/users', '/audit', '/settings', '/permissions']) {
    assert.equal((await admin.get(path)).status, 403, path);
    assert.equal((await viewer.get(path)).status, 403, path);
  }
});

test('masters can be added, edited and switched off, but core fields are fixed', async (t) => {
  const s = await start(t, { openSignIn: true });
  s.addUser('coe@college.example', 'super');
  const b = s.browser();
  assert.equal((await b.post('/auth/open')).status, 200);

  const start0 = (await b.get('/masters')).body;
  assert.equal(start0.departments.length, 9);
  assert.deepEqual(start0.metaFields.filter((f) => f.required).map((f) => f.key).sort(), ['dept', 'name', 'title', 'usn']);   // name, USN, branch (and title for circulars)

  const added = await b.post('/masters/departments', { code: 'ae', short: 'AE', name: 'Aerospace' });
  assert.equal(added.status, 201);
  assert.ok(added.body.departments.some((d) => d.code === 'AE' && d.active === true));
  assert.equal((await b.post('/masters/departments', { code: 'AE', short: 'x', name: 'Duplicate' })).status, 409);
  assert.equal((await b.post('/masters/departments', { code: 'A I', short: 'x', name: 'Bad code' })).status, 400);
  assert.equal((await b.post('/masters/departments', { code: 'ZZ', short: 'x' })).status, 400);                              // name missing

  const edited = await b.patch('/masters/departments/AE', { name: 'Aerospace Engineering' });
  assert.equal(edited.body.departments.find((d) => d.code === 'AE').name, 'Aerospace Engineering');
  const off = await b.patch('/masters/departments/AE', { active: false });
  assert.equal(off.body.departments.find((d) => d.code === 'AE').active, false);

  const type = await b.post('/masters/doc-types', { code: 'TR', name: 'Transcript', link: 'student', notes: 'Heading says TRANSCRIPT' });
  assert.equal(type.body.docTypes.find((t) => t.code === 'TR').notes, 'Heading says TRANSCRIPT');
  assert.equal((await b.post('/masters/doc-types', { code: 'XX', name: 'Bad', link: 'nobody' })).status, 400);

  const field = await b.post('/masters/meta-fields', { label: 'Certificate serial no.', type: 'text', scope: 'student', searchable: true });
  assert.ok(field.body.metaFields.some((f) => f.key === 'c_certificate_serial_no' && f.core === false));
  assert.equal((await b.patch('/masters/meta-fields/usn', { label: 'Changed' })).status, 403);
  assert.equal((await b.patch('/masters/nothing/AI', { name: 'x' })).status, 404);
  assert.equal((await b.patch('/masters/departments/NOPE', { name: 'x' })).status, 404);
});

test('the student register is imported from CSV, with problems reported line by line', async (t) => {
  const s = await start(t, { openSignIn: true });
  s.addUser('coe@college.example', 'super');
  const b = s.browser();
  await b.post('/auth/open');

  const csv = [
    'USN,Student Name,Branch,Email ID,Year of Admission',
    '1bm20cs001,"Rao, Asha",CSE,asha@college.example,2020',        // lower-case USN, comma inside quotes, short name for the branch
    '1BM21SCS03,Kiran Kumar,Computer Science & Engineering,,',     // postgraduate; program and batch worked out from the USN
    '1BM19EC027,Deepa Shetty,EC,deepa@college.example,2019',
    'NOT-A-USN,Someone,CS,,2020',
    '1BM20XX009,No Such Branch,Astrology,,2020',
    '1BM20CS010,,CS,,2020',
  ].join('\r\n');
  const first = await b.post('/students/import', csv, { type: 'text/csv' });
  assert.equal(first.status, 200);
  assert.deepEqual({ added: first.body.added, updated: first.body.updated, skipped: first.body.skipped }, { added: 3, updated: 0, skipped: 3 });
  assert.deepEqual(first.body.problems.map((p) => p.line), [5, 6, 7]);

  assert.deepEqual((await b.get('/students/1bm20cs001')).body, { usn: '1BM20CS001', name: 'Rao, Asha', email: 'asha@college.example', dept: 'CS', prog: 'UG', batch: 2020 });
  assert.deepEqual((await b.get('/students/1BM21SCS03')).body, { usn: '1BM21SCS03', name: 'Kiran Kumar', email: '', dept: 'CS', prog: 'PG', batch: 2021 });
  assert.equal((await b.get('/students/1BM20CS999')).status, 404);

  // importing again updates, and never removes
  const again = await b.post('/students/import', 'usn,name,dept\n1BM20CS001,Asha Rao,CS\n', { type: 'text/csv' });
  assert.deepEqual({ added: again.body.added, updated: again.body.updated, total: again.body.total }, { added: 0, updated: 1, total: 3 });
  assert.equal((await b.get('/students/1BM20CS001')).body.name, 'Asha Rao');

  // what the file does not say is kept; twice the same student, and details that the USN contradicts, are pointed out
  const csv2 = Buffer.from('usn,name,dept,batch\n\n1BM19EC027,Jos\xe9 N\xfa\xf1ez,CS,1999\n1BM19EC027,Somebody Else,EC,2019\n', 'latin1');       // as Excel saves it
  const odd = (await b.post('/students/import', new Blob([csv2]), { type: 'text/csv' })).body;
  assert.deepEqual([odd.updated, odd.skipped, odd.problems[0].line, odd.doubtful.map((p) => p.line)], [1, 1, 4, [3]]);
  assert.match(odd.doubtful[0].reason, /department CS and batch 1999, but the USN says EC, 2019/);
  assert.deepEqual((await b.get('/students/1BM19EC027')).body, { usn: '1BM19EC027', name: 'José Núñez', email: 'deepa@college.example', dept: 'CS', prog: 'UG', batch: 1999 });
  await b.post('/students/import', 'usn,name,dept\n1BM19EC027,Deepa Shetty,EC\n', { type: 'text/csv' });

  const found = await b.get('/students?q=deepa');
  assert.equal(found.body.total, 1);
  assert.equal((await b.get('/students?dept=CS&batch=2020')).body.total, 1);
  assert.equal((await b.post('/students/import', 'name,branch\nA,CS\n', { type: 'text/csv' })).status, 400);                 // no USN column
});

test('users are created with a temporary password, and the last Super Administrator cannot be removed', async (t) => {
  const s = await start(t, { openSignIn: true });
  const coe = s.addUser('coe@college.example', 'super');
  const b = s.browser();
  await b.post('/auth/open');

  const created = await b.post('/users', { name: 'Divya Hegde', email: 'Divya@College.Example', role: 'viewer', dept: 'CS' });
  assert.equal(created.status, 201);
  assert.equal(created.body.user.email, 'divya@college.example');
  assert.equal(created.body.user.mustChangePassword, true);
  assert.equal((await b.post('/users', { name: 'Again', email: 'divya@college.example', role: 'viewer' })).status, 409);
  assert.equal((await b.post('/users', { name: 'Bad', email: 'not-an-email', role: 'viewer' })).status, 400);
  assert.equal((await b.post('/users', { name: 'Bad', email: 'x@college.example', role: 'owner' })).status, 400);
  assert.equal((await b.post('/users', { name: 'Bad', email: 'y@college.example', role: 'viewer', dept: 'ZZ' })).status, 400);

  const divya = s.browser();
  assert.equal((await divya.signIn('divya@college.example', created.body.temporaryPassword)).status, 200);
  assert.equal(JSON.stringify(await b.get('/users')).includes('scrypt'), false);                   // no password hashes leave the server

  assert.equal((await b.patch(`/users/${coe}`, { active: false })).status, 403);                  // not yourself
  assert.equal((await b.patch(`/users/${coe}`, { role: 'admin' })).status, 403);
  const id = created.body.user.id;
  assert.equal((await b.patch(`/users/${id}`, { role: 'admin' })).body.role, 'admin');
  assert.equal((await divya.get('/me')).status, 401);                                             // a role change signs the user out

  assert.equal((await b.post(`/users/${coe}/reset-password`)).status, 403);                       // it would sign you out before you have read the new one
  assert.equal((await b.get('/me')).status, 200);
  const reset = await b.post(`/users/${id}/reset-password`);
  assert.equal((await s.browser().signIn('divya@college.example', created.body.temporaryPassword)).status, 401);
  assert.equal((await s.browser().signIn('divya@college.example', reset.body.temporaryPassword)).status, 200);

  // a second Super Administrator may remove the first, but then cannot be removed
  const second = await b.post('/users', { name: 'Second', email: 'second@college.example', role: 'super' });
  s.db.run('UPDATE users SET must_change_password = 0, mfa = 0 WHERE id = ?', second.body.user.id);
  s.db.run("UPDATE settings SET value = json_set(value, '$.mfa', 'off') WHERE key = 'security'");
  const other = s.browser();
  await other.signIn('second@college.example', second.body.temporaryPassword);
  assert.equal((await other.patch(`/users/${coe}`, { active: false })).status, 200);
  assert.equal((await b.patch(`/users/${second.body.user.id}`, { active: false })).status, 401);   // the first one is now signed out
});

test('permissions and settings can be changed, within limits', async (t) => {
  const s = await start(t, { openSignIn: true });
  s.addUser('coe@college.example', 'super');
  s.addUser('viewer@college.example', 'viewer');
  const b = s.browser();
  const viewer = s.browser();
  await b.post('/auth/open');
  await viewer.signIn('viewer@college.example');

  assert.equal((await viewer.get('/me')).body.user.permissions.print, false);
  const matrix = await b.put('/permissions/viewer/print', { allowed: true });
  assert.equal(matrix.body.viewer.print, true);
  assert.equal((await viewer.get('/me')).body.user.permissions.print, true);                      // takes effect at once
  assert.equal((await b.put('/permissions/super/print', { allowed: false })).status, 400);        // cannot be taken from Super Administrators
  assert.equal((await b.put('/permissions/viewer/fly', { allowed: true })).status, 400);

  const security = { minLen: 12, mixed: true, expiryDays: 90, lockout: 5, mfa: 'off', sessionMin: 30 };
  assert.equal((await b.put('/settings/security', security)).body.minLen, 12);
  assert.equal((await b.put('/settings/security', { ...security, minLen: 4 })).status, 400);       // too weak to allow
  assert.equal((await b.put('/settings/backup', { time: '25:00', keepDaily: 30, keepMonthly: 12 })).status, 400);
  assert.equal((await b.get('/settings')).body.security.sessionMin, 30);
  assert.equal((await b.put('/settings/security', { ...security, lockout: 8 })).status, 200);
  await b.put('/settings/security', { ...security, lockout: 8 });
  const [same, last, first] = (await b.get('/audit?action=Settings%20change')).body.entries.map((e) => e.detail);
  assert.deepEqual([same, last], ['security settings: nothing changed', 'security settings: lockout "5" → "8"']);
  assert.match(first, /minLen "10" → "12".*mfa "super" → "off".*sessionMin "20" → "30"/);
});

test('the audit log records changes and cannot be altered', async (t) => {
  const s = await start(t, { openSignIn: true });
  s.addUser('coe@college.example', 'super');
  const b = s.browser();
  await b.post('/auth/open');
  await b.post('/masters/departments', { code: 'AE', short: 'AE', name: 'Aerospace' });

  const log = await b.get('/audit?action=Master%20change');
  assert.equal(log.body.total, 1);
  assert.equal(log.body.entries[0].actor, 'coe@college.example');
  assert.match(log.body.entries[0].detail, /Added department "Aerospace"/);
  assert.deepEqual((await b.get('/audit/actions')).body, ['Master change', 'Sign in']);

  assert.throws(() => s.db.run("UPDATE audit SET detail = 'tampered'"), /cannot be changed/);
  assert.throws(() => s.db.run('DELETE FROM audit'), /cannot be changed/);
});

test('bad requests get a clear answer, not a crash', async (t) => {
  const s = await start(t);
  const b = s.browser();
  assert.equal((await b.post('/auth/login', '{not json', { type: 'application/json' })).status, 400);
  assert.equal((await b.post('/auth/login', {})).status, 400);
  assert.equal((await b.get('/no/such/thing')).status, 404);
  assert.equal((await b.post('/auth/open')).status, 404);              // open sign-in does not exist unless switched on
});

test('too many sign-in attempts from one address are slowed down', async (t) => {
  const s = await start(t);
  const b = s.browser();
  await s.addUser('office@college.example', 'viewer');
  for (let i = 0; i < 25; i += 1) assert.equal((await b.signIn('office@college.example')).status, 200);       // an office behind one address
  for (let i = 0; i < 20; i += 1) assert.equal((await b.post('/auth/login', { email: `nobody${i}@college.example`, password: 'x' })).status, 401);
  assert.equal((await b.post('/auth/login', { email: 'nobody@college.example', password: 'x' })).status, 429);
});

test('a whole class may sign in at the same moment from one address, and a burst of guesses gains nothing', async (t) => {
  const s = await start(t);
  for (let i = 0; i < 30; i += 1) s.addUser(`p${i}@college.example`, 'viewer');
  const together = (one) => Promise.all(Array.from({ length: 30 }, (_, i) => one(i).then((r) => r.status)));
  assert.deepEqual(new Set(await together((i) => s.browser().signIn(`p${i}@college.example`))), new Set([200]));
  const guesses = await together((i) => s.browser().signIn(`p${i}@college.example`, 'wrong'));
  assert.deepEqual([guesses.filter((x) => x === 401).length, guesses.filter((x) => x === 429).length], [20, 10]);
});

test('sessions nobody came back to are removed', async (t) => {
  const s = await start(t);
  const id = s.addUser('a@college.example', 'viewer');
  for (const [name, hours] of [['idle', 11], ['recent', 0]]) s.db.run('INSERT INTO sessions (id, user_id, created_at, last_seen, ip) VALUES (?, ?, ?, ?, ?)', name, id, new Date(Date.now() - 11 * 36e5).toISOString(), new Date(Date.now() - hours * 36e5).toISOString(), '');
  await s.browser().signIn('a@college.example');
  assert.deepEqual(s.db.all('SELECT id FROM sessions ORDER BY length(id)').map((r) => r.id.slice(0, 6))[0], 'recent');
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM sessions').n, 2);
});

test('a session ends 12 hours after the sign-in, however old the account is', async (t) => {
  const s = await start(t);
  s.addUser('a@college.example', 'viewer');
  const ago = (hours) => new Date(Date.now() - hours * 36e5).toISOString();
  s.db.run('UPDATE users SET created_at = ?', ago(48));
  const b = s.browser();
  await b.signIn('a@college.example');
  assert.equal((await b.get('/me')).status, 200);
  s.db.run('UPDATE sessions SET created_at = ?', ago(11.9));
  assert.equal((await b.get('/me')).status, 200);
  s.db.run('UPDATE sessions SET created_at = ?', ago(12.1));
  assert.equal((await b.get('/me')).status, 401);
});

test('failed sign-ins from many addresses do not wipe out the count of one that is blocked', () => {
  const throttle = createLoginThrottle({ limit: 3 });
  /** One sign-in with a wrong password. Answers if it was let through. */
  const wrong = (ip) => { let refused; const res = Object.assign(new EventEmitter(), { statusCode: 401 }); throttle({ ip }, res, (err) => { refused = err; }); res.emit('close'); return !refused; };
  assert.deepEqual([1, 2, 3, 4].map(() => wrong('192.0.2.1')), [true, true, true, false]);
  for (let i = 0; i < 12000; i += 1) assert.ok(wrong(`2001:db8::${i.toString(16)}`));
  assert.equal(wrong('192.0.2.1'), false);
});

test('an address of the portal without its # leads to that page; what does not exist is still not found', async (t) => {
  const portalDir = mkdtempSync(path.join(tmpdir(), 'dedms-portal-'));
  t.after(() => rmSync(portalDir, { recursive: true, force: true }));
  writeFileSync(path.join(portalDir, 'index.html'), 'the portal');
  const s = await start(t, { portalDir });
  const go = async (p, options) => { const r = await fetch(s.base.replace('/api', p), { redirect: 'manual', ...options }); return [r.status, r.headers.get('location')]; };
  assert.deepEqual(await go('/search?kw=asha%20rao&dept=CS'), [302, '/#/search?kw=asha%20rao&dept=CS']);
  assert.deepEqual(await go('/doc/DOC-000001'), [302, '/#/doc/DOC-000001']);
  assert.deepEqual(await go('//elsewhere/x'), [302, '/#//elsewhere/x']);      // never to another site
  assert.deepEqual(await go('/'), [200, null]);
  for (const p of ['/assets/index-old.js', '/api/nothing', '/favicon.ico']) assert.equal((await go(p))[0], 404, p);
  assert.equal((await go('/search', { method: 'POST' }))[0], 404);
  rmSync(path.join(portalDir, 'index.html'));
  assert.equal((await go('/'))[0], 404);               // not built: no endless redirect
});
