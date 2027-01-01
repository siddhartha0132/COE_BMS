/* People come and go: leaving, the half-yearly review of who may do what, and the emergency account. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { openEmergency } from '../src/auth.js';
import { GRADE_CARD, form, withStaff } from './helper.js';

const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();

test('before somebody leaves, the portal says what they leave behind', async (t) => {
  const s = await withStaff(t);
  await s.staff.post('/documents', await form(GRADE_CARD));
  const leaving = async (id) => (await s.boss.get(`/users/${id}/leaving`)).body;
  assert.deepEqual(await leaving(s.staff.id), { waiting: 1, rejected: 0, approvers: 1, alerts: false });
  s.db.run("UPDATE documents SET status = 'Rejected'");
  await s.boss.put('/settings/alerts', { email: 'staff@college.example', diskGB: 1 });
  assert.deepEqual(await leaving(s.staff.id), { waiting: 0, rejected: 1, approvers: 1, alerts: true });
  assert.equal((await s.staff.get(`/users/${s.staff.id}/leaving`)).status, 403);
  s.db.run("UPDATE documents SET status = 'Pending'");
  await s.boss.patch(`/users/${s.staff.id}`, { active: false });
  assert.equal((await s.staff.get('/me')).status, 401);                                 // out at once
  const other = await s.as('other@college.example', 'admin');
  assert.equal((await other.post('/documents/approve', { ids: ['DOC-000001'] })).body.approved, 1);      // their upload is not stuck
  assert.ok((await s.boss.get(`/audit?user=${s.staff.id}`)).body.entries.some((a) => a.action === 'Upload' && a.name === 'staff'));
});

test('the access review says who may do what, who has not been here, and when it was last done', async (t) => {
  const s = await withStaff(t);
  const old = s.addUser('old@college.example', 'super');
  const never = s.addUser('never@college.example', 'viewer');
  s.db.run('UPDATE users SET last_login = ?, created_at = ? WHERE id = ?', daysAgo(200), daysAgo(400), old);
  s.db.run('UPDATE users SET created_at = ? WHERE id = ?', daysAgo(30), never);
  await s.staff.post('/documents', await form(GRADE_CARD));
  const { body } = await s.boss.get('/users/review');
  const of = (email) => body.accounts.find((a) => a.email === email);
  assert.deepEqual(of('old@college.example').flags, ['Not signed in for 200 days', 'Dormant, and may do everything']);
  assert.deepEqual(of('never@college.example').flags, ['Never signed in']);
  assert.deepEqual([of('staff@college.example').flags, of('staff@college.example').uploads], [[], 1]);
  assert.ok(of('staff@college.example').may.includes('approve') && !of('viewer@college.example').may.includes('approve'));
  assert.equal(body.last, null);
  assert.equal((await s.staff.get('/users/review')).status, 403);
  assert.equal((await s.boss.post('/users/review', {})).status, 400);                   // what was decided?
  assert.equal((await s.boss.post('/users/review', { note: 'old to be deactivated' })).status, 200);
  const last = (await s.boss.get('/users/review')).body.last;
  assert.equal(last.by, 'coe');
  assert.match(last.detail, /5 accounts, 2 to look at\. old to be deactivated/);
});

test('the emergency account works without a code, is told to the named person, and ends by itself', async (t) => {
  const s = await withStaff(t, undefined, { mailer: undefined });
  s.db.run("UPDATE settings SET value = json_set(value, '$.mfa', 'all') WHERE key = 'security'");
  const { email, password } = await openEmergency(s.db, { by: 'Registrar', reason: 'Nobody can sign in' });
  const b = s.browser();
  const { status, body } = await b.signIn(email, password);
  assert.deepEqual([status, body.step, body.user.role], [200, 'done', 'super']);
  await b.post('/auth/password', { current: password, next: 'Another-Horse-7' });
  assert.equal((await b.get('/users')).status, 200);
  assert.match((await s.watch.signals()).find((x) => x.id === 'emergency').text, /Registrar.*Nobody can sign in/);
  const log = (await b.get('/audit?action=Emergency access')).body.entries[0];
  assert.match(log.detail, /opened by Registrar: Nobody can sign in/);
  // It is no real Super Administrator: the last one still cannot go.
  assert.equal((await b.patch(`/users/${s.boss.id}`, { active: false })).status, 409);
  s.db.run('UPDATE users SET until = ? WHERE email = ?', daysAgo(0.01), email);
  assert.equal((await b.get('/users')).status, 401);
  assert.equal((await s.browser().signIn(email, 'Another-Horse-7')).status, 401);
  assert.equal((await s.watch.signals()).find((x) => x.id === 'emergency').text, '');
});

test('the emergency command asks who and why', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => { try { return execFileSync(process.execPath, ['--no-warnings', 'tools/emergency.js', ...args], { env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8', stdio: 'pipe' }); } catch (err) { return err.stderr; } };
  assert.match(run('--by', 'A', '--reason', 'B'), /no database/i);
  openDatabase(path.join(dir, 'dedms.sqlite')).close();
  assert.match(run('--by', 'Registrar'), /reason/i);
  assert.match(run('--by', 'Registrar', '--reason', 'No mail'), /Temporary password: \S+/);
  const db = openDatabase(path.join(dir, 'dedms.sqlite'));
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Emergency access'").n, 1);
  db.close();
});
