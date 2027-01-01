/* Made-up students and documents, for trying the portal.
     npm run sample -- add 10000      students, with about two documents each (scans, text and details)
     npm run sample -- remove         takes all sample data out again, and nothing else
   Adding is all or nothing: if it fails or is stopped with Ctrl+C, the database is as it was.
   Refuses to add to a database that holds real records. Every page is stamped as a sample. */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { audit, readConfig } from '../src/util.js';
import { now, openDatabase } from '../src/db.js';
import { openFiles } from '../src/files.js';
import { halfYears } from '../src/register.js';

const sharp = createRequire(new URL('../../dedms-reader/package.json', import.meta.url))('sharp');
const MARK = 'Sample';                                 // in documents.xcheck, where real ones say Verified or Accepted by hand
const EMAIL = '@sample.example';

const FIRST = 'Aarav Aditi Aditya Akash Akshata Amit Amruta Ananya Anirudh Anjali Arjun Asha Bhavana Bharath Chaitra Chetan Darshan Deepa Dhanush Divya Farhan Ganesh Gowri Harini Harsha Irfan Ishaan Jyothi Kavya Kiran Kriti Lakshmi Madhu Mahesh Manasa Manoj Meera Mohammed Nandini Naveen Neha Nikhil Nisha Pooja Pranav Prerana Priya Rahul Rakshita Ravi Rohan Sahana Sanjay Shreya Siddharth Sneha Suhas Tanvi Varun Vidya'.split(' ');
const LAST = 'Acharya Bhat Desai Fernandes Gowda Hegde Iyer Jain Joshi Kamath Khan Kulkarni Kumar Menon Murthy Naik Nair Nayak Pai Patil Prabhu Rai Rao Reddy Shah Sharma Shenoy Shetty Singh Srinivas'.split(' ');
const SUBJECTS = {
  CS: ['Data Structures', 'Operating Systems', 'Computer Networks', 'Database Systems', 'Compiler Design', 'Machine Learning'],
  IS: ['Information Security', 'Data Mining', 'Software Engineering', 'Web Technologies', 'Cloud Computing', 'Big Data Analytics'],
  EC: ['Signals and Systems', 'Digital Signal Processing', 'VLSI Design', 'Control Systems', 'Embedded Systems', 'Antennas'],
  EE: ['Electrical Machines', 'Power Systems', 'Power Electronics', 'Control Systems', 'High Voltage Engineering', 'Drives'],
  ME: ['Thermodynamics', 'Fluid Mechanics', 'Machine Design', 'Heat Transfer', 'Manufacturing Processes', 'Robotics'],
  CV: ['Structural Analysis', 'Surveying', 'Concrete Technology', 'Geotechnical Engineering', 'Transportation Engineering', 'Hydrology'],
  CH: ['Mass Transfer', 'Chemical Kinetics', 'Process Control', 'Heat Transfer', 'Polymer Science', 'Plant Design'],
  BT: ['Genetics', 'Biochemistry', 'Bioprocess Engineering', 'Immunology', 'Bioinformatics', 'Cell Biology'],
};
const POINTS = { O: 10, 'A+': 9, A: 8, 'B+': 7, B: 6, C: 5, F: 0 };
const TOPICS = [
  ['Makeup examinations', 'Students who missed an examination because of illness may register for the makeup examination.', 'A medical certificate must be attached. The fee is Rs. 1500 per course.'],
  ['Revaluation of answer scripts', 'Applications for revaluation must be submitted within 7 days of the results.', 'The fee is Rs. 1000 per answer script.'],
  ['Conduct in the examination hall', 'Mobile phones, smart watches and programmable calculators are not allowed.', 'Candidates must arrive 20 minutes early with their identity card.'],
  ['Examination fee payment', 'The examination fee is Rs. 2400 for each semester and is paid online.', 'A late fee of Rs. 200 is charged after the last date.'],
  ['Collection of hall tickets', 'Hall tickets are given out at the department office.', 'Students with less than 85 percent attendance do not receive a hall ticket.'],
  ['Issue of degree certificates', 'Degree certificates are handed out at the convocation.', 'Absent graduates may collect them within 90 days with a photo identity card.'],
  ['Scribe for students with disabilities', 'A scribe and 20 extra minutes for each hour are allowed on request.', 'The request must reach the Examination Section 15 days before the examination.'],
  ['Correction of names in grade cards', 'Spelling mistakes in a name are corrected free of charge within 30 days.', 'A copy of the school leaving certificate must be attached.'],
];

// The same "random" data every time, so two people testing see the same thing.
let seed = 20261;
const random = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (list) => list[Math.floor(random() * list.length)];
const year = (batch, sem) => { const y = batch + Math.floor((sem - 1) / 2); return `${y}-${String(y + 1).slice(2)}`; };

const picture = (lines, format) => {
  const safe = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const step = Math.min(44, 880 / lines.length);
  const body = lines.map((l, i) => `<text x="60" y="${130 + i * step}" font-size="${Math.min(24, step * 0.8)}">${safe(l)}</text>`).join('');
  const image = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="560" height="720" viewBox="0 0 800 1030"><rect width="100%" height="100%" fill="#fff"/><text x="400" y="60" font-size="26" font-weight="bold" fill="#b00" text-anchor="middle">SAMPLE - NOT A REAL DOCUMENT</text><g font-family="Georgia">${body}</g></svg>`));
  return (format === 'png' ? image.png({ palette: true, colours: 8 }) : format === 'tiff' ? image.greyscale().tiff({ compression: 'deflate' }) : image.jpeg({ quality: 60 })).toBuffer();
};

function* documents(students, names) {
  for (const [i, s] of students.entries()) {
    const due = Math.min(8, Math.max(0, halfYears() - s.batch * 2));
    const who = [`Name : ${s.name}`, `USN : ${s.usn}`, `Branch : ${names[s.dept]}`];
    const base = { name: s.name, usn: s.usn, dept: s.dept, prog: 'UG', batch: s.batch };
    // Every 40th student has a complete file; the others show an office part-way through its backlog.
    const sems = i % 40 === 0 ? Array.from({ length: due }, (_, n) => n + 1) : due ? [due] : [];
    for (const sem of sems) {
      const marks = [0, 1, 2, 3].map((n) => [SUBJECTS[s.dept][(sem + n) % 6], random() < 0.04 ? 'F' : pick(['O', 'A+', 'A+', 'A', 'A', 'B+', 'B', 'C'])]);
      const sgpa = (marks.reduce((sum, [, g]) => sum + POINTS[g], 0) / marks.length).toFixed(2);
      const failed = marks.filter(([, g]) => g === 'F').map(([subject]) => subject);
      s.last = { sem, sgpa, failed };
      yield { ...base, type: 'GC', sem, ay: year(s.batch, sem), lines: ['GRADE CARD', ...who, `Semester : ${sem}`, `Academic Year : ${year(s.batch, sem)}`, ...marks.map(([subject, g]) => `${subject} : Grade ${g}`), `SGPA : ${sgpa}`, `Result : ${failed.length ? `FAIL in ${failed.join(', ')}` : 'PASS'}`] };
    }
    if (due === 8) {
      const type = i % 3 ? 'PDC' : 'DC';
      yield { ...base, type, lines: [type === 'DC' ? 'DEGREE CERTIFICATE' : 'PROVISIONAL DEGREE CERTIFICATE', ...who, 'has completed the Bachelor of Engineering', `CGPA : ${(6 + random() * 3.8).toFixed(2)}`] };
    } else if (i % 2) yield { ...base, type: 'SR', lines: ['STUDENT RECORD', ...who, `Year of admission : ${s.batch}`, `Admitted through : ${pick(['CET', 'COMEDK', 'Management quota'])}`] };
  }
  const groups = Map.groupBy(students.filter((s) => s.last), (s) => `${s.dept}|${s.batch}`);
  for (const [key, group] of groups) {
    const [dept, batch] = key.split('|');
    for (let n = 0; n < group.length; n += 40) {
      const { sem } = group[0].last;
      const section = String.fromCharCode(65 + (n / 40) % 26);
      yield { type: 'RS', title: `${dept} batch ${batch} semester ${sem} results, section ${section} (Sample)`, dept, prog: 'UG', batch: Number(batch), sem, ay: year(Number(batch), sem),
        lines: ['SEMESTER RESULT SHEET', `Department : ${names[dept]}`, `Semester : ${sem}  Section : ${section}`, ...group.slice(n, n + 40).map((s) => `${s.usn}  ${s.name}  SGPA ${s.last.sgpa}  ${s.last.failed.length ? 'FAIL' : 'PASS'}`)] };
    }
  }
  const thisYear = new Date().getFullYear();
  for (let y = thisYear - 4; y <= thisYear; y += 1) {
    for (const [n, [title, ...says]] of TOPICS.entries()) {
      yield { type: 'CIR', title: `${title} ${y} (Sample)`, ay: `${y}-${String(y + 1).slice(2)}`, lines: ['EXAMINATION CIRCULAR', `Ref : SAMPLE/COE/${y}/${n + 1}`, `Subject : ${title}`, ...says, `This applies to the year ${y}.`] };
    }
  }
}

async function add(db, files, count) {
  if (!Number.isInteger(count) || count < 1 || count > 40000) throw new Error('Give a number of students from 1 to 40000');
  const real = db.get('SELECT (SELECT COUNT(*) FROM documents WHERE xcheck <> ?) + (SELECT COUNT(*) FROM students WHERE email NOT LIKE ?) AS n', MARK, `%${EMAIL}`).n;
  if (real) throw new Error(`This database holds ${real} real record(s). Sample data is not mixed with them.`);
  const owner = db.get("SELECT id FROM users WHERE role = 'super' AND active = 1 ORDER BY id LIMIT 1");
  if (!owner) throw new Error('Run "npm run setup" first');
  if (db.get("SELECT 1 AS x FROM audit WHERE action = 'Sample data' AND detail LIKE 'Added%' AND id > COALESCE((SELECT MAX(id) FROM audit WHERE action = 'Sample data' AND detail LIKE 'Removed%'), 0)")) throw new Error('Sample data is already there. Remove it first.');

  const names = Object.fromEntries(db.all('SELECT code, name FROM departments').map((d) => [d.code, d.name]));
  const depts = Object.keys(SUBJECTS).filter((d) => names[d]);
  const thisYear = new Date().getFullYear();
  const students = Array.from({ length: count }, (_, i) => {
    const dept = depts[i % depts.length];
    const batch = thisYear - 6 + (Math.floor(i / depts.length) % 7);
    // 0XX is no college's code, so no made-up USN can be a real student's.
    return { usn: `0XX${String(batch).slice(2)}${dept}${String(Math.floor(i / depts.length / 7) + 1).padStart(3, '0')}`, name: `${pick(FIRST)} ${pick(LAST)}`, dept, batch };
  });
  const all = [...documents(students, names)];
  for (let i = all.length - 1; i > 0; i -= 1) { const j = Math.floor(random() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  // Spread over last year, oldest first, as if scanned day by day. The newest are still waiting for approval.
  const begin = Date.now() - 365 * 864e5;
  let stopped = false;
  process.once('SIGINT', () => { stopped = true; });
  const made = [];                                     // what goes into the database, all at once when every scan is there
  const written = [];
  let batch = [];
  const keep = async (data) => { const name = await files.write(data); written.push(name); return name; };
  try {
    for (let from = 0; from < all.length; from += 200) {
      if (stopped) throw new Error('Stopped');
      batch = all.slice(from, from + 200).map(async (d, k) => {
        const n = from + k;
        const fmt = ['jpg', 'png', 'tiff'][n % 3];
        const data = await picture(d.lines, fmt);
        const uploaded = new Date(begin + (n / all.length) * 365 * 864e5).toISOString();
        const status = n > all.length * 0.98 ? 'Pending' : n % 211 === 0 ? 'Rejected' : n % 307 === 0 ? 'Archived' : 'Approved';
        return { text: `SAMPLE - NOT A REAL DOCUMENT\n${d.lines.join('\n')}`, row: {
          type: d.type, name: d.name || '', usn: d.usn || '', title: d.title || '', dept: d.dept || '', prog: d.prog || '', batch: d.batch || null, sem: d.sem || null, ay: d.ay || '',
          pages: 1, fmt: fmt.toUpperCase(), size_kb: Math.max(1, Math.round(data.length / 1024)), conf: 88 + (n % 12), xcheck: MARK, status,
          uploaded_at: uploaded, uploaded_by: owner.id, approved_by: ['Approved', 'Archived'].includes(status) ? owner.id : null, approved_at: ['Approved', 'Archived'].includes(status) ? uploaded : null,
          reject_reason: status === 'Rejected' ? 'Scan is cut off at the bottom' : '', file: await keep(data), sha256: createHash('sha256').update(data).digest('hex'), file_name: `sample-${n + 1}.${fmt}`,
        } };
      });
      made.push(...await Promise.all(batch));
      if (from % 2000 === 0) console.log(`${made.length} of ${all.length} documents`);
    }
    db.tx(() => {
      audit(db, null, 'Sample data', { detail: `Added ${count} made-up students and their documents`, user: null });
      students.forEach((s) => db.run('INSERT OR IGNORE INTO students (usn, name, email, dept, prog, batch, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', s.usn, s.name, s.usn.toLowerCase() + EMAIL, s.dept, 'UG', s.batch, now()));
      made.forEach(({ row, text }) => {
        const cols = Object.keys(row);
        const id = db.run(`INSERT INTO documents (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, ...Object.values(row)).lastInsertRowid;
        db.run('INSERT INTO documents_text (rowid, text) VALUES (?, ?)', id, text);
      });
    });
  } catch (err) {
    await Promise.allSettled(batch);                   // the others of the batch may still be writing
    await Promise.all(written.map((name) => files.remove(name)));
    throw new Error(`Nothing was added. ${err.message}`, { cause: err });
  }
  console.log(`Added ${count} students and ${all.length} documents.`);
}

async function remove(db, files) {
  let docs = 0;
  for (;;) {
    const part = db.all('SELECT id, file FROM documents WHERE xcheck = ? LIMIT 500', MARK);
    if (!part.length) break;
    db.tx(() => part.forEach((d) => db.run('DELETE FROM documents WHERE id = ?', d.id)));
    await Promise.all(part.map((d) => files.remove(d.file)));
    docs += part.length;
  }
  const { changes } = db.run('DELETE FROM students WHERE email LIKE ?', `%${EMAIL}`);
  audit(db, null, 'Sample data', { detail: `Removed ${changes} made-up students and ${docs} documents`, user: null });
  console.log(`Removed ${changes} sample students and ${docs} sample documents.`);
}

const [what, count] = process.argv.slice(2);
if (!['add', 'remove'].includes(what)) { console.error('Usage: npm run sample -- add <students>   or   npm run sample -- remove'); process.exit(1); }
const config = readConfig();
const db = openDatabase(path.join(config.dataDir, 'dedms.sqlite'));
try {
  const files = openFiles(path.join(config.dataDir, 'files'), config.keyFile);
  await (what === 'add' ? add(db, files, Number(count)) : remove(db, files));
} catch (err) { console.error(err.message); process.exitCode = 1; } finally { db.close(); }
