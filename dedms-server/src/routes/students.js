/* The student register: the list uploads are cross-checked against.
     GET  /api/students               search by USN, name, department, batch (paged)
     GET  /api/students/:usn          one student
     POST /api/students/import        a CSV export of the register (needs the "masters" permission); ?preview=1 only says what it would do
     GET  /api/students/imports/last  the import that can be taken back
     POST /api/students/imports/:id/undo   takes it back
   The import adds new students and updates existing ones. It never removes anyone. */
import { Router } from 'express';
import express from 'express';
import { now } from '../db.js';
import { requirePerm } from '../auth.js';
import { registered, usnParts } from '../check.js';
import { Invalid, audit, paging, parseCsv } from '../util.js';
import { limitedTo } from './documents.js';

const fail = (status, message) => Object.assign(new Error(message), { status });

// Column names people actually use in register exports, mapped to ours.
const COLUMNS = {
  usn: ['usn', 'register number', 'register no', 'reg no', 'regno', 'usn no'],
  name: ['name', 'student name', 'student', 'full name'],
  email: ['email', 'email address', 'e-mail', 'mail', 'email id'],
  dept: ['dept', 'department', 'branch', 'dept code', 'branch code'],
  prog: ['prog', 'program', 'programme', 'course', 'degree'],
  batch: ['batch', 'year of admission', 'admission year', 'year', 'batch year'],
};

/** Excel saves a plain "CSV" in the old Windows encoding, where an accented letter is not valid UTF-8. */
function decoded(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

// A name that lost its letters on the way: "??? ????" (Excel's plain CSV has no Hindi or Kannada), or UTF-8 opened as Windows text and saved again.
const SPOILED = /\ufffd|\?\?|à[¤¥²³]|Ã[\u0080-\u00bf]/;
const LABEL = { name: 'name', email: 'email', dept: 'department', prog: 'program', batch: 'batch' };
const ONLY_LOOKING = new Error('preview');
const KEPT_IMPORTS = 5;                                // older ones cannot be taken back, and what they replaced is forgotten

export function studentRoutes({ db }) {
  const router = Router();

  router.get('/students', requirePerm('search'), (req, res) => {
    const { size, page, offset } = paging(req.query);
    const where = [];
    const params = [];
    if (limitedTo(req.user)) { where.push('dept = ?'); params.push(limitedTo(req.user)); }
    if (req.query.q) { where.push('(instr(lower(usn), lower(?)) OR instr(lower(name), lower(?)))'); params.push(String(req.query.q), String(req.query.q)); }
    if (req.query.dept) { where.push('dept = ?'); params.push(req.query.dept); }
    if (req.query.prog) { where.push('prog = ?'); params.push(req.query.prog); }
    if (req.query.batch) { where.push('batch = ?'); params.push(Number(req.query.batch) || 0); }
    const sql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    res.json({
      total: db.get(`SELECT COUNT(*) AS n FROM students ${sql}`, ...params).n,
      page, size,
      students: db.all(`SELECT usn, name, email, dept, prog, batch FROM students ${sql} ORDER BY usn LIMIT ? OFFSET ?`, ...params, size, offset),
    });
  });

  /** The last import that can be taken back, of those this person could have made. */
  const lastImport = (req) => db.get('SELECT i.id, i.at, i.added, i.updated, u.name AS by FROM imports i JOIN users u ON u.id = i.user_id WHERE i.id = (SELECT MAX(id) FROM imports) AND i.dept = ?', limitedTo(req.user)) || null;
  router.get('/students/imports/last', requirePerm('masters'), (req, res) => res.json({ last: lastImport(req) }));

  router.post('/students/imports/:id/undo', requirePerm('masters'), (req, res) => {
    const result = db.tx(() => {
      const last = lastImport(req);
      if (!last || last.id !== Number(req.params.id)) throw fail(409, 'Only the latest import can be taken back. Reload the page.');
      const rows = db.all('SELECT usn, before FROM import_rows WHERE import = ?', last.id);
      for (const { usn, before } of rows) {
        db.run('DELETE FROM students WHERE usn = ?', usn);
        const s = before && JSON.parse(before);
        if (s) db.run('INSERT INTO students (usn, name, email, dept, prog, batch, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', s.usn, s.name, s.email, s.dept, s.prog, s.batch, s.updated_at);
      }
      db.run('DELETE FROM imports WHERE id = ?', last.id);
      const removed = rows.filter((r) => !r.before).length;
      audit(db, req, 'Register import', { detail: `Import ${last.id} taken back: ${removed} removed, ${rows.length - removed} restored` });
      return { removed, restored: rows.length - removed };
    });
    res.json(result);
  });

  router.get('/students/:usn', requirePerm('search'), (req, res) => {
    const student = registered(db, String(req.params.usn).toUpperCase(), limitedTo(req.user));
    if (!student) throw fail(404, 'No student with that USN is in the register');   // the same answer for another department's student
    res.json(student);
  });

  router.post('/students/import', requirePerm('masters'), express.raw({ type: ['text/csv', 'text/plain'], limit: '20mb' }), (req, res) => {
    const csv = Buffer.isBuffer(req.body) ? decoded(req.body) : '';
    if (!csv.trim()) throw new Invalid('Send the register as CSV text (Content-Type: text/csv)');
    const { head, records } = parseCsv(csv);
    const column = Object.fromEntries(Object.entries(COLUMNS).map(([ours, names]) => [ours, names.find((n) => head.includes(n))]));
    const twice = Object.values(column).find((n) => n && head.indexOf(n) !== head.lastIndexOf(n));
    if (twice) throw new Invalid(`The file has two columns called "${twice}". Remove one of them.`);
    const lacking = ['usn', 'name', 'dept'].filter((c) => !column[c]);
    if (lacking.length) throw new Invalid(`The file needs these columns: USN, Name and Department (or Branch). Missing: ${lacking.join(', ')}`);

    // Departments and programs may be given by code, short name or full name.
    const lookup = (rows) => new Map(rows.flatMap((r) => [[r.code.toLowerCase(), r.code], [r.short.toLowerCase(), r.code], [r.name.toLowerCase(), r.code]]));
    const departments = lookup(db.all('SELECT code, short, name FROM departments'));
    const programs = lookup(db.all('SELECT code, short, name FROM programs'));

    const only = limitedTo(req.user);
    let added = 0;
    let updated = 0;
    let unchanged = 0;
    const changes = [];                                // students already in the register who would be changed
    const skipped = [];
    const doubtful = [];                               // imported as written, but worth a look
    const seen = new Map();                            // USN -> its line in this file
    const skip = (line, reason) => { if (skipped.length < 200) skipped.push({ line, reason }); };
    let skippedCount = 0;
    const doubt = (line, reason) => { if (doubtful.length < 200) doubtful.push({ line, reason }); };
    const preview = req.query.preview === '1';
    let total;

    const work = () => {
      const id = db.run('INSERT INTO imports (at, user_id, dept, added, updated) VALUES (?, ?, ?, 0, 0)', now(), req.user.id, only).lastInsertRowid;
      records.forEach((r) => {
        const usn = (r[column.usn] || '').toUpperCase().replace(/[\s-]/g, '');
        const name = (r[column.name] || '').replace(/\s+/g, ' ').trim();
        const parts = usnParts(usn);
        const named = departments.get((r[column.dept] || '').toLowerCase());
        const dept = named || (parts && departments.get(parts.dept.toLowerCase()));
        let reason = '';
        if (!parts) reason = `"${r[column.usn] || ''}" is not a valid USN`;
        else if (!name) reason = 'the name is empty';
        else if (SPOILED.test(name)) reason = `the name "${name}" is not readable: its letters were lost when the file was saved. Save it in Excel as "CSV UTF-8"`;
        else if (!dept) reason = `department "${r[column.dept] || ''}" is not in Masters`;
        else if (seen.has(usn)) reason = `${usn} is already on line ${seen.get(usn)}; that one was used`;
        const existed = db.get('SELECT * FROM students WHERE usn = ?', usn);
        if (!reason && only && (dept !== only || (existed && existed.dept !== only))) reason = `${usn} is outside your department`;
        if (reason) { skippedCount += 1; skip(r.line, reason); return; }

        seen.set(usn, r.line);

        // What the file does not say stays as it is; for a new student, program and batch are worked out from the USN.
        const known = existed || { prog: parts.prog, batch: parts.batch, email: '' };
        const given = (c) => (column[c] && r[column[c]]) || '';
        const prog = programs.get(given('prog').toLowerCase()) || known.prog;
        const year = /^20\d\d(?!\d)|^19[5-9]\d(?!\d)/.test(given('batch')) ? Number.parseInt(given('batch'), 10) : 0;
        const batch = year || known.batch;
        const mail = column.email ? given('email').toLowerCase() : known.email;
        const validMail = !mail || /^[^\s@]+@[^\s@]+$/.test(mail);
        const email = validMail ? mail : known.email;
        const unsure = [
          given('dept') && !named && `department "${given('dept')}" is not in Masters; ${dept} was taken from the USN`,
          given('batch') && !year && `the batch "${given('batch')}" is not a year; ${batch} was used`,
          given('prog') && !programs.has(given('prog').toLowerCase()) && `the program "${given('prog')}" is not in Masters; ${prog} was used`,
          !validMail && `the email "${mail}" is not an address and was left out`,
        ].filter(Boolean);
        if (unsure.length) doubt(r.line, `${usn}: ${unsure.join('; ')}`);
        // Not refused: a student who changes branch, or joins in the second year, keeps the USN.
        const differs = [dept !== parts.dept && `department ${dept}`, batch !== parts.batch && `batch ${batch}`].filter(Boolean).join(' and ');
        if (differs) doubt(r.line, `${usn} has ${differs}, but the USN says ${parts.dept}, ${parts.batch}`);

        const is = { name, email, dept, prog, batch };
        const changed = existed ? Object.keys(is).filter((k) => existed[k] !== is[k]) : [];
        if (existed && !changed.length) { unchanged += 1; return; }
        if (existed && changes.length < 200) changes.push({ line: r.line, usn, what: changed.map((k) => `${LABEL[k]} "${existed[k]}" → "${is[k]}"`).join(', ') });
        db.run(`INSERT INTO students (usn, name, email, dept, prog, batch, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(usn) DO UPDATE SET name = excluded.name, email = excluded.email, dept = excluded.dept,
                  prog = excluded.prog, batch = excluded.batch, updated_at = excluded.updated_at`,
        usn, name, email, dept, prog, batch, now());
        db.run('INSERT INTO import_rows (import, usn, before) VALUES (?, ?, ?)', id, usn, existed ? JSON.stringify(existed) : null);
        if (existed) updated += 1; else added += 1;
      });
      total = db.get("SELECT COUNT(*) AS n FROM students WHERE ? IN ('', dept)", only).n;
      if (preview) throw ONLY_LOOKING;                 // the same steps as the real thing, and then none of them is kept
      if (added + updated) {
        db.run('UPDATE imports SET added = ?, updated = ? WHERE id = ?', added, updated, id);
        db.run('DELETE FROM imports WHERE id NOT IN (SELECT id FROM imports ORDER BY id DESC LIMIT ?)', KEPT_IMPORTS);
      } else db.run('DELETE FROM imports WHERE id = ?', id);
      audit(db, req, 'Register import', { detail: `${added} added, ${updated} updated, ${unchanged} already the same, ${skippedCount} skipped` });
    };
    try { db.tx(work); } catch (err) { if (err !== ONLY_LOOKING) throw err; }

    const used = new Set(Object.values(column));
    res.json({ added, updated, unchanged, skipped: skippedCount, problems: skipped, doubtful, changes, ignored: head.filter((h) => h && !used.has(h)), total });
  });

  return router;
}
