import test from 'node:test';
import assert from 'node:assert/strict';
import { load, loadOrLeave } from '../src/store/enter.js';

globalThis.window = new EventTarget();
const admin = { permissions: { storage: true, approve: true, search: true } };

/** The server's answers by path; a path without one is unreachable. Returns the paths that were asked for. */
function server(answers) {
  const asked = [];
  globalThis.fetch = async (url, { method }) => {
    asked.push(`${method} ${url.slice(4)}`);
    const path = url.slice(4).split('?')[0];
    if (!(path in answers)) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(answers[path]));
  };
  return asked;
}
const all = { '/masters': { departments: ['CS'] }, '/settings': { ocr: 80 }, '/documents': { total: 4 }, '/auth/logout': { ok: true } };
const { '/settings': _, ...noSettings } = all;

test('signing in loads what the account may read, and stays signed in', async () => {
  let asked = server(all);
  assert.deepEqual(await loadOrLeave(admin), { data: { departments: ['CS'], settings: { ocr: 80 } }, pending: 4 });
  assert.ok(!asked.includes('POST /auth/logout'));
  asked = server(all);
  assert.deepEqual(await loadOrLeave({ permissions: { search: true } }), { data: { departments: ['CS'], settings: null }, pending: 0 });
  assert.deepEqual(asked, ['GET /masters']);
  asked = server(all);
  assert.equal(await loadOrLeave({ ...admin, mustChangePassword: true }), null);
  assert.deepEqual(asked, []);
});

test('a sign-in that cannot load signs out on the server too, and says what failed', async () => {
  const asked = server(noSettings);
  await assert.rejects(loadOrLeave(admin), /not responding/);
  assert.equal(asked.at(-1), 'POST /auth/logout');
  server({});                                          // the sign-out fails as well: the first message stands
  await assert.rejects(loadOrLeave(admin), /not responding/);
});

test('a page change that cannot load does not sign out', async () => {
  const asked = server(noSettings);
  await assert.rejects(load(admin), /not responding/);
  assert.ok(!asked.includes('POST /auth/logout'));
});
