/* Documents: upload, search, view, approve, archive, delete.
     POST   /api/read                      a scan in, the fields read from it out (passed on to dedms-reader)
     GET    /api/read/health
     POST   /api/documents/check           cross-check fields against the register before submitting
     POST   /api/documents                 multipart: file + meta (JSON: { meta, conf, override }). Filed as Pending
     GET    /api/documents                 search (paged)
     GET    /api/documents/students        the same search, one row per student
     GET    /api/documents/facets          the batches and academic years that occur
     POST   /api/documents/approve         { ids } or { all: true, before }
     GET    /api/documents/:id             one document; recorded as a view
     GET    /api/documents/:id/pages/:n    one page as a picture
     GET    /api/documents/:id/file        the original file (needs "download")
     POST   /api/documents/:id/print       records a print (needs "print")
     PATCH  /api/documents/:id             edit metadata; cross-checked again. With the `version` it was read with, a stale edit is refused
     POST   /api/documents/:id/reject | archive | restore
     DELETE /api/documents/:id             { reason }. Removes the scan and its metadata for good */
import { Router } from 'express';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { inspect, renderPage } from '../../../dedms-reader/src/images.js';
import { requirePerm } from '../auth.js';
import { crossCheck, registered } from '../check.js';
import { now } from '../db.js';
import { Invalid, audit, optionalText, paging, text, whole } from '../util.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const MAX_MB = 100;                                    // one file; the portal limits a batch to 2 GB
export const idOf = (n) => `DOC-${String(n).padStart(6, '0')}`;

/** The SQL condition for what this person may see: by status, and by department if the account is limited to one. */
export function visible(req) {
  const p = req.perms;
  const statuses = ['Approved', ...(p.upload || p.approve ? ['Pending', 'Rejected'] : []), ...(p.delete ? ['Archived'] : [])];
  const where = [`d.status IN (${statuses.map((s) => `'${s}'`).join(', ')})`];
  const params = [];
  if (limitedTo(req.user)) { where.push("d.dept IN (?, '')"); params.push(req.user.dept); }     // '' = college-wide
  return { where, params, statuses };
}
export const limitedTo = (user) => (user.role === 'super' ? '' : user.dept);

const FROM = `FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by LEFT JOIN users a ON a.id = d.approved_by`;
const COLUMNS = `d.*, u.name AS by_name, a.name AS approved_by_name`;
export const present = (d) => ({
  id: idOf(d.id), type: d.type, name: d.name, usn: d.usn, title: d.title, dept: d.dept, prog: d.prog, batch: d.batch, sem: d.sem, ay: d.ay,
  extra: JSON.parse(d.extra), pages: d.pages, fmt: d.fmt, sizeKB: d.size_kb, conf: d.conf, xcheck: d.xcheck, fileName: d.file_name, status: d.status,
  uploaded: d.uploaded_at, by: d.by_name, approvedBy: d.approved_by_name, approvedAt: d.approved_at, rejectReason: d.reject_reason,
});
/** Changes whenever the details that can be edited do. */
const versionOf = (d) => createHash('sha256').update(JSON.stringify([d.name, d.usn, d.title, d.dept, d.prog, d.batch, d.sem, d.ay, d.extra])).digest('base64url').slice(0, 16);
export const select = (db, tail, ...params) => db.all(`SELECT ${COLUMNS} ${FROM} ${tail}`, ...params).map(present);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const phrase = (s) => `"${s.replace(/"/g, '""')}"`;       // quoted, so nothing typed is taken as a search operator
/** The words of a keyword search. Punctuation alone is not one. */
export const wordsIn = (kw) => kw.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
const SORTS = { type: 'd.type', who: 'd.name', dept: 'd.dept', prog: 'd.prog', batch: 'd.batch', sem: 'd.sem', uploaded: 'd.id', status: 'd.status', approved: 'd.approved_at' };

/** The SQL for what was searched for, always within what this person may see. */
export function searchSql(db, req, query = req.query) {
  const q = Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v).trim().slice(0, 200)]));
  const { where, params } = visible(req);
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  ['dept', 'prog', 'type', 'ay', 'status'].forEach((k) => { if (q[k]) add(`d.${k} = ?`, q[k]); });
  ['batch', 'sem'].forEach((k) => { if (q[k]) add(`d.${k} = ?`, Number(q[k]) || 0); });
  // Days as the college's clock has them, both included.
  const midnight = (v, more) => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d + more).toISOString(); };
  if (DAY.test(q.from)) add('d.uploaded_at >= ?', midnight(q.from, 0));
  if (DAY.test(q.to)) add('d.uploaded_at < ?', midnight(q.to, 1));
  if (q.student) add('d.usn = ?', q.student.toUpperCase());
  // The trigram index answers "contains" without reading every document.
  ['name', 'usn'].forEach((k) => {
    if (!q[k]) return;
    if (q[k].length >= 3) add('d.id IN (SELECT rowid FROM documents_who WHERE documents_who MATCH ?)', `${k} : ${phrase(q[k])}`);
    else add(`d.id IN (SELECT rowid FROM documents_who WHERE instr(lower(${k}), lower(?)))`, q[k]);
  });

  const words = wordsIn(q.kw || '');
  if (q.kw && !words.length) add('0');                 // only punctuation: nothing matches, rather than everything
  words.slice(0, 8).forEach((word) => {
    const any = [];
    const values = [];
    if (word.length >= 3) { any.push('d.id IN (SELECT rowid FROM documents_who WHERE documents_who MATCH ?)'); values.push(phrase(word)); }
    const id = word.match(/^doc-?0*(\d{1,15})$/i);
    if (id) { any.push('d.id = ?'); values.push(Number(id[1])); }
    const within = (table, column) => db.all(`SELECT code FROM ${table} WHERE instr(lower(name), lower(?)) OR lower(${column}) = lower(?)`, word, word).map((r) => r.code);
    const codes = (column, list) => { if (list.length) { any.push(`d.${column} IN (${list.map(() => '?').join(', ')})`); values.push(...list); } };
    codes('dept', within('departments', 'short'));
    codes('type', within('doc_types', 'code'));
    // A word such as "grade" names a type and is printed on every scan of it, so the scanned text adds only work.
    if (!any.some((x) => /d\.(dept|type) IN/.test(x))) { any.push('d.id IN (SELECT rowid FROM documents_text WHERE documents_text MATCH ?)'); values.push(`${phrase(word)}*`); }
    add(`(${any.join(' OR ')})`, ...values);
  });
  db.all('SELECT key FROM meta_fields WHERE core = 0 AND active = 1 AND searchable = 1').forEach(({ key }) => {
    if (q[`x_${key}`]) add("instr(lower(json_extract(d.extra, '$.' || ?)), lower(?))", key, q[`x_${key}`]);
  });
  return { sql: `WHERE ${where.join(' AND ')}`, params };
}

export function documentRoutes({ db, files, config, changed }) {
  const router = Router();

  /* ── Search ── */
  router.get('/documents', requirePerm('search'), (req, res) => {
    const { size, page, offset } = paging(req.query);
    const { sql, params } = searchSql(db, req);
    const column = SORTS[req.query.sort] || 'd.id';
    const dir = req.query.dir === 'asc' ? 'ASC' : 'DESC';
    res.json({
      total: db.get(`SELECT COUNT(*) AS n FROM documents d ${sql}`, ...params).n, page, size,
      documents: select(db, `${sql} ORDER BY ${column} ${dir}${column === 'd.id' ? '' : ', d.id DESC'} LIMIT ? OFFSET ?`, ...params, size, offset),
    });
  });

  router.get('/documents/students', requirePerm('search'), (req, res) => {
    const { size, page, offset } = paging(req.query);
    const { sql, params } = searchSql(db, req);
    const seen = visible(req);
    const rows = db.all(`SELECT d.usn, MAX(d.name) AS name, MAX(d.dept) AS dept, MAX(d.batch) AS batch, COUNT(*) AS docs
                         FROM documents d ${sql} AND d.usn <> '' GROUP BY d.usn ORDER BY d.usn LIMIT ? OFFSET ?`, ...params, size, offset);
    res.json({
      total: db.get(`SELECT COUNT(DISTINCT d.usn) AS n FROM documents d ${sql} AND d.usn <> ''`, ...params).n, page, size,
      students: rows.map((r) => ({
        ...r,
        register: registered(db, r.usn, limitedTo(req.user)),
        gradeCards: db.all(`SELECT DISTINCT d.sem FROM documents d WHERE d.usn = ? AND d.type = 'GC' AND d.sem IS NOT NULL AND d.status <> 'Rejected' AND ${seen.where.join(' AND ')}`, r.usn, ...seen.params).map((x) => x.sem),
      })),
    });
  });

  router.get('/documents/facets', requirePerm('search'), (req, res) => {
    const { where, params } = visible(req);
    const values = (column) => db.all(`SELECT DISTINCT d.${column} AS v FROM documents d WHERE ${where.join(' AND ')} AND d.${column} IS NOT NULL AND d.${column} <> '' ORDER BY 1 DESC`, ...params).map((r) => r.v);
    res.json({ batches: values('batch'), years: values('ay') });
  });

  /* ── Reading and checking, before anything is stored ── */
  const reader = async (path, options) => {
    let answer;
    const headers = config.readerSecret ? { 'x-reader-secret': config.readerSecret } : {};
    try { answer = await fetch(config.readerUrl + path, { ...options, headers }); } catch { throw fail(503, 'The reading service is not running'); }
    const body = await answer.json().catch(() => ({ error: 'The reading service gave no answer' }));
    if (answer.status === 401) throw fail(503, 'The reading service refused this server. READER_SECRET must be the same in both.');
    if (!answer.ok) throw fail(answer.status >= 500 ? 503 : answer.status, body.error || body.message || 'The scan could not be read');
    return body;
  };
  router.get('/read/health', requirePerm('upload'), async (req, res) => {
    res.json(await reader('/health').catch((err) => ({ ok: false, message: err.message })));
  });
  // shortcut: readings wait in memory for the document to be submitted; after a restart, or past this many characters, a scan is read again.
  const MAX_HELD = 50e6;
  const readings = new Map();                          // sha256 of the file -> { text, conf }
  let held = 0;
  const forget = (sha256) => { const r = readings.get(sha256); if (r) { held -= r.text.length + 100; readings.delete(sha256); } };
  /** Has this server read the scan. Only this is ever stored: what a browser says is on a scan may be made up. */
  async function readScan(data, sha256) {
    const active = (table, columns) => db.all(`SELECT ${columns} FROM ${table} WHERE active = 1`);
    const body = new FormData();
    body.append('file', new Blob([data]), 'scan');
    body.append('context', JSON.stringify({ types: active('doc_types', 'code, name, link, notes'), departments: active('departments', 'code, name') }));
    const found = await reader('/read', { method: 'POST', body });
    forget(sha256);
    const reading = { text: String(found.text || '').slice(0, 200000), conf: Number(found.confidence) || 0 };
    readings.set(sha256, reading);
    held += reading.text.length + 100;
    for (const oldest of readings.keys()) { if (held <= MAX_HELD) break; forget(oldest); }
    return found;
  }
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  router.post('/read', requirePerm('upload'), async (req, res) => {
    const data = Buffer.from(await (await received(req)).file.arrayBuffer());
    res.json(await readScan(data, hash(data)));
  });
  router.post('/documents/check', requirePerm('upload'), (req, res) => res.json(crossCheck(db, Object(req.body.meta), Number(req.body.conf) || 0, limitedTo(req.user))));

  /* ── Upload ── */
  function sizeOf(req) {
    const size = Number(req.get('content-length'));
    if (!size) throw fail(411, 'The size of the upload is missing');
    if (size > MAX_MB * 1048576) throw fail(413, `One file may be at most ${MAX_MB} MB`);
    return size;
  }

  async function received(req) {
    sizeOf(req);
    let form;
    try {
      form = await new Request('http://dedms.local/', { method: 'POST', headers: { 'content-type': req.get('content-type') || '' }, body: Readable.toWeb(req), duplex: 'half' }).formData();
    } catch { throw new Invalid('Send the scan as form data, in the field "file"'); }
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') throw new Invalid('The file is missing');
    return { form, file };
  }

  /** Runs the cross-check and answers with the checks that failed, '' if none. A failed one goes through only for somebody allowed to accept it, who says why. */
  function crossChecked(req, values, conf, reason, self) {
    const { ok, checks } = crossCheck(db, values, conf, limitedTo(req.user), self);
    if (ok) return '';
    const failed = checks.filter((c) => !c.ok);
    if (!req.perms.override || !reason) throw fail(409, (failed[0] || { text: 'It must be checked by a person first' }).text);
    return failed.map((c) => c.id).join(', ') || 'nothing to check';
  }
  const reasonIn = (body) => optionalText(body.override, 'Reason', 300);
  const recordOverride = (req, id, failed, reason) => audit(db, req, 'Cross-check override', { target: idOf(id), detail: `Failed: ${failed}. Reason: ${reason}` });

  /** Checks metadata against Masters and returns it as database columns. */
  function readMeta(m, user) {
    const type = db.get('SELECT * FROM doc_types WHERE code = ?', String(m.type || ''));
    if (!type) throw new Invalid('Choose a document type');
    const fields = db.all('SELECT * FROM meta_fields WHERE active = 1').filter((f) => (
      f.scope === 'student' ? type.link === 'student' : f.scope === 'general' ? type.link !== 'student' : type.link !== 'wide' || f.key === 'ay'));
    const values = {};
    fields.forEach((f) => {
      let v = optionalText(m[f.key], f.label);
      if (f.key === 'usn') v = v.toUpperCase().replace(/\s/g, '');
      if (f.required && !v) throw new Invalid(`${f.label} is required`);
      if (v && f.type === 'number') v = whole(v, f.label);
      if (v && f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Invalid(`${f.label} must be a date`);
      if (v && f.type === 'list' && !db.get(`SELECT 1 AS x FROM ${f.source === 'programs' ? 'programs' : 'departments'} WHERE code = ?`, v)) throw new Invalid(`${f.label} is not in Masters`);
      values[f.key] = v;
    });
    if (values.batch && (values.batch < 1940 || values.batch > 2100)) throw new Invalid('Batch must be a year');
    if (values.sem && values.sem > 20) throw new Invalid('Semester is not valid');
    const only = limitedTo(user);
    if (only && values.dept !== only) throw fail(403, 'Your account is limited to one department, and this document belongs to another');
    const extra = Object.fromEntries(fields.filter((f) => !f.core && values[f.key] !== '').map((f) => [f.key, values[f.key]]));
    return {
      type: type.code, name: values.name || '', usn: values.usn || '', title: values.title || '', dept: values.dept || '', prog: values.prog || '',
      batch: values.batch || null, sem: values.sem || null, ay: values.ay || '', extra: JSON.stringify(extra),
    };
  }

  router.post('/documents', requirePerm('upload'), async (req, res) => {
    const { form, file } = await received(req);
    let sent;
    try { sent = Object(JSON.parse(form.get('meta'))); } catch { throw new Invalid('The document details are missing'); }
    const values = readMeta(Object(sent.meta), req.user);
    const reason = reasonIn(sent);

    const data = Buffer.from(await file.arrayBuffer());
    const { kind, pages } = await inspect(data);
    const sha256 = hash(data);
    const sizeKB = Math.max(1, Math.round(data.length / 1024));
    if (usedKB() + sizeKB > db.setting('storage').capacityGB * 1048576) throw fail(507, 'The storage set aside for documents is full. A Super Administrator can raise it in Settings.');
    const sameFile = () => {
      const { where, params } = visible(req);
      const copy = db.get(`SELECT d.id, ${where.join(' AND ')} AS seen FROM documents d WHERE d.sha256 = ? AND d.status <> 'Rejected'`, ...params, sha256);
      if (copy) throw fail(409, `This exact file is already filed${copy.seen ? ` as ${idOf(copy.id)}` : ''}`);
    };
    sameFile();
    const { text: read, conf } = readings.get(sha256) || await readScan(data, sha256).then(() => readings.get(sha256), (err) => {
      if (err.status >= 500 && Number(sent.conf) > 0) throw err;      // it was read before: filing it now would lose its text
      return { text: '', conf: 0 };
    });
    const checked = () => crossChecked(req, values, conf, reason);
    checked();
    const stored = await files.write(data);
    let id;
    try {
      id = db.tx(() => {
        sameFile();                                    // both again: another upload may have finished meanwhile
        const failed = checked();
        const row = {
          ...values, pages, fmt: kind.toUpperCase(), size_kb: sizeKB, conf, xcheck: failed ? 'Accepted by hand' : 'Verified', status: 'Pending',
          uploaded_at: now(), uploaded_by: req.user.id, file: stored, sha256, file_name: optionalText(file.name, 'File name', 255),
        };
        const cols = Object.keys(row);
        const n = Number(db.run(`INSERT INTO documents (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...Object.values(row)).lastInsertRowid);
        db.run('INSERT INTO documents_text (rowid, text) VALUES (?, ?)', n, read);
        audit(db, req, 'Upload', { target: idOf(n), detail: `${row.fmt}, ${pages} page(s), ${row.file_name}` });
        if (failed) recordOverride(req, n, failed, reason);
        return n;
      });
    } catch (err) { await files.remove(stored); throw err; }
    forget(sha256);
    changed(sizeKB);
    res.status(201).json({ id: idOf(id) });
  });
  const usedKB = () => changed.usedKB();

  /* ── One document ── */
  function find(req, statuses) {
    const n = Number((String(req.params.id).match(/^DOC-(\d{1,15})$/) || [])[1]);
    const { where, params } = visible(req);
    const doc = n && db.get(`SELECT ${COLUMNS} ${FROM} WHERE d.id = ? AND ${where.join(' AND ')}`, n, ...params);
    if (!doc) throw fail(404, 'Document not found');   // the same answer for "does not exist" and "not yours to see"
    if (statuses && !statuses.includes(doc.status)) throw fail(409, `This document is ${doc.status.toLowerCase()}`);
    return doc;
  }
  const record = (req, action, doc, detail) => audit(db, req, action, { target: idOf(doc.id), detail });

  /** Recorded once in five minutes, so turning pages or reloading does not flood the log. */
  const recordView = (req, doc) => {
    const recent = db.get("SELECT 1 AS x FROM audit WHERE target = ? AND user_id = ? AND action = 'View' AND at > ?", idOf(doc.id), req.user.id, new Date(Date.now() - 300000).toISOString());
    if (!recent) record(req, 'View', doc);
  };

  router.get('/documents/:id', requirePerm('search'), (req, res) => {
    const doc = find(req);
    recordView(req, doc);
    res.json({
      ...present(doc),
      version: versionOf(doc),
      text: (db.get('SELECT text FROM documents_text WHERE rowid = ?', doc.id) || { text: '' }).text,
      student: registered(db, doc.usn, limitedTo(req.user)),
      activity: db.all(`SELECT x.at, x.actor, x.action, x.detail, u.name, u.role FROM audit x LEFT JOIN users u ON u.id = x.user_id WHERE x.target = ? ORDER BY x.id DESC LIMIT 12`, idOf(doc.id)),
    });
  });
  // shortcut: pages are drawn in this process, one viewer at a time; move to worker threads if opening pages gets slow with many viewers.
  router.get('/documents/:id/pages/:n', requirePerm('search'), async (req, res) => {
    const doc = find(req);
    const n = whole(req.params.n, 'Page', { min: 1, max: doc.pages });
    recordView(req, doc);
    res.type('jpeg').send(await renderPage(await files.read(doc.file), n, 2200));
  });
  router.get('/documents/:id/file', requirePerm('download'), async (req, res) => {
    const doc = find(req);
    const data = await files.read(doc.file);
    record(req, 'Download', doc);
    res.attachment(`${idOf(doc.id)}.${doc.fmt.toLowerCase()}`).send(data);
  });
  router.post('/documents/:id/print', requirePerm('print'), (req, res) => { record(req, 'Print', find(req)); res.json({ ok: true }); });

  router.patch('/documents/:id', requirePerm('editmeta'), (req, res) => {
    const doc = find(req);
    if (req.body.version && req.body.version !== versionOf(doc)) {
      return res.status(409).json({ stale: true, error: 'Somebody else changed these details after you opened them. Nothing was saved. Close the form and open it again to see them as they are now.' });
    }
    const values = readMeta({ ...doc, ...JSON.parse(doc.extra), ...req.body, type: doc.type }, req.user);
    const differs = (k) => String(values[k] ?? '') !== String(doc[k] ?? '');
    const reason = reasonIn(req.body);
    const failed = ['name', 'usn', 'title', 'dept', 'batch', 'sem'].some(differs) ? crossChecked(req, values, null, reason, doc.id) : '';
    if (failed) values.xcheck = 'Accepted by hand';
    db.tx(() => {
      db.run(`UPDATE documents SET ${Object.keys(values).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(values), doc.id);
      record(req, 'Edit metadata', doc, Object.keys(values).filter(differs).map((k) => `${k}: ${doc[k] || 'blank'} → ${values[k] || 'blank'}`).join('; '));
      if (failed) recordOverride(req, doc.id, failed, reason);
    });
    changed();
    return res.json({ ok: true });
  });

  /* Another person decides on an upload, unless Settings say otherwise. A Super Administrator may override this for a document they name. */
  const OWN = 'You cannot approve or reject your own upload. Another person must do it.';
  const OVERRIDE = 'Own upload: Super Administrator override';
  const isOwn = (req, doc) => doc.uploaded_by === req.user.id && db.setting('security').selfApproval !== true;

  router.post('/documents/approve', requirePerm('approve'), (req, res) => {
    const { where, params } = visible(req);
    let pick;
    if (req.body.all === true) { pick = 'd.uploaded_at <= ?'; params.push(text(req.body.before, 'Time of the list')); }   // nothing that arrived after the list was shown
    else {
      const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).slice(0, 2000).map((id) => Number(String(id).replace(/^DOC-/, '')) || 0);
      if (!ids.length) throw new Invalid('Choose at least one document');
      pick = `d.id IN (${ids.map(() => '?').join(', ')})`; params.push(...ids);
    }
    const override = req.user.role === 'super' && req.body.all !== true;
    let approved = 0;
    let skipped = 0;
    db.tx(() => {
      db.all(`SELECT d.id, d.uploaded_by FROM documents d WHERE ${where.join(' AND ')} AND d.status = 'Pending' AND ${pick}`, ...params).forEach((d) => {
        const own = isOwn(req, d);
        if (own && !override) { skipped += 1; return; }
        db.run("UPDATE documents SET status = 'Approved', approved_by = ?, approved_at = ?, reject_reason = '' WHERE id = ?", req.user.id, now(), d.id);
        record(req, 'Approve', d, own ? OVERRIDE : '');
        approved += 1;
      });
    });
    if (skipped && !approved && req.body.all !== true) throw fail(403, OWN);
    changed();
    res.json({ approved, skipped });
  });

  const move = (path, perm, from, to, action) => router.post(`/documents/:id/${path}`, requirePerm(perm), (req, res) => {
    const doc = find(req, from);
    const reason = path === 'reject' ? text(req.body && req.body.reason, 'Reason', { max: 500 }) : '';
    const own = path === 'reject' && isOwn(req, doc);
    if (own && req.user.role !== 'super') throw fail(403, OWN);
    db.run('UPDATE documents SET status = ?, reject_reason = ? WHERE id = ?', to, reason, doc.id);
    record(req, action, doc, own ? `${OVERRIDE}. ${reason}` : reason);
    changed();
    res.json({ ok: true });
  });
  move('reject', 'approve', ['Pending'], 'Rejected', 'Reject');
  move('archive', 'delete', ['Approved'], 'Archived', 'Archive');
  move('restore', 'delete', ['Archived'], 'Approved', 'Restore');

  router.delete('/documents/:id', requirePerm('delete'), async (req, res) => {
    const doc = find(req);
    const reason = text(req.body && req.body.reason, 'Reason', { max: 400 });
    db.tx(() => {
      db.run('DELETE FROM documents WHERE id = ?', doc.id);
      record(req, 'Delete', doc, reason);
    });
    await files.remove(doc.file);
    changed(-doc.size_kb);
    res.json({ ok: true });
  });

  return router;
}
