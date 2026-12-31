/* Questions the Examination Section asks about its own work, answered by the database alone: a language model reading
   a few documents cannot tell what is missing, how many there are, or when something was uploaded. */
import { registered, usnParts } from './check.js';
import { limitedTo } from './routes/documents.js';

const MISSING = /\b(missing|without|lack|lacks|lacking|(not|n['’]t|never)( yet)?( been)? (have|got|uploaded|submitted|filed|scanned|received))\b/i;
const STUDENTS = /\b(how many|number of|count)\b.*\bstudents\b/i;
const PAPERS = /\b(document|file|record|card|certificate|circular|sheet)s?\b/i;
const PER_SEMESTER = ['GC', 'MC'];                     // as in the portal's lib/students.js
const SHOWN = 20;
// The first one named counts, so a follow-up can be put in front of the question it follows.
export const semIn = (said) => { const m = said.match(/\bsem(?:ester)?\s*(\d{1,2})\b|\b(\d{1,2})(?:st|nd|rd|th)\s+sem/i); return m ? Number(m[1] || m[2]) : 0; };
export const batchIn = (said) => Number((said.match(/\b(20\d\d)\b(?!-)/) || [])[1]) || 0;

const STATUS = [
  ['Pending', /\b(pending|waiting|awaiting|unapproved|to be approved|(not|n['’]t)( yet)?( been)? approved)\b/i],
  ['Rejected', /\breject(ed|ion|ions)?\b/i],
  ['Archived', /\barchived?\b/i],
];
export const statusIn = (said) => (STATUS.find(([, words]) => words.test(said)) || ['Approved'])[0];

const day = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** "yesterday", "last 7 days", "this month" as { from, to }, both included. Null if no such words. */
export function period(said, today = new Date()) {
  const [y, m, d] = [today.getFullYear(), today.getMonth(), today.getDate()];
  const monday = d - ((today.getDay() + 6) % 7);
  const range = (from, to = [y, m, d]) => ({ from: day(new Date(...from)), to: day(new Date(...to)) });
  const days = said.match(/\b(?:last|past) (\d{1,3}) days\b/i);
  if (days) return range([y, m, d - Math.max(1, days[1]) + 1]);
  if (/\btoday\b/i.test(said)) return range([y, m, d]);
  if (/\byesterday\b/i.test(said)) return range([y, m, d - 1], [y, m, d - 1]);
  if (/\bthis week\b/i.test(said)) return range([y, m, monday]);
  if (/\blast week\b/i.test(said)) return range([y, m, monday - 7], [y, m, monday - 1]);
  if (/\bthis month\b/i.test(said)) return range([y, m, 1]);
  if (/\blast month\b/i.test(said)) return range([y, m - 1, 1], [y, m, 0]);
  return null;
}

const MARKS = /\b(marks?|grades?|results?|[sc]gpa|scored?)\b/i;
/** "Which batch is 1BF24AI112?": about the student and not about a document. */
export const asksAboutUsn = (said) => /\b(batch|dept|department|branch|program(me)?|admitted|admission|join(ed)?|graduates?|means?|meaning|decode|who is)\b/i.test(said) && !PAPERS.test(said) && !MARKS.test(said);
/** Batch, department and program of a USN: from the register, or else from the USN itself. Empty if it is not a valid USN. */
export function aboutUsn(db, req, usn) {
  const student = registered(db, usn, limitedTo(req.user));
  const s = student || usnParts(usn);
  if (!s) return '';
  const prog = db.get('SELECT name, sems FROM programs WHERE code = ?', s.prog);
  const dept = db.get('SELECT name FROM departments WHERE code = ?', s.dept);
  const years = prog && prog.sems ? `-${String(s.batch + Math.ceil(prog.sems / 2)).slice(-2)}` : '';
  const facts = `batch ${s.batch}${years}, department ${s.dept} (${dept ? dept.name : 'not in Masters'})${prog ? `, ${prog.name}` : ''}`;
  return student ? `${usn} is ${student.name}: ${facts}.` : `${usn} means ${facts}. This is worked out from the USN; the student is not in the register, or not in your department.`;
}

/** Answers "who is missing what" and "how many students" from the student register. Null if the question is neither.
    `wants` is the question that says what is asked for; `said` also holds the one it follows, if any. */
export function fromRegister(db, req, wants, said, { dept, type, usn, name }) {
  const missing = MISSING.test(wants) && PAPERS.test(said);
  if (!missing && !(STUDENTS.test(wants) && !PAPERS.test(wants))) return null;
  const reply = (answer, filters) => ({ answer, sources: [], filters });
  const sem = semIn(usn || name ? wants : said);        // for one student every semester is listed unless one is named here
  const batch = batchIn(said);
  const only = limitedTo(req.user);
  if (only && dept && dept !== only) return reply('Your account does not cover that department.');

  if (!missing && sem) return reply('The student register holds the batch, not the current semester. Ask by batch, for example "How many students are in the 2022 batch?"');
  const kind = db.get('SELECT code, name, link FROM doc_types WHERE code = ?', type || '');
  if (missing && (!kind || kind.link !== 'student')) return reply('Name the document that is missing, for example "Which CSE students of the 2022 batch are missing the semester 5 grade card?"');

  const where = [];
  const params = [];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  if (dept || only) add('s.dept = ?', dept || only);
  if (usn) add('s.usn = ?', usn);
  else if (name) add('s.name = ? COLLATE NOCASE', name);
  else if (batch) add('s.batch = ?', batch);
  const FROM = 'FROM students s LEFT JOIN programs p ON p.code = s.prog';
  const all = () => (where.length ? `WHERE ${where.join(' AND ')}` : '');
  const filters = Object.fromEntries(Object.entries({ usn, name: usn ? '' : name, dept: dept || only, batch: usn || name ? 0 : batch, sem, type }).filter(([, v]) => v));
  const count = () => db.get(`SELECT COUNT(*) AS n ${FROM} ${all()}`, ...params).n;
  if (!missing) { const n = count(); return reply(`${n} ${n === 1 ? 'student is' : 'students are'} in the register.`, filters); }

  // Two semesters a year from admission, up to the length of the program: the same rule as on the student's page.
  const DUE = 'MIN(COALESCE(p.sems, 8), MAX(0, (? - s.batch) * 2))';
  const year = new Date().getFullYear();
  const FILED = "SELECT d.sem FROM documents d WHERE d.usn = s.usn AND d.type = ? AND d.status IN ('Approved', 'Pending')";
  if (usn || name) {
    const found = db.all(`SELECT s.usn, s.name, ${DUE} AS due ${FROM} ${all()} LIMIT 6`, year, ...params);
    if (!found.length) return reply('That student is not in the register, or not in your department.', filters);
    if (found.length > 1) return reply(`More than one student is called ${found[0].name}: ${found.map((s) => s.usn).join(', ')}${found.length > 5 ? ' and others' : ''}. Ask again with the USN.`, filters);
    const [s] = found;
    const have = db.all("SELECT DISTINCT sem FROM documents WHERE usn = ? AND type = ? AND status IN ('Approved', 'Pending')", s.usn, type).map((r) => r.sem);
    const who = `${s.name} (${s.usn})`;
    if (!PER_SEMESTER.includes(type)) return reply(`${who}: the ${kind.name} is ${have.length ? 'filed' : 'missing'}.`, filters);
    const gone = Array.from({ length: s.due }, (_, i) => i + 1).filter((n) => !have.includes(n) && (!sem || n === sem));
    if (sem > s.due) return reply(`${who} has not completed semester ${sem} yet.`, filters);
    return reply(`${who}: ${gone.length ? `the ${kind.name} is missing for semester ${gone.join(', ')}` : sem ? `the semester ${sem} ${kind.name} is filed` : `no ${kind.name} is missing`}. ${s.due} semesters are completed so far.`, filters);
  }
  if (PER_SEMESTER.includes(type)) {
    if (!sem) return reply(`Name the semester too, for example "Which students of the 2022 batch are missing the semester 5 ${kind.name.toLowerCase()}?"`);
    add(`${DUE} >= ?`, year, sem);
  }
  const due = count();
  if (PER_SEMESTER.includes(type)) add(`NOT EXISTS (${FILED} AND d.sem = ?)`, type, sem); else add(`NOT EXISTS (${FILED})`, type);
  const n = count();
  const first = db.all(`SELECT s.usn, s.name ${FROM} ${all()} ORDER BY s.usn LIMIT ${SHOWN}`, ...params);
  return reply(`${n} of ${due} students ${n === 1 ? 'is' : 'are'} missing the ${sem ? `semester ${sem} ` : ''}${kind.name}. A document waiting for approval is not counted as missing.${
    n ? `\n${n > SHOWN ? `The first ${SHOWN} by USN:\n` : ''}${first.map((s) => `${s.usn}  ${s.name}`).join('\n')}` : ''}`, filters);
}
