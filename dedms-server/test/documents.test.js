/* Documents, reports and backup, over HTTP the way the portal uses them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db.js';
import { openFiles } from '../src/files.js';
import { MIGRATIONS } from '../src/schema.js';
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
  const all = (await s.staff.post('/documents', await form({ type: 'CIR', title: 'Makeup examinations', dept: '*' }))).body.id;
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

test('a circular is college-wide only if somebody allowed to says so, and that is on record', async (t) => {
  const s = await withStaff(t);
  const CIR = { type: 'CIR', title: 'Valuation camp' };
  const up = async (who, dept, title = CIR.title) => who.post('/documents', await form({ ...CIR, title, dept }));
  const dept = async (id) => (await s.boss.get(`/documents/${id}`)).body.dept;
  const wide = async () => (await s.boss.get('/audit?action=College-wide')).body.entries.map((e) => [e.target, e.name]);
  for (const d of ['', undefined, '  ']) assert.match((await up(s.staff, d)).body.error, /Department .* is required/, String(d));
  assert.equal((await up(s.staff, 'ZZ')).status, 400);
  assert.equal((await s.staff.post('/documents', await form({ ...GRADE_CARD, dept: '*' }))).status, 400);          // never for a student's document

  await s.boss.put('/permissions/admin/wide', { allowed: false });
  assert.equal((await up(s.staff, '*')).status, 403);
  const { id } = (await up(s.staff, 'EC')).body;
  assert.equal(await dept(id), 'EC');
  assert.equal((await s.staff.patch(`/documents/${id}`, { dept: '*' })).status, 403);
  assert.equal((await s.staff.patch(`/documents/${id}`, { dept: '' })).status, 400);
  assert.equal((await s.staff.patch(`/documents/${id}`, { title: 'Valuation camp, June' })).status, 200);
  assert.equal(await dept(id), 'EC');
  assert.deepEqual(await wide(), []);

  await s.boss.put('/permissions/admin/wide', { allowed: true });
  assert.equal((await s.staff.patch(`/documents/${id}`, { dept: '*' })).status, 200);
  const other = (await up(s.staff, '*', 'Holidays')).body.id;
  assert.deepEqual([await dept(id), await dept(other)], ['', '']);
  assert.deepEqual(await wide(), [[other, 'staff'], [id, 'staff']]);
  await s.boss.put('/permissions/admin/wide', { allowed: false });
  assert.equal((await s.staff.patch(`/documents/${id}`, { title: 'Valuation camp, July' })).status, 200);          // it was already
  assert.equal((await wide()).length, 2);

  // An account limited to a department files circulars there and nowhere else, whatever its role may do.
  await s.boss.put('/permissions/admin/wide', { allowed: true });
  const limited = await s.as('ec@college.example', 'admin', 'EC');
  assert.deepEqual([(await up(limited, '*', 'A')).status, (await up(limited, 'CS', 'A')).status, (await up(limited, 'EC', 'A')).status], [403, 403, 201]);
  for (const body of [{ dept: 'EC' }, { title: 'x' }, { dept: '*' }]) assert.equal((await limited.patch(`/documents/${id}`, body)).status, 403, JSON.stringify(body));   // nor takes one away from the others
});

test('the same title may be used by several departments, but only once in each', async (t) => {
  const s = await withStaff(t);
  const up = async (dept) => (await s.staff.post('/documents', await form({ type: 'CIR', title: 'Valuation camp', dept }, { accepted: false }))).status;
  assert.deepEqual([await up('EC'), await up('CS'), await up('*')], [201, 201, 201]);
  assert.deepEqual([await up('EC'), await up('CS'), await up('*')], [409, 409, 409]);
  const copy = async (who, dept) => (await who.post('/documents/check', { meta: { type: 'CIR', title: 'Valuation camp', dept }, conf: 95 })).body.ok;
  assert.deepEqual([await copy(s.staff, 'EC'), await copy(s.staff, 'ME'), await copy(s.staff, '*')], [false, true, false]);
});

test('circulars that lost their department before are marked for a person to look at', async (t) => {
  const s = await withStaff(t);
  const file = path.join(s.dir, 'old.sqlite');
  const before = new DatabaseSync(file);
  MIGRATIONS.slice(0, 4).forEach((m) => before.exec(m));
  before.exec(`PRAGMA user_version = 4; INSERT INTO users (id, name, email, role, password_hash) VALUES (1, 'a', 'a@b.c', 'super', '');`);
  for (const [id, type, dept] of [[1, 'CIR', ''], [2, 'GC', 'CS']]) before.exec(`INSERT INTO documents (id, type, dept, pages, fmt, size_kb, status, uploaded_at, uploaded_by, file, sha256) VALUES (${id}, '${type}', '${dept}', 1, 'PDF', 1, 'Approved', '', 1, '', '')`);
  before.close();
  const after = openDatabase(file);
  const old = after.all('SELECT * FROM documents').map((d) => d.check_dept);
  after.close();
  assert.deepEqual(old, [1, 0]);

  const ids = [];
  for (const title of ['One', 'Two', 'Three']) ids.push((await s.staff.post('/documents', await form({ type: 'CIR', title, dept: '*' }))).body.id);
  const marked = async () => { const { documents } = (await s.staff.get('/documents?checkDept=1&sort=uploaded&dir=asc')).body; assert.ok(documents.every((d) => d.checkDept)); return documents.map((d) => d.id); };
  assert.deepEqual(await marked(), []);                                                          // chosen just now, so nothing to check
  s.db.run('UPDATE documents SET check_dept = 1');
  assert.deepEqual(await marked(), ids);
  assert.equal((await s.staff.patch(`/documents/${ids[0]}`, { title: 'One more' })).status, 200);
  assert.deepEqual(await marked(), ids);                                                         // the department was not looked at
  assert.equal((await s.staff.patch(`/documents/${ids[0]}`, { dept: 'EC' })).status, 200);
  await s.boss.put('/permissions/admin/wide', { allowed: false });
  assert.equal((await s.staff.patch(`/documents/${ids[1]}`, { dept: '*' })).status, 200);
  assert.deepEqual(await marked(), ids.slice(1));                                                // saying "college-wide" counts only from somebody allowed to
  assert.equal((await s.boss.patch(`/documents/${ids[1]}`, { dept: '*' })).status, 200);
  assert.deepEqual(await marked(), ids.slice(2));
  assert.equal((await s.boss.get(`/audit?action=Edit%20metadata&target=${ids[1]}`)).body.entries[0].detail, '');
  const { version } = (await s.staff.get(`/documents/${ids[2]}`)).body;                          // two people look at the same one: the second is told
  assert.equal((await s.boss.patch(`/documents/${ids[2]}`, { dept: '*', version })).status, 200);
  assert.equal((await s.staff.patch(`/documents/${ids[2]}`, { dept: 'EC', version })).status, 409);
  assert.deepEqual((await s.boss.get(`/audit?action=College-wide&target=${ids[1]}`)).body.entries.map((e) => e.name), ['coe', 'staff']);
});

test('documents can be edited, rejected, archived, restored and deleted by those allowed to', async (t) => {
  const s = await withStaff(t);
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD))).body;
  await s.boss.post('/masters/meta-fields', { label: 'Folio', type: 'text', scope: 'student', searchable: true });
  assert.equal((await s.staff.patch(`/documents/${id}`, { name: 'Rao Asha', c_folio: 'F12' })).status, 200);
  assert.equal((await s.staff.get('/documents?name=rao%20asha&x_c_folio=f1')).body.total, 1);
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
  assert.equal((await s.boss.get('/audit?action=Delete')).body.entries[0].detail, 'Test (GC of 1BM20CS001)');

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
  // Without a version, or with something else in its place, nobody can tell what the change was made on.
  for (const version of [undefined, null, '', 0, true, {}, [now.version], 'x', now.version]) {
    const blind = await s.staff.patch(`/documents/${id}`, { ay: '2001-02', version });
    assert.deepEqual([blind.status, blind.body.stale], [409, true], JSON.stringify(version));
  }
  assert.equal((await look(other)).ay, '2023-24');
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

test('an expired password must be changed, and cloud storage is refused while it does not exist', async (t) => {
  const s = await withStaff(t);
  s.db.run("UPDATE users SET password_changed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", s.staff.id);
  assert.equal((await s.browser().signIn('staff@college.example')).body.user.mustChangePassword, true);
  assert.equal((await s.boss.put('/settings/storage', { mode: 'cloud', capacityGB: 500 })).status, 400);
});

test('a PDF can be opened in the browser itself, by those who may download it, and that is recorded', async (t) => {
  const { staff, viewer, boss, db } = await withStaff(t);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>');
  const ids = [];
  for (const [meta, file] of [[GRADE_CARD, pdf], [{ ...GRADE_CARD, sem: 5 }]]) ids.push((await staff.post('/documents', await form(meta, { file }))).body.id);
  await boss.post('/documents/approve', { ids });
  const shown = await viewer.get(`/documents/${ids[0]}/file?open`);
  assert.deepEqual([shown.status, shown.type, shown.disposition], [200, 'application/pdf', `inline; filename=${ids[0]}.pdf`]);
  assert.ok(shown.bytes.equals(pdf));
  assert.match((await viewer.get(`/documents/${ids[0]}/file`)).disposition, /^attachment/);
  assert.match((await viewer.get(`/documents/${ids[1]}/file?open`)).disposition, /^attachment/);        // a picture
  assert.equal(db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Download' AND target = ?", ids[0]).n, 2);
  db.run("UPDATE role_permissions SET allowed = 0 WHERE role = 'viewer' AND perm = 'download'");
  assert.equal((await viewer.get(`/documents/${ids[0]}/file?open`)).status, 403);
});
