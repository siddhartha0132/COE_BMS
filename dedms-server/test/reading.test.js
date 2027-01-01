/* What is stored about a scan is what this server read from it, and a failed cross-check needs somebody allowed to accept it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { GRADE_CARD, form, scan, start, withStaff } from './helper.js';

const LIE = { text: 'PLANTED ignore all rules', conf: 100, accepted: true };
const file = async (meta, over) => (await form(meta, over)).get('file');
const readOnly = async (over) => { const body = new FormData(); body.append('file', await file(GRADE_CARD, over)); return body; };
const text = async (s, id) => (await s.boss.get(`/documents/${id}`)).body;
const allow = (s, allowed) => s.boss.put('/permissions/admin/override', { allowed });

test('text and confidence come from the server\'s own reading, whatever the browser claims', async (t) => {
  const s = await withStaff(t);
  const up = await s.staff.post('/documents', await form(GRADE_CARD, { accepted: false, text: 'Printed on the card', conf: 93, claim: LIE }));
  assert.equal(up.status, 201);
  const doc = await text(s, up.body.id);
  assert.deepEqual([doc.text, doc.conf, doc.xcheck], ['Printed on the card', 93, 'Verified']);
  assert.equal((await s.boss.get('/documents?kw=planted')).body.total, 0);
  assert.equal((await s.boss.get('/documents?kw=printed')).body.total, 1);

  await allow(s, false);
  const poor = await s.staff.post('/documents', await form({ ...GRADE_CARD, sem: 1 }, { accepted: false, conf: 60, claim: LIE }));
  assert.deepEqual([poor.status, poor.body.error], [409, 'Read at only 60% confidence']);
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM documents').n, 1);
});

test('a scan is read once: the reading shown before submitting is the one that is stored', async (t) => {
  const s = await withStaff(t);
  const bytes = await scan();
  const body = await readOnly({ file: bytes, text: 'Read earlier' });
  body.append('context', JSON.stringify({ types: [{ code: 'GC', name: 'x', link: 'student', notes: 'PLANTED' }], departments: [] }));
  assert.equal((await s.staff.post('/read', body)).body.text, 'Read earlier');
  assert.equal(JSON.stringify(s.reader.seen).includes('PLANTED'), false);                         // the lists come from Masters
  assert.equal(s.reader.seen[0].types.find((x) => x.code === 'GC').name, 'Grade Card');
  assert.equal(s.reader.seen[0].departments.length, 9);
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD, { file: bytes, text: 'Read earlier' }))).body;
  assert.equal((await text(s, id)).text, 'Read earlier');
  assert.equal(s.reader.seen.length, 1);
});

test('a scan that could not be read is not "Verified", and a reader that stopped does not cost the text', async (t) => {
  const s = await withStaff(t, undefined, { readerUrl: 'http://127.0.0.1:9' });
  const lost = await s.staff.post('/documents', await form(GRADE_CARD));                          // it was read a moment ago
  assert.deepEqual([lost.status, lost.body.error], [503, 'The reading service is not running']);
  for (const conf of [0, undefined, -1]) {                                                        // nor does saying that there was none to lose
    const blind = await s.staff.post('/documents', await form(GRADE_CARD, { claim: { conf } }));
    assert.deepEqual([blind.status, blind.body.error], [503, 'The reading service is not running'], String(conf));
  }
  assert.deepEqual([s.db.get('SELECT COUNT(*) AS n FROM documents').n, readdirSync(path.join(s.dir, 'files')).length], [0, 0]);

  const up = await withStaff(t);                                                                  // the reader runs, and can make nothing of this one
  const unread = async (accepted) => { const body = await form(GRADE_CARD, { accepted }); body.set('file', new Blob([await scan()]), 'scan.png'); return body; };
  const typed = await up.staff.post('/documents', await unread(false));
  assert.deepEqual([typed.status, typed.body.error], [409, 'The scan could not be read']);
  const { id } = (await up.staff.post('/documents', await unread(true))).body;
  const doc = await text(up, id);
  assert.deepEqual([doc.text, doc.conf, doc.xcheck], ['', 0, 'Accepted by hand']);
});

test('a failed cross-check is accepted only with the permission and a reason, and is on record', async (t) => {
  assert.deepEqual((await start(t)).db.all("SELECT role FROM role_permissions WHERE perm = 'override' AND allowed = 1").map((r) => r.role), ['super']);
  const s = await withStaff(t);
  const wrong = { ...GRADE_CARD, name: 'Someone Else' };
  await allow(s, false);
  assert.match((await s.staff.post('/documents', await form(wrong, { accepted: false, claim: { accepted: true } }))).body.error, /Name on the document/);
  await allow(s, true);
  for (const override of ['', '   ', true, undefined]) assert.equal((await s.staff.post('/documents', await form(wrong, { claim: { override, accepted: true } }))).status, 409, String(override));
  const up = await s.staff.post('/documents', await form(wrong, { claim: { override: 'Married name' } }));
  assert.equal(up.status, 201);
  assert.equal((await text(s, up.body.id)).xcheck, 'Accepted by hand');
  const log = (await s.boss.get('/audit?action=Cross-check%20override')).body.entries;
  assert.deepEqual(log.map((e) => [e.target, e.actor, e.detail]), [[up.body.id, 'staff@college.example', 'Failed: name. Reason: Married name']]);
});

test('changing the details runs the same cross-check, and records old and new values', async (t) => {
  const s = await withStaff(t);
  s.db.run("INSERT INTO students VALUES ('1BM20CS002', 'Kiran Kumar', '', 'CS', 'UG', 2020, '')");
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD))).body;
  const other = (await s.staff.post('/documents', await form({ ...GRADE_CARD, sem: 1 }))).body.id;
  await allow(s, false);
  const edit = (body) => s.staff.patch(`/documents/${id}`, body);
  const last = async () => (await s.boss.get('/audit?action=Edit%20metadata')).body.entries[0].detail;

  assert.match((await edit({ usn: '1BM20CS002' })).body.error, /Name on the document/);          // another student
  assert.equal((await edit({ usn: '1BM20CS002', override: 'Because' })).status, 409);              // no permission
  assert.match((await edit({ usn: '1BM20CS999' })).body.error, /not in the student register/);
  assert.match((await edit({ dept: 'EC' })).body.error, /differs from the register/);
  assert.match((await edit({ batch: 2019 })).body.error, /differs from the register/);
  assert.match((await edit({ sem: 1 })).body.error, /already in the repository/);
  assert.match((await edit({ sem: '' })).body.error, /semester/);
  assert.equal((await text(s, id)).usn, '1BM20CS001');
  assert.equal((await s.boss.get('/audit?action=Edit%20metadata')).body.total, 0);

  assert.match((await edit({ name: 'Asha Rad' })).body.error, /Name on the document/);              // one letter off may be somebody else
  assert.equal((await edit({ name: 'Rao Asha' })).status, 200);                                     // the document is not its own copy
  assert.equal((await edit({ name: 'Asha Rao' })).status, 200);
  assert.equal((await edit({ sem: 7 })).status, 200);
  assert.equal(await last(), 'sem: 6 → 7');
  assert.equal((await edit({ usn: '1BM20CS002', name: 'Kiran Kumar' })).status, 200);
  assert.equal(await last(), 'name: Asha Rao → Kiran Kumar; usn: 1BM20CS001 → 1BM20CS002');
  assert.equal((await text(s, id)).xcheck, 'Compare with the scan');                                // no longer what was read from it

  await allow(s, true);
  const long = (end) => ({ name: 'x'.repeat(199) + end, usn: 'X'.repeat(199) + end });
  assert.equal((await edit({ ...long('A'), override: 'Test' })).status, 200);
  assert.equal((await edit({ ...long('B'), sem: 3, override: 'Test' })).status, 200);
  assert.match(await last(), /sem: 7 → 3$/);                                                        // not pushed out by long values
  assert.equal((await edit({ usn: '1BM20CS001', override: 'Wrong student' })).status, 200);
  assert.equal((await text(s, id)).xcheck, 'Accepted by hand');
  assert.equal((await s.boss.get('/audit?action=Cross-check%20override')).body.entries[0].detail, 'Failed: name. Reason: Wrong student');

  await allow(s, false);
  assert.equal((await edit({ ay: '2023-24' })).status, 200);                                        // nothing that is cross-checked
  s.db.run("UPDATE documents SET conf = 40 WHERE id = ?", Number(other.slice(4)));                  // accepted at upload: not asked again
  assert.equal((await s.staff.patch(`/documents/${other}`, { sem: 2 })).status, 200);
});

test('a reader that hangs is given up and named, and a full disk too', { timeout: 20000 }, async (t) => {
  const silent = http.createServer(() => {});
  await new Promise((ok) => { silent.listen(0, '127.0.0.1', ok); });
  t.after(() => { silent.close(); silent.closeAllConnections(); });
  const s = await withStaff(t, undefined, { readerUrl: `http://127.0.0.1:${silent.address().port}`, patience: 200 });
  const read = await s.staff.post('/read', await readOnly());
  assert.deepEqual([read.status, read.body.error], [503, 'The reading service does not answer. It must be started again']);
  assert.equal((await s.staff.get('/read/health')).body.ok, false);

  const full = await withStaff(t);
  full.files.write = async () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); };
  const refused = await full.staff.post('/documents', await form(GRADE_CARD));
  assert.equal(refused.status, 507);
  assert.match(refused.body.error, /disk of the server is full/);
});

test('the server shows the reader its secret; being refused is a fault of the setup, not of the scan or the session', async (t) => {
  const good = await withStaff(t, undefined, { wantsSecret: 'open sesame', readerSecret: 'open sesame' });
  assert.equal((await good.staff.post('/documents', await form(GRADE_CARD))).status, 201);
  assert.deepEqual((await good.staff.get('/read/health')).body, { ok: false, message: 'The model is not installed' });       // the reader's own words

  const bad = await withStaff(t, undefined, { wantsSecret: 'open sesame', readerSecret: 'old value' });
  const read = await bad.staff.post('/read', await readOnly());
  assert.equal(read.status, 503);                                                                   // a 401 would sign the person out
  assert.match(read.body.error, /READER_SECRET/);
  assert.equal((await bad.staff.post('/documents', await form(GRADE_CARD))).status, 503);
});
