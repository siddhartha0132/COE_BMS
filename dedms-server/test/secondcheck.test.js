/* What the trial with stand-ins showed: a scan that fails a check goes to a second person instead of nowhere, and what was
   typed differently from the scan is not called "Verified". And: the list of missing documents, as a report. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { usnParts } from '../src/check.js';
import { halfYears } from '../src/register.js';
import { GRADE_CARD, form, scan, start, withStaff } from './helper.js';

const COMPARE = 'Compare with the scan';
const FAILED = 'Failed a check';
/** Staff as they are at first: without the permission to accept failed checks. */
async function office(t) {
  const s = await withStaff(t);
  await s.boss.put('/permissions/admin/override', { allowed: false });
  const file = async (who, meta, over) => who.post('/documents', await form(meta, { accepted: false, ...over }));
  const doc = async (id) => (await s.boss.get(`/documents/${id}`)).body;
  return { ...s, file, doc, second: await s.as('second@college.example', 'admin') };
}

test('a poor scan can be sent with a reason, and a second person decides after comparing it', async (t) => {
  const s = await office(t);
  assert.equal((await s.file(s.staff, GRADE_CARD, { conf: 40 })).status, 409);                      // not silently
  const up = await s.file(s.staff, GRADE_CARD, { conf: 40, claim: { override: 'Blurred; typed from the paper' } });
  assert.equal(up.status, 201);
  const doc = await s.doc(up.body.id);
  assert.deepEqual([doc.status, doc.xcheck], ['Pending', COMPARE]);
  assert.equal(doc.check, 'Read at only 40% confidence. Reason: Blurred; typed from the paper');
  assert.equal((await s.staff.post('/documents/approve', { ids: [up.body.id] })).status, 403);     // nobody decides on their own upload
  assert.equal((await s.second.post('/documents/approve', { ids: [up.body.id] })).body.approved, 1);
  assert.equal((await s.doc(up.body.id)).xcheck, 'Accepted by hand');
});

test('a card that does not match the register can be sent, but only somebody who may accept failed checks approves it', async (t) => {
  const s = await office(t);
  const up = await s.file(s.staff, { ...GRADE_CARD, name: 'Asha Ramesh Rao' }, { claim: { override: 'The paper has the middle name' } });
  assert.equal(up.status, 201);
  const doc = await s.doc(up.body.id);
  assert.equal(doc.xcheck, FAILED);
  assert.match(doc.check, /“Asha Ramesh Rao”; the register has “Asha Rao”\. Reason: The paper has the middle name/);
  const no = await s.second.post('/documents/approve', { ids: [up.body.id] });
  assert.equal(no.status, 403);
  assert.match(no.body.error, /Super Administrator/);
  assert.equal((await s.doc(up.body.id)).status, 'Pending');
  assert.equal((await s.boss.post('/documents/approve', { ids: [up.body.id] })).body.approved, 1);
  assert.equal((await s.doc(up.body.id)).xcheck, 'Accepted by hand');
});

test('what was typed differently from the scan is marked, and says what the scan had', async (t) => {
  const s = await office(t);
  const read = { type: 'GC', name: 'Asha Ramesh Rao', usn: '1BM20CS001', sem: 6 };
  const renamed = await s.file(s.staff, GRADE_CARD, { fields: read });
  const a = await s.doc(renamed.body.id);
  assert.deepEqual([a.xcheck, a.check], [COMPARE, 'Name: the scan was read as “Asha Ramesh Rao”, entered as “Asha Rao”']);
  const moved = await s.file(s.staff, { ...GRADE_CARD, sem: 5 }, { fields: { ...GRADE_CARD, sem: 4 } });
  assert.match((await s.doc(moved.body.id)).check, /Semester: the scan was read as “4”, entered as “5”/);
  const unread = await s.file(s.staff, { ...GRADE_CARD, sem: 3 }, { fields: { ...GRADE_CARD, sem: undefined } });
  assert.match((await s.doc(unread.body.id)).check, /Semester: not read from the scan, entered as “3”/);
  const same = await s.file(s.staff, { ...GRADE_CARD, sem: 2 }, { fields: { ...GRADE_CARD, sem: 2, name: 'RAO ASHA' } });
  assert.deepEqual([(await s.doc(same.body.id)).xcheck, (await s.doc(same.body.id)).check], ['Verified', '']);
});

test('details changed before approval are no longer "Verified"', async (t) => {
  const s = await office(t);
  const { id } = (await s.file(s.staff, GRADE_CARD)).body;
  assert.equal((await s.staff.patch(`/documents/${id}`, { ay: '2021-22' })).status, 200);
  assert.equal((await s.doc(id)).xcheck, 'Verified');
  assert.equal((await s.staff.patch(`/documents/${id}`, { sem: 5 })).status, 200);
  assert.equal((await s.doc(id)).xcheck, COMPARE);
});

test('marked documents are never approved in a heap', async (t) => {
  const s = await office(t);
  const good = (await s.file(s.staff, GRADE_CARD)).body.id;
  const marked = (await s.file(s.staff, { ...GRADE_CARD, sem: 1 }, { conf: 50, claim: { override: 'Faint' } })).body.id;
  const r = (await s.second.post('/documents/approve', { ids: [good, marked] })).body;
  assert.deepEqual([r.approved, r.marked], [1, 1]);
  assert.equal((await s.second.post('/documents/approve', { all: true, before: new Date(Date.now() + 1000).toISOString() })).body.approved, 0);
  assert.equal((await s.boss.post('/documents/approve', { all: true, before: new Date(Date.now() + 1000).toISOString() })).body.approved, 0);
  assert.equal((await s.doc(marked)).status, 'Pending');
});

test('the scan can be looked at before it is submitted', async (t) => {
  const s = await office(t);
  for (const format of ['png', 'jpeg', 'tiff']) {
    const body = new FormData(); body.append('file', new Blob([await scan(format)]), 'x');
    const r = await s.staff.post('/read/page', body);
    assert.equal(r.status, 200, format);
    assert.match(r.body.page, /^data:image\/jpeg;base64,\/9j\//);
  }
  const body = new FormData(); body.append('file', new Blob([await scan()]), 'x');
  assert.equal((await s.viewer.post('/read/page', body)).status, 403);
});

test('the missing documents are a report: every student, within the department, the same figures as the assistant', async (t) => {
  const s = await withStaff(t);
  const year = new Date().getFullYear() - 4;
  for (let i = 1; i <= 30; i += 1) s.db.run("INSERT INTO students VALUES (?, ?, '', 'CS', 'UG', ?, '')", `1BM33CS${String(i).padStart(3, '0')}`, `Student ${i}`, year);
  s.db.run("INSERT INTO students VALUES ('1BM33EC001', 'Other Dept', '', 'EC', 'UG', ?, '')", year);
  await s.staff.post('/documents', await form({ ...GRADE_CARD, usn: '1BM33CS002', name: 'Student 2', batch: year, sem: 5 }));
  const ask = (q, who = s.staff) => who.get(`/reports/missing?${new URLSearchParams(q)}`);
  const q = { dept: 'CS', batch: year, sem: 5, type: 'GC' };
  const r = (await ask(q)).body;
  assert.deepEqual([r.due, r.students.length, r.students[0].usn, r.students.at(-1).usn], [30, 29, '1BM33CS001', '1BM33CS030']);
  assert.ok(!r.students.some((x) => x.usn === '1BM33CS002'));
  assert.equal((await ask({ ...q, dept: '' })).body.students.length, 30);
  const said = (await s.staff.post('/assistant', { messages: [{ role: 'user', content: `Which CSE students of the ${year} batch are missing the semester 5 grade card?` }] })).body;
  assert.match(said.answer, /^29 of 30 students/);
  assert.equal(said.missing, true);

  const ec = await s.as('ec@college.example', 'admin', 'EC');
  assert.deepEqual((await ask(q, ec)).body.students.map((x) => x.usn), ['1BM33EC001']);             // never another department
  assert.equal((await ask(q, s.viewer)).status, 403);
  for (const bad of [{ ...q, batch: '' }, { ...q, sem: '' }, { ...q, type: 'CIR' }, { ...q, type: 'nothing' }]) assert.equal((await ask(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await ask({ dept: 'CS', batch: year, type: 'DC' })).body.students.length, 30);      // kept once: no semester needed
});

test('whoever must choose a new password is told the rules before trying', async (t) => {
  const s = await start(t);
  s.addUser('new@college.example', 'viewer', { mustChange: 1 });
  const b = s.browser();
  const { user } = (await b.signIn('new@college.example')).body;
  assert.equal(user.passwordRules, 'At least 10 characters, with an upper-case letter, a lower-case letter, a digit and a symbol');
});

test('a semester is expected only once it is over: the odd ones by February, the even ones by August', () => {
  const due = (at) => halfYears(new Date(at)) - 2024 * 2;       // of a student admitted in 2024
  assert.deepEqual(['2024-08-15', '2025-01-15', '2025-02-15', '2025-07-15', '2025-08-15', '2027-01-15', '2027-07-15', '2027-12-15'].map(due), [0, 0, 1, 1, 2, 4, 5, 6]);
});

test('a USN of the last century keeps its year, in the register and in a question', async (t) => {
  assert.deepEqual(['1BM98CS001', '1BM99CS001', '1BM00CS001', '1BM24CS001'].map((usn) => usnParts(usn).batch), [1998, 1999, 2000, 2024]);
  const s = await withStaff(t);
  await s.boss.post('/students/import', 'USN,Name,Department\n1BM98CS001,Old Student,CS', { type: 'text/csv' });
  assert.equal(s.db.get("SELECT batch FROM students WHERE usn = '1BM98CS001'").batch, 1998);
  const { answer } = (await s.staff.post('/assistant', { messages: [{ role: 'user', content: 'How many students are in the 1998 batch?' }] })).body;
  assert.match(answer, /^1 student is/);
});

test('when many upload at once, a scan waits for its turn and is not given back unread', async (t) => {
  const s = await withStaff(t);
  const body = await form(GRADE_CARD);
  s.reader.state.busy = 1;
  const r = await s.staff.post('/read', body);
  assert.deepEqual([r.status, r.body.confidence], [200, 95]);
});

test('a request without a body, with a broken cookie or with a NUL is refused or answered, and is no error of the server', async (t) => {
  const s = await withStaff(t);
  assert.equal((await s.browser().post('/auth/login')).status, 400);
  assert.equal((await s.boss.post('/documents/approve')).status, 400);
  assert.equal((await fetch(`${s.base}/me`, { headers: { cookie: 'dedms_session=%' } })).status, 401);
  assert.equal((await s.boss.get('/documents?name=ab%00cd')).status, 200);
});
