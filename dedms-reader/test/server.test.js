/* The service over HTTP: each test starts the real server as its own process, with only the settings given here. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { CARD, pdf } from './pdf.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = 'a secret for the tests';
const KNOWN = { 'x-reader-secret': SECRET };
const run = (env) => {
  const child = spawn(process.execPath, ['src/server.js'], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PORT: '0', READER_SECRET: SECRET, ...env } });
  child.out = '';
  [child.stdout, child.stderr].forEach((s) => s.on('data', (d) => { child.out += d; }));
  return child;
};
/** Resolves to the running server's address, taken from its first line. */
async function start(t, env = {}) {
  const child = run(env);
  t.after(() => child.kill());
  while (!/:(\d+) /.test(child.out)) {
    if (child.exitCode !== null) throw new Error(`It did not start: ${child.out}`);
    await new Promise((ok) => { setTimeout(ok, 20); });
  }
  return `http://127.0.0.1:${child.out.match(/:(\d+) /)[1]}`;
}

const context = JSON.stringify({ types: [{ code: 'GC', name: 'Grade Card', link: 'student' }], departments: [{ code: 'CS', name: 'Computer Science' }] });
const blank = await sharp({ create: { width: 60, height: 60, channels: 3, background: 'white' } }).png().toBuffer();
const form = (file = blank) => { const f = new FormData(); f.append('file', new Blob([file])); f.append('context', context); return f; };
const read = (url, headers = KNOWN) => fetch(`${url}/read`, { method: 'POST', body: form(), headers });
const health = (url, headers = KNOWN) => fetch(`${url}/health`, { headers });

/** A /read sent by hand, in chunks and without a content-length. `answer` is there as soon as the server gives one. */
async function byHand(url) {
  const sent = new Response(form());
  const req = http.request(`${url}/read`, { method: 'POST', headers: { 'content-type': sent.headers.get('content-type'), ...KNOWN } });
  req.on('error', () => {});
  const answer = once(req, 'response').then(async ([res]) => { let body = ''; for await (const d of res) body += d; return { status: res.statusCode, body: JSON.parse(body) }; });
  answer.catch(() => {});
  return { req, answer, body: Buffer.from(await sent.arrayBuffer()) };
}

test('a body without a length is cut off at the limit, before all of it was sent', { timeout: 20000 }, async (t) => {
  const url = await start(t, { READER_MAX_FILE_MB: '1' });
  const { req, answer } = await byHand(url);
  let answered = false;
  answer.then(() => { answered = true; });
  let mb = 0;
  for (; mb < 200 && !answered; mb += 1) {
    if (!req.write(Buffer.alloc(1048576))) await Promise.race([once(req, 'drain'), answer]);
    await new Promise(setImmediate);
  }
  assert.ok(answered && mb < 200, `no answer after ${mb} MB`);
  const { status, body } = await answer;
  assert.equal(status, 413);
  assert.match(body.error, /larger than 1 MB/);
  req.destroy();
  const known = await fetch(`${url}/read`, { method: 'POST', headers: KNOWN, body: Buffer.alloc(2 * 1048576) });
  assert.equal(known.status, 413);
  assert.equal((await read(url)).status, 200);
});

test('a full waiting line answers 503, and every place in it is given back', { timeout: 20000 }, async (t) => {
  const url = await start(t, { READER_MAX_WAITING: '1' });
  const [a, b] = [await byHand(url), await byHand(url)];                 // two uploads in progress: one to read, one to wait
  await Promise.all([a, b].map((x) => new Promise((ok) => { x.req.write(x.body.subarray(0, 50), ok); })));
  for (let i = 0; i < 10; i += 1) await health(url);                      // answered after them, so the server has seen both
  const full = await read(url);
  assert.equal(full.status, 503);
  assert.match((await full.json()).error, /busy/);
  assert.equal((await health(url)).status, 200);
  a.req.end(a.body.subarray(50));
  assert.equal((await a.answer).status, 200);
  b.req.destroy();                                                        // broken off; the next one waits until that is noticed
  for (let i = 0; i < 3; i += 1) assert.equal((await fetch(`${url}/read`, { method: 'POST', headers: KNOWN, body: 'not a form' })).status, 400);
  assert.deepEqual((await Promise.all([read(url), read(url)])).map((r) => r.status), [200, 200]);
});

test('nothing is answered without the secret', { timeout: 20000 }, async (t) => {
  const url = await start(t, { READER_SECRET: 'open sesame' });
  for (const headers of [{}, { 'x-reader-secret': '' }, { 'x-reader-secret': 'open' }, { 'x-reader-secret': 'open sesame!' }]) {
    assert.equal((await health(url, headers)).status, 401);
    assert.equal((await read(url, headers)).status, 401);
  }
  const right = { 'x-reader-secret': 'open sesame' };
  assert.equal((await health(url, right)).status, 200);
  assert.equal((await read(url, right)).status, 200);
});

test('health says 503 when the model cannot be reached', { timeout: 20000 }, async (t) => {
  const down = await health(await start(t, { READER_MODEL: 'some-model', OLLAMA_URL: 'http://127.0.0.1:9' }));
  assert.equal(down.status, 503);
  assert.equal((await down.json()).ok, false);
  const up = await health(await start(t));
  assert.equal(up.status, 200);
  assert.equal((await up.json()).ok, true);
});

test('a model does not wait for the OCR, and its error is answered at once', { timeout: 120000 }, async (t) => {
  const asked = [];                                                       // what reached the model: when, and how many pages
  let failing = false;
  const ollama = http.createServer(async (req, res) => {
    let body = '';
    for await (const d of req) body += d;
    if (req.url === '/api/chat') asked.push({ at: Date.now(), pages: JSON.parse(body).messages.at(-1).images.length, think: JSON.parse(body).think });
    res.writeHead(failing ? 500 : 200).end(JSON.stringify(failing ? { error: 'out of memory' }
      : { message: { content: JSON.stringify({ document_type: 'GC', student_name: 'From Model', usn: '1BM20CS002', semester: 5, legibility: 91 }) } }));
  }).listen(0, '127.0.0.1');
  await once(ollama, 'listening');
  t.after(() => ollama.close());
  const url = await start(t, { READER_MODEL: 'stub', OLLAMA_URL: `http://127.0.0.1:${ollama.address().port}` });
  const timed = async (file) => {
    const from = Date.now();
    const res = await fetch(`${url}/read`, { method: 'POST', headers: KNOWN, body: form(file) });
    return { status: res.status, body: await res.json(), from, ms: Date.now() - from };
  };
  /** The quickest of a few tries. A busy computer makes some of them slow; a server that waits for the OCR makes all of them slow. */
  const quickest = async (measure, limit) => { let ms = Infinity; for (let i = 0; i < 5 && !(ms < limit); i += 1) ms = Math.min(ms, await measure()); return ms; };
  const card = pdf([CARD]);
  const long = pdf(Array(6).fill(Array.from({ length: 8 }, (_, i) => [40, 700 - i * 60, 14, `Row ${i} of the results of 1BM20CS001 Asha Rao, grade A, passed`])));
  await timed(card);                                                      // starts the OCR

  const whole = await timed(long);
  assert.equal(whole.status, 200);
  assert.deepEqual([whole.body.fields.name, whole.body.fields.usn, whole.body.model], ['From Model', '1BM20CS002', 'stub']);
  assert.equal(whole.body.text.split('\f').filter((page) => page.includes('Asha Rao')).length, 6);        // still searchable
  assert.deepEqual([asked.at(-1).pages, asked.at(-1).think], [2, false]);                                 // thinking takes ten times as long
  let first = whole;                                                       // measured already, then again only if that was slow
  const waited = await quickest(async () => { const { from } = first || await timed(long); first = null; return asked.at(-1).at - from; }, whole.ms / 2);
  t.diagnostic(`whole ${whole.ms} ms, model asked after ${waited} ms`);
  assert.ok(waited < whole.ms / 2, `the model was asked after ${waited} of ${whole.ms} ms`);

  failing = true;
  const fails = (file) => async () => {
    const { status, body, ms } = await timed(file);
    assert.equal(status, 502);
    assert.match(body.error, /out of memory/);
    return ms;
  };
  const failed = await quickest(fails(long), whole.ms / 2);
  t.diagnostic(`error after ${failed} ms`);
  assert.ok(failed < whole.ms / 2, `the error took ${failed} ms, a whole reading ${whole.ms} ms`);
  for (let i = 0; i < 10; i += 1) await fails(card)();
  const later = await quickest(fails(card), whole.ms / 2);
  assert.ok(later < whole.ms / 2, `a failure after many took ${later} ms, a whole reading ${whole.ms} ms`);
  failing = false;
  const next = await quickest(async () => {                                // not held up by pages nobody is waiting for
    const { status, body, ms } = await timed(card);
    assert.equal(status, 200);
    assert.match(body.text, /Asha Rao/);
    return ms;
  }, whole.ms / 3);
  t.diagnostic(`next file ${next} ms`);
  assert.ok(next < whole.ms / 3, `the next file took ${next} ms, a whole reading ${whole.ms} ms`);
});

test('a page that takes too long is given up, and the next file is read', { timeout: 60000 }, async (t) => {
  const url = await start(t, { READER_PAGE_SECONDS: '4' });                 // the small card takes a tenth of that, the dense page more than twice
  const send = async (file) => { const from = Date.now(); const res = await fetch(`${url}/read`, { method: 'POST', headers: KNOWN, body: form(file) }); return { ...(await res.json()), status: res.status, ms: Date.now() - from }; };
  const dense = Array.from({ length: 72 }, (_, i) => [20, 780 - i * 10.5, 9, `1BM20CS${String(i).padStart(3, '0')} Asha Rao  Data Structures  Operating Systems  Computer Networks  Databases  Compiler Design  SGPA 8.${i % 10}  PASS`]);
  assert.match((await send(pdf([CARD]))).text, /Asha Rao/);               // starts the OCR
  const [slow, next] = await Promise.all([send(pdf([CARD, dense, CARD])), new Promise((ok) => { setTimeout(ok, 100); }).then(() => send(pdf([CARD])))]);
  assert.deepEqual([slow.status, slow.confidence, slow.pages], [200, 0, 3]);      // 0: a person must look
  assert.match(slow.text, /Asha Rao/);                                    // what was read before it is kept
  t.diagnostic(`given up after ${slow.ms} ms`);
  assert.deepEqual([next.status, next.fields.usn], [200, '1BM20CS001']);
});

test('settings that cannot work stop it at the start, with the reason', { timeout: 20000 }, async (t) => {
  const bad = [[{ PORT: 'abc' }, /PORT/], [{ READER_AT_ONCE: '0' }, /READER_AT_ONCE/], [{ READER_AT_ONCE: 'x' }, /READER_AT_ONCE/],
    [{ READER_MAX_WAITING: '-1' }, /READER_MAX_WAITING/], [{ READER_MAX_FILE_MB: '0' }, /READER_MAX_FILE_MB/], [{ HOST: '0.0.0.0', READER_SECRET: '' }, /READER_SECRET/],
    [{ READER_SECRET: '' }, /READER_SECRET/], [{ READER_SECRET: '   ' }, /READER_SECRET/], [{ READER_PAGE_SECONDS: '0' }, /READER_PAGE_SECONDS/],
    [{ READER_MODEL: 'big-vision:cloud' }, /off this machine/], [{ READER_MODEL: 'big-vision:30b-cloud' }, /off this machine/]];
  await Promise.all(bad.map(async ([env, says]) => {
    const child = run(env);
    const timer = setTimeout(() => child.kill(), 8000);
    const [code] = await once(child, 'close');
    clearTimeout(timer);
    assert.equal(code, 1, `${JSON.stringify(env)}: ${child.out}`);
    assert.match(child.out, says);
    assert.doesNotMatch(child.out, /\n\s+at /);
  }));
  assert.equal((await health(await start(t, { HOST: '0.0.0.0', READER_SECRET: 's' }))).status, 401);
});
