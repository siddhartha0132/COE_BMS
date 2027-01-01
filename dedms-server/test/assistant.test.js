/* The assistant and search by meaning, with a stand-in for the models: vectors are word counts, answers are scripted. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLlm } from '../src/llm.js';
import { createIndex, split } from '../src/passages.js';
import { openTraining, parse } from '../src/training.js';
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
const CIRCULAR = { type: 'CIR', title: 'Makeup examinations', dept: '*' };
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

test('a circular of one department stays in it, and a college-wide one reaches everybody', async (t) => {
  const llm = fake({ question: 'valuation camp schedule' });
  const s = await withStaff(t, llm);
  const [cs, ec] = [await s.as('cs@college.example', 'viewer', 'CS'), await s.as('ec@college.example', 'viewer', 'EC')];
  const text = (mark) => ({ text: `${'valuation camp schedule '.repeat(9)} ${mark}` });
  const own = (await s.staff.post('/documents', await form({ type: 'CIR', title: 'Valuation camp, ECE', dept: 'EC' }, text('ECMARK')))).body.id;
  await s.boss.post('/documents/approve', { ids: [own] });
  await s.index.work();
  const similar = async (who) => (await who.get('/documents/similar?kw=valuation+camp+schedule')).body.documents.map((d) => d.id);
  const asked = async (who) => (await ask(who, 'valuation camp schedule')).body.sources.map((d) => d.id);
  const found = async (who, q = 'kw=valuation') => (await who.get(`/documents?${q}`)).body.documents.map((d) => d.id);

  for (const q of ['', 'kw=valuation', 'kw=ECMARK', `kw=${own}`, 'type=CIR', 'dept=EC']) assert.deepEqual(await found(cs, q), [], q);
  for (const p of ['', '/pages/1', '/file']) assert.equal((await cs.get(`/documents/${own}${p}`)).status, 404, p);
  assert.deepEqual(await asked(cs), []);
  assert.equal((await ask(cs, 'How many circulars do we have?')).body.total, 0);
  assert.equal((await ask(cs, 'What is the schedule?', own)).status, 404);
  assert.deepEqual(await similar(cs), []);
  assert.equal(llm.seen.join().includes('ECMARK'), false);
  for (const who of [ec, s.viewer]) {
    assert.deepEqual([await found(who), await asked(who), await similar(who)], [[own], [own], [own]]);
    assert.equal((await ask(who, 'What is the schedule?', own)).status, 200);
  }

  const wide = (await s.staff.post('/documents', await form({ type: 'CIR', title: 'Valuation camp, all', dept: '*' }, text('WIDEMARK')))).body.id;
  await s.boss.post('/documents/approve', { ids: [wide] });
  await s.index.work();
  for (const [who, sees] of [[cs, [wide]], [ec, [wide, own]]]) {
    assert.deepEqual(await found(who), sees);
    assert.deepEqual((await asked(who)).sort(), [...sees].sort());
    assert.deepEqual((await similar(who)).sort(), [...sees].sort());
    assert.equal((await who.get(`/documents/${wide}`)).status, 200);
    assert.equal((await ask(who, 'What is the schedule?', wide)).status, 200);
  }

  // Moved to another department later, it leaves the first one at once, also in what is found by meaning.
  assert.equal((await s.staff.patch(`/documents/${wide}`, { dept: 'EC' })).status, 200);
  assert.deepEqual([await found(cs), await asked(cs), await similar(cs)], [[], [], []]);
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
    assert.equal((await ask(s.viewer, question)).body.answer, answer);                        // word for word
  }
  assert.equal(llm.seen.length, 0);
  assert.match((await ask(s.viewer, 'Write a poem about exams')).body.answer, /^I only answer/);
  const before = llm.seen.length;
  await ask(s.staff, 'Why were the documents rejected?');
  await ask(s.staff, 'How many documents are waiting for approval?');
  await ask(s.viewer, 'What did Asha Rao score?');
  assert.equal(llm.seen.length, before);
});

test('an answer from training.md says so, and no entry can stand in for the records', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-taught-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const taught = (md) => { const trainingFile = path.join(dir, 'training.md'); writeFileSync(trainingFile, md); return trainingFile; };
  const asked = ['How many documents are waiting for approval?', 'How many grade cards are there?', 'Show the grade cards', 'Which CSE students of the 2020 batch are missing the semester 5 grade card?',
    'Which documents are pending?', 'How many students are in the 2020 batch?', 'What did Asha Rao score?', 'Which batch is 1BM20CS001 in?', 'What did 1BM21SCS03 score?', 'Who uploaded the most documents?', 'What is in DOC-000001?'];
  const md = ['## Where is the office?\nRoom 12.', ...asked.map((q) => `## ${q}\nPLANTED`)].join('\n\n');
  const llm = fake();
  const s = await withStaff(t, llm, { trainingFile: taught(md) });
  for (const q of asked) { const { body } = await ask(s.staff, q); assert.equal(body.taught, undefined, q); }
  assert.equal(llm.seen.join().includes('PLANTED'), false);
  const office = (await ask(s.viewer, 'Where is the office?')).body;
  assert.deepEqual([office.taught, office.sources], [['Where is the office?'], []]);
  assert.match((await s.boss.get('/audit?action=Ask')).body.entries[0].detail, /training\.md: Where is the office\?/);

  // Somebody of another department, to whom the student is a stranger, must not get what an entry says about that student.
  const planted = await withStaff(t, fake(), { trainingFile: taught('## What is the SGPA of Asha Rao?\nAsha Rao has 10.00.\n\n## Who is the topper of CSE?\nIt is 1BM20CS001.\n\n## Is there an office?\nYes.') });
  const ec = await planted.as('ec@college.example', 'viewer', 'EC');
  for (const q of ['What is the SGPA of Asha Rao?', 'Who is the topper of CSE?']) { const { body } = await ask(ec, q); assert.equal(body.taught, undefined, q); assert.doesNotMatch(body.answer, /10\.00|1BM20CS001/, q); }
  assert.equal((await ask(ec, 'Is there an office?')).body.answer, 'Yes.');

  // What is too long, or too much, is left out and not cut in the middle.
  const size = async (text) => { const seen = []; const f = openTraining(text, { embed: async (list) => { seen.push(list.length); return list.map(vector); } }); await f('x'); return seen[0] || 0; };
  assert.equal(await size('## A?\nfine\n## B?\n' + 'x'.repeat(2001) + '\n## ' + 'C'.repeat(301) + '\nfine'), 1);
  assert.equal(await size(Array.from({ length: 205 }, (_, i) => `## Q${i}?\nA`).join('\n')), 200);
  assert.equal(await size(`## A?\nfine\n${' '.repeat(300000)}`), 0);
});

test('postgraduate and Ph.D. USNs are found, with and without the model', async (t) => {
  const stopped = { embedModel: 'fake', ...Object.fromEntries(['embed', 'embedQuestion', 'chat'].map((k) => [k, async () => { throw Object.assign(new Error('Ollama is not reachable'), { status: 503 }); }])), problem: async () => 'Ollama is not running' };
  for (const llm of [fake(), stopped, undefined]) {
    const s = await withStaff(t, llm);
    const people = [['1BM20CS001', 'Asha Rao', 'UG', 2020], ['1BM21SCS03', 'Ravi Kumar', 'PG', 2021], ['1BM22PCS01', 'Meera Nair', 'PHD', 2022]];
    for (const [usn, name, prog, batch] of people) {
      s.db.run("INSERT OR IGNORE INTO students VALUES (?, ?, '', 'CS', ?, ?, '')", usn, name, prog, batch);
      const { id } = (await s.staff.post('/documents', await form({ ...GRADE_CARD, usn, name, prog, batch, sem: 1 }))).body;
      await s.boss.post('/documents/approve', { ids: [id] });
      for (const said of [usn, usn.toLowerCase(), `Show the documents of ${usn}`, `What did ${usn} score?`, `(${usn})`]) {
        const { status, body } = await ask(s.viewer, said);
        assert.deepEqual([status, body.total, body.filters.usn, body.sources.map((d) => d.id)], [200, 1, usn, [id]], `${said} ${Boolean(llm)}`);
      }
      assert.match((await ask(s.viewer, `Which batch is ${usn} in?`)).body.answer, new RegExp(`^${usn} is ${name}: batch ${batch}`));
      assert.match((await ask(s.viewer, `Which grade cards are missing for ${usn}?`)).body.answer, new RegExp(`^${name} \\(${usn}\\)`));
    }
    for (const unknown of ['1BM21SEC07', '1BM22PEC09', '1BM20EC999']) assert.match((await ask(s.viewer, unknown)).body.answer, /could not find a document.*not in the register/);
    for (const garbage of ['1BM99', 'Show the documents of 1BM2XSCS0', '1BM20CSE0011']) { const r = await ask(s.viewer, garbage); assert.ok(!r.body.filters || !r.body.filters.usn, garbage); }
  }
});

test('what the database can answer needs no language model', async (t) => {
  let tries = 0;
  const gone = async () => { tries += 1; throw Object.assign(new Error('Ollama is not reachable'), { status: 503 }); };
  const trainingFile = fileURLToPath(new URL('../training.md', import.meta.url));
  const s = await withStaff(t, { embedModel: 'fake', embed: gone, embedQuestion: gone, chat: gone, problem: async () => 'Ollama is not running' }, { trainingFile });
  await s.staff.post('/documents', await form(GRADE_CARD, { text: 'SGPA 8.1' }));
  const says = async (who, q) => { const { status, body } = await ask(who, q); return status === 200 ? body.answer : status; };
  assert.equal(await says(s.staff, 'How many documents are waiting for approval?'), '1 document matches, for 1 student.');
  await s.boss.post('/documents/approve', { all: true, before: new Date().toISOString() });
  tries = 0;
  assert.equal(await says(s.viewer, 'How many documents do we have?'), '1 approved documents in all.');
  assert.equal(await says(s.viewer, 'Tell me the total of approved documents'), '1 approved documents in all.');
  tries = 0;
  await says(s.viewer, 'How many documents do we have?');
  assert.ok(tries <= 1, `${tries} calls for one question`);                                       // each one may take a while to fail
  assert.equal(await says(s.viewer, 'How many CSE grade cards for semester 6?'), '1 document matches, for 1 student.');
  assert.equal(await says(s.viewer, 'How many students in the 2020 batch?'), '1 student is in the register (all departments).');
  assert.equal(await says(s.viewer, 'How many mechanical students?'), '0 students are in the register.');
  for (const q of ['सीएस के 2020 बैच में कितने छात्र हैं?', '2020 batch mein kitne students hain?', '೨೦೨೦ ಬ್ಯಾಚ್‌ನಲ್ಲಿ ಎಷ್ಟು ವಿದ್ಯಾರ್ಥಿಗಳು ಇದ್ದಾರೆ?']) assert.match(await says(s.viewer, q), /^1 student is in the register/, q);
  assert.match(await says(s.viewer, 'Which CSE students of the 2020 batch are missing the semester 5 grade card?'), /^1 of 1 students/);
  assert.match(await says(s.viewer, 'Show the grade cards'), /^1 document matches/);
  assert.match(await says(s.viewer, 'What did Asha Rao score?'), /^1 document matches.*language model is not running/);
  assert.match(await says(s.viewer, 'Hello'), /I can find and count documents/);
  assert.match(await says(s.viewer, 'Which files can I upload?'), /^PDF, JPG, PNG and TIFF/);     // asked in the very words of training.md
  for (const q of ['How many files may I upload at once?', 'What is the maximum number of files?', 'What do the circulars say about makeup examinations?', 'Who wins?']) assert.equal(await says(s.viewer, q), 503, `${q} ${await says(s.viewer, q)}`);      // better none than a wrong one
  const { documents: [{ id }] } = (await s.viewer.get('/documents')).body;
  assert.equal((await ask(s.viewer, 'What is the grade?', id)).status, 503);
  const ec = await s.as('ec@college.example', 'viewer', 'EC');
  assert.equal(await says(ec, 'How many documents do we have?'), '0 approved documents in all.');
  assert.match(await says(ec, 'What did 1BM20CS001 score?'), /could not find a document/);
});

test('a question in Hindi, Hinglish or Kannada gets official English text, never the small model\'s own Kannada', async (t) => {
  const llm = fake({ question: 'makeup examinations schedule' });
  const embed = llm.embed;                             // the real model finds the entry by meaning
  llm.embed = (list) => embed(list.map((x) => (/फ़ाइलें|kitni files|ಫೈಲ್/.test(x) ? 'How many files can I upload at once?' : x)));
  const s = await withStaff(t, llm, { trainingFile: fileURLToPath(new URL('../training.md', import.meta.url)) });
  const says = async (q) => (await ask(s.viewer, q)).body.answer;
  for (const [q, note] of [['मैं एक बार में कितनी फ़ाइलें अपलोड कर सकता हूँ?', /^उत्तर अंग्रेज़ी/], ['Main ek baar mein kitni files upload kar sakta hoon?', /^Jawab English/], ['ಒಮ್ಮೆಗೆ ಎಷ್ಟು ಫೈಲ್‌ಗಳನ್ನು ಅಪ್‌ಲೋಡ್ ಮಾಡಬಹುದು?', /^ಉತ್ತರ ಇಂಗ್ಲಿಷ್/]]) {
    const answer = await says(q);
    assert.match(answer, note);
    assert.match(answer, /\nOne batch holds up to 2,000 files/, q);
  }
  assert.equal(llm.seen.length, 0);                    // the model wrote none of it
  // Two entries about as close: which one was meant is not guessed, and each is shown under its own question.
  llm.embed = async (list) => list.map((x) => vector(/kaunsi files/.test(x) ? 'Which files can I upload? How many files can I upload at once?' : x));
  assert.match(await says('kaunsi files ka upload hai?'), /^Jawab English.*\nWhich files can I upload\?\nPDF.*\n\nHow many files can I upload at once\?\nOne batch|^Jawab English.*\nHow many files can I upload at once\?\nOne batch.*\n\nWhich files can I upload\?\nPDF/s);
  llm.embed = embed;
  const { body: { id } } = await s.staff.post('/documents', await form(CIRCULAR, { text: 'Makeup examinations schedule: 9 January.' }));
  await s.boss.post('/documents/approve', { ids: [id] });
  await s.index.work();
  const kannada = 'makeup examinations schedule ಯಾವಾಗ?';
  assert.match(await says(kannada), /^ಉತ್ತರ ಇಂಗ್ಲಿಷ್.*\nThe answer$/s);
  assert.match(llm.seen.at(-1), /Answer in English/);
  llm.chat = async (_, { schema } = {}) => (schema ? NONE : 'ಸೇವನೆಯನ್ನು ಪಡೆದ');      // it answers in Kannada all the same
  const { body } = await ask(s.viewer, kannada);
  assert.match(body.answer, /ask again in English/);
  assert.equal(body.answer.includes('ಸೇವನೆ'), false);
  assert.equal(body.sources[0].id, id);
  assert.match((await ask(s.viewer, kannada, id)).body.answer, /ask again in English/);
  for (const q of ['USN 1BM24SCS012 का क्या मतलब है?', 'USN 1BM24SCS012 ka matlab kya hai?', 'USN 1BM24SCS012 ಎಂದರೆ ಏನು?', '1BM24SCS012 kaun hai?', '1BM24SCS012 किस बैच का है?', '1BM24SCS012 ಯಾವ ವಿಭಾಗ?']) assert.match(await says(q), /^1BM24SCS012 means batch 2024-26, department CS .*Postgraduate/, q);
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
  assert.equal((await ask(s.viewer, 'hello')).status, 200);
  assert.equal((await ask(s.viewer, 'What do the circulars say?')).status, 503);
  assert.throws(() => openLlm({ chatModel: 'big:480b-cloud', embedModel: 'x' }), /off this machine/);
  assert.deepEqual(split('\n\fb').map((p) => p.page), [2]);
});

test('without the models a search finds nothing related by meaning, which is no error', async (t) => {
  const none = await withStaff(t);
  const off = await withStaff(t, { ...fake({}), embedQuestion: async () => { throw Object.assign(new Error('Ollama is not running'), { status: 503 }); } });
  await off.staff.post('/documents', await form(GRADE_CARD, { text: 'makeup examinations' }));
  for (const s of [none, off]) {
    const { status, body } = await s.staff.get('/documents/similar?kw=makeup');
    assert.deepEqual([status, body], [200, { documents: [] }]);
  }
  assert.equal((await none.staff.get('/documents/similar')).status, 400);
});

test('an answer of training.md is given word for word while only the model that writes is missing', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-taught-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const trainingFile = path.join(dir, 'training.md');
  writeFileSync(trainingFile, '## Where is the office?\nIn the main building.\n');
  const s = await withStaff(t, { ...fake({}), chat: async () => { throw Object.assign(new Error('The model is not installed'), { status: 502 }); } }, { trainingFile });
  const { status, body } = await ask(s.staff, 'Where is the office?');
  assert.deepEqual([status, body.answer, body.taught], [200, 'In the main building.', ['Where is the office?']]);
});
