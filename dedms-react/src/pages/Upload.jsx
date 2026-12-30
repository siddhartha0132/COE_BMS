import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty, PageHead, Pager, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { addDocs } from '../store/actions';
import { deptOf, fieldsFor, isOn, listOpts, typeByCode, typeOpts } from '../lib/lookups';
import { readWithService, readerHealth, readerUrl } from '../lib/readerService';
import { makeChecker } from '../lib/verify';
import { semestersDue } from '../lib/students';
import { bytes, count, initials, num, pad } from '../lib/format';

/* One batch: up to 2,000 files or 2 GB. Each file is read automatically, matched to a student in
   the register by USN, and cross-checked. Files that pass every check are ready to submit; the
   rest are listed for a person to fix or accept.

   Reading has two modes:
   - With the reading service connected (VITE_READER_URL, see lib/readerService.js), each real file is
     sent to it and read by a model running on the college's own server.
   - Otherwise, and always for the built-in sample files, `readFile` below stands in: it only looks at
     the file name. Nothing is stored anywhere in either mode; this prototype has no document storage yet. */
const MAX_FILES = 2000;
const MAX_KB = 2 * 1024 * 1024;
const OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'];
const PAGE_SIZE = 25;
const READ_PER_TICK = 60;          // simulated reading speed
const SERVICE_AT_ONCE = 2;         // files sent to the reading service at the same time
const STEPS = ['Add files', 'Read and cross-check', 'Fix the exceptions', 'Submit for approval'];

/** Five files, one for each outcome: two that verify, an unreadable scan, a circular, and a wrong file type. */
function mixedSamples(db) {
  const live = db.docs.filter((d) => d.status !== 'Deleted' && d.status !== 'Rejected');
  const cards = new Set(live.filter((d) => d.type === 'GC').map((d) => `${d.usn}|${d.sem}`));
  const provisional = new Set(live.filter((d) => d.type === 'PDC').map((d) => d.usn));
  const ug = db.students.filter((s) => s.prog === 'UG');
  const out = [];
  // a grade card that is still missing from some student's file
  ug.some((s) => {
    for (let k = 1; k <= semestersDue(s); k += 1) {
      if (!cards.has(`${s.usn}|${k}`)) { out.push({ name: `GradeCard_${s.usn}_Sem${k}.pdf`, size: 412000, hint: { name: s.name } }); return true; }
    }
    return false;
  });
  // a provisional degree certificate for a graduate who has none on file
  const graduate = ug.find((s) => semestersDue(s) === 8 && !provisional.has(s.usn));
  if (graduate) out.push({ name: `PDC_${graduate.usn}.tiff`, size: 1380000, hint: { name: graduate.name } });
  out.push(
    { name: 'scan_0043.jpg', size: 655000, hint: {} },
    { name: 'Circular_Makeup_Exam_Schedule.pdf', size: 228000, hint: { title: 'Schedule for makeup examinations' } },
    { name: 'results_backup.xlsx', size: 91000 },
  );
  return out;
}

/** A 2,000-file sample batch of marks cards built from the student register, with a few problem files mixed in. */
function sampleBatch(students) {
  const year = new Date().getFullYear();
  const out = [];
  students.forEach((s) => {
    if (s.prog === 'PHD') return;
    const sems = Math.min(s.prog === 'PG' ? 4 : 8, Math.max(0, (year - s.batch) * 2));
    for (let k = 1; k <= sems && out.length < MAX_FILES; k += 1) {
      const i = out.length;
      const file = { name: `MarksCard_${s.usn}_Sem${k}.pdf`, size: (300 + ((i * 37) % 900)) * 1024, hint: { name: s.name } };
      if (i % 37 === 11) file.hint = { name: students[(i * 7) % students.length].name };                       // another student's name on the scan
      else if (i % 53 === 17) file.name = `MarksCard_${s.usn.slice(0, -3)}9${s.usn.slice(-2)}_Sem${k}.pdf`;    // a USN that is not in the register
      else if (i % 61 === 23) file.hint = { name: s.name, conf: 71 };                                          // faint scan
      else if (i % 97 === 31) file.name = `MarksCard_${s.usn}_Sem${k}.docx`;                                   // wrong file type
      else if (i % 113 === 41) { file.name = `scan_${pad(i, 4)}.jpg`; file.hint = {}; }                        // unreadable
      out.push(file);
    }
  });
  return out;
}

/** Stand-in for the reading service: takes what it can from the file name. */
function readFile(file) {
  const n = file.name;
  const meta = {};
  const ocr = {};          // field key -> where the value came from ("OCR" or "From USN")
  const hint = file.hint || {};

  const type = /grade/i.test(n) ? 'GC' : /pdc|provisional/i.test(n) ? 'PDC' : /degree/i.test(n) ? 'DC' : /marks/i.test(n) ? 'MC'
    : /circular|notif/i.test(n) ? 'CIR' : /result/i.test(n) ? 'RS' : /record/i.test(n) ? 'SR' : '';
  if (type && typeByCode(type)) { meta.type = type; ocr.type = 'OCR'; }

  const usn = n.match(/\d[A-Za-z]{2}(\d{2})(S|P)?([A-Za-z]{2})\d{2,3}/i);
  if (usn) {
    meta.usn = usn[0].toUpperCase(); ocr.usn = 'OCR';
    const code = usn[3].toUpperCase();
    if (deptOf(code)) { meta.dept = code; ocr.dept = 'OCR'; }
    meta.batch = 2000 + Number(usn[1]); ocr.batch = 'From USN';
    meta.prog = /s/i.test(usn[2] || '') ? 'PG' : usn[2] ? 'PHD' : 'UG'; ocr.prog = 'From USN';
  }
  const sem = n.match(/sem(?:ester)?[ _-]?(\d)/i);
  if (sem) { meta.sem = Number(sem[1]); ocr.sem = 'OCR'; }
  if (meta.batch && meta.sem) {
    const start = meta.batch + Math.floor((meta.sem - 1) / 2);
    meta.ay = `${start}-${pad((start + 1) % 100)}`; ocr.ay = 'From USN';
  }
  if (hint.name) { meta.name = hint.name; ocr.name = 'OCR'; }
  if (hint.title) { meta.title = hint.title; ocr.title = 'OCR'; }

  const conf = hint.conf || (Object.keys(ocr).length ? 90 + ((file.id * 7) % 10) : 0);
  return { ...file, meta, ocr, conf, status: 'ready' };
}

/** Keys of the required fields this file still lacks. */
function missing(file) {
  const out = file.meta.type ? [] : ['type'];
  fieldsFor(file.meta.type).forEach((m) => {
    if (m.required && !String(file.meta[m.key] ?? '').trim()) out.push(m.key);
  });
  return out;
}

/** error · reading · details (required fields missing) · review (a check failed) · verified · accepted (passed by a person) */
function stateOf(file) {
  if (file.status === 'error') return 'error';
  if (file.status === 'queued') return 'reading';
  if (missing(file).length) return 'details';
  if (file.accepted) return 'accepted';
  return file.check && file.check.ok ? 'verified' : 'review';
}
const isReady = (state) => state === 'verified' || state === 'accepted';
const needsPerson = (state) => state === 'details' || state === 'review';

function toDoc(file, userId, metaFields) {
  const m = file.meta;
  const link = typeByCode(m.type).link;
  const student = link === 'student';
  const wide = link === 'wide';
  const doc = {
    fileName: file.name, type: m.type,
    name: student ? (m.name || '').trim() : '', usn: student ? (m.usn || '').trim().toUpperCase() : '', title: student ? '' : (m.title || '').trim(),
    dept: wide ? '' : m.dept || '', prog: wide ? '' : m.prog || '', batch: wide ? '' : Number(m.batch) || '', sem: wide ? '' : Number(m.sem) || '',
    ay: String(m.ay || '').trim(), pages: file.pages || 1, sizeKB: file.sizeKB, conf: file.conf,
    fmt: file.ext === 'pdf' ? 'PDF' : file.ext.startsWith('tif') ? 'TIFF' : file.ext === 'png' ? 'PNG' : 'JPG',
    xcheck: file.accepted ? 'Accepted by hand' : 'Verified',
    status: 'Pending', uploaded: new Date(), by: userId, approvedBy: '', approvedAt: null, rejectReason: '', extra: {},
  };
  metaFields.forEach((x) => { if (!x.core && m[x.key]) doc.extra[x.key] = m[x.key]; });
  return doc;
}

/** Files from a drop, including everything inside dropped folders. Must be called inside the drop handler. */
function droppedFiles(dataTransfer) {
  const flat = Array.from(dataTransfer.files);
  const entries = Array.from(dataTransfer.items || []).map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
  if (!entries.some((e) => e.isDirectory)) return Promise.resolve(flat);
  const out = [];
  const walk = async (entry) => {
    if (entry.isFile) { out.push(await new Promise((ok, fail) => entry.file(ok, fail))); return; }
    const reader = entry.createReader();
    for (;;) {
      const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail));   // returns at most 100 at a time
      if (!batch.length) break;
      for (const child of batch) await walk(child);
    }
  };
  return entries.reduce((p, e) => p.then(() => walk(e)), Promise.resolve()).then(() => out, () => flat);
}

const BADGE = {
  error: ['bad', 'x', 'Not supported'], details: ['warn', 'alert', 'Needs details'], review: ['warn', 'alert', 'Check needed'],
  verified: ['ok', 'check', 'Verified'], accepted: ['ok', 'check', 'Accepted by hand'],
};
function StateBadge({ state }) {
  if (state === 'reading') return <span className="badge badge-info badge-plain">Reading…</span>;
  const [tone, icon, label] = BADGE[state];
  return <span className={`badge badge-${tone}`}><Icon name={icon} />{label}</span>;
}

/** One line under the file name: who it was matched to, or what is wrong. */
function summaryOf(file, state) {
  const size = bytes(file.sizeKB);
  if (state === 'error') return `${size} · use PDF, JPG, PNG or TIFF`;
  if (state === 'reading') return size;
  if (state === 'details') return file.readNote ? `Could not be read: ${file.readNote}` : 'Could not be read fully; enter the missing details';
  const failed = file.check.checks.find((c) => !c.ok);
  if (state === 'review' && failed) return failed.text;
  const type = typeByCode(file.meta.type);
  const what = type.name + (file.meta.sem && type.link === 'student' ? ` · Sem ${file.meta.sem}` : '');
  const s = file.check.student;
  return s ? `${what} → ${s.name} · ${s.usn}` : `${what} → ${file.meta.title || file.meta.name || ''}`;
}

/** The right-hand panel: what was read from the selected file (editable) and how it cross-checked. */
function ReviewPanel({ file, state, showMissing, onChange, onAccept }) {
  if (!file) return <Empty title="No file selected"><p>Add files, then pick one to see what was read from it and how it cross-checked.</p></Empty>;

  const head = (
    <div className="card-h">
      <h2>{file.name}</h2>
      <StateBadge state={state} />
    </div>
  );
  if (state === 'error') {
    return (
      <>{head}
        <div className="card-b">
          <div className="banner banner-bad" style={{ margin: 0 }}>
            <span><Icon name="alert" /> This file type cannot be uploaded. Supported formats are PDF, JPG, PNG and TIFF. Remove it or convert it first.</span>
          </div>
        </div>
      </>
    );
  }
  if (state === 'reading') {
    return (
      <>{head}
        <div className="card-b">
          <p>Waiting to be read…</p>
          <div className="ocrbar" style={{ marginTop: 12 }}><i /></div>
          <p className="hint" style={{ marginTop: 12 }}>Each file is read for the document type, student name and USN, then matched to the student register.</p>
        </div>
      </>
    );
  }

  const lacks = showMissing ? missing(file) : [];
  const m = file.meta;
  const field = (key, label, required, control, wide) => (
    <div key={key} className={'fld' + (wide ? ' wide' : '') + (lacks.includes(key) ? ' miss' : '')}>
      <label htmlFor={'u_' + key}>
        {label}{required && <> <span className="req">*</span></>}
        {file.ocr[key] && <span className="ocrtag">{file.ocr[key]}</span>}
      </label>
      {control}
      {lacks.includes(key) && <small>Required</small>}
    </div>
  );
  const select = (key, options) => (
    <select id={'u_' + key} value={m[key] ?? ''} onChange={(e) => onChange(key, e.target.value)}>
      <option value="">Select…</option>
      {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
    </select>
  );
  const { student, checks } = file.check;

  return (
    <>{head}
      <div className="card-b">
        {Object.keys(file.ocr).length === 0 && !file.accepted && (
          <div className="banner banner-warn"><span><Icon name="alert" /> {file.readNote ? `This scan could not be read: ${file.readNote}.` : 'Nothing could be read from this scan.'} Enter the details by hand.</span></div>
        )}
        <div className="formgrid">
          {field('type', 'Document type', true, select('type', typeOpts()), true)}
          {fieldsFor(m.type).map((x) => field(x.key, x.label, x.required,
            x.type === 'list' ? select(x.key, listOpts(x.source)) : (
              <input id={'u_' + x.key} type={x.type === 'number' ? 'number' : x.type === 'date' ? 'date' : 'text'}
                value={m[x.key] ?? ''} onChange={(e) => onChange(x.key, e.target.value)} />
            ), x.key === 'title'))}
        </div>
        <p className="hint" style={{ marginTop: 14 }}>
          Fields tagged OCR were read from the scan{file.conf > 0 && <> at {file.conf}% confidence</>}; “From USN” values were worked out from the USN. Correct anything that is wrong.
        </p>

        {checks.length > 0 && (
          <div className="xcheck">
            <h3>Cross-check with the student register</h3>
            {student && (
              <div className="matchcard">
                <span className="avatar" aria-hidden="true">{initials(student.name)}</span>
                <span><strong>{student.name}</strong><span><span className="mono">{student.usn}</span> · {student.email}</span></span>
              </div>
            )}
            <ul className="checks">
              {checks.map((c) => <li key={c.id} className={c.ok ? 'ok' : 'bad'}><Icon name={c.ok ? 'check' : 'x'} /><span>{c.text}</span></li>)}
            </ul>
            {state === 'review' && (
              <div className="xcheck-acts">
                <button type="button" className="btn btn-sm btn-outline" onClick={onAccept}>Accept as correct</button>
                <span className="hint">Only after comparing with the scan. It is recorded as accepted by hand.</span>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export default function Upload() {
  const db = useDB();
  const { user, can } = useSession();
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [showMissing, setShowMissing] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const nextId = useRef(0);

  // The reading service, if one is configured: off (demo mode) · checking · ready · down
  const [reader, setReader] = useState(readerUrl ? { state: 'checking' } : { state: 'off' });
  useEffect(() => {
    if (!readerUrl) return undefined;
    let alive = true;
    readerHealth().then((h) => { if (alive) setReader(h.ok ? { state: 'ready', model: h.model } : { state: 'down', message: h.message }); });
    return () => { alive = false; };
  }, []);
  const simulated = (f) => !f.blob || reader.state === 'off' || reader.state === 'down';

  // Real files go to the reading service a few at a time; each answer is cross-checked as it arrives.
  const inFlight = useRef(new Map());      // file id -> AbortController
  useEffect(() => {
    if (reader.state !== 'ready') return;
    const context = {
      types: db.docTypes.filter(isOn).map((t) => ({ code: t.code, name: t.name, link: t.link, notes: t.notes || '' })),
      departments: db.departments.filter(isOn).map((d) => ({ code: d.code, name: d.name })),
    };
    files.forEach((f) => {
      if (f.status !== 'queued' || !f.blob || inFlight.current.has(f.id) || inFlight.current.size >= SERVICE_AT_ONCE) return;
      const control = new AbortController();
      inFlight.current.set(f.id, control);
      readWithService(f.blob, f.name, context, control.signal)
        .then(
          (r) => ({ meta: r.fields || {}, ocr: r.sources || {}, conf: r.confidence || 0, pages: r.pages || 1, readNote: '' }),
          (err) => (control.signal.aborted ? null : { meta: {}, ocr: {}, conf: 0, readNote: err.message }),
        )
        .then((read) => {
          inFlight.current.delete(f.id);
          if (!read) return;
          setFiles((all) => {
            const crossCheck = makeChecker();
            return all.map((x) => (x.id === f.id ? { ...x, ...read, status: 'ready', check: crossCheck(read.meta, read.conf) } : x));
          });
        });
    });
  }, [files, reader.state, db]);
  useEffect(() => {
    const requests = inFlight.current;
    return () => requests.forEach((control) => control.abort());      // leaving the page stops what is still being read
  }, []);

  useEffect(() => {
    // A file dropped outside the drop zone must not make the browser navigate away to it.
    const block = (e) => e.preventDefault();
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => { window.removeEventListener('dragover', block); window.removeEventListener('drop', block); };
  }, []);

  // Demo reading: take the queue a slice at a time, cross-checking each file as it is read.
  const demoReading = reader.state !== 'checking' && files.some((f) => f.status === 'queued' && simulated(f));
  useEffect(() => {
    if (!demoReading) return undefined;
    const timer = setInterval(() => {
      setFiles((all) => {
        const crossCheck = makeChecker();
        let left = READ_PER_TICK;
        return all.map((f) => {
          if (f.status !== 'queued' || !simulated(f) || left <= 0) return f;
          left -= 1;
          const read = readFile(f);
          return { ...read, check: crossCheck(read.meta, read.conf) };
        });
      });
    }, 120);
    return () => clearInterval(timer);
    // `simulated` depends only on reader.state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoReading, reader.state]);

  const addFiles = (list) => {
    if (!list.length) return;
    let room = MAX_FILES - files.length;
    let kbLeft = MAX_KB - files.reduce((a, f) => a + f.sizeKB, 0);
    const added = [];
    list.forEach((x) => {
      const sizeKB = Math.max(1, Math.round(x.size / 1024));
      if (room <= 0 || sizeKB > kbLeft || x.name.startsWith('.')) return;
      room -= 1; kbLeft -= sizeKB;
      nextId.current += 1;
      const ext = x.name.includes('.') ? x.name.split('.').pop().toLowerCase() : '';
      added.push({
        id: nextId.current, name: x.name, sizeKB, ext, status: OK_EXT.includes(ext) ? 'queued' : 'error',
        meta: {}, ocr: {}, hint: x.hint || null, blob: x.blob || null, pages: 0, readNote: '', conf: 0,
        check: { student: null, checks: [], ok: false }, accepted: false,
      });
    });
    const leftOut = list.filter((x) => !x.name.startsWith('.')).length - added.length;
    if (leftOut > 0) toast(`${count(leftOut, 'file was', 'files were')} left out. One batch holds up to ${num(MAX_FILES)} files and 2 GB.`, 'bad');
    if (!added.length) return;
    setFiles((all) => [...all, ...added]);
    setSelected((cur) => cur ?? (added.find((f) => f.status !== 'error') || added[0]).id);
    setSubmitted(0);
    setShowMissing(false);
  };
  const fromFileList = (fileList) => addFiles(Array.from(fileList).map((f) => ({ name: f.name, size: f.size, blob: f })));
  const stopReading = (id) => { const control = inFlight.current.get(id); if (control) control.abort(); inFlight.current.delete(id); };

  const edit = (change) => setFiles((all) => all.map((f) => (f.id === selected ? change(f) : f)));
  const setField = (key, value) => {
    const crossCheck = makeChecker();
    edit((f) => {
      const ocr = { ...f.ocr };
      delete ocr[key];                    // once edited by hand, the value is no longer "from OCR"
      const meta = { ...f.meta, [key]: value };
      return { ...f, meta, ocr, accepted: false, check: crossCheck(meta, f.conf) };
    });
  };
  const remove = (id) => {
    stopReading(id);
    const rest = files.filter((f) => f.id !== id);
    setFiles(rest);
    if (selected === id) setSelected(rest.length ? rest[0].id : null);
  };
  const clear = () => { files.forEach((f) => stopReading(f.id)); setFiles([]); setSelected(null); setShowMissing(false); setFilter('all'); setPage(1); };

  /* ── what state is everything in ── */
  const states = new Map(files.map((f) => [f.id, stateOf(f)]));
  const stateFor = (f) => states.get(f.id);
  const ready = files.filter((f) => isReady(stateFor(f)));
  const toCheck = files.filter((f) => needsPerson(stateFor(f)));
  const unsupported = files.filter((f) => stateFor(f) === 'error');
  const waiting = files.filter((f) => stateFor(f) === 'reading').length;
  const valid = files.length - unsupported.length;
  const totalKB = files.reduce((a, f) => a + f.sizeKB, 0);
  const step = !valid ? 1 : waiting ? 2 : toCheck.length ? 3 : 4;

  const shown = filter === 'ok' ? ready : filter === 'check' ? toCheck : filter === 'error' ? unsupported : files;
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const selectedFile = files.find((f) => f.id === selected);

  const submit = () => {
    if (waiting) return toast('Files are still being read. Try again in a moment.', 'bad');
    if (!ready.length) {
      if (toCheck.length) { setShowMissing(true); setFilter('check'); setPage(1); setSelected(toCheck[0].id); }
      return toast(valid ? 'Nothing is ready yet. Fix or accept the files marked for checking first.' : 'Add at least one supported file first.', 'bad');
    }
    addDocs(ready.map((f) => toDoc(f, user.id, db.metaFields)), user.id);
    const sent = new Set(ready.map((f) => f.id));
    const rest = files.filter((f) => !sent.has(f.id));
    toast(`${count(ready.length, 'document')} submitted for approval.` + (toCheck.length ? ` ${count(toCheck.length, 'file still needs', 'files still need')} checking.` : ''), 'ok');
    setSubmitted(ready.length);
    setFiles(rest);
    setSelected(rest.length ? (rest.find((f) => f.status !== 'error') || rest[0]).id : null);
    setFilter(rest.some((f) => f.status !== 'error') ? 'check' : 'all');
    setPage(1);
    setShowMissing(rest.length > 0);
    return undefined;
  };

  return (
    <>
      <PageHead title="Upload documents"
        sub={`Add up to ${num(MAX_FILES)} files or 2 GB at a time. Each file is read, matched to a student by USN and cross-checked against the register of ${num(db.students.length)} students.`} />

      <ol className="steps">
        {STEPS.map((label, i) => (
          <li key={label} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''} aria-current={i + 1 === step ? 'step' : undefined}>{label}</li>
        ))}
      </ol>

      {submitted > 0 && (
        <div className="banner banner-ok">
          <span><Icon name="check" /> {count(submitted, 'document')} submitted. {submitted === 1 ? 'It stays' : 'They stay'} hidden from viewers until approved.</span>
          {can('approve') && <span className="banner-acts"><Link className="btn btn-sm btn-light" to="/approvals">Go to approvals</Link></span>}
        </div>
      )}

      <div className="upgrid">
        <div className="stack">
          <div className="card">
            <div className="card-b">
              <div className={'dropzone' + (dragOver ? ' over' : '')}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false); }}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); droppedFiles(e.dataTransfer).then(fromFileList); }}>
                <Icon name="upload" />
                <h2>Drag and drop files or a whole folder here</h2>
                <p>PDF, JPG, PNG or TIFF · up to {num(MAX_FILES)} files or 2 GB in one batch</p>
                <div className="dropzone-acts">
                  <label className="btn btn-primary" htmlFor="filepick">Browse files</label>
                  <label className="btn btn-outline" htmlFor="folderpick">Choose a folder</label>
                </div>
                <input id="filepick" type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff"
                  onChange={(e) => { fromFileList(e.target.files); e.target.value = ''; }} />
                <input id="folderpick" type="file" multiple hidden webkitdirectory=""
                  onChange={(e) => { fromFileList(e.target.files); e.target.value = ''; }} />
              </div>
              <div className="upmeta">
                <span>{num(files.length)} of {num(MAX_FILES)} files · {bytes(totalKB)} of 2 GB</span>
                <span title={reader.message}>
                  {reader.state === 'ready' && <>Reading service connected · model {reader.model} · scans stay on this server</>}
                  {reader.state === 'checking' && 'Checking the reading service…'}
                  {reader.state === 'down' && 'Reading service not reachable · using file names instead'}
                  {reader.state === 'off' && 'Demo mode · details come from file names, not from the scan'}
                </span>
              </div>
              <div className="upsamples">
                No scans to hand? Try{' '}
                <button type="button" className="linkbtn" onClick={() => addFiles(sampleBatch(db.students))}>a sample batch of {num(MAX_FILES)} files</button>
                {' '}or{' '}
                <button type="button" className="linkbtn" onClick={() => addFiles(mixedSamples(db))}>5 mixed files</button>.
              </div>
            </div>
          </div>

          <div className="card">
            {files.length === 0 ? (
              <div className="empty" style={{ padding: '28px 20px' }}><p>Files you add appear here. Each one is read and cross-checked before anything is submitted.</p></div>
            ) : (
              <>
                <div className="card-h">
                  <h2>This batch</h2>
                  <button type="button" className="btn btn-sm btn-light" onClick={clear}>Clear all</button>
                </div>
                {waiting > 0 && (
                  <div className="upprogress" role="status">
                    Reading and cross-checking {num(valid - waiting)} of {num(valid)}…
                    <div className="meter"><i style={{ width: `${((valid - waiting) / valid) * 100}%` }} /></div>
                  </div>
                )}
                <div className="uptabs">
                  <Tabs value={filter} onChange={(t) => { setFilter(t); setPage(1); }}
                    items={[['all', 'All', files.length], ['ok', 'Verified', ready.length], ['check', 'To check', toCheck.length], ['error', 'Not supported', unsupported.length]]} />
                </div>
                {rows.length ? (
                  <ul className="filelist">
                    {rows.map((f) => {
                      const state = stateFor(f);
                      return (
                        <li key={f.id} className={'filerow' + (f.id === selected ? ' sel' : '')} tabIndex={0}
                          onClick={() => setSelected(f.id)}
                          onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setSelected(f.id); }}>
                          <Icon name="file" />
                          <span className="filemain">
                            <span className="fname">{f.name}</span>
                            <span className="fsub">{summaryOf(f, state)}</span>
                          </span>
                          <StateBadge state={state} />
                          <button type="button" className="iconbtn" aria-label={'Remove ' + f.name} title="Remove"
                            onClick={(e) => { e.stopPropagation(); remove(f.id); }}><Icon name="x" /></button>
                        </li>
                      );
                    })}
                  </ul>
                ) : <div className="empty" style={{ padding: '24px 20px' }}><p>No files in this group.</p></div>}
                <Pager total={shown.length} page={current} size={PAGE_SIZE} onPage={setPage} />
                <div className="upbar">
                  <span>
                    {waiting ? `${num(waiting)} still being read` : `${num(ready.length)} verified`}
                    {toCheck.length > 0 && ` · ${num(toCheck.length)} to check`}
                    {unsupported.length > 0 && ` · ${num(unsupported.length)} not supported`}
                  </span>
                  <button type="button" className="btn btn-primary" onClick={submit}>
                    {ready.length && !waiting ? `Submit ${num(ready.length)} for approval` : 'Submit for approval'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <ReviewPanel file={selectedFile} state={selectedFile && stateFor(selectedFile)} showMissing={showMissing} onChange={setField}
            onAccept={() => edit((f) => ({ ...f, accepted: true }))} />
        </div>
      </div>
    </>
  );
}
