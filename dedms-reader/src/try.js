/* Try the reader on a folder of real scans and, if you have the right answers, measure how often it is correct.
   This is how to choose a model, and how to decide whether fine-tuning is needed at all.

     READER_MODEL=<model> npm run try -- <folder> [answers.csv]      without a model: the built-in OCR

   answers.csv has a header row and these columns: file,type,usn,name,dept,sem
   (file is the file name; type and dept are the codes used in the portal, e.g. GC and CS). */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { stopOcr } from './ocr.js';
import { MODEL, readDocument } from './reader.js';

// The portal's standard masters. Edit to match Masters in the portal if they have changed.
const CONTEXT = {
  types: [
    { code: 'PDC', name: 'Provisional Degree Certificate', link: 'student' },
    { code: 'DC', name: 'Degree Certificate', link: 'student' },
    { code: 'GC', name: 'Grade Card', link: 'student' },
    { code: 'MC', name: 'Marks Card', link: 'student' },
    { code: 'SR', name: 'Student Record', link: 'student' },
    { code: 'RS', name: 'Semester Result Sheet', link: 'group' },
    { code: 'CIR', name: 'Examination Circular', link: 'wide' },
  ],
  departments: [
    { code: 'CS', name: 'Computer Science & Engineering' }, { code: 'IS', name: 'Information Science & Engineering' },
    { code: 'EC', name: 'Electronics & Communication Engineering' }, { code: 'EE', name: 'Electrical & Electronics Engineering' },
    { code: 'ME', name: 'Mechanical Engineering' }, { code: 'CV', name: 'Civil Engineering' },
    { code: 'CH', name: 'Chemical Engineering' }, { code: 'BT', name: 'Biotechnology' },
  ],
};
const FIELDS = ['type', 'usn', 'name', 'dept', 'sem'];
const same = (a, b) => String(a ?? '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** A small CSV reader: commas, optional double quotes, one header row. */
function parseCsv(text) {
  const rows = text.replace(/^\ufeff/, '').split(/\r?\n/).filter((line) => line.trim()).map((line) => {
    const cells = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cell); cell = ''; } else cell += ch;
    }
    cells.push(cell);
    return cells.map((c) => c.trim());
  });
  const head = rows.shift().map((h) => h.toLowerCase());
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const [folder, answersFile] = process.argv.slice(2);
if (!folder) {
  console.error('Usage: npm run try -- <folder of scans> [answers.csv]');
  process.exit(1);
}

const answers = new Map();
if (answersFile) parseCsv(await readFile(answersFile, 'utf8')).forEach((row) => answers.set(row.file, row));

const files = (await readdir(folder)).filter((f) => /\.(pdf|jpe?g|png|tiff?)$/i.test(f)).sort();
console.log(`Model ${MODEL || 'built-in OCR'} · ${files.length} file(s) in ${folder}${answersFile ? ` · ${answers.size} answer(s)` : ''}\n`);

const right = Object.fromEntries(FIELDS.map((f) => [f, 0]));
let scored = 0;
let allRight = 0;
let failed = 0;
let totalMs = 0;

for (const name of files) {
  try {
    const result = await readDocument(await readFile(path.join(folder, name)), CONTEXT);
    totalMs += result.ms;
    const f = result.fields;
    let line = `${name}\n    ${f.type || '?'} | ${f.usn || '?'} | ${f.name || f.title || '?'} | ${f.dept || '?'} | sem ${f.sem || '-'} | confidence ${result.confidence}% | ${(result.ms / 1000).toFixed(1)} s`;
    const expected = answers.get(name);
    if (expected) {
      scored += 1;
      const wrong = FIELDS.filter((key) => (same(f[key], expected[key]) ? (right[key] += 1, false) : true));
      if (!wrong.length) allRight += 1;
      line += wrong.length ? `\n    WRONG: ${wrong.map((key) => `${key} read "${f[key] ?? ''}", should be "${expected[key]}"`).join('; ')}` : '\n    all correct';
    }
    console.log(line);
  } catch (err) {
    failed += 1;
    console.log(`${name}\n    FAILED: ${err.message}`);
  }
}

const read = files.length - failed;
console.log(`\nRead ${read} of ${files.length} file(s)${read ? `, ${(totalMs / read / 1000).toFixed(1)} s each on average` : ''}.`);
if (scored) {
  console.log(`Checked against ${scored} answer(s):`);
  FIELDS.forEach((key) => console.log(`  ${key.padEnd(5)} ${((right[key] / scored) * 100).toFixed(1)}% correct`));
  console.log(`  every field correct on ${((allRight / scored) * 100).toFixed(1)}% of documents`);
}
await stopOcr();                     // or this would never end
