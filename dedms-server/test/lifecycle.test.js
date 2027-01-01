/* What becomes of a document: a newer version replaces it, two people decide on it, and its time runs out. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db.js';
import { searchSql } from '../src/routes/documents.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { GRADE_CARD, form, withStaff } from './helper.js';

const file = async (who, over, claim) => who.post('/documents', await form({ ...GRADE_CARD, ...over }, { accepted: false, claim }));
const approve = (who, ...ids) => who.post('/documents/approve', { ids });
/** A grade card, approved, and who can do what. */
async function one(t) {
  const s = await withStaff(t);
  s.db.run("UPDATE role_permissions SET allowed = 0 WHERE role = 'admin' AND perm = 'override'");
  const { body: { id } } = await file(s.staff);
  await approve(s.boss, id);
  return { ...s, old: id, other: await s.as('other@college.example', 'admin') };
}
const found = async (who, q = '') => (await who.get(`/documents?size=50${q}`)).body.documents.map((d) => d.id);

test('a revaluation card replaces the older one, which stays one click away', async (t) => {
  const s = await one(t);
  const copy = (await s.staff.post('/documents/check', { meta: GRADE_CARD, conf: 95 })).body.checks.find((c) => c.id === 'copy');
  assert.deepEqual([copy.ok, copy.doc], [false, s.old]);
  assert.equal((await file(s.staff)).status, 409);                                                   // without saying so, it is a copy
  assert.equal((await file(s.staff, {}, { replaces: s.old })).status, 400);                          // why?
  const say = { replaces: s.old, replaceReason: 'Revaluation' };
  assert.match((await file(s.staff, { sem: 5 }, say)).body.error, /not the same/);
  assert.equal((await file(s.staff, {}, { ...say, replaces: 'DOC-000999' })).status, 409);
  const { status, body: { id } } = await file(s.staff, {}, say);
  assert.equal(status, 201);
  assert.equal((await file(s.other, {}, say)).status, 409);                                          // one is waiting already
  assert.deepEqual(await found(s.viewer), [s.old]);                                                  // until it is approved

  assert.deepEqual((await approve(s.boss, id, s.old)).body, { approved: 0, skipped: 0, marked: 1 });  // looked at by itself, not with others
  assert.equal((await approve(s.boss, id)).body.approved, 1);
  for (const who of [s.viewer, s.staff, s.boss]) assert.deepEqual(await found(who), [id]);
  assert.deepEqual(await found(s.boss, '&status=Archived'), [s.old]);
  const now = (await s.viewer.get(`/documents/${id}`)).body;
  assert.deepEqual([now.replaces, now.replaceReason, now.versions.map((v) => [v.id, v.current])], [s.old, 'Revaluation', [[id, true], [s.old, false]]]);
  const before = (await s.viewer.get(`/documents/${s.old}`)).body;
  assert.deepEqual([before.status, before.replacedBy], ['Archived', id]);
  assert.equal((await s.viewer.get(`/documents/${s.old}/pages/1`)).status, 200);
  assert.ok(before.activity.some((a) => a.action === 'Replaced' && a.detail === `By ${id}: Revaluation`));
  assert.ok(now.activity.some((a) => a.action === 'Approve' && a.detail.includes(`Replaces ${s.old}`)));

  assert.equal((await s.staff.patch(`/documents/${s.old}`, { ay: '2021-22' })).status, 409);          // history is not rewritten
  assert.match((await s.boss.post(`/documents/${s.old}/restore`)).body.error, new RegExp(`${id} is the current version`));
  const { body: { id: third } } = await file(s.staff, {}, { replaces: id, replaceReason: 'Name corrected' });
  await approve(s.boss, third);
  assert.deepEqual((await s.viewer.get(`/documents/${third}`)).body.versions.map((v) => v.id), [third, id, s.old]);
  await s.boss.del(`/documents/${third}`, { reason: 'Wrong scan' });                                  // the one before is the current one again
  assert.deepEqual(await found(s.viewer), [id]);
  assert.ok((await s.viewer.get(`/documents/${id}`)).body.activity.some((a) => a.action === 'Restore' && a.detail.includes(third)));
});

test('a replacement whose target changed meanwhile, or that was edited to another student, is not approved', async (t) => {
  const s = await one(t);
  const { body: { id } } = await file(s.staff, {}, { replaces: s.old, replaceReason: 'Revaluation' });
  assert.equal((await s.staff.patch(`/documents/${id}`, { ay: '2023-24' })).status, 200);             // it is no copy of the one it replaces
  s.db.run('UPDATE documents SET sem = 7 WHERE id = ?', Number(id.slice(4)));
  assert.match((await approve(s.boss, id)).body.error, /not the same/);
  s.db.run('UPDATE documents SET sem = 6 WHERE id = ?', Number(id.slice(4)));
  await s.boss.post(`/documents/${s.old}/archive`);
  assert.equal((await approve(s.boss, id)).status, 409);
  assert.equal((await s.boss.get(`/documents/${id}`)).body.status, 'Pending');
  await s.boss.post(`/documents/${s.old}/restore`);
  assert.equal((await approve(s.boss, id)).body.approved, 1);
});

test('a type that needs two people is approved by two, and neither is the uploader', async (t) => {
  const s = await one(t);
  const types = (await s.boss.patch('/masters/doc-types/DC', { twoPeople: true })).body.docTypes;
  assert.equal(types.find((x) => x.code === 'DC').twoPeople, true);
  const DC = { type: 'DC', sem: '', ay: '' };
  const { body: { id } } = await file(s.staff, DC);
  const { body: { id: card } } = await file(s.staff, { sem: 5, ay: '2021-22' });
  assert.deepEqual((await s.boss.post('/documents/approve', { all: true, before: new Date().toISOString() })).body, { approved: 1, skipped: 0, marked: 1 });
  assert.ok((await found(s.viewer)).includes(card));
  assert.equal((await approve(s.staff, id)).status, 403);
  assert.deepEqual((await approve(s.other, id)).body, { approved: 0, skipped: 0, checked: 1 });
  const d = (await s.boss.get(`/documents/${id}`)).body;
  assert.deepEqual([d.status, d.checkedBy], ['Pending', 'other']);
  assert.match((await approve(s.other, id)).body.error, /another person/i);
  await s.staff.patch(`/documents/${id}`, { ay: '2022-23' });                                          // edited after the first look: both look again
  assert.equal((await s.boss.get(`/documents/${id}`)).body.checkedBy, null);
  assert.equal((await approve(s.boss, id)).body.checked, 1);
  assert.equal((await approve(s.other, id)).body.approved, 1);
  const acts = (await s.boss.get(`/documents/${id}`)).body.activity.map((a) => a.action);
  assert.deepEqual([acts.filter((a) => a === 'First check').length, acts.filter((a) => a === 'Approve').length], [2, 1]);

  const { body: { id: own } } = await file(s.boss, { ...DC, type: 'PDC' });                            // the override for own uploads does not reach a type that needs two
  await s.boss.patch('/masters/doc-types/PDC', { twoPeople: true });
  assert.equal((await approve(s.boss, own)).status, 403);
  const gone = s.db.get("SELECT id FROM users WHERE email = 'other@college.example'").id;
  assert.equal((await s.boss.del(`/users/${gone}`)).status, 409);
});

test('by default everything is kept; where Masters sets a time, a person deletes what is past it', async (t) => {
  const s = await one(t);
  const { body: { id: recent } } = await file(s.staff, { sem: 5, ay: '2021-22' });
  s.db.run("UPDATE documents SET uploaded_at = '2001-01-01T00:00:00.000Z' WHERE id = ?", Number(s.old.slice(4)));
  assert.deepEqual((await s.boss.get('/documents/expired')).body, []);
  assert.equal((await s.boss.patch('/masters/doc-types/GC', { keepYears: 200 })).status, 400);
  await s.boss.patch('/masters/doc-types/GC', { keepYears: 10 });
  assert.equal((await s.staff.get('/documents/expired')).status, 403);
  const [due] = (await s.boss.get('/documents/expired')).body;
  assert.deepEqual([due.type, due.years, due.n, due.oldest.slice(0, 4)], ['GC', 10, 1, '2001']);
  const scan = path.join(s.dir, 'files', s.db.get('SELECT substr(file, 1, 2) AS d FROM documents WHERE id = ?', Number(s.old.slice(4))).d);
  assert.ok(existsSync(scan));
  assert.equal((await s.boss.post('/documents/expired/delete', { type: 'GC', n: 1, reason: '' })).status, 400);
  assert.equal((await s.boss.post('/documents/expired/delete', { type: 'GC', n: 2, reason: 'Schedule 2027' })).status, 409);      // not what was shown
  assert.equal((await s.boss.post('/documents/expired/delete', { type: 'DC', n: 0, reason: 'Schedule 2027' })).status, 409);
  assert.deepEqual((await s.boss.post('/documents/expired/delete', { type: 'GC', n: 1, reason: 'Schedule 2027' })).body, { deleted: 1 });
  assert.equal((await s.boss.get(`/documents/${s.old}`)).status, 404);
  assert.equal((await s.boss.get(`/documents/${recent}`)).status, 200);
  assert.match((await s.boss.get(`/audit?target=${s.old}`)).body.entries[0].detail, /Kept for 10 years.*Schedule 2027/);
});

test('hiding older versions does not make a search read every document', () => {
  const db = openDatabase(':memory:');
  const { sql, params } = searchSql(db, { user: { role: 'super', dept: '' }, perms: { delete: true }, query: {} });
  const plan = db.all(`EXPLAIN QUERY PLAN SELECT COUNT(*) AS n FROM documents d ${sql}`, ...params).map((x) => x.detail).join('; ');
  assert.match(plan, /SEARCH d USING COVERING INDEX/, plan);
});

test('only one version of a document is current, in whatever order they are archived and restored', async (t) => {
  const s = await one(t);
  const replace = async (old) => { const { body: { id } } = await file(s.staff, {}, { replaces: old, replaceReason: 'Revaluation' }); await approve(s.boss, id); return id; };
  const second = await replace(s.old);
  const third = await replace(second);
  const move = async (id, to) => (await s.boss.post(`/documents/${id}/${to}`)).status;
  const refused = async (id) => { const { status, body } = await s.boss.post(`/documents/${id}/restore`); assert.equal(status, 409, `${id}: ${await found(s.viewer)}`); assert.match(body.error, /is the current version/); };
  await move(third, 'archive');
  assert.equal(await move(s.old, 'restore'), 200);                     // the first again, past the second
  await refused(third);
  await refused(second);
  await move(s.old, 'archive');
  assert.equal(await move(third, 'restore'), 200);
  await refused(s.old);
  assert.deepEqual(await found(s.viewer), [third]);
});

test('deleting a version in the middle keeps the others together', async (t) => {
  const s = await one(t);
  const replace = async (old) => { const { body: { id } } = await file(s.staff, {}, { replaces: old, replaceReason: 'Revaluation' }); await approve(s.boss, id); return id; };
  const second = await replace(s.old);
  const third = await replace(second);
  await s.boss.del(`/documents/${second}`, { reason: 'Wrong scan' });
  assert.deepEqual((await s.boss.get(`/documents/${third}`)).body.versions.map((v) => v.id), [third, s.old]);
  assert.deepEqual(await found(s.boss), [third]);                      // the first stays an older version
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Restore'").n, 0);
  assert.equal((await s.boss.post(`/documents/${s.old}/restore`)).status, 409);
});

test('a card is said to replace the current one, even if an earlier one was archived by hand', async (t) => {
  const s = await one(t);
  await s.boss.post(`/documents/${s.old}/archive`);
  const { body: { id } } = await s.boss.post('/documents', await form(GRADE_CARD, { claim: { override: 'The first scan was unreadable' } }));
  await approve(s.boss, id);
  const { checks } = (await s.staff.post('/documents/check', { meta: GRADE_CARD, conf: 95 })).body;
  assert.equal(checks.find((c) => c.id === 'copy').doc, id);
});

test('a card corrected to another student after approval takes no history with it, and the first student has theirs back', async (t) => {
  const s = await one(t);
  s.db.run("INSERT INTO students VALUES ('1BM20CS002', 'Ravi Nair', 'ravi@college.example', 'CS', 'UG', 2020, '')");
  const { body: { id } } = await file(s.staff, {}, { replaces: s.old, replaceReason: 'Revaluation' });
  await approve(s.boss, id);
  const { body: { id: waiting } } = await file(s.staff, {}, { replaces: id, replaceReason: 'Better scan' });
  const edit = async (over) => (await s.boss.patch(`/documents/${id}`, { version: (await s.boss.get(`/documents/${id}`)).body.version, ...over })).status;
  assert.equal(await edit({ ay: '2021-22' }), 200);
  assert.deepEqual(await found(s.viewer, '&usn=1BM20CS001'), [id]);                       // the same card still
  assert.equal(await edit({ usn: '1BM20CS002', name: 'Ravi Nair' }), 200);
  assert.deepEqual(await found(s.viewer, '&usn=1BM20CS001'), [s.old]);
  assert.deepEqual((await s.viewer.get(`/documents/${id}`)).body.versions.map((v) => v.id), [id]);
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Restore' AND target = ?", s.old).n, 1);
  assert.equal((await approve(s.boss, waiting)).body.approved, 1);                        // it replaces the one that came back
  assert.deepEqual(await found(s.viewer, '&usn=1BM20CS001'), [waiting]);
});

test('a replacement is not stuck when the only older version is deleted, and says what to do when it is archived', async (t) => {
  const s = await one(t);
  const { body: { id } } = await file(s.staff, {}, { replaces: s.old, replaceReason: 'Revaluation' });
  await s.boss.post(`/documents/${s.old}/archive`);
  assert.match((await approve(s.boss, id)).body.error, /restore DOC-000001/);
  await s.boss.del(`/documents/${s.old}`, { reason: 'Wrong scan' });
  assert.equal((await approve(s.boss, id)).body.approved, 1);
});

test('a version that was restored shows the others, but nobody is told of one they may not open', async (t) => {
  const s = await one(t);
  const { body: { id } } = await file(s.staff, {}, { replaces: s.old, replaceReason: 'Revaluation' });
  const shown = async (who) => (await who.get(`/documents/${s.old}`)).body.versions.map((v) => v.id);
  assert.deepEqual(await shown(s.viewer), [s.old]);                                       // the new one waits for approval
  await approve(s.boss, id);
  await s.boss.post(`/documents/${id}/archive`); await s.boss.post(`/documents/${s.old}/restore`);
  assert.deepEqual([await shown(s.boss), await shown(s.viewer)], [[id, s.old], [s.old]]);
});
