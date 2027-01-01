/* What can go wrong is noticed, told to the person named in Settings, and shown on the status card. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit } from '../src/util.js';
import { GRADE_CARD, form, withStaff } from './helper.js';

const hour = 3600000;
const llm = { embedModel: 'test', embed: async (t) => t.map(() => []), problem: async () => (llm.down ? 'Ollama is not running.' : ''), down: false };
/** A healthy portal: last night's backup worked and the reader runs. */
async function calm(t) {
  const s = await withStaff(t, llm);
  llm.down = false;
  audit(s.db, null, 'Backup');
  s.reader.state.ok = true;
  s.db.run("UPDATE settings SET value = json_set(value, '$.diskGB', 0) WHERE key = 'alerts'");    // whatever this computer has
  const names = async () => (await s.watch.signals()).filter((x) => x.text).map((x) => x.id);
  assert.deepEqual(await names(), []);
  return { ...s, names };
}

test('every kind of trouble is noticed', async (t) => {
  const s = await calm(t);
  const only = async (id, text) => { const bad = (await s.watch.signals()).filter((x) => x.text); assert.deepEqual(bad.map((x) => x.id), [id]); assert.match(bad[0].text, text); };
  s.reader.state.ok = false; await only('reader', /reading service/i); s.reader.state.ok = true;
  s.db.run("UPDATE settings SET value = json_set(value, '$.diskGB', 1000000) WHERE key = 'alerts'"); await only('disk', /GB free/); s.db.run("UPDATE settings SET value = json_set(value, '$.diskGB', 0) WHERE key = 'alerts'");
  await s.staff.post('/documents', await form(GRADE_CARD));
  s.db.run("UPDATE settings SET value = json_set(value, '$.capacityGB', 0.000001) WHERE key = 'storage'"); await only('storage', /% full/); s.db.run("UPDATE settings SET value = json_set(value, '$.capacityGB', 500) WHERE key = 'storage'");
  audit(s.db, null, 'Account locked', { target: 'user:3' }); await only('logins', /1 account was locked/);
  llm.down = true; assert.deepEqual(await s.names(), ['logins']);                       // nobody uses the assistant, so nobody is told
  audit(s.db, null, 'Ask'); assert.deepEqual(await s.names(), ['logins', 'assistant']); llm.down = false;
});

test('twenty wrong passwords in an hour are noticed even if no account is locked', async (t) => {
  const s = await calm(t);
  for (let i = 0; i < 19; i += 1) audit(s.db, null, 'Sign-in failed');
  assert.deepEqual(await s.names(), []);
  audit(s.db, null, 'Sign-in failed');
  assert.deepEqual(await s.names(), ['logins']);
});

test('a backup that failed and one that never came are both noticed', async (t) => {
  const s = await calm(t);
  assert.match((await s.watch.signals(new Date(Date.now() + 27 * hour))).find((x) => x.id === 'backup').text, /No backup since/);
  audit(s.db, null, 'Backup failed', { detail: 'ENOSPC' });
  assert.match((await s.watch.signals()).find((x) => x.id === 'backup').text, /failed: ENOSPC/);
});

test('a scan or a question that takes too long is noticed while it lasts', async (t) => {
  const s = await calm(t);
  let done;
  const slow = s.watch.during('reading', () => new Promise((ok) => { done = ok; }));
  assert.deepEqual(await s.names(), []);
  assert.match((await s.watch.signals(new Date(Date.now() + 4 * 60000))).find((x) => x.id === 'reading').text, /1 scan.*4 minutes/);
  await s.watch.check(new Date(Date.now() + 4 * 60000));                                 // no second look: it is given up after 5 minutes
  assert.match(s.db.get("SELECT detail FROM audit WHERE action = 'Alert'").detail, /1 scan/);
  done('read');
  assert.equal(await slow, 'read');
  assert.equal((await s.watch.signals(new Date(Date.now() + 4 * 60000))).find((x) => x.id === 'reading').text, '');
  await assert.rejects(s.watch.during('asking', () => Promise.reject(new Error('no'))));
  assert.equal((await s.watch.signals(new Date(Date.now() + 9 * 60000))).find((x) => x.id === 'asking').text, '');
});

test('the named person is told once when it starts, every day while it lasts, and when it is over', async (t) => {
  const s = await calm(t);
  const set = (b) => s.boss.put('/settings/alerts', b);
  assert.equal((await s.staff.put('/settings/alerts', { email: 'x@college.example', diskGB: 1 })).status, 403);
  assert.equal((await set({ email: 'not an address', diskGB: 1 })).status, 400);
  assert.equal((await set({ email: 'it@college.example', diskGB: 1 })).status, 200);
  s.mail.length = 0;
  s.reader.state.ok = false;
  await s.watch.check(); assert.equal(s.mail.length, 0);                                // one bad minute is a restart, not trouble
  await s.watch.check(); await s.watch.check();
  assert.deepEqual(s.mail.map((m) => m.to), ['it@college.example']);
  assert.match(s.mail[0].text, /reading service/i);
  await s.watch.check(new Date(Date.now() + 25 * hour)); assert.ok(s.mail.length >= 2);
  s.reader.state.ok = true; s.mail.length = 0;
  await s.watch.check(); assert.match(s.mail[0].subject, /over/i);
  const log = s.db.all("SELECT action, detail FROM audit WHERE action LIKE 'Alert%' ORDER BY id");
  assert.equal(log[0].action, 'Alert'); assert.match(log[0].detail, /it@college\.example/); assert.ok(log.some((a) => a.action === 'Alert over'));
});

test('without an address or a mail server it is still on record, and a mail that fails is tried again', async (t) => {
  const s = await calm(t);
  s.mail.length = 0;
  s.reader.state.ok = false;
  await s.watch.check(); await s.watch.check();
  assert.equal(s.mail.length, 0);
  assert.match(s.db.get("SELECT detail FROM audit WHERE action = 'Alert'").detail, /nobody was emailed/);
  await s.boss.put('/settings/alerts', { email: 'it@college.example', diskGB: 1 });
  s.mail.broken = true; await s.watch.check(); assert.equal(s.mail.length, 0);
  s.mail.broken = false; await s.watch.check(); assert.equal(s.mail.length, 1);          // and told now that there is an address
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Alert'").n, 2);
});

test('the status card is for those who run the system, and the health address tells strangers nothing more', async (t) => {
  const s = await calm(t);
  assert.equal((await s.viewer.get('/status')).status, 403);
  const { body } = await s.boss.get('/status');
  assert.deepEqual(body.signals.map((x) => x.id), ['backup', 'disk', 'storage', 'reader', 'reading', 'logins', 'emergency', 'assistant', 'asking']);
  assert.ok(body.signals.every((x) => x.name && x.text === ''));
  audit(s.db, null, 'Account locked', { target: 'user:3' });
  const health = (await s.browser().get('/health')).body;
  assert.deepEqual(health, { ok: true, problems: [] });
});

test('a mail server that hangs does not make the next check tell it again', async (t) => {
  const s = await calm(t);
  await s.boss.put('/settings/alerts', { email: 'it@college.example', diskGB: 0 });
  s.reader.state.ok = false;
  await s.watch.check();
  s.mail.length = 0;
  let free;
  s.mail.wait = new Promise((ok) => { free = ok; });
  const first = s.watch.check();
  const second = s.watch.check();
  setTimeout(free, 100);
  await Promise.all([first, second]);
  assert.equal(s.mail.length, 1);
  assert.equal(s.db.get("SELECT COUNT(*) AS n FROM audit WHERE action = 'Alert'").n, 1);
  await s.watch.check(new Date(Date.now() + 25 * hour)); assert.ok(s.mail.length >= 2);      // and the checks go on
});

test('the alerts on the Dashboard do not read the whole audit log', async (t) => {
  const s = await calm(t);
  s.db.tx(() => s.db.run("INSERT INTO audit (at, actor, action) WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200000) SELECT '2026-01-01T00:00:00.000Z', 'system', 'View' FROM n"));
  const from = performance.now();
  for (let i = 0; i < 20; i += 1) s.watch.forUser({ storage: true });
  assert.ok(performance.now() - from < 200, `${performance.now() - from} ms`);           // 20 whole readings take above 400
});
