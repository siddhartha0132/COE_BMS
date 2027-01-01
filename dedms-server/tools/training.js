/* What the assistant is taught, and who decided it. Run it in the folder dedms-server, then start the server again.
     npm run training                            the versions, and what is changed in training.md since the one in use
     npm run training -- accept --by "Name"      uses training.md as it is now; `Name` is whoever read the changes and answers for them
     npm run training -- use 3 --by "Name"       goes back to version 3 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { USN_IN } from '../src/check.js';
import { openDatabase } from '../src/db.js';
import { MISSING, PAPERS, STUDENTS } from '../src/register.js';
import { current, keep, load, namesStudent, parse, readNotes } from '../src/training.js';
import { readConfig, text as line } from '../src/util.js';

const [what, number] = process.argv.slice(2);
const by = process.argv.includes('--by') ? process.argv[process.argv.indexOf('--by') + 1] : '';
const { dataDir, trainingFile } = readConfig();
const db = openDatabase(path.join(dataDir, 'dedms.sqlite'));

function differences(before, after) {
  const [a, b] = [before, after].map((t) => new Map(parse(t).map((e) => [e.question, e.answer])));
  return {
    added: [...b].filter(([q]) => !a.has(q)),
    changed: [...b].filter(([q, x]) => a.has(q) && a.get(q) !== x).map(([q, x]) => [q, x, a.get(q)]),
    removed: [...a].filter(([q]) => !b.has(q)),
  };
}
const counted = (d) => `${d.added.length} added, ${d.changed.length} changed, ${d.removed.length} removed`;

try {
  const last = current(db);
  const text = readNotes(trainingFile);
  const before = last ? last.text : '';
  if (!what) {
    for (const v of db.all('SELECT * FROM training ORDER BY id')) console.log(`${v.id}  ${v.at.slice(0, 16).replace('T', ' ')}  ${v.by || 'as installed'}, ${parse(v.text).length} entries${v.id === last.id ? '  (in use)' : ''}`);
    const d = differences(before, text);
    d.added.forEach(([q, x]) => console.log(`\nadded: ${q}\n  ${x}`));
    d.changed.forEach(([q, x, was]) => console.log(`\nchanged: ${q}\n  was: ${was}\n  now: ${x}`));
    d.removed.forEach(([q, x]) => console.log(`\nremoved: ${q}\n  ${x}`));
    console.log(text === before ? '\nNo change in training.md.' : `\nNot accepted yet: ${counted(d)}.`);
  } else if (['accept', 'use'].includes(what)) {
    const who = line(by, '--by, the name of who decides', { max: 120 });
    const old = what === 'use' && db.get('SELECT * FROM training WHERE id = ?', Number(number));
    if (what === 'use' && !old) throw new Error(`There is no version ${number}. "npm run training" lists them.`);
    const next = old ? old.text : text;
    const { left } = load(next);
    if (left) throw new Error(`Not accepted: ${left}.`);
    const named = parse(next).filter((e) => namesStudent(db, `${e.question} ${e.answer}`)).map((e) => e.question);
    if (named.length) throw new Error(`Not accepted: a student of the register is named in ${named.join(', ')}. Everybody who can use the assistant would be told.`);
    if (next === before) throw new Error('This is the version in use already.');
    const useless = parse(next).filter(({ question: q }) => USN_IN.test(q) || STUDENTS.test(q) || (MISSING.test(q) && PAPERS.test(q))).map((e) => e.question);
    if (useless.length) console.log(`These will never be used, because the database answers questions about a student or a count:\n  ${useless.join('\n  ')}`);
    if (old) writeFileSync(trainingFile, next);
    keep(db, next, who, ` accepted by ${who}${old ? `, the same as version ${old.id}` : ''}: ${counted(differences(before, next))}`);
    console.log(`Version ${current(db).id} is used from the next start of the server. Check the assistant with "npm run golden".`);
  } else throw new Error('Usage: npm run training, npm run training -- accept --by "Name", or npm run training -- use 3 --by "Name"');
} catch (err) { console.error(err.message); process.exitCode = 1; } finally { db.close(); }
