/* Search by meaning. Each document's text is cut into passages, a local model turns each passage into a vector,
   and the passages closest to a question are found by comparing vectors. New and edited documents are picked up
   in the background. This file does not check permissions: callers must filter the documents it returns. */

const MAX = 1000;                                      // characters in a passage: about a paragraph
const BATCH = 16;

/** Cuts text into { page, text }. Pages are separated by a form feed; cuts are made between lines or words. */
export function split(text) {
  const out = [];
  String(text || '').split('\f').forEach((page, i) => {
    let rest = page.trim();
    while (rest) {
      let end = rest.length;
      if (end > MAX) {
        const head = rest.slice(0, MAX);
        end = [head.lastIndexOf('\n'), head.lastIndexOf(' ')].find((n) => n > MAX / 2) || MAX;
      }
      out.push({ page: i + 1, text: rest.slice(0, end).trim() });
      rest = rest.slice(end).trim();
    }
  });
  return out.length ? out : [{ page: 1, text: '' }];   // no text was read: still findable by its details
}

/** One byte per number instead of four; the length is kept apart, so closeness is still exact enough to rank by. */
export function pack(vector) {
  const top = Math.max(...vector.map(Math.abs)) || 1;
  return Int8Array.from(vector, (x) => Math.round((x / top) * 127));
}
const lengthOf = (v) => { let sum = 0; for (let i = 0; i < v.length; i += 1) sum += v[i] * v[i]; return Math.sqrt(sum) || 1; };

export function createIndex({ db, llm }) {
  // Vectors made by another model cannot be compared with this one's.
  if (db.get('SELECT 1 AS x FROM passages WHERE model <> ? LIMIT 1', llm.embedModel)) {
    db.tx(() => { db.run('DELETE FROM passages'); db.run('UPDATE documents SET embedded = 0'); });
  }

  // shortcut: every vector is held in memory and compared one by one (10 lakh passages: 1.4 GB, 1.2 s a question);
  // move to a vector index if there are many more, or many people asking at once.
  const known = [];                                    // { id, doc, vec, length }
  let last = 0;
  const load = () => {
    for (let more = true; more;) {
      const rows = db.all('SELECT id, doc, vec FROM passages WHERE id > ? ORDER BY id LIMIT 20000', last);
      rows.forEach((r) => { const vec = new Int8Array(r.vec); known.push({ id: r.id, doc: r.doc, vec, length: lengthOf(vec) }); last = r.id; });
      more = rows.length > 0;
    }
  };
  load();

  /** The passages closest to a question, best first: [{ id, doc, score }]. `docs` (a Set) limits it to those documents. */
  async function nearest(question, { docs, limit = 300 } = {}) {
    const vec = pack(await llm.embedQuestion(question));
    const length = lengthOf(vec);
    let best = [];
    let least = -1;
    let n = 0;
    for (const p of known) {
      n += 1;
      if (n % 20000 === 0) await new Promise(setImmediate);        // let other requests through
      if (docs && !docs.has(p.doc)) continue;
      let dot = 0;
      for (let i = 0; i < vec.length; i += 1) dot += vec[i] * p.vec[i];
      const score = dot / (length * p.length);
      if (score <= least) continue;
      best.push({ id: p.id, doc: p.doc, score });
      if (best.length >= limit * 2) { best = best.sort((a, b) => b.score - a.score).slice(0, limit); least = best[limit - 1].score; }
    }
    return best.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  const details = (id) => db.get(`SELECT t.name AS type, d.name, d.usn, d.title, p.name AS dept, d.sem, d.ay FROM documents d
    LEFT JOIN doc_types t ON t.code = d.type LEFT JOIN departments p ON p.code = d.dept WHERE d.id = ?`, id);
  const heading = (d) => [d.type, d.title, d.name, d.usn, d.dept, d.sem && `Semester ${d.sem}`, d.ay].filter(Boolean).join(', ');

  /** Embeds every document that needs it. */
  async function work() {
    for (;;) {
      const docs = db.all('SELECT id FROM documents WHERE embedded = 0 ORDER BY id LIMIT ?', BATCH).map(({ id }) => {
        const text = db.get('SELECT text FROM documents_text WHERE rowid = ?', id);
        return { id, heading: heading(details(id)), passages: split(text && text.text) };
      });
      if (!docs.length) return;
      const passages = docs.flatMap((d) => d.passages.map((p) => ({ ...p, doc: d.id, input: `${d.heading}\n${p.text}` })));
      for (let i = 0; i < passages.length; i += 32) {
        const part = passages.slice(i, i + 32);
        const vectors = await llm.embed(part.map((p) => p.input));
        part.forEach((p, n) => { p.vec = pack(vectors[n]); });
      }
      db.tx(() => docs.forEach((d) => {
        const now = details(d.id);
        if (!now || heading(now) !== d.heading) return;          // deleted or edited meanwhile: the next round sees to it
        db.run('DELETE FROM passages WHERE doc = ?', d.id);
        passages.filter((p) => p.doc === d.id).forEach((p) => {
          db.run('INSERT INTO passages (doc, page, text, vec, model) VALUES (?, ?, ?, ?, ?)', p.doc, p.page, p.text, new Uint8Array(p.vec.buffer), llm.embedModel);
        });
        db.run('UPDATE documents SET embedded = 1 WHERE id = ?', d.id);
      }));
      load();
    }
  }

  let said = '';
  const round = async () => {
    try { await work(); said = ''; } catch (err) {
      if (err.message !== said) console.error(`[assistant] documents are not being indexed: ${err.message}`);
      said = err.message;
    }
    setTimeout(round, 5000).unref();
  };
  return { nearest, work, schedule: round, waiting: () => db.get('SELECT COUNT(*) AS n FROM documents WHERE embedded = 0').n };
}
