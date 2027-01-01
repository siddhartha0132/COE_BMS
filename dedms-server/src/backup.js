/* Backup and restore. A backup is an encrypted snapshot of the database plus a copy of every scan, which are encrypted already.
   Scans never change once stored, so each run copies only the new ones. Beside each snapshot, `.files` lists the scans it needs
   (names only, which say nothing), so that a deleted scan can go once no kept snapshot has it.
   The two keys, KEY_FILE for scans and BACKUP_KEY_FILE for snapshots, are NOT part of the backup: keep copies somewhere else. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readdirSync, statSync } from 'node:fs';
import { appendFile, copyFile, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { now, openDatabase } from './db.js';
import { keepPrivate, loadKey, openFiles } from './files.js';
import { audit } from './util.js';

const SNAPSHOT = /^dedms-(\d{4}-\d{2})-(\d{2})T\d{6}\.sqlite\.enc$/;
const READABLE = /^dedms-\d{4}-\d{2}-\d{2}T\d{6}\.sqlite$/;       // made before snapshots were encrypted
const LEFTOVER = /^dedms-\d{4}-\d{2}-\d{2}T\d{6}\.sqlite(\.enc)?\.part$/;      // of a backup that was interrupted; the old ones are readable
const MARK = Buffer.from('DEDMS backup 1\n');
const START = MARK.length + 12;                        // the mark and the IV; the last 16 bytes prove that nothing was changed

/** Encrypts a file of any size. */
async function seal(from, to, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(MARK);
  await writeFile(to, Buffer.concat([MARK, iv]));
  await pipeline(createReadStream(from), cipher, createWriteStream(to, { flags: 'a' }));
  await appendFile(to, cipher.getAuthTag());
}
/** Decrypts it again into `to`; without `to` it only proves that this works. */
async function unseal(from, to, key) {
  const bad = (cause) => new Error(`${path.basename(from)} cannot be opened: it was made with another key, or the file is damaged`, { cause });
  const file = await open(from);
  try {
    const { size } = await file.stat();
    const [head, tag] = [Buffer.alloc(START), Buffer.alloc(16)];
    if (size <= START + 16) throw bad();
    await file.read(head, 0, START, 0);
    await file.read(tag, 0, 16, size - 16);
    if (!head.subarray(0, MARK.length).equals(MARK)) throw bad();
    const decipher = createDecipheriv('aes-256-gcm', key, head.subarray(MARK.length)).setAAD(MARK).setAuthTag(tag);
    await pipeline(createReadStream(from, { start: START, end: size - 17 }), decipher, to ? createWriteStream(to) : new Writable({ write: (chunk, _, done) => done() }))
      .catch((err) => { throw err.code && err.code.startsWith('E') && err.syscall ? err : bad(err); });      // a full disk is not a wrong key
  } finally { await file.close(); }
}
const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

/** Which snapshots to keep: the newest of each of the last `keepDaily` days and `keepMonthly` months that have one, and all of the
    last seven days: after a restore, the one taken just before it is not the newest of its day, and may be the only one with that day's work. */
export function toKeep(names, { keepDaily, keepMonthly }, at = new Date()) {
  const weekAgo = new Date(at);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const newestPer = (keyOf, limit) => {
    const found = new Map();
    [...names].filter((n) => SNAPSHOT.test(n)).sort().reverse().forEach((n) => { const k = keyOf(n.match(SNAPSHOT)); if (!found.has(k)) found.set(k, n); });
    return [...found.values()].slice(0, limit);
  };
  const recent = names.filter((n) => SNAPSHOT.test(n) && n >= `dedms-${stamp(weekAgo)}`);
  return new Set([...recent, ...newestPer((m) => m[1] + m[2], keepDaily), ...newestPer((m) => m[1], keepMonthly)]);
}

/** The folders that hold scans. Anything else, such as the Thumbs.db of Windows, is not ours. */
const foldersIn = async (dir) => (await readdir(dir, { withFileTypes: true })).filter((x) => x.isDirectory()).map((x) => x.name);

export function createBackup({ db, files, dir, keyFile }) {
  const old = existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).some((n) => SNAPSHOT.test(n)) : false;
  const key = loadKey(keyFile, 'backup key', old && `encrypted backups exist in ${path.resolve(dir)}`);
  let running = null;

  /** Turns a readable snapshot into `<name>.enc` with its list of scans. The readable one goes only once the other is proven good. */
  async function store(readable, name) {
    const snapshot = new DatabaseSync(readable, { readOnly: true });
    let list;
    try { list = snapshot.prepare('SELECT file FROM documents').all().map((d) => d.file); } finally { snapshot.close(); }
    const target = path.join(dir, `${name}.enc`);
    await seal(readable, `${target}.part`, key);
    await unseal(`${target}.part`, null, key);
    await writeFile(`${target}.files`, list.join('\n'));
    await rename(`${target}.part`, target);
    await rm(readable);
  }

  /** Removes scans that were deleted in the portal and that no kept snapshot needs. */
  async function prune(kept) {
    const lists = await Promise.all([...kept].map((n) => readFile(path.join(dir, `${n}.files`), 'utf8').catch(() => null)));
    if (lists.includes(null)) return 0;                // what that snapshot needs is not known, so nothing may go
    const needed = new Set(lists.flatMap((l) => l.split('\n')));
    let gone = 0;
    for (const folder of await foldersIn(path.join(dir, 'files'))) {
      for (const file of await readdir(path.join(dir, 'files', folder))) {
        if (needed.has(file) || existsSync(path.join(files.dir, folder, file))) continue;
        await rm(path.join(dir, 'files', folder, file));
        gone += 1;
      }
    }
    return gone;
  }

  async function run() {
    await mkdir(dir, { recursive: true });
    for (const n of await readdir(dir)) if (LEFTOVER.test(n)) await rm(path.join(dir, n));
    const name = `dedms-${stamp(new Date())}.sqlite`;
    // shortcut: the snapshot blocks other requests for a few seconds on a very large database; it runs at night.
    // Written beside the database first: the readable copy never touches the backup disk.
    const readable = path.join(path.dirname(files.dir), 'snapshot.tmp');
    try {
      await rm(readable, { force: true });
      db.run('VACUUM INTO ?', readable);
      await store(readable, name);
    } finally { await rm(readable, { force: true }); }
    try { return await finish(name); } catch (err) {
      // This one holds the database all the same. But tried again every hour, one a day is enough.
      const today = (await readdir(dir)).filter((n) => SNAPSHOT.test(n) && n.startsWith(name.slice(0, 16)));
      if (today.length > 1) await drop(`${name}.enc`);
      throw err;
    }
  }
  const drop = async (snapshot) => { await rm(path.join(dir, snapshot)); await rm(path.join(dir, `${snapshot}.files`), { force: true }); };

  /** What comes after the snapshot: the scans, snapshots from before the encryption, and what is too old. */
  async function finish(name) {
    let copied = 0;
    await mkdir(path.join(dir, 'files'), { recursive: true });
    for (const folder of await foldersIn(files.dir)) {
      const target = path.join(dir, 'files', folder);
      await mkdir(target, { recursive: true });
      const have = new Set(await readdir(target));
      for (const file of await readdir(path.join(files.dir, folder))) {
        if (have.has(file) || file.endsWith('.tmp')) continue;
        await copyFile(path.join(files.dir, folder, file), path.join(target, `${file}.part`));
        await rename(path.join(target, `${file}.part`), path.join(target, file));
        copied += 1;
      }
    }
    const readable = [];                               // still: damaged, or in use by another program
    for (const n of await readdir(dir)) {
      if (READABLE.test(n)) await store(path.join(dir, n), n).catch((err) => { console.error(`[backup] ${n} could not be encrypted:`, err); readable.push(n); });
    }
    const names = await readdir(dir);
    const keep = toKeep(names, db.setting('backup'));
    for (const n of names) if (SNAPSHOT.test(n) && !keep.has(n)) await drop(n);
    const gone = readable.length ? 0 : await prune(keep);      // it may need a scan that nothing else does
    return `Backup completed: ${name}.enc, ${copied} new scan(s)${gone ? `, ${gone} deleted scan(s) removed` : ''}${readable.length ? `. WARNING: ${readable.join(', ')} could not be encrypted and is still readable. Remove it if it is damaged` : ''}`;
  }

  const backup = {
    last: () => db.get("SELECT at, detail, action = 'Backup' AS ok FROM audit WHERE action IN ('Backup', 'Backup failed') ORDER BY id DESC LIMIT 1") || null,
    /** Runs one backup at a time and records how it went. */
    run(req = null) {
      running ??= run().then(
        (detail) => { audit(db, req, 'Backup', { detail }); return { ok: true, detail }; },
        (err) => { console.error('[backup] failed:', err); audit(db, req, 'Backup failed', { detail: err.message }); return { ok: false, detail: err.message }; },
      ).finally(() => { running = null; });
      return running;
    },
    /** True if the daily time has passed since the last good backup. After a failure it waits an hour. */
    due(at = new Date()) {
      const [h, m] = db.setting('backup').time.split(':').map(Number);
      const slot = new Date(at);
      slot.setHours(h, m, 0, 0);
      if (slot > at) slot.setDate(slot.getDate() - 1);
      const good = db.get("SELECT at FROM audit WHERE action = 'Backup' ORDER BY id DESC LIMIT 1");
      if (good && new Date(good.at) >= slot) return false;
      const last = backup.last();
      return !last || last.ok === 1 || at - new Date(last.at) > 3600000;
    },
    /** Checks every minute, so a server that was off at the set time catches up when it starts. */
    schedule: () => setInterval(() => { if (backup.due()) backup.run(); }, 60000).unref(),
  };
  return backup;
}

/** Puts a snapshot back into an empty data folder, and proves that both keys fit. Never overwrites, and leaves nothing behind if
    it fails. Returns what it found. A readable snapshot from before the encryption works too. */
export async function restore({ snapshot, dataDir, keyFile, backupKeyFile }) {
  const target = path.join(dataDir, 'dedms.sqlite');
  if (existsSync(target) || existsSync(path.join(dataDir, 'files'))) throw new Error(`${path.resolve(dataDir)} already holds data. Move it away first; restore never overwrites.`);
  const isSealed = snapshot.endsWith('.enc');
  const key = isSealed && loadKey(backupKeyFile, 'backup key', 'this backup is encrypted');
  const from = path.join(path.dirname(snapshot), 'files');
  await mkdir(dataDir, { recursive: true });
  keepPrivate(dataDir);                                // before anything readable is in it
  const part = path.join(dataDir, 'restoring.tmp');
  try {
    await (isSealed ? unseal(snapshot, part, key) : copyFile(snapshot, part));
    const db = openDatabase(part);
    let rows;
    let there;
    try {
      if (db.get('PRAGMA integrity_check').integrity_check !== 'ok') throw new Error('The snapshot is damaged. Use an older one.');
      rows = db.all('SELECT id, file FROM documents ORDER BY id DESC');
      there = rows.filter((r) => existsSync(path.join(from, r.file.slice(0, 2), r.file)));
      if (there.length) await openFiles(from, keyFile).read(there[0].file).catch((cause) => { throw new Error(`KEY_FILE is not the key these scans were encrypted with, or ${there[0].file} is damaged`, { cause }); });
      audit(db, null, 'Restore', { detail: `Restored ${path.basename(snapshot)} at ${now()}`, user: null });
    } finally { db.close(); }
    await mkdir(path.join(dataDir, 'files'));
    for (const { file } of there) {                    // and no others: one deleted in the portal must not come back
      const folder = path.join(dataDir, 'files', file.slice(0, 2));
      await mkdir(folder, { recursive: true });
      await copyFile(path.join(from, file.slice(0, 2), file), path.join(folder, file));
    }
    await rename(part, target);
    return { documents: rows.length, missing: rows.length - there.length };
  } catch (err) {
    for (const end of ['', '-wal', '-shm']) await rm(part + end, { force: true });
    await rm(path.join(dataDir, 'files'), { recursive: true, force: true });      // it did not exist before this began
    throw err;
  }
}
