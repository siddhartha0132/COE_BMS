/* DEDMS reading service.

   POST /read    one scanned file in, the fields read from it out
   GET  /health  is the service up, is Ollama up, is the model installed

   It runs on the college's own server next to Ollama. Scans are held in memory while they are read
   and are never written to disk or sent anywhere else.

   It has no sign-in of its own, so it answers only to READER_SECRET, which the portal's backend sends with every
   request, and by default it listens on this machine only (127.0.0.1). */
import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { number } from './env.js';
import { AT_ONCE } from './ocr.js';
import { installedModels, ollamaUrl, version } from './ollama.js';
import { MODEL, readDocument } from './reader.js';

const PORT = number('PORT', 8787, 0, 65535);
const HOST = process.env.HOST || '127.0.0.1';
const ALLOW_ORIGIN = process.env.ALLOW_ORIGIN || 'http://localhost:5173';      // the portal's address
const MAX_FILE_MB = number('READER_MAX_FILE_MB', 60, 1);
const MAX_WAITING = number('READER_MAX_WAITING', 30, 0);                       // each one waiting holds its file in memory
const SECRET = (process.env.READER_SECRET || '').trim();

if (!SECRET) {
  console.error(`READER_SECRET is not set. Without it any program that reaches this service could use it. Make one:
  node -p "require('crypto').randomBytes(32).toString('hex')"
and put the same line READER_SECRET=<that text> into dedms-reader/.env and dedms-server/.env, then start both again.`);
  process.exit(1);
}
if (/[:-]cloud$/.test(MODEL)) {
  console.error(`READER_MODEL is ${MODEL}, which runs on Ollama's cloud and would send the scans off this machine. Choose a local model.`);
  process.exit(1);
}
const digest = (s) => createHash('sha256').update(s).digest();
const allowed = (req) => timingSafeEqual(digest(req.headers['x-reader-secret'] || ''), digest(SECRET));

/* A waiting line, so a batch of 2,000 uploads reaches the model a few at a time. */
let running = 0;
const waiting = [];
function inTurn(job) {
  return new Promise((resolve, reject) => {
    const start = () => {
      running += 1;
      job().then(resolve, reject).finally(() => {
        running -= 1;
        if (waiting.length) waiting.shift()();
      });
    };
    if (running < AT_ONCE) start(); else waiting.push(start);
  });
}

function send(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': ALLOW_ORIGIN,
    vary: 'Origin',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}
const fail = (status, message) => Object.assign(new Error(message), { status });

async function health() {
  if (!MODEL) return { ok: true, model: 'built-in OCR', waiting: waiting.length, message: '' };
  const out = { ok: false, model: MODEL, ollama: ollamaUrl, ollamaVersion: null, modelInstalled: false, waiting: waiting.length, message: '' };
  try {
    out.ollamaVersion = await version();
    const models = await installedModels();
    // As Ollama does: "gemma4" is "gemma4:latest" and no other size of it.
    out.modelInstalled = Boolean(MODEL) && models.some((m) => m === MODEL || m === `${MODEL}:latest`);
    out.ok = out.modelInstalled;
    if (!out.modelInstalled) out.message = `The model "${MODEL}" is not installed in Ollama. Run: ollama pull ${MODEL}`;
  } catch (err) {
    out.message = err.message;
  }
  return out;
}

function checkContext(raw) {
  let context;
  try { context = JSON.parse(raw); } catch { throw fail(400, 'The "context" field is not valid JSON'); }
  const list = (x) => Array.isArray(x) && x.length > 0 && x.every((item) => item && typeof item.code === 'string' && typeof item.name === 'string');
  if (!context || !list(context.types) || !list(context.departments)) throw fail(400, '"context" needs a list of document types and a list of departments');
  const short = (s) => String(s || '').slice(0, 400);
  return {
    types: context.types.slice(0, 50).map((t) => ({ code: short(t.code), name: short(t.name), link: t.link, notes: short(t.notes) })),
    departments: context.departments.slice(0, 100).map((d) => ({ code: short(d.code), name: short(d.name) })),
  };
}

/** The whole body, counted as it arrives: a request sent in chunks does not say how long it is. */
async function bodyOf(req) {
  const limit = MAX_FILE_MB * 1024 * 1024;
  const chunks = [];
  let size = Number(req.headers['content-length'] || 0);
  if (size <= limit) {
    size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) break;
      chunks.push(chunk);
    }
  }
  if (size <= limit) return Buffer.concat(chunks);
  req.resume();                    // the rest is thrown away; cutting the connection would lose the answer
  throw fail(413, `The file is larger than ${MAX_FILE_MB} MB`);
}

let inside = 0;                    // requests being received, waiting or read
async function read(req) {
  if (inside >= AT_ONCE + MAX_WAITING) throw fail(429, 'The reading service is busy. Try again in a moment.');
  inside += 1;
  try { return await readOne(req); } finally { inside -= 1; }
}

async function readOne(req) {
  let form;
  try {
    form = await new Response(await bodyOf(req), { headers: { 'content-type': req.headers['content-type'] || '' } }).formData();
  } catch (err) {
    if (err.status) throw err;
    throw fail(400, 'Send the scan as multipart form data with the fields "file" and "context"');
  }
  const file = form.get('file');
  if (!file || typeof file.arrayBuffer !== 'function') throw fail(400, 'The "file" field is missing');
  const context = checkContext(form.get('context'));
  const buffer = Buffer.from(await file.arrayBuffer());
  return inTurn(() => readDocument(buffer, context));
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://reader.local');
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': ALLOW_ORIGIN, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' });
      res.end();
    } else if (!allowed(req)) {
      send(res, 401, { error: 'The reading service was called without the right READER_SECRET' });
    } else if (req.method === 'GET' && pathname === '/health') {
      const state = await health();
      send(res, state.ok ? 200 : 503, state);
    } else if (req.method === 'POST' && pathname === '/read') {
      send(res, 200, await read(req));
    } else {
      send(res, 404, { error: 'Not found' });
    }
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(`[reader] ${req.method} ${pathname} failed:`, err.cause || err.message);
    send(res, status, { error: err.message });
  }
});

server.listen(PORT, HOST, async () => {
  console.log(`DEDMS reading service on http://${HOST}:${server.address().port}  (portal allowed from ${ALLOW_ORIGIN})`);
  const state = await health();
  console.log(state.ok
    ? `Ready: ${MODEL ? `Ollama ${state.ollamaVersion}, model ${MODEL}` : state.model}, reading ${AT_ONCE} file(s) at a time.`
    : `Not ready: ${state.message}`);
});
