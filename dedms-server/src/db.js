/* The database: one SQLite file, opened with Node's built-in driver.
   Everything else talks to it through the few helpers returned here, so the driver can be swapped
   (for PostgreSQL, say) by changing this file and the SQL, without touching the routes' structure. */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MIGRATIONS, seedDefaults } from './schema.js';

/** SQLITE_CORRUPT and SQLITE_NOTADB */
export const isDamaged = (err) => [11, 26].includes(err.errcode);

export const now = () => new Date().toISOString();

/** Opens (and if needed creates and upgrades) the database. Pass ':memory:' for a throwaway one in tests. */
export function openDatabase(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -262144; PRAGMA mmap_size = 4294967296;');

  const statements = new Map();
  const prepare = (sql) => {
    if (statements.size >= 500) statements.clear();      // every length of a list of IDs is another statement
    if (!statements.has(sql)) statements.set(sql, raw.prepare(sql));
    return statements.get(sql);
  };

  const db = {
    get: (sql, ...params) => prepare(sql).get(...params),
    all: (sql, ...params) => prepare(sql).all(...params),
    /** Returns { changes, lastInsertRowid }. */
    run: (sql, ...params) => prepare(sql).run(...params),
    exec: (sql) => raw.exec(sql),
    /** Runs `work` as one unit: either all of its changes are saved, or none. */
    tx(work) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = work();
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    setting(key) {
      const row = db.get('SELECT value FROM settings WHERE key = ?', key);
      return row ? JSON.parse(row.value) : null;
    },
    close: () => raw.close(),
  };

  const applied = db.get('PRAGMA user_version').user_version;
  if (applied > MIGRATIONS.length) {
    db.close();
    throw Object.assign(new Error(`The database ${path.resolve(file)} belongs to a newer version of DEDMS. Start that version again, or move the data folder away and restore the backup made before the update.`), { newer: true });
  }
  for (let v = applied; v < MIGRATIONS.length; v += 1) {
    db.tx(() => { raw.exec(MIGRATIONS[v]); raw.exec(`PRAGMA user_version = ${v + 1}`); });
  }
  db.tx(() => seedDefaults(db));
  return db;
}
