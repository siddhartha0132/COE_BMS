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

  /* 2: documents and their search indexes, password age */
  `
  CREATE TABLE documents (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,            -- shown as DOC-000001; never used twice
    type          TEXT NOT NULL,
    name          TEXT NOT NULL DEFAULT '',
    usn           TEXT NOT NULL DEFAULT '',
    title         TEXT NOT NULL DEFAULT '',                     -- for documents that belong to no single student
    dept          TEXT NOT NULL DEFAULT '',                     -- '' = college-wide
    prog          TEXT NOT NULL DEFAULT '',
    batch         INTEGER,
    sem           INTEGER,
    ay            TEXT NOT NULL DEFAULT '',
    extra         TEXT NOT NULL DEFAULT '{}',                   -- JSON: values of the metadata fields added in Masters
    pages         INTEGER NOT NULL,
    fmt           TEXT NOT NULL,
    size_kb       INTEGER NOT NULL,
    conf          INTEGER NOT NULL DEFAULT 0,
    xcheck        TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Archived')),
    uploaded_at   TEXT NOT NULL,
    uploaded_by   INTEGER NOT NULL REFERENCES users(id),
    approved_by   INTEGER REFERENCES users(id),
    approved_at   TEXT,
    reject_reason TEXT NOT NULL DEFAULT '',
    file          TEXT NOT NULL,                                -- name of the encrypted scan, see files.js
    sha256        TEXT NOT NULL,                                -- of the original, to notice the same file twice
    file_name     TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX documents_sha ON documents(sha256);
  CREATE INDEX documents_usn ON documents(usn, type, sem, status);
  CREATE INDEX documents_title ON documents(title, type) WHERE title <> '';
  CREATE INDEX documents_place ON documents(dept, batch, sem, status);
  CREATE INDEX documents_batch ON documents(batch, status);
  CREATE INDEX documents_ay ON documents(ay, status);
  CREATE INDEX documents_type ON documents(type, status);
  CREATE INDEX documents_name ON documents(name);
  CREATE INDEX documents_approved ON documents(approved_at);
  CREATE INDEX documents_by ON documents(uploaded_by);
  CREATE INDEX documents_when ON documents(status, uploaded_at);
  CREATE INDEX documents_figures ON documents(status, dept, prog, batch, type, uploaded_at, pages, size_kb, conf);
  CREATE INDEX audit_target ON audit(target);
  CREATE INDEX audit_action ON audit(action, at);

  -- Full-text indexes: any part of a name, USN or title, and whole words of the scanned text.
  CREATE VIRTUAL TABLE documents_who USING fts5(name, usn, title, tokenize = 'trigram');
  CREATE VIRTUAL TABLE documents_text USING fts5(text);
  CREATE TRIGGER documents_added AFTER INSERT ON documents BEGIN
    INSERT INTO documents_who (rowid, name, usn, title) VALUES (new.id, new.name, new.usn, new.title);
  END;
  CREATE TRIGGER documents_edited AFTER UPDATE OF name, usn, title ON documents BEGIN
    UPDATE documents_who SET name = new.name, usn = new.usn, title = new.title WHERE rowid = new.id;
  END;
  CREATE TRIGGER documents_removed AFTER DELETE ON documents BEGIN
    DELETE FROM documents_who WHERE rowid = old.id;
    DELETE FROM documents_text WHERE rowid = old.id;
  END;

  ALTER TABLE users ADD COLUMN password_changed_at TEXT;
  UPDATE users SET password_changed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now');
  `,

  /* 3: pieces of each document's text with their embeddings, for search by meaning and the assistant (passages.js) */
  `
  ALTER TABLE documents ADD COLUMN embedded INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX documents_to_embed ON documents(id) WHERE embedded = 0;
  CREATE TABLE passages (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    doc   INTEGER NOT NULL,
    page  INTEGER NOT NULL,
    text  TEXT NOT NULL,
    vec   BLOB NOT NULL,
    model TEXT NOT NULL
  );
  CREATE INDEX passages_doc ON passages(doc);
  CREATE TRIGGER passages_stale AFTER UPDATE OF type, name, usn, title, dept, sem, ay ON documents BEGIN
    UPDATE documents SET embedded = 0 WHERE id = new.id;
  END;
  CREATE TRIGGER passages_removed AFTER DELETE ON documents BEGIN
    DELETE FROM passages WHERE doc = old.id;
  END;
  `,

  /* 4: wrong passwords and codes one by one, with where they came from. Replaces users.failed_logins and users.locked_until, which are no longer used. */
  `
  CREATE TABLE login_failures (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ip      TEXT NOT NULL,
    at      TEXT NOT NULL,
    is_code INTEGER NOT NULL
  );
  CREATE INDEX login_failures_user ON login_failures(user_id, at);
  `,

  /* 5: until now the department of a circular was dropped and the whole college could see it. Somebody has to look at those. */
  `
  ALTER TABLE documents ADD COLUMN check_dept INTEGER NOT NULL DEFAULT 0;
  UPDATE documents SET check_dept = 1 WHERE dept = '';
  CREATE INDEX documents_check_dept ON documents(id) WHERE check_dept = 1;
  `,

  /* 6: register imports, with what each one changed, so that a bad one can be taken back */
  `
  CREATE TABLE imports (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id),
    dept    TEXT NOT NULL DEFAULT '',                           -- the department the importer was limited to, '' for none
    added   INTEGER NOT NULL,
    updated INTEGER NOT NULL
  );
  CREATE TABLE import_rows (
    import INTEGER NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
    usn    TEXT NOT NULL,
    before TEXT                                                 -- JSON: the student as they were; NULL if the import added them
  );
  CREATE INDEX import_rows_import ON import_rows(import);
  `,

  /* 7: every accepted version of training.md; the newest is the one in use */
  `
  CREATE TABLE training (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    at   TEXT NOT NULL,
    by   TEXT NOT NULL,                                         -- who accepted it, '' for the one installed first
    text TEXT NOT NULL
  );
  `,

  /* 8: newer versions of a document, types that two people approve, and how long each type is kept */
  `
  ALTER TABLE documents ADD COLUMN replaces INTEGER;               -- the older version this one is to replace
  ALTER TABLE documents ADD COLUMN replace_reason TEXT NOT NULL DEFAULT '';
  ALTER TABLE documents ADD COLUMN replaced_by INTEGER;            -- set when the newer one is approved; this one is then Archived
  ALTER TABLE documents ADD COLUMN checked_by INTEGER REFERENCES users(id);      -- the first of two people
  CREATE INDEX documents_replaced ON documents(replaced_by) WHERE replaced_by IS NOT NULL;
  ALTER TABLE doc_types ADD COLUMN two_people INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE doc_types ADD COLUMN keep_years INTEGER NOT NULL DEFAULT 0;        -- 0 = for ever
  `,

  /* 9: an emergency account ends by itself */
  `
  ALTER TABLE users ADD COLUMN until TEXT;                          -- NULL for everybody else
  `,

  /* 10: from a version to the ones that replace it */
  `
  CREATE INDEX documents_replaces ON documents(replaces) WHERE replaces IS NOT NULL;
  `,
];

/* ── What a new installation starts with. All of it can be changed in the portal afterwards. ── */

export const PERMS = ['search', 'download', 'print', 'upload', 'editmeta', 'approve', 'override', 'wide', 'reports', 'masters', 'users', 'audit', 'delete', 'storage'];
export const ROLES = ['super', 'admin', 'viewer'];
const ALLOWED = {
  super: PERMS,                                                 // always everything; enforced in code as well
  admin: ['search', 'download', 'print', 'upload', 'editmeta', 'approve', 'reports'],
  viewer: ['search', 'download'],
};

export const DEFAULT_SETTINGS = {
  security: { minLen: 10, mixed: true, expiryDays: 90, lockout: 5, lockMinutes: 15, mfa: 'super', sessionMin: 20, selfApproval: false },
  storage: { mode: 'onprem', capacityGB: 500 },
  backup: { time: '23:00', keepDaily: 30, keepMonthly: 12 },
  alerts: { email: '', diskGB: 10 },
};

export function seedDefaults(db) {
  ROLES.forEach((role) => PERMS.forEach((perm) => {
    db.run('INSERT OR IGNORE INTO role_permissions (role, perm, allowed) VALUES (?, ?, ?)', role, perm, ALLOWED[role].includes(perm) ? 1 : 0);
  }));

  [['CS', 'CSE', 'Computer Science & Engineering'], ['IS', 'ISE', 'Information Science & Engineering'],
    ['EC', 'ECE', 'Electronics & Communication Engineering'], ['EE', 'EEE', 'Electrical & Electronics Engineering'],
    ['ME', 'ME', 'Mechanical Engineering'], ['CV', 'CV', 'Civil Engineering'], ['CH', 'CHE', 'Chemical Engineering'], ['BT', 'BT', 'Biotechnology'],
    ['AI', 'AI', 'Artificial Intelligence & Machine Learning'],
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
