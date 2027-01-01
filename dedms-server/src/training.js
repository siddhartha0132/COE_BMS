/* What the assistant is taught: the questions and answers in training.md, read at each start. The model's weights are not
   changed: the entries closest to a question are put in front of the model, so this works with any model and without a GPU. */
import { existsSync, readFileSync } from 'node:fs';
import { now } from './db.js';
import { audit } from './util.js';

// Measured with qwen3-embedding:0.6b: other wordings of a taught question score 0.70 to 0.93, unrelated questions up to
// 0.60. Questions about the records reach 0.81, so those need nearly the same words. Measure again for another EMBED_MODEL.
const CLOSE = 0.65;
const SAME = 0.9;
// The file is read whole, and up to three entries are put in front of the model with each question.
const MAX = { bytes: 262144, entries: 200, question: 300, answer: 2000 };

export const parse = (md) => md.split(/^## /m).slice(1).map((entry) => {
  const [question, ...answer] = entry.split('\n');
  return { question: question.trim(), answer: answer.join('\n').trim() };
}).filter((e) => e.question && e.answer);

/** The entries that can be used: { entries, left } with what is `left` out, in words, or ''. */
export function load(text) {
  if (text.length > MAX.bytes) return { entries: [], left: `the file is larger than ${MAX.bytes / 1024} KB` };
  const all = parse(text);
  const entries = all.filter((e) => e.question.length <= MAX.question && e.answer.length <= MAX.answer).slice(0, MAX.entries);
  return { entries, left: entries.length < all.length ? `${all.length - entries.length} entries are left out: at most ${MAX.entries}, each with a question of ${MAX.question} and an answer of ${MAX.answer} characters` : '' };
}

/* Words only, one space between them. */
const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const readNotes = (file) => (file && existsSync(file) ? readFileSync(file, 'utf8').replace(/^\ufeff/, '').replaceAll('\r\n', '\n') : '');
export const current = (db) => db.get('SELECT * FROM training ORDER BY id DESC LIMIT 1');
export function keep(db, text, by, detail) {
  db.tx(() => {
    const { lastInsertRowid: id } = db.run('INSERT INTO training (at, by, text) VALUES (?, ?, ?)', now(), by, text);
    audit(db, null, 'Assistant training', { detail: `Version ${id}${detail}` });
  });
}

/** Is a student of the register named in the text? Everybody who can use the assistant is told what is in training.md, so such an entry is never used. */
export const namesStudent = (db, text) => Boolean(db.get(`SELECT 1 AS x FROM students WHERE (length(name) > 3 AND instr(?, ' ' || lower(name) || ' ')) OR instr(?, ' ' || lower(usn) || ' ') LIMIT 1`, ` ${plain(text)} `, ` ${plain(text)} `));

/** The version of training.md that was accepted last. The one the portal is installed with counts as accepted; a change waits for somebody to accept it. */
export function inUse(db, file) {
  const text = readNotes(file);
  const last = current(db);
  if (!last) { if (text) keep(db, text, '', ', as installed'); return text; }
  if (file && text !== last.text) console.error(`[assistant] ${file} was changed and has not been accepted, so version ${last.id} is still used. See the changes with "npm run training", accept them with "npm run training -- accept --by NAME", and start again.`);
  return last.text;
}

/** Returns a function that gives the entries about a question, best first. `strict`: only nearly the same words count.
    Its `exact` finds an entry asked in the same words, without a model. */
export function openTraining(text, llm) {
  const { entries, left } = load(text);
  if (left) console.error(`[assistant] training.md: ${left}.`);
  if (entries.length) console.log(`Assistant taught ${entries.length} answers from training.md`);
  let vectors;
  const near = async (question, strict) => {
    if (!entries.length) return [];
    vectors ||= await llm.embed(entries.map((e) => e.question));
    const [asked] = await llm.embed([question]);
    const score = (v) => v.reduce((sum, x, i) => sum + x * asked[i], 0) / (Math.hypot(...v) * Math.hypot(...asked) || 1);
    return entries.map((e, i) => ({ ...e, score: score(vectors[i]) })).filter((e) => e.score >= (strict ? SAME : CLOSE))
      .sort((a, b) => b.score - a.score).slice(0, 3);
  };
  return Object.assign(near, { exact: (question) => entries.find((e) => plain(e.question) === plain(question)) });
}
