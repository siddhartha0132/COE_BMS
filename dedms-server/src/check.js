/* Cross-check: compares what was read from a document with the student register and the repository.

   Reading a scan can go wrong. These are plain rules, so a wrong reading is caught and sent to a person
   instead of being filed under the wrong student. "Verified" means every check passed. */

/** Below this reading confidence a person must look at the document. */
const MIN_CONFIDENCE = 88;

/** Filed once per semester, so without the semester they cannot be told apart. (The portal has the same list in lib/students.js.) */
const PER_SEMESTER = ['GC', 'MC'];

const clean = (s) => String(s || '').toLowerCase().replace(/[^\p{L} ]/gu, ' ').replace(/\s+/g, ' ').trim();

/** Number of single-letter edits between two strings. */
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** Same person's name, allowing for word order ("Rao Anita") and a letter or two misread. */
export function sameName(a, b) {
  const x = clean(a).slice(0, 200);
  const y = clean(b).slice(0, 200);
  if (!x || !y) return false;
  if (x === y || x.split(' ').sort().join(' ') === y.split(' ').sort().join(' ')) return true;
  return editDistance(x, y) <= 2;
}

/** Result: { student, checks: [{ id, ok, text }], ok }. `student` is the register entry with that USN, or null. */
export function crossCheck(db, meta, confidence) {
  const checks = [];
  let student = null;
  const type = db.get('SELECT * FROM doc_types WHERE code = ?', String(meta.type || ''));
  if (!type) return { student, checks, ok: false };
  const forStudent = type.link === 'student';
  const usn = String(meta.usn || '').trim().toUpperCase();
  const title = String(meta.title || '').trim();

  if (forStudent && usn) {
    student = db.get('SELECT usn, name, email, dept, prog, batch FROM students WHERE usn = ?', usn) || null;
    checks.push({ id: 'usn', ok: Boolean(student), text: `USN ${usn} is ${student ? '' : 'not '}in the student register` });
    if (student) {
      const nameOk = sameName(meta.name, student.name);
      checks.push({ id: 'name', ok: nameOk, text: nameOk ? 'Name on the document matches the register' : `Name on the document is “${meta.name || 'blank'}”; the register has “${student.name}”` });
      const placeOk = (!meta.dept || meta.dept === student.dept) && (!meta.batch || Number(meta.batch) === student.batch);
      checks.push({ id: 'dept', ok: placeOk, text: placeOk ? 'Department and batch agree with the register' : `Department or batch differs from the register (${student.dept}, ${student.batch})` });
    }
  }
  if (PER_SEMESTER.includes(type.code) && !Number(meta.sem)) checks.push({ id: 'sem', ok: false, text: 'The semester could not be read' });
  if (forStudent ? usn : title) {
    const copy = db.get(`SELECT id FROM documents WHERE ${forStudent ? 'usn' : 'title'} = ? AND type = ? AND sem IS ? AND status <> 'Rejected'`,
      forStudent ? usn : title, type.code, Number(meta.sem) || null);
    checks.push({ id: 'copy', ok: !copy, text: copy ? `This ${type.name.toLowerCase()} is already in the repository` : 'No copy of it in the repository yet' });
  }
  if (Number(confidence) > 0) {
    const sure = confidence >= MIN_CONFIDENCE;
    checks.push({ id: 'conf', ok: sure, text: `Read at ${sure ? '' : 'only '}${confidence}% confidence` });
  }
  return { student, checks, ok: checks.length > 0 && checks.every((c) => c.ok) };
}
