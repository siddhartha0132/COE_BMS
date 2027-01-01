/* Cross-check: compares what was read from a document with the student register and the repository.

   Reading a scan can go wrong. These are plain rules, so a wrong reading is caught and sent to a person
   instead of being filed under the wrong student. "Verified" means every check passed. */

/** Below this reading confidence a person must look at the document. */
const MIN_CONFIDENCE = 88;

/** Filed once per semester, so without the semester they cannot be told apart. (The portal has the same list in lib/students.js.) */
export const PER_SEMESTER = ['GC', 'MC'];

const clean = (s) => String(s || '').toLowerCase().replace(/[^\p{L} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Same person's name, allowing for word order ("Rao Anita"). Not for a misread letter: neighbours in the register may be Ravi and Rani. */
function sameName(a, b) {
  const [x, y] = [a, b].map((name) => clean(name).split(' ').sort().join(' '));
  return x !== '' && x === y;
}

const READ = { type: 'Document type', name: 'Name', usn: 'USN', sem: 'Semester' };
/** What was entered differently from what was read on the scan, as sentences. Word order of a name and capitals do not count. */
export const retyped = (read, entered) => Object.entries(READ).filter(([k]) => entered[k] && (k === 'name' ? !sameName(read[k], entered[k]) : String(read[k] ?? '').toUpperCase() !== String(entered[k]).toUpperCase()))
  .map(([k, label]) => `${label}: ${read[k] ? `the scan was read as “${read[k]}”` : 'not read from the scan'}, entered as “${entered[k]}”`);

/** A USN inside a sentence. Loose on purpose: whether it is one is for `usnParts`, whose it is for the register. */
export const USN_IN = /\b\d[A-Z]{2}\d{2}[A-Z]{2,3}\d{2,3}\b/i;

/** What a USN says by itself: 1BF24AI112 was admitted in 2024 to department AI. An S or P before the department marks PG or Ph.D. Null if it is not a USN. */
export function usnParts(usn) {
  const m = usn.match(/^\d[A-Z]{2}(\d{2})([SP]?)([A-Z]{2})\d{2,3}$/);
  return m && { batch: (m[1] < '90' ? 2000 : 1900) + Number(m[1]), prog: { S: 'PG', P: 'PHD' }[m[2]] || 'UG', dept: m[3] };
}

/** The register entry with this USN, or null. `only` is the department the account is limited to, '' for none: a student
    of another department gets the same answer as one who does not exist. */
export const registered = (db, usn, only) => db.get("SELECT usn, name, email, dept, prog, batch FROM students WHERE usn = ? AND ? IN ('', dept)", usn, only) || null;

/** Result: { student, checks: [{ id, ok, text }], ok }. `student` is the register entry with that USN, or null.
    Looks only at what an account limited to the department `only` may know about ('' = no limit). `confidence` is null
    when no scan is being read, and `self` is the document being edited, which is not a copy of itself, nor is it one of the version it `replaces`. */
export function crossCheck(db, meta, confidence, only, self = 0, replaces = 0) {
  const checks = [];
  let student = null;
  const type = db.get('SELECT * FROM doc_types WHERE code = ?', String(meta.type || ''));
  if (!type) return { student, checks, ok: false };
  const forStudent = type.link === 'student';
  const usn = String(meta.usn || '').trim().toUpperCase();
  const title = String(meta.title || '').trim();

  if (forStudent && usn) {
    student = registered(db, usn, only);
    checks.push({ id: 'usn', ok: Boolean(student), text: `USN ${usn} is ${student ? '' : 'not '}in the student register${only ? ' for your department' : ''}` });
    if (student) {
      const nameOk = sameName(meta.name, student.name);
      checks.push({ id: 'name', ok: nameOk, text: nameOk ? 'Name on the document matches the register' : `Name on the document is “${meta.name || 'blank'}”; the register has “${student.name}”` });
      const placeOk = (!meta.dept || meta.dept === student.dept) && (!meta.batch || Number(meta.batch) === student.batch);
      checks.push({ id: 'dept', ok: placeOk, text: placeOk ? 'Department and batch agree with the register' : `Department or batch differs from the register (${student.dept}, ${student.batch})` });
    }
  }
  if (PER_SEMESTER.includes(type.code) && !Number(meta.sem)) checks.push({ id: 'sem', ok: false, text: 'The semester could not be read' });
  if (forStudent ? usn : title) {
    // Each department may have its own circular called "Valuation camp", and so may the whole college ('*' or '').
    const place = type.link === 'wide' ? String(meta.dept || '').replace('*', '') : null;
    const copy = db.get(`SELECT id, status FROM documents WHERE ${forStudent ? 'usn' : 'title'} = ? AND type = ? AND sem IS ? AND status <> 'Rejected' AND (dept = '' OR ? IN ('', dept)) AND dept = COALESCE(?, dept) AND replaced_by IS NULL AND id NOT IN (?, ?)`,
      forStudent ? usn : title, type.code, Number(meta.sem) || null, only, place, self, replaces);
    checks.push({ id: 'copy', ok: !copy, text: copy ? `This ${type.name.toLowerCase()} is already in the repository` : 'No copy of it in the repository yet', ...(copy && copy.status === 'Approved' && { doc: `DOC-${String(copy.id).padStart(6, '0')}` }) });
  }
  if (confidence !== null) {
    const sure = confidence >= MIN_CONFIDENCE;
    checks.push({ id: 'conf', ok: sure, text: confidence > 0 ? `Read at ${sure ? '' : 'only '}${confidence}% confidence` : 'The scan could not be read' });
  }
  return { student, checks, ok: checks.length > 0 && checks.every((c) => c.ok) };
}
