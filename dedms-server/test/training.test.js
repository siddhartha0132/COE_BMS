/* Who decides what the assistant is taught: a changed training.md is used only once somebody has accepted it (tools/training.js). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';
import { inUse } from '../src/training.js';

const tool = fileURLToPath(new URL('../tools/training.js', import.meta.url));
const ONE = '# Notes\n\n## Where is the office?\nRoom 12.\n';
const TWO = '# Notes\n\n## Where is the office?\nRoom 14.\n\n## When is it open?\n9 to 5.\n';

test('a changed training.md waits for a named person, is kept as a version, and goes back in one step', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-training-'));
  const file = path.join(dir, 'training.md');
  const open = (work) => { const db = openDatabase(path.join(dir, 'dedms.sqlite')); try { return work(db); } finally { db.close(); } };
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(console, 'error', () => {});
  const used = () => open((db) => inUse(db, file));
  const run = (...args) => { const r = spawnSync(process.execPath, ['--no-warnings', tool, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, DATA_DIR: dir } }); return { code: r.status, said: r.stdout + r.stderr }; };

  writeFileSync(file, ONE);
  assert.equal(used(), ONE);                           // the one it is installed with
  writeFileSync(file, ONE.replaceAll('\n', '\r\n'));   // saved by another editor: still the same
  assert.equal(used(), ONE);
  writeFileSync(file, TWO);
  assert.equal(used(), ONE);
  assert.match(console.error.mock.calls.at(-1).arguments[0], /has not been accepted/);

  const shown = run().said;
  assert.match(shown, /added: When is it open\?[^]*changed: Where is the office\?\s+was: Room 12\.\s+now: Room 14\./);
  assert.equal(run('accept').code, 1);                 // by whom?
  assert.equal(used(), ONE);
  assert.equal(run('accept', '--by', 'Controller of Examinations').code, 0);
  assert.equal(used(), TWO);
  assert.match(run().said, /1 .*installed[^]*2 .*Controller of Examinations.*in use[^]*No change/);

  assert.equal(run('use', '9', '--by', 'Asha Rao').code, 1);
  assert.equal(run('use', '1', '--by', 'Asha Rao').code, 0);
  assert.equal(used(), ONE);
  assert.equal(readFileSync(file, 'utf8'), ONE);       // the file too, or it would count as a change again
  writeFileSync(file, '## Q?\n' + 'x'.repeat(2001));
  const long = run('accept', '--by', 'Asha Rao');
  assert.equal(long.code, 1);
  assert.match(long.said, /left out/);
  open((db) => db.run("INSERT INTO students VALUES ('1BM20CS001', 'Asha Rao', '', 'CS', 'UG', 2020, '')"));
  for (const entry of ['## Who came first?\nAsha  Rao, with 9.9.', '## Who came first?\n1BM20CS001.']) { writeFileSync(file, entry); assert.match(run('accept', '--by', 'Asha Rao').said, /Not accepted.*a student of the register.*Who came first/, entry); }
  assert.deepEqual(open((db) => db.all("SELECT detail FROM audit WHERE action = 'Assistant training' ORDER BY id")).map((r) => r.detail),
    ['Version 1, as installed', 'Version 2 accepted by Controller of Examinations: 1 added, 1 changed, 0 removed', 'Version 3 accepted by Asha Rao, the same as version 1: 0 added, 1 changed, 1 removed']);
});
