/* Who looked at what, what is shown to whom, and printed copies that can be traced and checked. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADE_CARD, form, withStaff } from './helper.js';

test('everything that was done with one student\'s documents can be listed, also after they are gone', async (t) => {
  const s = await withStaff(t);
  s.db.run("INSERT INTO students VALUES ('1BM20CS002', 'Ravi Nair', 'ravi@college.example', 'CS', 'UG', 2020, '')");
  const { body: { id } } = await s.staff.post('/documents', await form(GRADE_CARD));
  const { body: { id: other } } = await s.staff.post('/documents', await form({ ...GRADE_CARD, usn: '1BM20CS002', name: 'Ravi Nair' }));
  await s.boss.post('/documents/approve', { ids: [id, other] });
  await s.viewer.get(`/documents/${id}`); await s.viewer.get(`/documents/${id}/file`); await s.viewer.get(`/documents/${other}`);
  s.db.run("INSERT INTO audit (at, actor, action, detail) VALUES ('2026-01-01', 'viewer@college.example', 'Ask', ?)", `Grade cards? (${id}, ${other})`);
  const about = async (x, more = '') => (await s.boss.get(`/audit?about=${x}${more}`)).body.entries;
  assert.deepEqual((await about('1bm20cs001', '&action=opened')).map((a) => a.action).sort(), ['Ask', 'Download', 'View']);
  assert.ok((await about(id)).some((a) => a.action === 'Upload'));
  assert.ok((await about('1BM20CS001')).every((a) => a.target === id || a.detail.includes(id) || a.detail.includes('1BM20CS001')));
  await s.boss.del(`/documents/${id}`, { reason: 'Test' });
  assert.ok((await about('1BM20CS001')).some((a) => a.action === 'Delete' && /Test/.test(a.detail)));
  assert.equal((await s.boss.get('/audit?about=1BM20CS00_')).body.total, 0);              // no wildcards
});

test('reports, lists and the audit log do not carry the students\' email addresses', async (t) => {
  const s = await withStaff(t);
  const { body: { id } } = await s.staff.post('/documents', await form(GRADE_CARD));
  await s.boss.post('/documents/approve', { ids: [id] });
  for (const at of ['/dashboard', '/reports', '/reports/missing?type=GC&sem=5&batch=2020&dept=CS', '/documents', '/audit?about=1BM20CS001']) {
    const { status, body } = await s.boss.get(at);
    assert.deepEqual([status, JSON.stringify(body).includes('asha@college.example')], [200, false], at);
  }
});

test('a print says who, when and which, with a code that only the right scan has', async (t) => {
  const s = await withStaff(t);
  const { body: { id } } = await s.staff.post('/documents', await form(GRADE_CARD));
  const { body: { id: other } } = await s.staff.post('/documents', await form({ ...GRADE_CARD, sem: 5 }));
  const { status, body } = await s.staff.post(`/documents/${id}/print`);
  assert.equal(status, 200);
  assert.deepEqual([body.id, body.by], [id, 'staff']);
  assert.ok(Math.abs(Date.parse(body.at) - Date.now()) < 5000);
  assert.match(body.code, /^[0-9a-f]{16}$/);
  assert.equal((await s.boss.get(`/documents/${id}`)).body.code, body.code);
  assert.notEqual((await s.boss.get(`/documents/${other}`)).body.code, body.code);
  const log = s.db.get("SELECT at, detail FROM audit WHERE action = 'Print'");
  assert.equal(log.at, body.at);                                                         // the paper leads to the entry
});

test('looking up a student with many documents takes no longer than with one', async (t) => {
  const s = await withStaff(t);
  s.db.run("INSERT INTO documents (type, pages, fmt, size_kb, status, uploaded_at, uploaded_by, file, sha256, usn) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60) SELECT 'GC', 1, 'PDF', 1, 'Approved', '2026-01-01', ?, 'f' || i, 's' || i, '1BM20CS001' FROM n", s.db.get('SELECT id FROM users').id);
  s.db.tx(() => s.db.run("INSERT INTO audit (at, actor, action, target) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000) SELECT '2026-01-01T00:00:00.000Z', 'system', 'View', 'DOC-' || (900000 + i) FROM n"));
  const time = async (x) => { const from = performance.now(); assert.equal((await s.boss.get(`/audit?about=${x}`)).status, 200); return performance.now() - from; };
  await time('1BM20CS009');
  const [none, sixty] = [await time('1BM20CS009'), await time('1BM20CS001')];
  assert.ok(sixty < none * 4 + 100, `${none} ms and ${sixty} ms`);
});
