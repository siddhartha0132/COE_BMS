/* Importing the student register: what a dirty file does, the preview, and taking an import back. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { withStaff } from './helper.js';

const CSV = { type: 'text/csv' };
const DIRTY = [
  'USN,Student Name,Branch,Email,Batch,Programme,Status',
  '1BM23CS001,Asha Rao,CSE,asha@college.example,2023,UG,Studying',
  '1bm23cs002 ,  Ravi   Kumar ,cse,RAVI@COLLEGE.EXAMPLE,2023,ug,Graduated',
  '1BM23EC007,आशा शर्मा,ECE,,2023,,',
  '1BM23ME009,Kiran Patil,Mech,,23/08/2023,B.Tech,',             // none of these three is known
  '1BM23CS010,Nisha Menon,CS,not-an-address,2023,,',
  '1BM23CS011,??? ????,CS,,2023,,',                               // Hindi, saved by Excel as plain CSV
  '1BM23CS012,à¤†à¤¶à¤¾,CS,,2023,,',                              // Hindi, opened as the wrong encoding and saved again
].join('\r\n');
const all = (s) => s.db.all('SELECT * FROM students ORDER BY usn');
const last = async (b) => (await b.get('/students/imports/last')).body.last;

test('nothing in a dirty register is changed or guessed without saying so', async (t) => {
  const s = await withStaff(t);
  const r = (await s.boss.post('/students/import', DIRTY, CSV)).body;
  assert.deepEqual([r.added, r.updated, r.unchanged, r.skipped], [5, 0, 0, 2]);
  assert.deepEqual(r.problems.map((p) => [p.line, /letters were lost/.test(p.reason)]), [[7, true], [8, true]]);
  const said = (line) => r.doubtful.filter((d) => d.line === line).map((d) => d.reason).join(' ');
  assert.match(said(5), /department "Mech" is not in Masters.*ME/);
  assert.match(said(5), /batch "23\/08\/2023".*2023/);
  assert.match(said(5), /program "B\.Tech".*UG/);
  assert.match(said(6), /email "not-an-address"/);
  assert.deepEqual([2, 3, 4].map(said), ['', '', '']);
  assert.deepEqual(r.ignored, ['status']);
  assert.equal(s.db.get("SELECT email FROM students WHERE usn = '1BM23CS010'").email, '');
  const twice = await s.boss.post('/students/import', 'USN,Name,Dept,Name\n1BM23CS001,Asha Rao,CS,Ravi\n', CSV);
  assert.equal(twice.status, 400);
  assert.match(twice.body.error, /two columns/);
});

test('a preview changes nothing, and says what the import then does', async (t) => {
  const s = await withStaff(t);
  const before = all(s);
  const csv = 'usn,name,dept\n1BM20CS001,Asha R Rao,EC\n1BM23CS001,Ravi Kumar,CS\n,No Usn,CS\n';
  const seen = (await s.boss.post('/students/import?preview=1', csv, CSV)).body;
  assert.deepEqual([seen.added, seen.updated, seen.skipped, seen.total], [1, 1, 1, 2]);              // `total`: how many there would be
  assert.deepEqual(seen.changes, [{ line: 2, usn: '1BM20CS001', what: 'name "Asha Rao" → "Asha R Rao", department "CS" → "EC"' }]);
  assert.deepEqual(all(s), before);
  assert.equal(await last(s.boss), null);
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Register import'").n, 0);
  const done = (await s.boss.post('/students/import', csv, CSV)).body;
  assert.deepEqual([done.added, done.updated, done.skipped, done.total], [1, 1, 1, 2]);
  const again = (await s.boss.post('/students/import', csv, CSV)).body;
  assert.deepEqual([again.added, again.updated, again.unchanged], [0, 0, 1 + 1]);
});

test('an import is taken back completely, the latest one first', async (t) => {
  const s = await withStaff(t);
  const zero = all(s);
  await s.boss.post('/students/import', 'usn,name,dept\n1BM23CS001,Ravi Kumar,CS\n', CSV);
  const one = all(s);
  const first = await last(s.boss);
  await s.boss.post('/students/import', 'usn,name,dept\n1BM23CS001,Wrong,EC\n1BM20CS001,Wrong,EC\n1BM23EC001,Wrong,EC\n', CSV);
  const second = await last(s.boss);
  assert.deepEqual([second.added, second.updated, second.by], [1, 2, 'coe']);
  await s.boss.post('/students/import', 'usn,name,dept\n1BM23EC001,Wrong,EC\n', CSV);                 // changed nothing, so there is nothing to take back
  assert.equal((await last(s.boss)).id, second.id);
  assert.equal((await s.viewer.post(`/students/imports/${second.id}/undo`)).status, 403);
  assert.equal((await s.boss.post(`/students/imports/${first.id}/undo`)).status, 409);
  const undone = await s.boss.post(`/students/imports/${second.id}/undo`);
  assert.deepEqual([undone.status, undone.body.removed, undone.body.restored], [200, 1, 2]);
  assert.deepEqual(all(s), one);
  assert.equal((await s.boss.post(`/students/imports/${second.id}/undo`)).status, 409);
  await s.boss.post(`/students/imports/${first.id}/undo`);
  assert.deepEqual(all(s), zero);
  assert.equal(await last(s.boss), null);
  assert.deepEqual(s.db.all("SELECT detail FROM audit WHERE action = 'Register import' ORDER BY id DESC LIMIT 1")[0].detail, 'Import 1 taken back: 1 removed, 0 restored');
});

test('someone limited to a department takes back only the imports of that department', async (t) => {
  const s = await withStaff(t);
  s.db.run("UPDATE role_permissions SET allowed = 1 WHERE role = 'admin' AND perm = 'masters'");
  const ec = await s.as('ec@college.example', 'admin', 'EC');
  await s.boss.post('/students/import', 'usn,name,dept\n1BM23CS001,Ravi Kumar,CS\n', CSV);
  const { id } = await last(s.boss);
  assert.equal(await last(ec), null);
  assert.equal((await ec.post(`/students/imports/${id}/undo`)).status, 409);
  await ec.post('/students/import', 'usn,name,dept\n1BM23EC001,Priya Hegde,EC\n', CSV);
  assert.equal((await ec.post(`/students/imports/${(await last(ec)).id}/undo`)).status, 200);
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM students').n, 2);
});
