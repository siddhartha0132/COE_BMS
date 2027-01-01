import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { Empty, PageHead, Pager, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { WIDE, fieldOpts, fieldsFor, typeByCode, typeOpts } from '../lib/lookups';
import { PER_SEMESTER } from '../lib/students';
import { bytes, count, initials, num } from '../lib/format';

/* One batch: up to 2,000 files or 2 GB. Each file is read automatically, matched to a student in
   the register by USN, and cross-checked. Files that pass every check are ready to submit; the
   rest are listed for a person to fix or accept.

   Reading, cross-checking and storing all happen on the college's own server. The server repeats the
   cross-check when a document is submitted, so nothing decided here has to be trusted. */
const MAX_FILES = 2000;
const MAX_KB = 2 * 1024 * 1024;
const OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'];
const PAGE_SIZE = 25;
const AT_ONCE = 3;                 // files read, or sent, at the same time
const NO_CHECK = { student: null, checks: [], ok: false };
const STEPS = ['Add files', 'Read and cross-check', 'Fix the exceptions', 'Submit for approval'];

const needed = (field, type) => field.required || (field.key === 'sem' && PER_SEMESTER.includes(type));

/** Keys of the required fields this file still lacks. */
function missing(file) {
  const out = file.meta.type ? [] : ['type'];
  fieldsFor(file.meta.type).forEach((m) => {
    if (needed(m, file.meta.type) && !String(file.meta[m.key] ?? '').trim()) out.push(m.key);
  });
  return out;
}

/** error · reading · details (required fields missing) · review (a check failed) · verified · accepted (passed by a person; `accepted` holds the reason) */
function stateOf(file) {
  if (file.status === 'error') return 'error';
  if (file.status === 'queued') return 'reading';
  if (missing(file).length) return 'details';
  if (file.accepted) return 'accepted';
  return file.check && file.check.ok ? 'verified' : 'review';
}
const isReady = (state) => state === 'verified' || state === 'accepted';
const needsPerson = (state) => state === 'details' || state === 'review';

/** Everything the server needs to file one scan. */
function toForm(file) {
  const form = new FormData();
  form.append('file', file.blob, file.name);
  form.append('meta', JSON.stringify({ meta: file.meta, conf: file.conf, override: file.accepted, ...(file.replaces && { replaces: file.replaces, replaceReason: file.replaceReason }) }));
  return form;
}

/** Runs `work` on every item, a few at a time. */
async function inTurn(items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await work(queue.shift()); }));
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
  verified: ['ok', 'check', 'Matches register'], accepted: ['ok', 'check', 'Ready, with your reason'],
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
  if (file.failed) return `Not submitted: ${file.failed}`;
  if (state === 'details') return file.readNote ? `Could not be read: ${file.readNote}` : 'Could not be read fully; enter the missing details';
  const failed = file.check && file.check.checks.find((c) => !c.ok);
  if (state === 'review') return failed ? failed.text : 'Cross-checking…';
  const type = typeByCode(file.meta.type);
  const what = type.name + (file.meta.sem && type.link === 'student' ? ` · Sem ${file.meta.sem}` : '');
  const s = file.check && file.check.student;
  return s ? `${what} → ${s.name} · ${s.usn}` : `${what} → ${file.meta.title || file.meta.name || ''}`;
}

/** The first page of the scan, to compare the details with. Drawn by the server, since browsers show no TIFF. */
function ScanPicture({ file }) {
  const [page, setPage] = useState('');
  const [failed, setFailed] = useState('');
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    const control = new AbortController();
    const body = new FormData();
    body.append('file', file.blob, file.name);
    api('/read/page', { method: 'POST', body, signal: control.signal }).then((r) => setPage(r.page), (err) => { if (!control.signal.aborted) setFailed(err.message); });
    return () => control.abort();
  }, [file.blob, file.name]);
  if (failed) return <p className="hint">The scan cannot be shown: {failed}</p>;
  return (
    <div className="scanbox">
      <div className={whole ? '' : 'scantop'}>{page ? <img src={page} alt={`First page of ${file.name}`} /> : <p className="hint">Loading the scan…</p>}</div>
      <button type="button" className="linkbtn" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole ? 'Show only the top of the page' : 'Show the whole page'}</button>
    </div>
  );
}

/** The right-hand panel: what was read from the selected file (editable) and how it cross-checked. */
function ReviewPanel({ file, state, showMissing, onChange, canWiden, canAccept, onAccept, onReplace }) {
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
  const { student, checks } = file.check || NO_CHECK;

  return (
    <>{head}
      <div className="card-b">
        <ScanPicture key={file.id} file={file} />
        {Object.keys(file.ocr).length === 0 && !file.accepted && (
          <div className="banner banner-warn"><span><Icon name="alert" /> {file.readNote ? `This scan could not be read: ${file.readNote}.` : 'Nothing could be read from this scan.'} Enter the details by hand.</span></div>
        )}
        {file.failed && <div className="banner banner-bad"><span><Icon name="alert" /> Not submitted: {file.failed}</span></div>}
        <div className="formgrid">
          {field('type', 'Document type', true, select('type', typeOpts()), true)}
          {fieldsFor(m.type).map((x) => field(x.key, x.label, needed(x, m.type),
            x.type === 'list' ? select(x.key, fieldOpts(x, typeByCode(m.type), canWiden)) : (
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
              {checks.map((c) => <li key={c.id} className={c.ok ? 'ok' : 'bad'}><Icon name={c.ok ? 'check' : 'x'} /><span>{c.text}{c.doc && <>: <Link to={'/doc/' + c.doc} target="_blank">{c.doc}</Link></>}</span></li>)}
              {file.replaces && <li className="ok"><Icon name="check" /><span>It will replace {file.replaces}: {file.replaceReason}</span></li>}
            </ul>
            {checks.some((c) => c.doc) && (
              <div className="xcheck-acts">
                <button type="button" className="btn btn-sm btn-primary" onClick={() => onReplace(checks.find((c) => c.doc).doc)}>It replaces the older one</button>
                <span className="hint">Only for a corrected or revaluation document. The older one is kept as history. If this is the same paper again, remove this file.</span>
              </div>
            )}
            {state === 'review' && !checks.some((c) => c.doc) && (
              <div className="xcheck-acts">
                <button type="button" className="btn btn-sm btn-primary" onClick={onAccept}>{canAccept ? 'Accept as correct' : 'Mark for a second check'}</button>
                <span className="hint">{canAccept ? 'Only after comparing with the scan. It is recorded as accepted by hand, with your reason.' : 'Enter what the paper says, even if the register differs. Then mark it with a reason and submit it with the others: another person compares it with the scan and decides.'}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

export default function Upload() {
  useDB();
  const { can, limited, refresh } = useSession();
  const toast = useToast();
  const [files, setFiles] = useState([]);
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [showMissing, setShowMissing] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [sending, setSending] = useState(null);       // { done, all } while documents are being submitted
  const register = useApi('/students?size=1').data;
  const [dragOver, setDragOver] = useState(false);
  const [accepting, setAccepting] = useState(false);  // asking why the selected file is accepted although a check failed
  const [replacing, setReplacing] = useState('');     // the document that the selected file is said to replace, while asking why
  const nextId = useRef(0);

  const { data: reader, reload: askReader } = useApi('/read/health');

  // Files are read a few at a time.
  const inFlight = useRef(new Map());      // file id -> AbortController
  const change = (id, values) => setFiles((all) => all.map((x) => (x.id === id ? { ...x, ...(typeof values === 'function' ? values(x) : values) } : x)));
  useEffect(() => {
    files.forEach((f) => {
      if (f.status !== 'queued' || inFlight.current.has(f.id) || inFlight.current.size >= AT_ONCE) return;
      const control = new AbortController();
      inFlight.current.set(f.id, control);
      const body = new FormData();
      body.append('file', f.blob, f.name);
      api('/read', { method: 'POST', body, signal: control.signal }).then(
        (r) => ({ meta: r.fields || {}, ocr: r.sources || {}, conf: r.confidence || 0, readNote: '' }),
        (err) => { askReader(); return { meta: {}, ocr: {}, conf: 0, readNote: err.message }; },
      ).then((read) => {
        inFlight.current.delete(f.id);
        if (!control.signal.aborted) change(f.id, { ...read, status: 'ready' });
      });
    });
  }, [files, askReader]);
  useEffect(() => {
    const requests = inFlight.current;
    return () => requests.forEach((control) => control.abort());      // leaving the page stops what is still being read
  }, []);

  // Whatever has been read or edited since its last cross-check is checked again, shortly after the typing stops.
  const checking = useRef(new Set());      // the exact `meta` objects being checked
  useEffect(() => {
    const waitingForCheck = files.filter((f) => f.status === 'ready' && !f.check && !checking.current.has(f.meta));
    if (!waitingForCheck.length) return undefined;
    const timer = setTimeout(() => {
      waitingForCheck.forEach((f) => checking.current.add(f.meta));
      inTurn(waitingForCheck, async (f) => {
        const check = await api('/documents/check', { method: 'POST', body: { meta: f.meta, conf: f.conf, replaces: f.replaces } })
          .catch((err) => ({ ...NO_CHECK, checks: [{ id: 'failed', ok: false, text: `Could not be cross-checked: ${err.message}` }] }));
        checking.current.delete(f.meta);
        // What the register knows of this student fills what is still blank.
        const known = check.student ? Object.fromEntries(['dept', 'prog', 'batch'].filter((k) => !f.meta[k]).map((k) => [k, check.student[k]])) : {};
        change(f.id, (x) => (x.meta === f.meta ? { check, meta: { ...f.meta, ...known } } : {}));    // edited meanwhile: this answer is out of date
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [files]);

  useEffect(() => {
    // A file dropped outside the drop zone must not make the browser navigate away to it.
    const block = (e) => e.preventDefault();
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => { window.removeEventListener('dragover', block); window.removeEventListener('drop', block); };
  }, []);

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
        meta: {}, ocr: {}, blob: x.blob, readNote: '', conf: 0, check: null, accepted: '', failed: '', replaces: '', replaceReason: '',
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
    edit((f) => {
      const ocr = { ...f.ocr };
      delete ocr[key];                    // once edited by hand, the value is no longer "from OCR"
      const meta = { ...f.meta, [key]: value };
      if (key === 'type' && meta.dept === WIDE) meta.dept = '';
      return { ...f, meta, ocr, accepted: '', failed: '', check: null, replaces: '', replaceReason: '' };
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
  useEffect(() => {
    if (!valid) return undefined;
    const warn = (e) => e.preventDefault();           // closing or reloading the page would lose the batch
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [valid]);
  useBlocker(({ currentLocation, nextLocation }) => valid > 0 && nextLocation.pathname !== currentLocation.pathname
    && !window.confirm('Leave this page? The files that are not submitted yet will be lost.'));
  const step = !valid ? 1 : waiting ? 2 : toCheck.length ? 3 : 4;

  const shown = filter === 'ok' ? ready : filter === 'check' ? toCheck : filter === 'error' ? unsupported : files;
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / PAGE_SIZE)));
  const rows = shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const selectedFile = files.find((f) => f.id === selected);

  const submit = async () => {
    if (waiting) return toast('Files are still being read. Try again in a moment.', 'bad');
    if (!ready.length) {
      if (toCheck.length) { setShowMissing(true); setFilter('check'); setPage(1); setSelected(toCheck[0].id); }
      return toast(valid ? 'Nothing is ready yet. Open each file under “To check”: complete it, or mark it for a second check.' : 'Add at least one supported file first.', 'bad');
    }
    const sent = new Set();
    const refused = new Map();
    setSending({ done: 0, all: ready.length });
    await inTurn(ready, async (f) => {
      try { await api('/documents', { method: 'POST', body: toForm(f) }); sent.add(f.id); } catch (err) { refused.set(f.id, err.message); }
      setSending({ done: sent.size + refused.size, all: ready.length });
    });
    setSending(null);
    const left = (all) => all.filter((f) => !sent.has(f.id)).map((f) => (refused.has(f.id) ? { ...f, failed: refused.get(f.id), accepted: '', check: null } : f));
    const rest = left(files);
    if (sent.size) toast(`${count(sent.size, 'document')} submitted for approval.`, 'ok');
    if (refused.size) toast(`${count(refused.size, 'file was', 'files were')} not accepted by the server. The reason is shown on each.`, 'bad');
    setSubmitted(sent.size);
    setFiles(left);                     // not `rest`: more files may have been added while these were sent
    refresh().catch(() => {});
    setSelected(rest.length ? (rest.find((f) => f.status !== 'error') || rest[0]).id : null);
    setFilter(rest.some((f) => f.status !== 'error') ? 'check' : 'all');
    setPage(1);
    setShowMissing(rest.length > 0);
    window.scrollTo(0, 0);              // the result is told at the top of the page
    return undefined;
  };

  return (
    <>
      <PageHead title="Upload documents"
        sub={`Add up to ${num(MAX_FILES)} files or 2 GB at a time. Each file is read, matched to a student by USN and cross-checked against the student register.`} />

      <ol className="steps">
        {STEPS.map((label, i) => (
          <li key={label} className={i + 1 === step ? 'on' : i + 1 < step ? 'done' : ''} aria-current={i + 1 === step ? 'step' : undefined}>{label}</li>
        ))}
      </ol>

      {register && register.total === 0 && (
        <div className="banner banner-warn"><span><Icon name="alert" /> The student register has no students for your account, so no document can be matched to a student. It is imported in Masters › Student register.</span></div>
      )}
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
                  <label className="btn btn-primary">Browse files
                    <input id="filepick" type="file" multiple className="sr-only" accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff"
                      onChange={(e) => { fromFileList(e.target.files); e.target.value = ''; }} />
                  </label>
                  <label className="btn btn-outline">Choose a folder
                    <input id="folderpick" type="file" multiple className="sr-only" webkitdirectory=""
                      onChange={(e) => { fromFileList(e.target.files); e.target.value = ''; }} />
                  </label>
                </div>
              </div>
              <div className="upmeta">
                <span>{num(files.length)} of {num(MAX_FILES)} files · {bytes(totalKB)} of 2 GB</span>
                <span>{!reader ? 'Checking the reading service…' : reader.ok ? `Reading service ready · ${reader.model} · scans stay on this server` : `${reader.message}. Nothing can be submitted until it runs.`}</span>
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
                  <button type="button" className="btn btn-sm btn-light" onClick={clear} disabled={Boolean(sending)}>Clear all</button>
                </div>
                {waiting > 0 && (
                  <div className="upprogress" role="status">
                    Reading and cross-checking {num(valid - waiting)} of {num(valid)}…
                    <div className="meter"><i style={{ width: `${((valid - waiting) / valid) * 100}%` }} /></div>
                  </div>
                )}
                {sending && (
                  <div className="upprogress" role="status">
                    Submitting {num(sending.done)} of {num(sending.all)}. Keep this page open.
                    <div className="meter"><i style={{ width: `${(sending.done / sending.all) * 100}%` }} /></div>
                  </div>
                )}
                <fieldset className="plain" disabled={Boolean(sending)}>
                <div className="uptabs">
                  <Tabs value={filter} onChange={(t) => { setFilter(t); setPage(1); }}
                    items={[['all', 'All', files.length], ['ok', 'Ready', ready.length], ['check', 'To check', toCheck.length], ['error', 'Not supported', unsupported.length]]} />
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
                    {waiting ? `${num(waiting)} still being read` : `${num(ready.length)} ready`}
                    {toCheck.length > 0 && ` · ${num(toCheck.length)} to check`}
                    {unsupported.length > 0 && ` · ${num(unsupported.length)} not supported`}
                  </span>
                  <button type="button" className="btn btn-primary" onClick={submit}>
                    {ready.length && !waiting ? `Submit ${num(ready.length)} for approval` : 'Submit for approval'}
                  </button>
                </div>
                </fieldset>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <fieldset className="plain" disabled={Boolean(sending)}><ReviewPanel file={selectedFile} state={selectedFile && stateFor(selectedFile)} showMissing={showMissing} onChange={setField}
            canWiden={can('wide') && !limited} canAccept={can('override')} onAccept={() => setAccepting(true)} onReplace={setReplacing} /></fieldset>
        </div>
      </div>

      {replacing && (
        <FormModal title={`Replace ${replacing}`} submit="Replace it"
          intro={`Once another person has approved ${selectedFile.name}, it is the current document and ${replacing} is kept as its older version.`}
          fields={[{ key: 'why', label: 'Why is there a newer one?', type: 'select', required: true, options: [['', 'Select…'], ...['Revaluation', 'Correction of a mistake', 'Better scan of the same paper', 'Duplicate issued by the college'].map((x) => [x, x])] }, { key: 'more', label: 'Letter or order number (optional)' }]}
          onSubmit={({ why, more }) => edit((f) => ({ ...f, replaces: replacing, replaceReason: (more ? `${why}, ${more}` : why).slice(0, 300), meta: { ...f.meta }, check: null, failed: '' }))}
          onClose={() => setReplacing('')} />
      )}
      {accepting && (
        <FormModal title={(can('override') ? 'Accept ' : 'Second check for ') + selectedFile.name} submit={can('override') ? 'Accept as correct' : 'Mark for a second check'}
          intro={can('override') ? 'A check failed for this file. Accept it only after comparing the details with the scan.' : 'Say what the other person should know. They see your reason beside the scan.'}
          fields={[{ key: 'reason', label: 'Reason', type: 'textarea', required: true, value: selectedFile.check.checks.every((c) => c.ok || c.id === 'conf') ? 'The scan is hard to read. I entered the details from the paper.' : '', hint: 'At most 300 characters. It is kept in the audit log.' }]}
          onSubmit={({ reason }) => {
            if (!reason || reason.length > 300) { toast('Give a reason of at most 300 characters.', 'bad'); return false; }
            return edit((f) => ({ ...f, accepted: reason, failed: '' }));
          }}
          onClose={() => setAccepting(false)} />
      )}
    </>
  );
}
