/* Backups: unreadable without their key, restorable with it, and rid of what was deleted once no kept snapshot needs it. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createBackup, restore, toKeep } from '../src/backup.js';
import { openDatabase } from '../src/db.js';
import { openFiles } from '../src/files.js';
import { GRADE_CARD, form, scan, withStaff } from './helper.js';

const everyFile = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
const sealed = (dir) => readdirSync(dir).filter((n) => n.endsWith('.sqlite.enc')).sort();
const at = (s, ...p) => path.join(s.dir, ...p);

test('a backup holds no readable name, USN or text, and leaves no readable copy behind', async (t) => {
  const s = await withStaff(t);
  assert.equal((await s.staff.post('/documents', await form(GRADE_CARD, { text: 'Controller of Examinations SECRETMARK' }))).status, 201);
  assert.equal(s.backup.due(), true);
  assert.equal((await s.staff.post('/backup')).status, 403);
  assert.equal((await s.boss.post('/backup')).body.ok, 1);
  assert.equal(s.backup.due(), false);
  assert.equal(s.backup.due(new Date(Date.now() + 25 * 3600000)), true);
  const names = everyFile(at(s, 'backup'));
  assert.equal(sealed(at(s, 'backup')).length, 1);
  for (const f of names) for (const word of ['SQLite format', 'Asha Rao', '1BM20CS001', 'SECRETMARK', 'asha@college.example']) assert.equal(readFileSync(f).includes(word), false, `${word} in ${path.basename(f)}`);
  assert.equal(names.some((f) => /\.(sqlite|part|tmp)$/.test(f)), false, names.join());
  assert.deepEqual(readdirSync(s.dir).filter((n) => /snapshot/.test(n)), []);
});

test('restore drill: with both keys everything is back; without them, or after damage, nothing is left half done', async (t) => {
  const s = await withStaff(t);
  const original = await scan();
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD, { file: original, text: 'Controller' }))).body;
  await s.boss.post('/backup');
  const snapshot = at(s, 'backup', sealed(at(s, 'backup'))[0]);
  const keys = { keyFile: at(s, 'key'), backupKeyFile: at(s, 'backup-key') };
  assert.notEqual(readFileSync(keys.keyFile, 'utf8'), readFileSync(keys.backupKeyFile, 'utf8'));
  let n = 0;
  const attempt = (over) => { n += 1; return restore({ snapshot, dataDir: at(s, `try${n}`), ...keys, ...over }); };
  const fails = async (over, says) => { await assert.rejects(attempt(over), says); assert.deepEqual(existsSync(at(s, `try${n}`)) ? everyFile(at(s, `try${n}`)) : [], [], String(says)); };

  writeFileSync(at(s, 'wrong'), 'ab'.repeat(32));
  await fails({ backupKeyFile: at(s, 'nowhere') }, /backup key .*nowhere.* is missing/i);
  await fails({ backupKeyFile: at(s, 'wrong') }, /another key, or the file is damaged/);
  await fails({ keyFile: at(s, 'nowhere') }, /key file .*nowhere.* is missing/);
  await fails({ keyFile: at(s, 'wrong') }, /KEY_FILE is not the key/);
  assert.equal(existsSync(at(s, 'nowhere')), false);                                             // never quietly makes a new key
  for (const [name, spoil] of [['changed', (b) => { b[Math.floor(b.length / 2)] ^= 1; return b; }], ['short', (b) => b.subarray(0, b.length - 100)], ['empty', () => Buffer.alloc(0)]]) {
    const bad = at(s, 'backup', `${name}.sqlite.enc`);
    writeFileSync(bad, spoil(readFileSync(snapshot)));
    await fails({ snapshot: bad }, /damaged/);
  }

  const dataDir = at(s, 'restored');
  assert.deepEqual(await restore({ snapshot, dataDir, ...keys }), { documents: 1, missing: 0 });
  await assert.rejects(restore({ snapshot, dataDir, ...keys }), /already holds data/);
  const db = openDatabase(path.join(dataDir, 'dedms.sqlite'));
  assert.equal(db.get('SELECT name FROM students').name, 'Asha Rao');
  assert.equal(db.get("SELECT COUNT(*) AS n FROM documents_text WHERE documents_text MATCH 'controller'").n, 1);
  assert.deepEqual(await openFiles(path.join(dataDir, 'files'), keys.keyFile).read(db.get('SELECT file FROM documents WHERE id = ?', Number(id.slice(4))).file), original);
  db.close();
});

test('snapshots from before the encryption are encrypted too, and still counted', async (t) => {
  const s = await withStaff(t);
  await s.staff.post('/documents', await form(GRADE_CARD));
  mkdirSync(at(s, 'backup'));
  const old = 'dedms-2026-01-31T230000.sqlite';
  s.db.run('VACUUM INTO ?', at(s, 'backup', old));
  writeFileSync(at(s, 'backup', 'notes.txt'), 'mine');
  copyFileSync(at(s, 'backup', old), at(s, 'backup', 'before-samples.sqlite'));                   // put there by a person: not ours to touch
  assert.equal((await s.boss.post('/backup')).body.ok, 1);
  assert.deepEqual(readdirSync(at(s, 'backup')).filter((n) => n.startsWith('dedms-2026-01')).sort(), [`${old}.enc`, `${old}.enc.files`]);
  assert.ok(existsSync(at(s, 'backup', 'notes.txt')) && existsSync(at(s, 'backup', 'before-samples.sqlite')));
  const keys = { keyFile: at(s, 'key'), backupKeyFile: at(s, 'backup-key') };
  assert.deepEqual(await restore({ snapshot: at(s, 'backup', `${old}.enc`), dataDir: at(s, 'old'), ...keys }), { documents: 1, missing: 0 });
  assert.deepEqual(await restore({ snapshot: at(s, 'backup', 'before-samples.sqlite'), dataDir: at(s, 'older'), ...keys }), { documents: 1, missing: 0 });      // a readable one can still be put back

  rmSync(at(s, 'backup-key'));                                                                    // lost: say so, and do not start over with another
  assert.throws(() => createBackup({ db: s.db, files: s.files, dir: at(s, 'backup'), keyFile: at(s, 'backup-key') }), /backup key .* is missing/i);
});

test('a deleted scan leaves the backup with the last snapshot that has it, and no scan leaves before', async (t) => {
  const s = await withStaff(t);
  const ids = [];
  for (const sem of [1, 2]) ids.push((await s.staff.post('/documents', await form({ ...GRADE_CARD, sem }))).body.id);
  const [gone, stays] = s.db.all('SELECT file FROM documents ORDER BY id').map((d) => d.file);
  const has = (file) => existsSync(at(s, 'backup', 'files', file.slice(0, 2), file));
  const run = async () => assert.equal((await s.boss.post('/backup')).body.ok, 1);
  await run();
  const first = sealed(at(s, 'backup'))[0];
  const before = 'dedms-2026-01-31T230000.sqlite.enc';                                            // as if taken last January
  for (const end of ['', '.files']) renameSync(at(s, 'backup', first + end), at(s, 'backup', before + end));
  assert.equal((await s.boss.del(`/documents/${ids[0]}`, { reason: 'Test' })).status, 200);
  await run();
  assert.deepEqual([has(gone), has(stays)], [true, true]);                                        // January's snapshot still needs it
  assert.deepEqual(await restore({ snapshot: at(s, 'backup', before), dataDir: at(s, 'january'), keyFile: at(s, 'key'), backupKeyFile: at(s, 'backup-key') }), { documents: 2, missing: 0 });

  s.db.run("UPDATE settings SET value = json_set(value, '$.keepDaily', 1, '$.keepMonthly', 2) WHERE key = 'backup'");
  const second = () => new Promise((ok) => { setTimeout(ok, 1100); });                            // another second, another name
  const newest = sealed(at(s, 'backup')).at(-1);
  const february = 'dedms-2026-02-10T230000.sqlite.enc';
  copyFileSync(at(s, 'backup', newest), at(s, 'backup', february));
  await second();
  await run();
  assert.equal(sealed(at(s, 'backup')).includes(before), false);
  assert.equal(has(gone), true);                                                                  // what February's needs is not known, so nothing goes
  copyFileSync(at(s, 'backup', `${sealed(at(s, 'backup')).at(-1)}.files`), at(s, 'backup', `${february}.files`));
  await second();
  await run();
  assert.deepEqual([sealed(at(s, 'backup')).length, readdirSync(at(s, 'backup')).filter((n) => n.endsWith('.files')).length], [4, 4]);      // today's three and February's
  assert.deepEqual([has(gone), has(stays)], [false, true]);
  assert.match((await s.boss.get('/audit?action=Backup')).body.entries[0].detail, /1 deleted scan/);
});

test('old snapshots are thinned out', () => {
  const names = ['2026-01-01', '2026-01-31', '2026-02-10', '2026-02-11', '2026-02-12'].map((d) => `dedms-${d}T230000.sqlite.enc`);
  assert.deepEqual([...toKeep([...names, 'notes.txt'], { keepDaily: 2, keepMonthly: 2 })].sort(), [names[1], names[3], names[4]]);
  assert.deepEqual([...toKeep(names, { keepDaily: 1, keepMonthly: 1 }, new Date(2026, 1, 18, 12))].sort(), [names[3], names[4]]);      // all of the last seven days
});

test('one bad file in the backup folder does not stop the backup, and nothing is thrown away because of it', async (t) => {
  const s = await withStaff(t);
  const ids = [];
  for (const sem of [1, 2]) ids.push((await s.staff.post('/documents', await form({ ...GRADE_CARD, sem }))).body.id);
  const inBackup = () => everyFile(at(s, 'backup', 'files')).filter((f) => !f.endsWith('Thumbs.db')).length;
  mkdirSync(at(s, 'backup', 'files'), { recursive: true });
  const damaged = 'dedms-2026-01-31T230000.sqlite';
  writeFileSync(at(s, 'backup', damaged), 'cut off');
  writeFileSync(at(s, 'backup', 'files', 'Thumbs.db'), 'Windows put this here');
  for (const end of ['.sqlite.part', '.sqlite.enc.part']) writeFileSync(at(s, 'backup', `dedms-2026-02-01T230000${end}`), 'Asha Rao, from a backup that was interrupted');
  const first = (await s.boss.post('/backup')).body;
  assert.deepEqual([first.ok, inBackup()], [1, 2], first.detail);
  assert.match(first.detail, /dedms-2026-01-31T230000\.sqlite .*readable/);                       // said where the Super Administrator sees it
  assert.ok(existsSync(at(s, 'backup', damaged)));
  assert.deepEqual(readdirSync(at(s, 'backup')).filter((n) => n.endsWith('.part')), []);

  await s.boss.del(`/documents/${ids[0]}`, { reason: 'Test' });
  rmSync(at(s, 'backup', sealed(at(s, 'backup'))[0]));
  assert.equal((await s.boss.post('/backup')).body.ok, 1);
  assert.equal(inBackup(), 2);                                                                    // the damaged one might need it
  rmSync(at(s, 'backup', damaged));
  assert.equal((await s.boss.post('/backup')).body.ok, 1);
  assert.equal(inBackup(), 1);
});

test('a restore brings back what the snapshot lists, and the newer snapshots survive the backup after it', async (t) => {
  const s = await withStaff(t);
  const run = async () => (await s.boss.post('/backup')).body.ok;
  await s.staff.post('/documents', await form(GRADE_CARD));
  await run();
  const [older] = sealed(at(s, 'backup'));
  await s.staff.post('/documents', await form({ ...GRADE_CARD, sem: 5 }));
  await new Promise((ok) => { setTimeout(ok, 1100); });                                           // another second, another name
  await run();
  const both = sealed(at(s, 'backup'));
  assert.equal(both.length, 2);
  const keys = { keyFile: at(s, 'key'), backupKeyFile: at(s, 'backup-key') };
  await restore({ snapshot: at(s, 'backup', older), dataDir: at(s, 'restored'), ...keys });
  assert.equal(everyFile(at(s, 'restored', 'files')).length, 1);

  const db = openDatabase(at(s, 'restored', 'dedms.sqlite'));
  const after = createBackup({ db, files: openFiles(at(s, 'restored', 'files'), keys.keyFile), dir: at(s, 'backup'), keyFile: keys.backupKeyFile });
  await new Promise((ok) => { setTimeout(ok, 1100); });
  assert.equal((await after.run()).ok, true);
  db.close();
  assert.ok(both.every((n) => existsSync(at(s, 'backup', n))));
  assert.deepEqual(await restore({ snapshot: at(s, 'backup', both[1]), dataDir: at(s, 'newer'), ...keys }), { documents: 2, missing: 0 });
});

test('a backup that fails every hour does not fill the disk with snapshots', async (t) => {
  const s = await withStaff(t);
  await s.staff.post('/documents', await form(GRADE_CARD));
  mkdirSync(at(s, 'backup'));
  writeFileSync(at(s, 'backup', 'files'), 'in the way of the scans');
  t.mock.method(console, 'error', () => {});
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await s.backup.run()).ok, false);
    await new Promise((ok) => { setTimeout(ok, 1100); });
  }
  assert.equal(sealed(at(s, 'backup')).length, 1);                                                // the details of today are safe all the same
});
