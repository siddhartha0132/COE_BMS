/* Documents, reports and backup, over HTTP the way the portal uses them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { restore, toKeep } from '../src/backup.js';
import { openDatabase } from '../src/db.js';
import { openFiles } from '../src/files.js';
import { GRADE_CARD, form, scan, withStaff } from './helper.js';

test('a scan is uploaded, approved, found, viewed and downloaded; viewers see it only once approved', async (t) => {
  const s = await withStaff(t);
  const original = await scan('tiff');
  const up = await s.staff.post('/documents', await form(GRADE_CARD, { accepted: false, file: original, text: 'Controller of Examinations Bengaluru' }));
  assert.equal(up.status, 201);
  const { id } = up.body;
  assert.equal((await s.viewer.get('/documents')).body.total, 0);
  assert.equal((await s.viewer.get(`/documents/${id}`)).status, 404);
  assert.equal((await s.viewer.get(`/documents/${id}/file`)).status, 404);
  assert.equal((await s.viewer.get(`/documents/${id}/pages/1`)).status, 404);
  assert.equal((await s.viewer.post('/documents/approve', { ids: [id] })).status, 403);

  assert.equal((await s.boss.post('/documents/approve', { ids: [id] })).body.approved, 1);
  const seen = await s.viewer.get(`/documents/${id}`);
  assert.equal(seen.body.fmt, 'TIFF');
  assert.equal(seen.body.xcheck, 'Verified');
  assert.equal(seen.body.student.email, 'asha@college.example');
  const page = await s.viewer.get(`/documents/${id}/pages/1`);          // a TIFF, which browsers cannot show, arrives as a JPEG
  assert.match(page.type, /jpeg/);
  assert.equal((await s.viewer.get(`/documents/${id}/pages/2`)).status, 400);
  assert.deepEqual((await s.viewer.get(`/documents/${id}/file`)).bytes, original);
  assert.equal((await s.viewer.post(`/documents/${id}/print`)).status, 403);

  for (const q of ['kw=1BM20', 'kw=asha+grade', 'kw=controller', 'kw=CSE', `kw=${id}`, 'name=sha%20r', 'dept=CS&batch=2020&sem=6&usn=1BM20CS001', 'student=1bm20cs001']) {
    assert.equal((await s.viewer.get(`/documents?${q}`)).body.total, 1, q);
  }
  for (const q of ['kw=nobody', 'dept=EC', 'sem=5', 'kw=%25', 'kw=%22', 'kw=%25+_+%22%22', 'kw=---']) {
    assert.equal((await s.viewer.get(`/documents?${q}`)).body.total, 0, q);
    assert.equal((await s.viewer.get(`/documents/students?${q}`)).body.total, 0, q);
  }
  for (const q of ['kw=', 'kw=+', 'kw=asha+%25']) assert.equal((await s.viewer.get(`/documents?${q}`)).body.total, 1, q);
  const students = (await s.viewer.get('/documents/students')).body;
  assert.deepEqual([students.total, students.students[0].register.name, students.students[0].gradeCards], [1, 'Asha Rao', [6]]);
  assert.deepEqual((await s.viewer.get('/documents/facets')).body, { batches: [2020], years: ['2022-23'] });
  const log = (await s.boss.get('/audit')).body.entries.map((e) => e.action);
  ['Upload', 'Approve', 'View', 'Download'].forEach((a) => assert.ok(log.includes(a), a));
});

test('scans are encrypted on disk, and a changed one is not served', async (t) => {
  const s = await withStaff(t);
  const original = await scan();
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD, { file: original }))).body;
  const { file } = s.db.get('SELECT file FROM documents');
  const at = path.join(s.dir, 'files', file.slice(0, 2), file);
  const stored = readFileSync(at);
  assert.equal(stored.includes(original.subarray(0, 16)), false);
  stored[stored.length - 1] ^= 1;
  writeFileSync(at, stored);
  assert.equal((await s.staff.get(`/documents/${id}/file`)).status, 500);
  assert.throws(() => openFiles(path.join(s.dir, 'files'), path.join(s.dir, 'other-key')), /key file .* is missing/);   // never quietly makes a new key
});

test('the server does its own cross-check and refuses copies, wrong files and incomplete details', async (t) => {
  const s = await withStaff(t);
  const up = async (meta, over) => s.staff.post('/documents', await form(meta, over));
  assert.equal((await up({ ...GRADE_CARD, name: 'Someone Else' }, { accepted: false })).status, 409);
  assert.equal((await up(GRADE_CARD, { accepted: false, conf: 60 })).status, 409);
  const byHand = (await up({ ...GRADE_CARD, name: 'Someone Else' })).body.id;
  assert.equal((await s.staff.get(`/documents/${byHand}`)).body.xcheck, 'Accepted by hand');       // the uploader cannot claim "Verified"
  assert.equal((await up(GRADE_CARD, { accepted: false })).status, 409);                          // that semester is filed already

  assert.match((await up({ ...GRADE_CARD, sem: '' }, { accepted: false })).body.error, /semester/);
  const twice = await Promise.all([1, 2, 3].map(() => up({ ...GRADE_CARD, sem: 8 }, { accepted: false })));       // three scans of one card, sent together
  assert.deepEqual(twice.map((r) => r.status).sort(), [201, 409, 409]);

  const file = await scan();
  assert.equal((await up({ ...GRADE_CARD, sem: 1 }, { file })).status, 201);
  assert.match((await up({ ...GRADE_CARD, sem: 2 }, { file })).body.error, /exact file/);
  assert.equal((await up({ ...GRADE_CARD, sem: 3 }, { file: Buffer.from('MZ this is a program') })).status, 415);
  assert.equal((await up({ ...GRADE_CARD, usn: '' })).status, 400);
  assert.equal((await up({ ...GRADE_CARD, dept: 'ZZ' })).status, 400);
  assert.equal((await up({ ...GRADE_CARD, type: 'NOPE' })).status, 400);
  assert.equal((await s.viewer.post('/documents', await form(GRADE_CARD))).status, 403);
  assert.equal((await s.staff.post('/documents/check', { meta: GRADE_CARD, conf: 95 })).body.student.name, 'Asha Rao');
  s.db.run("UPDATE settings SET value = json_set(value, '$.capacityGB', 0) WHERE key = 'storage'");
  assert.equal((await up({ ...GRADE_CARD, sem: 4 })).status, 507);
  assert.equal(readdirSync(path.join(s.dir, 'files'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length, 3);   // nothing left behind by refused uploads
});

test('an account limited to one department cannot reach another department\'s documents', async (t) => {
  const s = await withStaff(t);
  const cs = (await s.staff.post('/documents', await form(GRADE_CARD))).body.id;
  const ec = (await s.staff.post('/documents', await form({ ...GRADE_CARD, usn: '1BM20EC001', dept: 'EC' }))).body.id;
  const all = (await s.staff.post('/documents', await form({ type: 'CIR', title: 'Makeup examinations' }))).body.id;
  const limited = await s.as('ec@college.example', 'admin', 'EC');
  assert.deepEqual((await limited.get('/documents')).body.documents.map((d) => d.id).sort(), [ec, all].sort());
  for (const [method, p, body] of [['get', ''], ['get', '/file'], ['get', '/pages/1'], ['post', '/print'], ['patch', '', { sem: 1 }], ['post', '/reject', { reason: 'x' }]]) {
    assert.equal((await limited[method](`/documents/${cs}${p}`, body)).status, 404, method + p);
  }
  assert.equal((await limited.post('/documents/approve', { ids: [cs] })).body.approved, 0);
  assert.equal((await limited.post('/documents', await form({ ...GRADE_CARD, sem: 1 }))).status, 403);
  assert.equal((await limited.patch(`/documents/${ec}`, { dept: 'CS' })).status, 403);
  assert.equal((await limited.get('/dashboard')).body.groups.reduce((a, g) => a + g.n, 0), 2);
  assert.equal((await s.staff.get('/dashboard')).body.groups.reduce((a, g) => a + g.n, 0), 3);
  assert.equal((await limited.post('/documents/approve', { all: true, before: new Date().toISOString() })).body.approved, 2);
});

test('an account limited to one department learns nothing about another through the cross-check, duplicates, filters or the register', async (t) => {
  const s = await withStaff(t);
  s.db.run("INSERT INTO students VALUES ('1BM20EC001', 'Eshan Pai', 'eshan@college.example', 'EC', 'UG', 2021, '')");
  const EC_CARD = { ...GRADE_CARD, name: 'Eshan Pai', usn: '1BM20EC001', dept: 'EC', batch: 2021, sem: 2, ay: '2021-22' };
  const [csFile, ecFile, oldFile] = [await scan(), await scan(), await scan()];
  await s.staff.post('/documents', await form(GRADE_CARD, { file: csFile }));
  const ec = (await s.staff.post('/documents', await form(EC_CARD, { file: ecFile }))).body.id;
  const old = (await s.staff.post('/documents', await form({ ...EC_CARD, sem: 3 }, { file: oldFile }))).body.id;
  await s.boss.post('/documents/approve', { ids: [ec, old] });
  await s.boss.post(`/documents/${old}/archive`);
  const limited = await s.as('ec@college.example', 'admin', 'EC');

  // Cross-check: a student of another department answers exactly like one who does not exist.
  const check = async (who, meta) => (await who.post('/documents/check', { meta, conf: 95 })).body;
  const probe = await check(limited, GRADE_CARD);
  const nobody = await check(limited, { ...GRADE_CARD, usn: '1BM20CS999' });
  assert.equal(probe.student, null);
  assert.equal(probe.ok, false);
  assert.deepEqual(JSON.parse(JSON.stringify(probe).replaceAll('1BM20CS001', '1BM20CS999')), nobody);
  assert.equal((await check(limited, { ...EC_CARD, sem: 5 })).ok, true);                          // its own department works as before
  assert.equal((await check(limited, EC_CARD)).checks.find((c) => c.id === 'copy').ok, false);
  assert.equal((await check(s.staff, GRADE_CARD)).student.name, 'Asha Rao');                      // and so does an account without a limit
  const refused = await limited.post('/documents', await form({ ...GRADE_CARD, name: 'Guess', dept: 'EC' }, { accepted: false }));
  assert.equal(refused.status, 409);
  assert.doesNotMatch(refused.body.error, /Asha|2020/);

  // The same file again: named only if this person may open the document it is filed as.
  const again = async (who, file) => (await who.post('/documents', await form({ ...EC_CARD, sem: 7 }, { file }))).body.error;
  assert.equal(await again(limited, ecFile), `This exact file is already filed as ${ec}`);
  assert.equal(await again(limited, csFile), 'This exact file is already filed');
  assert.equal(await again(limited, oldFile), 'This exact file is already filed');
  assert.equal(await again(s.boss, oldFile), `This exact file is already filed as ${old}`);

  // Filters offer only what the person's own search can find.
  assert.deepEqual((await limited.get('/documents/facets')).body, { batches: [2021], years: ['2021-22'] });
  assert.deepEqual((await s.viewer.get('/documents/facets')).body, { batches: [2021], years: ['2021-22'] });      // the other one is pending
  assert.deepEqual((await s.staff.get('/documents/facets')).body.batches, [2021, 2020]);

  // Putting another department's USN on an own document must not bring up that student.
  assert.equal((await limited.patch(`/documents/${ec}`, { usn: '1BM20CS001', override: 'Test' })).status, 200);
  assert.equal((await limited.get(`/documents/${ec}`)).body.student, null);
  assert.equal((await limited.get('/documents/students')).body.students[0].register, null);
  assert.equal((await s.staff.get(`/documents/${ec}`)).body.student.email, 'asha@college.example');
});

test('documents can be edited, rejected, archived, restored and deleted by those allowed to', async (t) => {
  const s = await withStaff(t);
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD))).body;
  await s.boss.post('/masters/meta-fields', { label: 'Folio', type: 'text', scope: 'student', searchable: true });
  assert.equal((await s.staff.patch(`/documents/${id}`, { name: 'Asha K Rao', c_folio: 'F12' })).status, 200);
  assert.equal((await s.staff.get('/documents?name=asha%20k&x_c_folio=f1')).body.total, 1);
  assert.equal((await s.boss.post(`/documents/${id}/reject`, {})).status, 400);                 // a reason is needed
  const other = (await s.staff.post('/documents', await form({ ...GRADE_CARD, sem: 1 }))).body.id;
  assert.equal((await s.boss.post(`/documents/${other}/reject`, { reason: 'Cut off' })).status, 200);
  assert.equal((await s.boss.post('/documents/approve', { ids: [other, id] })).body.approved, 1);  // only what is pending

  assert.equal((await s.staff.post(`/documents/${id}/archive`)).status, 403);
  assert.equal((await s.boss.post(`/documents/${id}/archive`)).status, 200);
  assert.equal((await s.staff.get(`/documents/${id}`)).status, 404);
  assert.equal((await s.boss.post(`/documents/${id}/restore`)).status, 200);
  assert.equal((await s.boss.del(`/documents/${id}`, {})).status, 400);
  assert.equal((await s.boss.del(`/documents/${id}`, { reason: 'Test' })).status, 200);
  assert.equal((await s.boss.get('/documents?kw=asha')).body.total, 1);                           // gone from the search index too
  assert.equal((await s.boss.get('/audit?action=Delete')).body.entries[0].detail, 'Test');

  const report = (await s.staff.get('/reports?days=30')).body;
  assert.equal(report.users.find((u) => u.name === 'staff').uploads, 0);                          // one deleted, one rejected
  assert.equal((await s.boss.del(`/users/${s.staff.id}`)).status, 409);                           // still owns the rejected upload
  assert.equal((await s.boss.del(`/users/${s.viewer.id}`)).status, 200);
  assert.equal((await s.viewer.get('/me')).status, 401);
  assert.equal((await s.boss.del(`/users/${s.boss.id}`)).status, 403);
});

test('an edit made on details that somebody else has changed meanwhile is refused', async (t) => {
  const s = await withStaff(t);
  await s.boss.post('/masters/meta-fields', { label: 'Folio', type: 'text', scope: 'student', searchable: true });
  const { body: { id } } = await s.staff.post('/documents', await form(GRADE_CARD));
  const other = await s.as('other@college.example', 'admin');
  const look = async (b) => (await b.get(`/documents/${id}`)).body;
  const [mine, theirs] = [await look(s.staff), await look(other)];
  assert.ok(mine.version);
  assert.equal(mine.version, theirs.version);
  assert.equal((await s.staff.patch(`/documents/${id}`, { ay: '2023-24', version: mine.version })).status, 200);

  const late = await other.patch(`/documents/${id}`, { ay: '2021-22', c_folio: 'F12', version: theirs.version });
  assert.deepEqual([late.status, late.body.stale], [409, true]);
  assert.match(late.body.error, /changed/);
  const now = await look(other);
  assert.equal(now.ay, '2023-24');
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Edit metadata'").n, 1);

  // With the new details in front of them it works, and a change of status is not a change of the details.
  assert.equal((await s.boss.post('/documents/approve', { ids: [id] })).body.approved, 1);
  assert.equal((await other.patch(`/documents/${id}`, { c_folio: 'F12', version: now.version })).status, 200);
  assert.notEqual((await look(other)).version, now.version);                                     // a field added in Masters counts too
  // Two at the same moment: one of them wins.
  const { version } = await look(other);
  const both = await Promise.all([s.staff.patch(`/documents/${id}`, { ay: '2019-20', version }), other.patch(`/documents/${id}`, { ay: '2018-19', version })]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
});

test('% and _ are looked for as they are, and do not find everything', async (t) => {
  const s = await withStaff(t);
  s.db.run("INSERT INTO meta_fields (key, label, type, source, scope, required, searchable, core, position) VALUES ('c_folio', 'Folio', 'text', '', 'student', 0, 1, 0, 99)");
  await s.staff.post('/documents', await form({ ...GRADE_CARD, c_folio: 'half 50% done' }));
  const found = async (query) => (await s.staff.get(`/${query}`)).body.total;
  const nothing = ['documents?name=%25', 'documents?name=a_', 'documents?usn=__', 'documents?x_c_folio=h%25f', 'documents?x_c_folio=5__', 'documents?kw=gr%25card', 'documents?kw=c_e', 'students?q=%25', 'students?q=as_a'];
  for (const query of nothing) assert.equal(await found(query), 0, query);
  for (const query of ['documents?name=AS', 'documents?usn=cs', 'documents?x_c_folio=50%25', 'documents?x_c_folio=HALF', 'documents?kw=cse', 'documents?kw=grade', 'students?q=ASHA', 'students?q=cs001']) assert.equal(await found(query), 1, query);
});

test('a backup can be restored, and old ones are thinned out', async (t) => {
  const s = await withStaff(t);
  const original = await scan();
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD, { file: original }))).body;
  assert.equal(s.backup.due(), true);
  assert.equal((await s.staff.post('/backup')).status, 403);
  assert.equal((await s.boss.post('/backup')).body.ok, 1);
  assert.equal(s.backup.due(), false);
  assert.equal(s.backup.due(new Date(Date.now() + 25 * 3600000)), true);

  const folder = path.join(s.dir, 'backup');
  const snapshot = path.join(folder, readdirSync(folder).find((n) => n.endsWith('.sqlite')));
  const dataDir = path.join(s.dir, 'restored');
  assert.deepEqual(await restore({ snapshot, dataDir }), { documents: 1, missing: 0 });
  await assert.rejects(restore({ snapshot, dataDir }), /already holds data/);
  const db = openDatabase(path.join(dataDir, 'dedms.sqlite'));
  assert.deepEqual(await openFiles(path.join(dataDir, 'files'), path.join(s.dir, 'key')).read(db.get('SELECT file FROM documents WHERE id = ?', Number(id.slice(4))).file), original);
  db.close();

  const names = ['2026-01-01', '2026-01-31', '2026-02-10', '2026-02-11', '2026-02-12'].map((d) => `dedms-${d}T230000.sqlite`);
  assert.deepEqual([...toKeep([...names, 'notes.txt'], { keepDaily: 2, keepMonthly: 2 })].sort(), [names[1], names[3], names[4]]);
});

test('an expired password must be changed, and cloud storage is refused while it does not exist', async (t) => {
  const s = await withStaff(t);
  s.db.run("UPDATE users SET password_changed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", s.staff.id);
  assert.equal((await s.browser().signIn('staff@college.example')).body.user.mustChangePassword, true);
  assert.equal((await s.boss.put('/settings/storage', { mode: 'cloud', capacityGB: 500 })).status, 400);
});
