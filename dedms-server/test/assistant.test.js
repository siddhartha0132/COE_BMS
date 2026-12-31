/* The assistant and search by meaning, with a stand-in for the models: vectors are word counts, answers are scripted. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openLlm } from '../src/llm.js';
import { createIndex, split } from '../src/passages.js';
import { parse } from '../src/training.js';
import { period } from '../src/register.js';
import { honest } from '../src/routes/assistant.js';
import { GRADE_CARD, PASSWORD, form, withStaff } from './helper.js';

const vector = (s) => {
  const v = new Array(512).fill(0);
  (s.toLowerCase().match(/[a-z0-9]{3,}/g) || []).forEach((w) => { v[[...w].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 512, 7)] += 1; });
  return v;
};
const NONE = { question: '', name: '', usn: '', dept: '', type: '', batch: 0, sem: 0, ay: '' };
/** `found` is what the model makes of the question; `seen` collects everything it is shown before it answers. */
const fake = (found = {}) => {
  const llm = {
    embedModel: 'fake', seen: [], found,
    embed: async (list) => list.map(vector), embedQuestion: async (q) => vector(q), problem: async () => '',
    chat: async (messages, { schema } = {}) => {
      if (schema) return { ...NONE, ...llm.found };
      llm.seen.push(messages.map((m) => m.content).join('\n'));
      return 'The answer';
    },
  };
  return llm;
};
const CIRCULAR = { type: 'CIR', title: 'Makeup examinations', dept: '' };
const ask = (who, content, doc) => who.post('/assistant', { doc, messages: [{ role: 'user', content }] });

test('the assistant uses only documents the person may see', async (t) => {
  const llm = fake({ question: 'makeup examinations schedule' });
  const s = await withStaff(t, llm);
  const ec = await s.as('ec@college.example', 'viewer', 'EC');
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD, { text: `${'makeup examinations schedule '.repeat(9)} SECRETMARK` }))).body;
  await s.index.work();
  for (const who of [s.viewer, ec]) {                  // still pending
    assert.equal((await ask(who, 'makeup examinations schedule')).body.sources.length, 0);
    assert.equal((await who.get('/documents/similar?kw=makeup+examinations+schedule')).body.documents.length, 0);
    assert.equal((await ask(who, 'What is the grade?', id)).status, 404);
  }
  await s.boss.post('/documents/approve', { ids: [id] });
  assert.equal((await ask(ec, 'makeup examinations schedule')).body.sources.length, 0);        // another department
  assert.equal((await ec.get('/documents/similar?kw=makeup+examinations+schedule')).body.documents.length, 0);
  assert.equal((await ask(ec, 'What is the grade?', id)).status, 404);
  assert.equal(llm.seen.join().includes('SECRETMARK'), false);

  assert.equal((await ask(s.viewer, 'makeup examinations schedule')).body.sources[0].id, id);
  assert.equal((await s.viewer.get('/documents/similar?kw=makeup+examinations+schedule')).body.documents[0].id, id);
  const { embedQuestion } = llm;
  llm.embedQuestion = () => embedQuestion('makeup examinations schedule');                    // a model finds a meaning in anything
  assert.equal((await s.viewer.get('/documents/similar?kw=%25+%22')).body.documents.length, 0);
  assert.equal((await ask(s.viewer, 'What is the grade?', id)).body.answer, 'The answer');
  assert.ok(llm.seen.at(-1).includes('SECRETMARK'));
  assert.equal((await s.boss.get('/audit')).body.entries.find((e) => e.action === 'Ask').target, id);
  assert.equal((await s.browser().get('/assistant')).status, 401);

  llm.found = {};                                      // a student of another department is answered like one who does not exist
  const about = async (who, name) => { const { answer, filters } = (await ask(who, `Tell me what ${name} scored in that examination`)).body; return { answer, filters }; };
  assert.deepEqual(await about(ec, 'Asha Rao'), await about(ec, 'Nobody Here'));
  assert.equal((await about(s.viewer, 'Asha Rao')).filters.name, 'Asha Rao');
});

test('counts come from the database, and made-up filters are dropped', async (t) => {
  const llm = fake({ type: 'GC', sem: 6, name: 'Invented Person', batch: 2019, question: 'grade cards semester 6' });
  const s = await withStaff(t, llm);
  await s.staff.post('/documents', await form(GRADE_CARD, { text: 'one' }));
  await s.staff.post('/documents', await form(CIRCULAR, { text: 'Makeup examinations start on 5 January. Ref COE/2026/45' }));
  await s.boss.post('/documents/approve', { all: true, before: new Date().toISOString() });
  await s.index.work();
  const r = (await ask(s.viewer, 'How many grade cards for semester 6?')).body;
  assert.deepEqual([r.total, r.filters], [1, { sem: 6, type: 'GC', status: 'Approved' }]);
  assert.deepEqual([r.answer, llm.seen.length], ['1 document matches, for 1 student.', 0]);

  llm.found = { dept: 'EC' };                          // the model misheard: what was really said wins
  assert.equal((await ask(s.viewer, 'How many CSE grade cards?')).body.total, 1);
  llm.found = {};                                      // the model overlooked the student
  assert.equal((await ask(s.viewer, 'What did asha rao score?')).body.filters.name, 'Asha Rao');
  assert.equal((await ask(s.viewer, 'What did 1bm20cs001 score?')).body.filters.usn, '1BM20CS001');
  assert.deepEqual((await ask(s.viewer, 'Tell me which CSE students have grade cards')).body.filters, { status: 'Approved', dept: 'CS', type: 'GC' });

  llm.found = { type: 'MC', name: '1BM20CS001' };       // a wrong guess must not hide a document that exists
  assert.equal((await ask(s.viewer, 'SGPA of 1BM20CS001?')).body.total, 1);
  llm.found = {};
  assert.equal((await ask(s.viewer, 'How many circulars do we have?')).body.answer, '1 document matches.');
  assert.equal((await ask(s.viewer, 'How many documents do we have?')).body.answer, '2 approved documents in all.');

  // A type can be the subject of a question instead of a filter.
  await s.staff.post('/documents', await form({ ...CIRCULAR, title: 'Corrections' }, { text: 'name spelled wrong grade card correction free within days' }));
  await s.boss.post('/documents/approve', { all: true, before: new Date().toISOString() });
  await s.index.work();
  assert.equal((await ask(s.viewer, 'name spelled wrong on the grade card')).body.sources[0].type, 'CIR');
  llm.found = { question: 'What do I do?', type: 'GC', sem: 6 };        // a poor rewriting, and a semester from the question before
  assert.equal((await s.viewer.post('/assistant', { messages: [{ role: 'user', content: 'How many cards in semester 6?' }, { role: 'assistant', content: '1' }, { role: 'user', content: 'name spelled wrong on the grade card' }] })).body.sources[0].type, 'CIR');
  assert.equal((await ask(s.viewer, 'name spelled wrong on the grade card')).body.sources[0].type, 'CIR');
  llm.found = {};
  assert.deepEqual((await ask(s.viewer, 'Show the grade cards')).body.sources.map((d) => d.type), ['GC']);

  llm.found = { name: 'Asha Rao', sem: 5 };             // nothing on file for a named student: said plainly, not left to the model
  const before = llm.seen.length;
  assert.equal((await ask(s.viewer, 'Show the semester 5 card of Asha Rao')).body.total, 0);
  assert.match((await ask(s.viewer, 'Hello!')).body.answer, /I can find and count documents/);
  assert.equal(llm.seen.length, before);

  llm.found = { question: 'What is in COE/2026/45?' };  // a reference number, found letter by letter
  assert.equal((await ask(s.viewer, 'What is in COE/2026/45?')).body.sources[0].type, 'CIR');
  assert.deepEqual(honest({ ...NONE, sem: 4, ay: '2020-21' }, 'marks of 2020'), { status: 'Approved' });
  assert.equal(honest(NONE, 'which are pending?').status, 'Pending');
});

test('what training.md teaches is answered from it, and questions about records still go to the database', async (t) => {
  const trainingFile = fileURLToPath(new URL('../training.md', import.meta.url));
  const entries = parse(readFileSync(trainingFile, 'utf8'));
  assert.equal(entries.length, readFileSync(trainingFile, 'utf8').match(/^## /gm).length);       // none lacks its answer
  assert.deepEqual(parse('intro\r\n## Q?\r\nA\r\nB\r\n## No answer\r\n'), [{ question: 'Q?', answer: 'A\r\nB' }]);

  const llm = fake();
  const s = await withStaff(t, llm, { trainingFile });
  for (const { question, answer } of entries) {
    assert.equal((await ask(s.viewer, question)).body.answer, 'The answer');
    assert.ok(llm.seen.at(-1).includes(answer), question);
  }
  const before = llm.seen.length;
  await ask(s.staff, 'Why were the documents rejected?');
  await ask(s.staff, 'How many documents are waiting for approval?');
  await ask(s.viewer, 'What did Asha Rao score?');
  assert.equal(llm.seen.length, before);
});

test('a USN is explained: batch, department and program', async (t) => {
  const s = await withStaff(t, fake());
  const says = async (who, q) => (await ask(who, q)).body.answer;
  assert.match(await says(s.viewer, 'Which batch and department is 1bf24ai112?'), /^1BF24AI112 means batch 2024-28, department AI \(Artificial Intelligence & Machine Learning\), Undergraduate/);
  assert.match(await says(s.viewer, 'What does 1BM24SCS012 mean?'), /batch 2024-26, department CS .*Postgraduate/);
  assert.match(await says(s.viewer, 'What does 1BM24PZZ012 mean?'), /batch 2024, department ZZ \(not in Masters\)/);
  assert.match(await says(s.viewer, '1BF24AI112'), /could not find a document.*batch 2024-28/);
  assert.match(await says(s.viewer, 'Which batch is 1BM20CS001 in?'), /^1BM20CS001 is Asha Rao: batch 2020-24/);
  const ec = await s.as('ec@college.example', 'viewer', 'EC');                                  // not told that the student exists
  assert.match(await says(ec, 'Which batch is 1BM20CS001 in?'), /^1BM20CS001 means batch 2020-24.*or not in your department/);
  assert.match(await says(s.viewer, 'What marks did 1BM20CS001 of the 2020 batch get?'), /could not find a document/);
});

test('questions about the section\'s own work are answered by the database', async (t) => {
  const llm = fake();
  const s = await withStaff(t, llm);
  const says = async (who, q) => (await ask(who, q)).body.answer;
  const batch = s.db.get("SELECT batch FROM students WHERE usn = '1BM20CS001'").batch;
  const all = s.db.get("SELECT COUNT(*) AS n FROM students WHERE dept = 'CS' AND batch = ?", batch).n;
  assert.match(await says(s.viewer, `How many CSE students in the ${batch} batch?`), new RegExp(`^${all} student`));
  const which = `Which cse students of the ${batch} batch are missing the semester 6 grade card?`;
  assert.match(await says(s.viewer, which), new RegExp(`^${all} of ${all} students.*1BM20CS001`, 's'));
  const { id } = (await s.staff.post('/documents', await form(GRADE_CARD))).body;
  assert.equal(await says(s.staff, 'How many documents are waiting for approval?'), '1 document matches, for 1 student.');
  assert.match(await says(s.viewer, 'How many documents are waiting for approval?'), /cannot see/);
  assert.match(await says(s.viewer, which), new RegExp(`^${all - 1} of ${all} students`));
  assert.match(await says(s.viewer, 'Which grade cards are missing for 1BM20CS001?'), /missing for semester 1, 2, 3, 4, 5, 7, 8\./);
  assert.match(await says(s.viewer, 'Is the semester 6 grade card of 1BM20CS001 missing?'), /the semester 6 Grade Card is filed/);
  assert.match(await says(s.viewer, 'Which students are missing grade cards?'), /Name the semester/);
  const ec = await s.as('ec@college.example', 'viewer', 'EC');
  assert.match(await says(ec, which), /does not cover/);
  assert.equal((await says(ec, `Which students of the ${batch} batch are missing the semester 6 grade card?`)).includes('CS0'), false);

  assert.equal(await says(s.staff, 'How many pending documents were uploaded today?'), '1 document matches, for 1 student.');
  assert.equal(await says(s.staff, 'How many documents were uploaded today?'), '1 document matches, for 1 student.');
  assert.equal(await says(s.viewer, 'How many documents were uploaded today?'), '0 documents match.');
  assert.equal(await says(s.staff, 'How many pending documents were uploaded yesterday?'), '0 documents match.');
  await s.boss.post(`/documents/${id}/reject`, { reason: 'Cut off' });
  assert.match(await says(s.staff, 'Why were the documents rejected?'), /Cut off \(1\)/);
  llm.found = { batch, sem: 6, dept: 'EC', type: 'MC', question: `documents uploaded today, ${batch} batch semester 6` };      // carried over by the model
  const later = async (q) => (await s.staff.post('/assistant', { messages: [{ role: 'user', content: which }, { role: 'assistant', content: 'None' }, { role: 'user', content: q }] })).body;
  assert.equal((await later('How many documents were uploaded today?')).total, 1);
  llm.found = { batch, question: 'What?' };            // the model's rewriting is of no help here
  assert.match((await later('And semester 1?')).answer, new RegExp(`^${all} of ${all} students (is|are) missing the semester 1`));
  assert.deepEqual((await later('And the 2021 batch?')).filters, { dept: 'CS', batch: 2021, sem: 6, type: 'GC' });
  assert.deepEqual((await later('And for ECE?')).filters, { dept: 'EC', batch, sem: 6, type: 'GC' });
  llm.found = {};
  assert.match(await says(s.staff, 'Which user uploaded the most documents?'), /Reports page/);
  assert.equal(llm.seen.length, 0);                    // the model wrote none of these
  await ask(s.staff, `Who uploaded ${id}?`);
  assert.match(llm.seen.at(-1), /uploaded \d{4}-\d\d-\d\d by .*rejected because: Cut off/);

  const thursday = new Date(2026, 0, 1);
  assert.deepEqual(period('this week', thursday), { from: '2025-12-29', to: '2026-01-01' });
  assert.deepEqual(period('last month', thursday), { from: '2025-12-01', to: '2025-12-31' });
  assert.deepEqual(period('in the last 2 days', thursday), { from: '2025-12-31', to: '2026-01-01' });
});

test('documents are indexed again after an edit or a new model, and forgotten after deletion', async (t) => {
  const s = await withStaff(t, fake());
  const { id } = (await s.staff.post('/documents', await form(CIRCULAR, { text: `first\n\f${'word '.repeat(500)}` }))).body;
  assert.equal(s.index.waiting(), 1);
  await s.index.work();
  assert.deepEqual([s.index.waiting(), s.db.all('SELECT page FROM passages').map((p) => p.page)], [0, [1, 2, 2, 2]]);
  await s.staff.patch(`/documents/${id}`, { title: 'Revaluation' });
  assert.equal(s.index.waiting(), 1);
  await s.index.work();
  assert.equal((await s.staff.get('/documents/similar?kw=revaluation+circular+first')).body.documents[0].id, id);
  assert.equal(createIndex({ db: s.db, llm: { ...fake(), embedModel: 'other' } }).waiting(), 1);
  await s.index.work();
  await s.boss.del(`/documents/${id}`, { reason: 'test' });
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM passages').n, 0);
  assert.equal((await s.boss.get('/documents/similar?kw=revaluation+circular+first')).body.documents.length, 0);
});

test('closing the page stops the model, and the person can ask again', async (t) => {
  const llm = fake();
  const s = await withStaff(t, llm);
  const answer = llm.chat;
  const page = new AbortController();
  const stopped = new Promise((ok) => {
    llm.chat = (messages, { signal }) => new Promise((_, no) => { signal.onabort = () => { ok(); no(Object.assign(new Error('left'), { status: 503 })); }; page.abort(); });
  });
  const headers = { 'content-type': 'application/json', 'x-requested-with': 'dedms' };
  const post = (path, body, more) => fetch(s.base + path, { method: 'POST', headers, body: JSON.stringify(body), ...more });
  headers.cookie = (await post('/auth/login', { email: 'viewer@college.example', password: PASSWORD })).headers.get('set-cookie').split(';')[0];
  await assert.rejects(post('/assistant', { messages: [{ role: 'user', content: 'Which circulars are there?' }] }, { signal: page.signal }));
  await stopped;
  llm.chat = answer;
  assert.equal((await ask(s.viewer, 'Which circulars are there?')).status, 200);
});

test('without models the rest works, and cloud models are refused', async (t) => {
  const s = await withStaff(t);
  assert.equal((await s.viewer.get('/assistant')).body.ready, false);
  assert.equal((await ask(s.viewer, 'hello')).status, 503);
  assert.throws(() => openLlm({ chatModel: 'big:480b-cloud', embedModel: 'x' }), /off this machine/);
  assert.deepEqual(split('\n\fb').map((p) => p.page), [2]);
});
