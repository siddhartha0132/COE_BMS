/* The student register: the list uploads are cross-checked against.
     GET  /api/students               search by USN, name, department, batch (paged)
     GET  /api/students/:usn          one student
     POST /api/students/import        a CSV export of the register (needs the "masters" permission)
   The import adds new students and updates existing ones. It never removes anyone. */
import { Router } from 'express';
import express from 'express';
import { now } from '../db.js';
import { requirePerm } from '../auth.js';
import { registered } from '../check.js';
import { Invalid, audit, paging, parseCsv } from '../util.js';
import { limitedTo } from './documents.js';

const USN = /^\d[A-Z]{2}\d{2}[SP]?[A-Z]{2}\d{2,3}$/;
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

  router.get('/students/:usn', requirePerm('search'), (req, res) => {
    const student = registered(db, String(req.params.usn).toUpperCase(), limitedTo(req.user));
    if (!student) throw fail(404, 'No student with that USN is in the register');   // the same answer for another department's student
    res.json(student);
  });

  router.post('/students/import', requirePerm('masters'), express.text({ type: ['text/csv', 'text/plain'], limit: '20mb' }), (req, res) => {
    if (typeof req.body !== 'string' || !req.body.trim()) throw new Invalid('Send the register as CSV text (Content-Type: text/csv)');
    const { head, records } = parseCsv(req.body);
    const column = Object.fromEntries(Object.entries(COLUMNS).map(([ours, names]) => [ours, names.find((n) => head.includes(n))]));
    const lacking = ['usn', 'name', 'dept'].filter((c) => !column[c]);
    if (lacking.length) throw new Invalid(`The file needs these columns: USN, Name and Department (or Branch). Missing: ${lacking.join(', ')}`);

    // Departments and programs may be given by code, short name or full name.
    const lookup = (rows) => new Map(rows.flatMap((r) => [[r.code.toLowerCase(), r.code], [r.short.toLowerCase(), r.code], [r.name.toLowerCase(), r.code]]));
    const departments = lookup(db.all('SELECT code, short, name FROM departments'));
    const programs = lookup(db.all('SELECT code, short, name FROM programs'));

    const only = limitedTo(req.user);
    let added = 0;
    let updated = 0;
    const skipped = [];
    const skip = (line, reason) => { if (skipped.length < 200) skipped.push({ line, reason }); };
    let skippedCount = 0;

    db.tx(() => {
      records.forEach((r) => {
        const usn = (r[column.usn] || '').toUpperCase().replace(/[\s-]/g, '');
        const name = (r[column.name] || '').replace(/\s+/g, ' ').trim();
        const parts = usn.match(/^\d[A-Z]{2}(\d{2})([SP]?)([A-Z]{2})\d{2,3}$/);
        const dept = departments.get((r[column.dept] || '').toLowerCase()) || (parts && departments.get(parts[3].toLowerCase()));
        let reason = '';
        if (!USN.test(usn)) reason = `"${r[column.usn] || ''}" is not a valid USN`;
        else if (!name) reason = 'the name is empty';
        else if (!dept) reason = `department "${r[column.dept] || ''}" is not in Masters`;
        const existed = db.get('SELECT dept FROM students WHERE usn = ?', usn);
        if (!reason && only && (dept !== only || (existed && existed.dept !== only))) reason = `${usn} is outside your department`;
        if (reason) { skippedCount += 1; skip(r.line, reason); return; }

        // Program and batch may be left out of the file: both can be worked out from the USN.
        const given = column.prog ? programs.get((r[column.prog] || '').toLowerCase()) : undefined;
        const prog = given || (parts[2] === 'S' ? 'PG' : parts[2] === 'P' ? 'PHD' : 'UG');
        const year = column.batch ? Number.parseInt(r[column.batch], 10) : NaN;
        const batch = year >= 1950 && year <= 2100 ? year : 2000 + Number(parts[1]);
        const mail = column.email ? (r[column.email] || '').toLowerCase() : '';

        db.run(`INSERT INTO students (usn, name, email, dept, prog, batch, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(usn) DO UPDATE SET name = excluded.name, email = excluded.email, dept = excluded.dept,
                  prog = excluded.prog, batch = excluded.batch, updated_at = excluded.updated_at`,
        usn, name, mail, dept, prog, batch, now());
        if (existed) updated += 1; else added += 1;
      });
      audit(db, req, 'Register import', { detail: `${added} added, ${updated} updated, ${skippedCount} skipped` });
    });

    res.json({ added, updated, skipped: skippedCount, problems: skipped, total: db.get("SELECT COUNT(*) AS n FROM students WHERE ? IN ('', dept)", only).n });
  });

  return router;
}
