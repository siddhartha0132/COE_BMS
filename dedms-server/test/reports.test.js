/* The register and the reports show an account only what it may see. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADE_CARD, form, withStaff } from './helper.js';

/** One approved document for CS, one for EC and one for the whole college, then a pending one for EC. */
async function filed(t) {
  const s = await withStaff(t);
  s.db.run("INSERT INTO students VALUES ('1BM20EC001', 'Deepa Shetty', 'deepa@college.example', 'EC', 'UG', 2020, '')");
  const EC = { ...GRADE_CARD, name: 'Deepa Shetty', usn: '1BM20EC001', dept: 'EC' };
  const ids = [];
  for (const meta of [GRADE_CARD, EC, { type: 'CIR', title: 'Makeup examinations', dept: '*' }]) ids.push((await s.staff.post('/documents', await form(meta))).body.id);
  assert.equal((await s.boss.post('/documents/approve', { ids })).body.approved, 3);
  const pending = (await s.staff.post('/documents', await form({ ...EC, sem: 5 }))).body.id;
  return { ...s, cs: ids[0], ec: ids[1], wide: ids[2], pending, limited: await s.as('ec@college.example', 'admin', 'EC') };
}
const total = (groups, test = () => true) => groups.filter(test).reduce((a, g) => a + g.n, 0);
const isPending = (g) => g.status === 'Pending';

test('an account limited to one department reads only its own part of the register', async (t) => {
  const s = await filed(t);
  const list = async (who, query = '') => { const { body } = await who.get(`/students${query}`); return [body.total, body.students.map((x) => x.usn)]; };
  assert.deepEqual(await list(s.limited), [1, ['1BM20EC001']]);
  for (const query of ['?dept=CS', '?q=asha', '?q=1BM20CS', '?batch=2020&dept=CS']) assert.deepEqual(await list(s.limited, query), [0, []], query);
  assert.equal((await s.limited.get('/students/1BM20EC001')).body.email, 'deepa@college.example');
  const other = await s.limited.get('/students/1bm20cs001');
  const nobody = await s.limited.get('/students/1BM20CS999');
  assert.deepEqual([other.status, other.body], [404, nobody.body]);
  assert.deepEqual(await list(s.staff), [2, ['1BM20CS001', '1BM20EC001']]);
  assert.equal((await s.staff.get('/students/1BM20CS001')).status, 200);
});

test('an account limited to one department gets reports about that department only', async (t) => {
  const s = await filed(t);
  await s.as('cs@college.example', 'admin', 'CS');
  await s.as('ec2@college.example', 'viewer', 'EC');
  for (const id of [s.cs, s.ec]) await s.viewer.get(`/documents/${id}/file`);
  await s.boss.get(`/documents/${s.cs}`);

  const mine = (await s.limited.get('/reports')).body;
  assert.equal(total(mine.groups), 3);
  assert.equal(mine.groups.some((g) => g.dept === 'CS'), false);
  assert.deepEqual(mine.students, { 2020: 1 });
  const users = Object.fromEntries(mine.users.map((u) => [u.name, u]));
  assert.deepEqual(Object.keys(users).sort(), ['coe', 'ec', 'ec2', 'staff', 'viewer']);         // not "cs", who did nothing here
  assert.deepEqual([users.staff.uploads, users.coe.approvals, users.coe.views, users.viewer.taken], [3, 2, 0, 1]);
  assert.equal('lastLogin' in users.staff, false);
  assert.ok(users.ec.lastLogin);

  const dashboard = (await s.limited.get('/dashboard')).body;
  assert.deepEqual([total(dashboard.groups), dashboard.last30, dashboard.recent.length], [3, 3, 3]);

  const all = (await s.staff.get('/reports')).body;                                             // not limited: everything, as before
  assert.deepEqual([total(all.groups), all.students, all.users.length], [4, { 2020: 2 }, 6]);
  assert.deepEqual([all.users.find((u) => u.name === 'viewer').taken, all.users.find((u) => u.name === 'coe').views], [2, 1]);
  assert.equal((await s.boss.del(`/documents/${s.cs}`, { reason: 'Test' })).status, 200);
  await new Promise((ok) => { setTimeout(ok, 1000); });                                         // past the remembered figure
  assert.equal((await s.staff.get('/reports')).body.users.find((u) => u.name === 'viewer').taken, 2);        // deleted documents still count
});

test('the dashboard tells those who can act about a failed backup, full storage and locked accounts', async (t) => {
  const s = await withStaff(t);
  const alerts = async (who) => (await who.get('/dashboard')).body.alerts.map((a) => a.text);
  assert.deepEqual([await alerts(s.boss), await alerts(s.staff)], [[], []]);
  const log = (action, detail = '') => s.db.run('INSERT INTO audit (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)', new Date().toISOString(), 'x', action, 'x@college.example', detail);
  log('Backup failed', 'Disk is gone');
  log('Account locked');
  await s.staff.post('/documents', await form(GRADE_CARD));
  s.db.run("UPDATE settings SET value = json_set(value, '$.capacityGB', 0.000001) WHERE key = 'storage'");
  const [backup, storage, locked, ...more] = await alerts(s.boss);
  assert.deepEqual([backup, more], ['The last backup failed: Disk is gone', []]);
  assert.match(storage, /% full/);
  assert.match(locked, /^1 account was locked/);
  assert.deepEqual(await alerts(s.staff), [storage]);                                           // may upload, but not see backups or the audit log
  log('Backup');
  assert.equal((await alerts(s.boss)).includes(backup), false);
});

test('the dashboard counts the approved documents of each academic year', async (t) => {
  const s = await filed(t);
  s.db.run("UPDATE documents SET ay = '2023-24' WHERE id = ?", Number(s.ec.slice(4)));
  const years = async (who) => (await who.get('/dashboard')).body.years;
  assert.deepEqual(await years(s.staff), [{ ay: '2023-24', n: 1 }, { ay: '2022-23', n: 1 }, { ay: '', n: 1 }]);        // the pending one is left out
  assert.deepEqual(await years(s.limited), [{ ay: '2023-24', n: 1 }, { ay: '', n: 1 }]);
});

test('storage, the audit log and the register import stay within the department too', async (t) => {
  const s = await filed(t);
  s.db.run("UPDATE role_permissions SET allowed = 1 WHERE role = 'admin' AND perm IN ('audit', 'masters')");
  s.db.run('UPDATE documents SET size_kb = 1000');
  assert.equal((await s.limited.get('/dashboard')).body.usedKB, 3000);

  const cs = await s.as('cs@college.example', 'admin', 'CS');
  s.db.run("UPDATE users SET dept = 'EC' WHERE id = ?", s.boss.id);                             // a Super Administrator is never limited
  for (const b of [s.staff, cs]) await b.get(`/documents/${s.cs}`);
  await s.boss.get(`/documents/${s.ec}`);
  await s.boss.put('/settings/backup', { time: '22:00', keepDaily: 30, keepMonthly: 12 });
  const { total: n, entries } = (await s.limited.get('/audit?size=200')).body;
  assert.equal(n, entries.length);
  assert.deepEqual([...new Set(entries.map((e) => e.target))].sort(), ['', s.ec, s.wide, s.pending].sort());
  assert.deepEqual(entries.filter((e) => !e.target).map((e) => [e.name, e.action]), [['ec', 'Sign in']]);
  assert.ok(entries.some((e) => e.name === 'coe' && e.action === 'View'));
  assert.equal((await s.limited.get(`/audit?target=${s.cs}`)).body.total, 0);
  assert.ok((await s.staff.get(`/audit?target=${s.cs}`)).body.total > 0);

  const csv = 'usn,name,dept\n1BM20EC002,Ravi Kumar,EC\n1BM20CS001,Changed Name,CS\n1BM20CS001,Changed Name,EC\n1BM20CS002,New Name,CS\n';
  const { added, updated, skipped, problems, total: now } = (await s.limited.post('/students/import', csv, { type: 'text/csv' })).body;
  assert.deepEqual([added, updated, skipped, now], [1, 0, 3, 2]);
  problems.forEach((p) => assert.match(p.reason, /outside your department/));
  assert.deepEqual({ ...s.db.get("SELECT name, dept FROM students WHERE usn = '1BM20CS001'") }, { name: 'Asha Rao', dept: 'CS' });
  assert.equal((await s.staff.post('/students/import', csv, { type: 'text/csv' })).body.skipped, 1);            // 1BM20CS001 is in it twice
});

test('pending figures are only for those who upload or approve, also just after one of them looked', async (t) => {
  const s = await filed(t);
  await s.boss.put('/permissions/viewer/reports', { allowed: true });
  await s.viewer.get(`/documents/${s.ec}/file`);
  await s.staff.get(`/documents/${s.pending}/file`);
  // A long log makes the figures slow to work out, so they are remembered for a while and could be handed to the next person.
  s.db.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100000)
            INSERT INTO audit (at, user_id, actor, action, target) SELECT '2026-01-01', ?, 'x', 'View', 'DOC-000001' FROM n`, s.staff.id);
  for (const path of ['/reports', '/dashboard']) {
    assert.equal(total((await s.staff.get(path)).body.groups, isPending), 1, path);
    const seen = (await s.viewer.get(path)).body;
    assert.deepEqual([total(seen.groups), total(seen.groups, isPending)], [3, 0], path);
    if (path === '/dashboard') assert.deepEqual([seen.last30, seen.oldestPending], [3, null]);
    else assert.deepEqual([seen.students, seen.users.find((u) => u.name === 'staff').uploads, seen.users.find((u) => u.name === 'staff').taken], [{ 2020: 2 }, 3, 0]);
  }
  assert.ok((await s.staff.get('/dashboard')).body.oldestPending);
});
