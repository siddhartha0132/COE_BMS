/* Asks the assistant the questions of golden-set.js on a throwaway database with sample data, and scores the answers.
     npm run golden                 all questions, with Ollama: after every change of the model or of training.md
     npm run golden -- --save       the same, and keeps the result to compare the next run with (golden-last.json)
     npm run golden -- languages    only the questions of that kind: count, missing, student, usn, circular, training, ...
   Ends with an error if a question is answered wrongly. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth.js';
import { openDatabase } from '../src/db.js';
import { openFiles } from '../src/files.js';
import { openLlm } from '../src/llm.js';
import { createIndex } from '../src/passages.js';
import { readConfig } from '../src/util.js';
import { goldenSet, plain } from './golden-set.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const LAST = path.join(here, 'golden-last.json');
const PASSWORD = 'Golden-Set-2027';

/** Without `llm` only the questions that need no model are asked. */
export async function runGolden({ llm, kind: only, trainingFile = path.join(here, '../training.md') } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-golden-'));
  const file = path.join(dir, 'dedms.sqlite');
  const keyFile = path.join(dir, 'key');
  let db = openDatabase(file);
  let server;
  try {
    const hash = await hashPassword(PASSWORD);
    for (const [who, role, dept] of [['all', 'super', ''], ['ec', 'viewer', 'EC']]) db.run('INSERT INTO users (name, email, role, dept, mfa, password_hash, must_change_password) VALUES (?, ?, ?, ?, 0, ?, 0)', who, `${who}@golden.example`, role, dept, hash);
    db.run("UPDATE settings SET value = json_set(value, '$.mfa', 'off') WHERE key = 'security'");
    db.close();
    execFileSync(process.execPath, [path.join(here, 'sample.js'), 'add', '400'], { env: { ...process.env, DATA_DIR: dir, KEY_FILE: keyFile }, stdio: 'pipe' });
    db = openDatabase(file);
    const index = llm && createIndex({ db, llm });
    if (index) await index.work();
    const app = createApp({ db, files: openFiles(path.join(dir, 'files'), keyFile), llm, index, config: { ...readConfig(), trainingFile, cookieSecure: false, trustProxy: false, openSignIn: false } });
    server = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
    const post = (at, body, cookie = '') => fetch(`http://127.0.0.1:${server.address().port}/api${at}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'dedms', cookie }, body: JSON.stringify(body) });
    const cookies = {};
    for (const who of ['all', 'ec']) cookies[who] = (await post('/auth/login', { email: `${who}@golden.example`, password: PASSWORD })).headers.get('set-cookie').split(';')[0];
    if (llm) await post('/assistant', { messages: [{ role: 'user', content: 'What is the examination fee?' }] }, cookies.all);      // loads the model, so that it is in nobody's time
    const results = [];
    for (const { kind, lang, who, q, truth, right } of goldenSet(db).filter((x) => (llm || !x.model) && (!only || x.kind === only))) {
      const from = performance.now();
      const res = await post('/assistant', { messages: [{ role: 'user', content: q }] }, cookies[who]);
      const ms = Math.round(performance.now() - from);
      const body = await res.json();
      const text = plain(body.answer || body.error || '');
      results.push({ kind, lang, who, q, truth, good: right({ status: res.status, text, sources: body.sources || [] }), answer: text, ms });
    }
    return results;
  } finally {
    if (server) { server.closeAllConnections(); await new Promise((ok) => { server.close(ok); }); }
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What changed since `last`: [what, result, the result before]. */
export const compare = (last, results) => results.flatMap((r) => {
  const before = last.find((x) => x.q === r.q && x.who === r.who);
  const what = !before ? 'new' : before.good !== r.good ? (r.good ? 'now right' : 'NOW WRONG') : before.answer !== r.answer ? 'other words' : '';
  return what ? [[what, r, before]] : [];
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const config = readConfig();
  const llm = openLlm(config);
  const problem = await llm.problem();
  if (problem) { console.error(problem); process.exit(1); }
  const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
  const save = process.argv.includes('--save');
  if (only && save) { console.error('Only a run of all questions can be saved.'); process.exit(1); }
  const results = await runGolden({ llm, kind: only });
  if (!results.length) { console.error(`There are no questions of the kind "${only}".`); process.exit(1); }
  for (const r of results) console.log(`${r.good ? 'right' : 'WRONG'}  [${r.kind}, ${r.lang}${r.who === 'ec' ? ', as ECE' : ''}] ${r.q}\n       ${r.answer.slice(0, 220)}   (truth: ${r.truth}; ${r.ms} ms)`);
  const groups = (key) => [...Map.groupBy(results, (r) => r[key])].map(([k, list]) => { const ms = list.map((r) => r.ms).sort((a, b) => a - b); return `${k} ${list.filter((r) => r.good).length}/${list.length} (${ms[ms.length >> 1]} ms)`; }).join(', ');
  const good = results.filter((r) => r.good).length;
  if (existsSync(LAST)) {
    const last = JSON.parse(readFileSync(LAST, 'utf8'));
    console.log(`\nCompared with ${last.at} (${last.model}, ${last.results.filter((r) => r.good).length}/${last.results.length}):`);
    for (const [what, r, before] of compare(last.results, results)) console.log(`  ${what}: ${r.q}${before ? `\n    was: ${before.answer.slice(0, 160)}` : ''}\n    now: ${r.answer.slice(0, 160)}`);
  }
  console.log(`\nScore ${good}/${results.length} with ${config.chatModel}\n${groups('kind')}\n${groups('lang')}`);
  if (save) writeFileSync(LAST, `${JSON.stringify({ at: new Date().toISOString().slice(0, 10), model: config.chatModel, results: results.map(({ kind, lang, who, q, truth, good: g, answer }) => ({ kind, lang, who, q, truth, good: g, answer })) }, null, 1)}\n`);
  process.exitCode = good === results.length ? 0 : 1;
}
