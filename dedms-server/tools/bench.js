/* Measures the SRS targets: search within 3 seconds, 10 lakh documents, 50 users at once.
     npm run bench -- <empty folder> [documents]
   Fills a throwaway database with made-up documents (metadata and text, no scans) and times real requests. */
import path from 'node:path';
import { existsSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/db.js';

const [folder, count = '1000000'] = process.argv.slice(2);
if (!folder) { console.error('Usage: npm run bench -- <empty folder> [documents]'); process.exit(1); }
const file = path.join(folder, 'bench.sqlite');
const filled = existsSync(file);
const db = openDatabase(file);
const N = Number(count);
const pick = (list, i) => list[i % list.length];
const DEPTS = ['CS', 'IS', 'EC', 'EE', 'ME', 'CV', 'CH', 'BT'];
const FIRST = ['Aarav', 'Aditi', 'Akash', 'Ananya', 'Bhavana', 'Chetan', 'Deepa', 'Ganesh', 'Harini', 'Kavya', 'Kiran', 'Lakshmi', 'Manoj'];
const LAST = ['Rao', 'Gowda', 'Shetty', 'Hegde', 'Nair', 'Reddy', 'Kulkarni', 'Patil', 'Iyer', 'Bhat', 'Murthy'];

if (!filled) {
  console.time(`filling ${N} documents`);
  db.run("INSERT INTO users (id, name, email, role, password_hash, must_change_password) VALUES (1, 'Bench', 'bench@college.example', 'super', 'x', 0)");
  db.exec('PRAGMA synchronous = OFF; PRAGMA cache_size = -400000');
  // Indexes and triggers are put back after the rows are in, which is many times faster.
  const later = db.all("SELECT name, type, sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = 'documents' AND sql IS NOT NULL");
  later.forEach((x) => db.exec(`DROP ${x.type} ${x.name}`));
  for (let from = 0; from < N; from += 50000) {
    db.tx(() => {
      const text = [];
      for (let i = from; i < Math.min(N, from + 50000); i += 1) {
        const student = Math.floor(i / 10);                       // ten documents for each student
        const batch = 2000 + (student % 26);
        const dept = pick(DEPTS, Math.floor(student / 26));
        const usn = `1BM${String(batch % 100).padStart(2, '0')}${dept}${String(Math.floor(student / 208) % 1000).padStart(3, '0')}`;
        const name = `${pick(FIRST, student)} ${pick(LAST, Math.floor(student / 13))}`;
        const sem = (i % 10) + 1 <= 8 ? (i % 10) + 1 : null;
        const { lastInsertRowid } = db.run(`INSERT INTO documents (type, name, usn, dept, prog, batch, sem, ay, pages, fmt, size_kb, conf, xcheck, status, uploaded_at, uploaded_by, file, sha256)
          VALUES (?, ?, ?, ?, 'UG', ?, ?, ?, 1, 'PDF', 300, 95, 'Verified', ?, ?, 1, '', ?)`, sem ? 'GC' : i % 2 ? 'PDC' : 'DC', name, usn, dept, batch, sem, `${batch}-${String((batch + 1) % 100).padStart(2, '0')}`,
        i % 200 === 0 ? 'Pending' : 'Approved', new Date(Date.UTC(2024, 0, 1) + i * 90000).toISOString(), String(i));
        text.push([lastInsertRowid, `GRADE CARD Name ${name} USN ${usn} Semester ${sem} serial ${i}`]);
      }
      text.forEach((t) => db.run('INSERT INTO documents_text (rowid, text) VALUES (?, ?)', ...t));
    });
  }
  db.exec('INSERT INTO documents_who (rowid, name, usn, title) SELECT id, name, usn, title FROM documents');
  later.forEach((x) => db.exec(x.sql));
  db.exec('ANALYZE');
  console.timeEnd(`filling ${N} documents`);
}

const app = createApp({ db, files: null, backup: { last: () => null }, config: { openSignIn: true } });
const server = app.listen(0, '127.0.0.1');
await new Promise((ok) => { server.once('listening', ok); });
const base = `http://127.0.0.1:${server.address().port}/api`;
const cookie = (await fetch(`${base}/auth/open`, { method: 'POST', headers: { 'x-requested-with': 'dedms' } })).headers.get('set-cookie').split(';')[0];
const get = async (p) => {
  const at = performance.now();
  const res = await fetch(base + p, { headers: { cookie } });
  const body = await res.json();
  if (!res.ok) throw new Error(`${p}: ${body.error}`);
  return { ms: performance.now() - at, total: body.total };
};

const SEARCHES = {
  'no filter': '/documents', 'SRS example (dept, batch, semester, USN)': '/documents?dept=CS&batch=2020&sem=6&usn=1BM20CS001', 'part of a USN': '/documents?usn=20CS00', 'part of a name': '/documents?name=kavya',
  'department and batch': '/documents?dept=EC&batch=2015', 'keyword: USN': '/documents?kw=1BM20CS001', 'keyword: name and type': '/documents?kw=kavya+provisional', 'keyword: matches nearly all': '/documents?kw=grade',
  'scanned text only': '/documents?kw=serial+4711', 'sorted by name': '/documents?sort=who&dir=asc', 'sorted by semester': '/documents?sort=sem&dir=asc', 'page 5,000': '/documents?page=5000', 'students view': '/documents/students',
  'students view, department': '/documents/students?dept=ME', facets: '/documents/facets', dashboard: '/dashboard', report: '/reports',
};
let slowest = 0;
for (const [label, p] of Object.entries(SEARCHES)) {
  const { ms, total } = await get(p);
  slowest = Math.max(slowest, ms);
  console.log(`${String(Math.round(ms)).padStart(6)} ms  ${label}${total === undefined ? '' : ` (${total})`}`);
}
const typical = ['/documents?usn=20CS00', '/documents?name=kavya&dept=CS', '/documents?dept=EC&batch=2015', '/documents?kw=1BM20CS001', '/documents'];
const at50 = (await Promise.all(Array.from({ length: 50 }, (_, i) => get(pick(typical, i))))).map((r) => r.ms).sort((a, b) => a - b);
console.log(`50 searches at the same moment: half answered within ${Math.round(at50[24])} ms, the last after ${Math.round(at50[49])} ms`);
console.log(slowest < 3000 && at50[49] < 3000 ? 'PASS: every search within 3 seconds' : 'FAIL: over 3 seconds');
server.closeAllConnections(); server.close(); db.close();
