/* Database tables, as a list of migrations. To change the database later, ADD a new entry at the end;
   never edit an entry that has already run on the college server. `PRAGMA user_version` records how
   many have been applied. */

export const MIGRATIONS = [
  /* 1: accounts, permissions, masters, student register, audit log, settings */
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,          -- people sign in with this
    role          TEXT NOT NULL CHECK (role IN ('super', 'admin', 'viewer')),
    dept          TEXT NOT NULL DEFAULT '',                     -- '' = all departments
    mfa           INTEGER NOT NULL DEFAULT 0,                   -- also ask for an emailed code at sign-in
    active        INTEGER NOT NULL DEFAULT 1,
    password_hash TEXT NOT NULL,
    must_change_password INTEGER NOT NULL DEFAULT 1,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until  TEXT,
    last_login    TEXT,
    created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  -- A signed-in browser. Only a hash of the cookie value is stored, so a copy of the database
  -- cannot be used to take over a session.
  CREATE TABLE sessions (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen  TEXT NOT NULL,
    ip         TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  -- The emailed 6-digit code for accounts with MFA. One row per sign-in attempt in progress.
  CREATE TABLE login_codes (
    challenge  TEXT PRIMARY KEY,                                -- hash of the token the browser holds
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE role_permissions (
    role    TEXT NOT NULL,
    perm    TEXT NOT NULL,
    allowed INTEGER NOT NULL,
    PRIMARY KEY (role, perm)
  );

  CREATE TABLE departments (
    code   TEXT PRIMARY KEY,                                    -- as it appears in the USN, e.g. CS
    short  TEXT NOT NULL,
    name   TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE programs (
    code   TEXT PRIMARY KEY,
    short  TEXT NOT NULL,
    name   TEXT NOT NULL,
    sems   INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE doc_types (
    code    TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    link    TEXT NOT NULL CHECK (link IN ('student', 'group', 'wide')),   -- one student / a department and batch / the whole college
    notes   TEXT NOT NULL DEFAULT '',                           -- "how to recognise it", passed to the reading service
    samples INTEGER NOT NULL DEFAULT 0,
    active  INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE meta_fields (
    key        TEXT PRIMARY KEY,
    label      TEXT NOT NULL,
    type       TEXT NOT NULL CHECK (type IN ('text', 'number', 'date', 'list')),
    source     TEXT NOT NULL DEFAULT '',
    scope      TEXT NOT NULL CHECK (scope IN ('student', 'general', 'all')),
    required   INTEGER NOT NULL DEFAULT 0,
    searchable INTEGER NOT NULL DEFAULT 1,
    core       INTEGER NOT NULL DEFAULT 0,                      -- core fields are fixed
    active     INTEGER NOT NULL DEFAULT 1,
    position   INTEGER NOT NULL DEFAULT 0
  );

  -- The student register: what uploads are cross-checked against.
  CREATE TABLE students (
    usn        TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    email      TEXT NOT NULL DEFAULT '',
    dept       TEXT NOT NULL,
    prog       TEXT NOT NULL,
    batch      INTEGER NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX students_name ON students(name COLLATE NOCASE);
  CREATE INDEX students_group ON students(dept, batch);

  -- Every sign-in and every change. Rows can be added and read, never changed or removed.
  CREATE TABLE audit (
    id      INTEGER PRIMARY KEY,
    at      TEXT NOT NULL,
    user_id INTEGER,                                            -- NULL for the system and for failed sign-ins
    actor   TEXT NOT NULL,                                      -- the email as it was at the time, or 'system'
    action  TEXT NOT NULL,
    target  TEXT NOT NULL DEFAULT '',
    detail  TEXT NOT NULL DEFAULT '',
    ip      TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX audit_at ON audit(at);
  CREATE INDEX audit_user ON audit(user_id, at);
  CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END;
  CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'the audit log cannot be changed'); END;

  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL                                         -- JSON
  );
  `,
];

/* ── What a new installation starts with. All of it can be changed in the portal afterwards. ── */

export const PERMS = ['search', 'download', 'print', 'upload', 'editmeta', 'approve', 'reports', 'masters', 'users', 'audit', 'delete', 'storage'];
export const ROLES = ['super', 'admin', 'viewer'];
const ALLOWED = {
  super: PERMS,                                                 // always everything; enforced in code as well
  admin: ['search', 'download', 'print', 'upload', 'editmeta', 'approve', 'reports'],
  viewer: ['search', 'download'],
};

export const DEFAULT_SETTINGS = {
  security: { minLen: 10, mixed: true, expiryDays: 90, lockout: 5, lockMinutes: 15, mfa: 'super', sessionMin: 20 },
  storage: { mode: 'onprem', capacityGB: 500 },
  backup: { time: '23:00', keepDaily: 30, keepMonthly: 12 },
};

export function seedDefaults(db) {
  ROLES.forEach((role) => PERMS.forEach((perm) => {
    db.run('INSERT OR IGNORE INTO role_permissions (role, perm, allowed) VALUES (?, ?, ?)', role, perm, ALLOWED[role].includes(perm) ? 1 : 0);
  }));

  [['CS', 'CSE', 'Computer Science & Engineering'], ['IS', 'ISE', 'Information Science & Engineering'],
    ['EC', 'ECE', 'Electronics & Communication Engineering'], ['EE', 'EEE', 'Electrical & Electronics Engineering'],
    ['ME', 'ME', 'Mechanical Engineering'], ['CV', 'CV', 'Civil Engineering'], ['CH', 'CHE', 'Chemical Engineering'], ['BT', 'BT', 'Biotechnology'],
  ].forEach((d) => db.run('INSERT OR IGNORE INTO departments (code, short, name) VALUES (?, ?, ?)', ...d));

  [['UG', 'UG', 'Undergraduate (B.E.)', 8], ['PG', 'PG', 'Postgraduate (M.Tech)', 4], ['PHD', 'Ph.D.', 'Doctoral (Ph.D.)', 0],
  ].forEach((p) => db.run('INSERT OR IGNORE INTO programs (code, short, name, sems) VALUES (?, ?, ?, ?)', ...p));

  [['PDC', 'Provisional Degree Certificate', 'student'], ['DC', 'Degree Certificate', 'student'], ['GC', 'Grade Card', 'student'],
    ['MC', 'Marks Card', 'student'], ['SR', 'Student Record', 'student'], ['RS', 'Semester Result Sheet', 'group'], ['CIR', 'Examination Circular', 'wide'],
  ].forEach((t) => db.run('INSERT OR IGNORE INTO doc_types (code, name, link) VALUES (?, ?, ?)', ...t));

  // Mandatory for a student's document: name, USN and department (branch).
  [['name', 'Student name', 'text', '', 'student', 1], ['usn', 'USN / Register number', 'text', '', 'student', 1],
    ['title', 'Title / subject', 'text', '', 'general', 1], ['dept', 'Department / Branch', 'list', 'departments', 'all', 1],
    ['prog', 'Program', 'list', 'programs', 'all', 0], ['batch', 'Batch (year of admission)', 'number', '', 'all', 0],
    ['sem', 'Semester', 'number', '', 'all', 0], ['ay', 'Academic year', 'text', '', 'all', 0],
  ].forEach((f, i) => db.run(
    'INSERT OR IGNORE INTO meta_fields (key, label, type, source, scope, required, searchable, core, position) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?)', ...f, i,
  ));

  Object.entries(DEFAULT_SETTINGS).forEach(([key, value]) => db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', key, JSON.stringify(value)));
}
