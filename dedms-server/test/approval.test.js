/* Nobody decides on their own upload, unless Settings allow it or a Super Administrator overrides. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADE_CARD, form, withStaff } from './helper.js';

const OWN = /your own upload/;
const OVERRIDE = 'Own upload: Super Administrator override';
const all = () => ({ all: true, before: new Date().toISOString() });
async function setUp(t) {
  const s = await withStaff(t);
  let sem = 0;
  return {
    ...s,
    file: async (who) => { sem += 1; return (await who.post('/documents', await form({ ...GRADE_CARD, sem }))).body.id; },
    status: async (id) => (await s.boss.get(`/documents/${id}`)).body.status,
    logged: async (action, id) => (await s.boss.get(`/audit?action=${action}&target=${id}`)).body.entries.map((e) => e.detail),
  };
}

test('nobody approves or rejects their own upload; somebody else can', async (t) => {
  const s = await setUp(t);
  const other = await s.as('other@college.example', 'admin');
  const [a, b] = [await s.file(s.staff), await s.file(s.staff)];
  const refused = await s.staff.post('/documents/approve', { ids: [a, b] });
  assert.equal(refused.status, 403);
  assert.match(refused.body.error, OWN);
  const kept = await s.staff.post(`/documents/${a}/reject`, { reason: 'Mine' });
  assert.equal(kept.status, 403);
  assert.match(kept.body.error, OWN);
  assert.deepEqual([await s.status(a), await s.status(b)], ['Pending', 'Pending']);

  assert.deepEqual((await other.post('/documents/approve', { ids: [a] })).body, { approved: 1, skipped: 0 });
  assert.equal((await other.post(`/documents/${b}/reject`, { reason: 'Cut off' })).status, 200);
  assert.deepEqual([await s.status(a), await s.status(b)], ['Approved', 'Rejected']);
  assert.deepEqual([await s.logged('Approve', a), await s.logged('Reject', b)], [[''], ['Cut off']]);
});

test('approving several leaves out one\'s own and says how many', async (t) => {
  const s = await setUp(t);
  const other = await s.as('other@college.example', 'admin');
  const [mine, theirs, later] = [await s.file(s.staff), await s.file(other), await s.file(other)];
  assert.deepEqual((await s.staff.post('/documents/approve', { ids: [mine, theirs] })).body, { approved: 1, skipped: 1 });
  assert.deepEqual((await s.staff.post('/documents/approve', all())).body, { approved: 1, skipped: 1 });
  assert.deepEqual([await s.status(mine), await s.status(theirs), await s.status(later)], ['Pending', 'Approved', 'Approved']);
  const again = await s.staff.post('/documents/approve', all());
  assert.deepEqual([again.status, again.body], [200, { approved: 0, skipped: 1 }]);
});

test('a Super Administrator can override for a document they name, never by "all", and it is on record', async (t) => {
  const s = await setUp(t);
  const [a, b] = [await s.file(s.boss), await s.file(s.boss)];
  assert.deepEqual((await s.boss.post('/documents/approve', all())).body, { approved: 0, skipped: 2 });
  assert.deepEqual((await s.boss.post('/documents/approve', { ids: [a] })).body, { approved: 1, skipped: 0 });
  assert.equal((await s.boss.post(`/documents/${b}/reject`, { reason: 'Cut off' })).status, 200);
  assert.deepEqual([await s.status(a), await s.status(b)], ['Approved', 'Rejected']);
  assert.deepEqual([await s.logged('Approve', a), await s.logged('Reject', b)], [[OVERRIDE], [`${OVERRIDE}. Cut off`]]);
  assert.equal((await s.boss.get(`/documents/${b}`)).body.rejectReason, 'Cut off');
});

test('Settings can allow it; a database from before the setting does not', async (t) => {
  const s = await setUp(t);
  const [a, b, c] = [await s.file(s.staff), await s.file(s.staff), await s.file(s.staff)];
  s.db.run("UPDATE settings SET value = json_remove(value, '$.selfApproval') WHERE key = 'security'");
  assert.equal((await s.staff.post('/documents/approve', { ids: [a] })).status, 403);

  const { security } = (await s.boss.get('/settings')).body;
  assert.equal((await s.boss.put('/settings/security', security)).body.selfApproval, false);
  assert.equal((await s.boss.put('/settings/security', { ...security, selfApproval: true })).body.selfApproval, true);
  assert.deepEqual((await s.staff.post('/documents/approve', { ids: [a] })).body, { approved: 1, skipped: 0 });
  assert.equal((await s.staff.post(`/documents/${b}/reject`, { reason: 'Cut off' })).status, 200);
  assert.deepEqual((await s.staff.post('/documents/approve', all())).body, { approved: 1, skipped: 0 });
  assert.deepEqual([await s.logged('Approve', a), await s.logged('Reject', b), await s.logged('Approve', c)], [[''], ['Cut off'], ['']]);
});
