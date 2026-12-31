/* Backup and restore. A backup is a snapshot of the database plus a copy of every scan, still encrypted.
   Scans never change once stored, so each run copies only the new ones.
   The encryption key is NOT part of the backup: keep a copy of it somewhere else. */
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { now, openDatabase } from './db.js';
import { audit } from './util.js';

const SNAPSHOT = /^dedms-(\d{4}-\d{2})-(\d{2})T\d{6}\.sqlite$/;
const two = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;

/** Which snapshots to keep: the newest of each of the last `keepDaily` days and `keepMonthly` months that have one. */
export function toKeep(names, { keepDaily, keepMonthly }) {
  const newestPer = (keyOf, limit) => {
    const found = new Map();
    [...names].filter((n) => SNAPSHOT.test(n)).sort().reverse().forEach((n) => { const k = keyOf(n.match(SNAPSHOT)); if (!found.has(k)) found.set(k, n); });
    return [...found.values()].slice(0, limit);
  };
  return new Set([...newestPer((m) => m[1] + m[2], keepDaily), ...newestPer((m) => m[1], keepMonthly)]);
}

export function createBackup({ db, files, dir }) {
  let running = null;

  async function run() {
    await mkdir(dir, { recursive: true });
    const name = `dedms-${stamp(new Date())}.sqlite`;
    // shortcut: the snapshot blocks other requests for a few seconds on a very large database; it runs at night.
    db.run('VACUUM INTO ?', path.join(dir, `${name}.part`));
    await rename(path.join(dir, `${name}.part`), path.join(dir, name));
    let copied = 0;
    for (const folder of await readdir(files.dir)) {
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
    // shortcut: a scan deleted in the portal stays in the backup folder; clear it by hand if it must be gone everywhere.
    const names = await readdir(dir);
    const keep = toKeep(names, db.setting('backup'));
    for (const old of names) if (SNAPSHOT.test(old) && !keep.has(old)) await rm(path.join(dir, old));
    return `Backup completed: ${name}, ${copied} new scan(s)`;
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

/** Puts a snapshot back into an empty data folder. Never overwrites. Returns what it found. */
export async function restore({ snapshot, dataDir }) {
  const target = path.join(dataDir, 'dedms.sqlite');
  if (existsSync(target) || existsSync(path.join(dataDir, 'files'))) throw new Error(`${path.resolve(dataDir)} already holds data. Move it away first; restore never overwrites.`);
  await mkdir(dataDir, { recursive: true });
  await copyFile(snapshot, target);
  const from = path.join(path.dirname(snapshot), 'files');
  await (existsSync(from) ? cp(from, path.join(dataDir, 'files'), { recursive: true }) : mkdir(path.join(dataDir, 'files')));
  const db = openDatabase(target);
  try {
    if (db.get('PRAGMA integrity_check').integrity_check !== 'ok') throw new Error('The snapshot is damaged. Use an older one.');
    const rows = db.all('SELECT id, file FROM documents');
    const missing = rows.filter((r) => !existsSync(path.join(dataDir, 'files', r.file.slice(0, 2), r.file)));
    audit(db, null, 'Restore', { detail: `Restored ${path.basename(snapshot)} at ${now()}`, user: null });
    return { documents: rows.length, missing: missing.length };
  } finally { db.close(); }
}
