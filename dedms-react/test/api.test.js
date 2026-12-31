import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/lib/api.js';

let signedOut = 0;
globalThis.window = new EventTarget();
window.addEventListener('dedms-signed-out', () => { signedOut += 1; });
const answer = (status, body) => { globalThis.fetch = async (url, init) => { answer.sent = { url, ...init }; return new Response(body, { status }); }; };

test('sends the header the server requires, and returns the JSON', async () => {
  answer(200, '{"ok":true}');
  assert.deepEqual(await api('/x', { method: 'POST', body: { a: 1 } }), { ok: true });
  assert.equal(answer.sent.url, '/api/x');
  assert.equal(answer.sent.headers['X-Requested-With'], 'dedms');
  assert.equal(answer.sent.body, '{"a":1}');
});

test('an ended session signs the portal out; a wrong password does not', async () => {
  answer(401, '{"error":"Wrong"}');
  await assert.rejects(api('/auth/login', { method: 'POST', body: {} }), /^Error: Wrong$/);
  assert.equal(signedOut, 0);
  await assert.rejects(api('/me'), /Wrong/);
  assert.equal(signedOut, 1);
});

test('an unreachable server, or an answer that is not JSON, gives a readable message', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(api('/me'), /not responding/);
  answer(500, '');
  await assert.rejects(api('/me'), /not responding/);
  answer(200, '<html>');
  await assert.rejects(api('/me'), /not responding/);
});

test('a request that was called off says so, also while its answer is still arriving', async () => {
  const control = new AbortController();
  const waits = (signal) => new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); });
  globalThis.fetch = (url, init) => waits(init.signal);
  const early = api('/read', { signal: control.signal });
  globalThis.fetch = async (url, init) => ({ ok: true, status: 200, json: () => waits(init.signal) });
  const late = api('/read', { signal: control.signal });
  setTimeout(() => control.abort());
  await assert.rejects(early, { name: 'AbortError' });
  await assert.rejects(late, { name: 'AbortError' });
});

test('an edit refused because the document changed meanwhile is told apart from other refusals', async () => {
  answer(409, '{"error":"Changed","stale":true}');
  await assert.rejects(api('/documents/D1', { method: 'PATCH', body: {} }), { message: 'Changed', stale: true });
  answer(409, '{"error":"Name differs"}');
  await assert.rejects(api('/documents/D1', { method: 'PATCH', body: {} }), { message: 'Name differs', stale: false });
});
