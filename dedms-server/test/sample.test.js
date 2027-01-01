/* npm run sample, as its own process on a throwaway database. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('sample data is added completely or not at all', { timeout: 60000 }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-sample-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const inDb = (work) => { const db = openDatabase(path.join(dir, 'dedms.sqlite')); try { return work(db); } finally { db.close(); } };
  const sample = (...args) => new Promise((ok) => {
    execFile(process.execPath, ['tools/sample.js', ...args], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, DATA_DIR: dir, KEY_FILE: path.join(dir, 'key') } },
      (err, out, said) => ok({ code: err ? err.code : 0, said: out + said }));
  });
  const holds = () => inDb((db) => [db.get('SELECT COUNT(*) AS n FROM students').n > 0, db.get('SELECT COUNT(*) AS n FROM documents').n]);
  const scans = () => readdirSync(path.join(dir, 'files'), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).length;

  inDb((db) => {
    db.run("INSERT INTO users (name, email, role, password_hash) VALUES ('Coe', 'coe@college.example', 'super', 'x')");
    db.exec("CREATE TRIGGER breaks BEFORE INSERT ON documents WHEN (SELECT COUNT(*) FROM documents) >= 250 BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
  });
  const failed = await sample('add', '200');
  assert.equal(failed.code, 1);
  assert.match(failed.said, /the disk is full/);
  assert.deepEqual([holds(), scans()], [[false, 0], 0]);

  inDb((db) => db.exec('DROP TRIGGER breaks'));
  assert.equal((await sample('add', '200')).code, 0);
  const [students, documents] = holds();
  assert.ok(students && documents > 250);
  assert.equal(scans(), documents);
  assert.equal((await sample('remove')).code, 0);
  assert.deepEqual([holds(), scans()], [[false, 0], 0]);
});
