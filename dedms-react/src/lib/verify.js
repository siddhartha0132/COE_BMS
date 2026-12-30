/* Cross-check: compares what was read from a document with the student register and the repository.

   Reading a scan (OCR or an AI model) can be wrong. This step is plain rules, not a model, so a wrong
   reading is caught and sent to a person instead of being filed under the wrong student.
   A document is filed automatically only when every check passes. */
import { db } from '../store/store';
import { deptOf, typeByCode } from './lookups';

/** Below this reading confidence a person must look at the document. */
export const MIN_CONFIDENCE = 88;

const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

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
  const x = clean(a);
  const y = clean(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (x.split(' ').sort().join(' ') === y.split(' ').sort().join(' ')) return true;
  return editDistance(x, y) <= 2;
}

const keyOf = (type, who, sem) => [type, String(who || '').trim().toLowerCase(), sem || ''].join('|');

/**
 * Builds the lookups once, then returns crossCheck(meta, confidence) for any number of documents.
 * Result: { student, checks: [{ id, ok, text }], ok } where `student` is the register entry the
 * document was matched to (USN, name, email) and `ok` is true only if every check passed.
 */
export function makeChecker() {
  const register = new Map(db.students.map((s) => [s.usn, s]));
  const filed = new Set(db.docs
    .filter((d) => d.status !== 'Deleted' && d.status !== 'Rejected')
    .map((d) => keyOf(d.type, d.usn || d.title, d.sem)));

  return function crossCheck(meta, confidence) {
    const type = typeByCode(meta.type);
    const checks = [];
    let student = null;
    if (!type) return { student, checks, ok: false };

    const forStudent = type.link === 'student';
    const usn = String(meta.usn || '').trim().toUpperCase();

    if (forStudent && usn) {
      student = register.get(usn) || null;
      checks.push({ id: 'usn', ok: Boolean(student), text: student ? `USN ${usn} is in the student register` : `USN ${usn} is not in the student register` });
      if (student) {
        const nameOk = sameName(meta.name, student.name);
        checks.push({
          id: 'name', ok: nameOk,
          text: nameOk ? 'Name on the document matches the register' : `Name on the document is “${meta.name || 'blank'}”; the register has “${student.name}”`,
        });
        const placeOk = (!meta.dept || meta.dept === student.dept) && (!meta.batch || Number(meta.batch) === student.batch);
        checks.push({
          id: 'dept', ok: placeOk,
          text: placeOk ? 'Department and batch agree with the register'
            : `Department or batch differs from the register (${(deptOf(student.dept) || {}).short || student.dept}, ${student.batch})`,
        });
      }
    }

    const who = forStudent ? usn : meta.title;
    if (who) {
      const copy = filed.has(keyOf(meta.type, who, Number(meta.sem) || ''));
      checks.push({ id: 'copy', ok: !copy, text: copy ? `This ${type.name.toLowerCase()} is already in the repository` : 'No copy of it in the repository yet' });
    }
    if (confidence) {
      const sure = confidence >= MIN_CONFIDENCE;
      checks.push({ id: 'conf', ok: sure, text: sure ? `Read at ${confidence}% confidence` : `Read at only ${confidence}% confidence` });
    }
    return { student, checks, ok: checks.length > 0 && checks.every((c) => c.ok) };
  };
}
