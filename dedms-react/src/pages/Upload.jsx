import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty, PageHead } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { addDocs } from '../store/actions';
import { deptOf, fieldsFor, listOpts, typeByCode, typeOpts } from '../lib/lookups';
import { bytes, count, pad } from '../lib/format';

const OK_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'tif', 'tiff'];
const STEPS = ['Add files', 'Check OCR and metadata', 'Submit for approval'];
const SAMPLE_FILES = [
  { name: 'GradeCard_1BM22CS041_Sem5.pdf', size: 412000, hint: { name: 'Sahana Kulkarni' } },
  { name: 'PDC_1BM19EC027.tiff', size: 1380000, hint: { name: 'Nikhil Bhat' } },
  { name: 'scan_0043.jpg', size: 655000, hint: {} },
  { name: 'Circular_Makeup_Exam_Schedule.pdf', size: 228000, hint: { title: 'Schedule for makeup examinations' } },
  { name: 'results_backup.xlsx', size: 91000 },
];

/** Stand-in for the OCR service: it reads what it can from the file name. The real service reads the scan. */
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

  return { ...file, meta, ocr, conf: Object.keys(ocr).length ? 84 + ((file.id * 7) % 14) : 0, status: 'ready' };
}

/** Keys of the required fields this file still lacks. */
function missing(file) {
  const out = file.meta.type ? [] : ['type'];
  fieldsFor(file.meta.type).forEach((m) => {
    if (m.required && !String(file.meta[m.key] ?? '').trim()) out.push(m.key);
  });
  return out;
}

function toDoc(file, userId, metaFields) {
  const m = file.meta;
  const link = typeByCode(m.type).link;
  const student = link === 'student';
  const wide = link === 'wide';
  const doc = {
    fileName: file.name, type: m.type,
    name: student ? (m.name || '').trim() : '', usn: student ? (m.usn || '').trim().toUpperCase() : '', title: student ? '' : (m.title || '').trim(),
    dept: wide ? '' : m.dept || '', prog: wide ? '' : m.prog || '', batch: wide ? '' : Number(m.batch) || '', sem: wide ? '' : Number(m.sem) || '',
    ay: (m.ay || '').trim(), pages: 1, sizeKB: file.sizeKB, conf: file.conf,
    fmt: file.ext === 'pdf' ? 'PDF' : file.ext.startsWith('tif') ? 'TIFF' : file.ext === 'png' ? 'PNG' : 'JPG',
    status: 'Pending', uploaded: new Date(), by: userId, approvedBy: '', approvedAt: null, rejectReason: '', extra: {},
  };
  metaFields.forEach((x) => { if (!x.core && m[x.key]) doc.extra[x.key] = m[x.key]; });
  return doc;
}

function FileBadge({ file }) {
  if (file.status === 'error') return <span className="badge badge-bad"><Icon name="x" />Not supported</span>;
  if (file.status === 'ocr') return <span className="badge badge-info badge-plain">Reading…</span>;
  return missing(file).length
    ? <span className="badge badge-warn"><Icon name="alert" />Needs details</span>
    : <span className="badge badge-ok"><Icon name="check" />Ready</span>;
}

/** The right-hand panel: what OCR found for the selected file, editable before submitting. */
function MetaForm({ file, showMissing, onChange }) {
  if (!file) return <Empty title="No file selected"><p>Add files, then pick one to check what OCR extracted.</p></Empty>;

  const head = (
    <div className="card-h">
      <h2>{file.name}</h2>
      {file.status === 'ready' && file.conf > 0 && <span className="hint">OCR confidence {file.conf}%</span>}
    </div>
  );
  if (file.status === 'error') {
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
  if (file.status === 'ocr') {
    return (
      <>{head}
        <div className="card-b">
          <p>Reading the document…</p>
          <div className="ocrbar" style={{ marginTop: 12 }}><i /></div>
          <p className="hint" style={{ marginTop: 12 }}>OCR looks for the student name, USN and department. You can correct anything it gets wrong before submitting.</p>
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

  return (
    <>{head}
      <div className="card-b">
        {Object.keys(file.ocr).length === 0 && (
          <div className="banner banner-warn"><span><Icon name="alert" /> OCR could not read this scan. Enter the details by hand.</span></div>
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
          Fields tagged OCR were read from the scan; “From USN” values were worked out from the USN. Check and correct them before submitting.
        </p>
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
  const [showMissing, setShowMissing] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const nextId = useRef(0);
  const timers = useRef([]);

  useEffect(() => {
    // A file dropped outside the drop zone must not make the browser navigate away to it.
    const block = (e) => e.preventDefault();
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    const pending = timers.current;
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
      pending.forEach(clearTimeout);
    };
  }, []);

  const addFiles = (list) => {
    if (!list.length) return;
    const added = list.map((x) => {
      nextId.current += 1;
      const ext = x.name.includes('.') ? x.name.split('.').pop().toLowerCase() : '';
      const ok = OK_EXT.includes(ext);
      return { id: nextId.current, name: x.name, sizeKB: Math.max(1, Math.round(x.size / 1024)), ext, status: ok ? 'ocr' : 'error', meta: {}, ocr: {}, hint: x.hint || null, conf: 0 };
    });
    added.filter((f) => f.status === 'ocr').forEach((f, i) => {
      timers.current.push(setTimeout(() => {
        setFiles((all) => all.map((x) => (x.id === f.id && x.status === 'ocr' ? readFile(x) : x)));
      }, 900 + i * 450));
    });
    setFiles((all) => [...all, ...added]);
    setSelected((cur) => cur ?? (added.find((f) => f.status !== 'error') || added[0]).id);
    setSubmitted(0);
    setShowMissing(false);
  };
  const fromFileList = (fileList) => addFiles(Array.from(fileList).map((f) => ({ name: f.name, size: f.size })));

  const setField = (key, value) => setFiles((all) => all.map((f) => {
    if (f.id !== selected) return f;
    const ocr = { ...f.ocr };
    delete ocr[key];                    // once edited by hand, the value is no longer "from OCR"
    return { ...f, meta: { ...f.meta, [key]: value }, ocr };
  }));
  const remove = (id) => {
    const rest = files.filter((f) => f.id !== id);
    setFiles(rest);
    if (selected === id) setSelected(rest.length ? rest[0].id : null);
  };
  const clear = () => { setFiles([]); setSelected(null); setShowMissing(false); };

  const valid = files.filter((f) => f.status !== 'error');
  const reading = valid.filter((f) => f.status === 'ocr').length;
  const needing = valid.filter((f) => f.status === 'ready' && missing(f).length);
  const step = !valid.length ? 1 : reading || needing.length ? 2 : 3;
  const summary = !valid.length ? 'No files added yet'
    : `${valid.length - reading - needing.length} of ${valid.length} ready`
      + (needing.length ? ` · ${needing.length} ${needing.length === 1 ? 'needs' : 'need'} details` : '')
      + (reading ? ` · ${reading} being read` : '');

  const submit = () => {
    if (!valid.length) return toast('Add at least one supported file first.', 'bad');
    if (reading) return toast('Some files are still being read. Try again in a moment.', 'bad');
    if (needing.length) {
      setShowMissing(true);
      setSelected(needing[0].id);
      return toast(`${count(needing.length, 'file needs', 'files need')} required details before you can submit.`, 'bad');
    }
    addDocs(valid.map((f) => toDoc(f, user.id, db.metaFields)), user.id);
    const skipped = files.length - valid.length;
    toast(`${count(valid.length, 'document')} submitted for approval.` + (skipped ? ` ${count(skipped, 'unsupported file was', 'unsupported files were')} left out.` : ''), 'ok');
    setSubmitted(valid.length);
    clear();
    return undefined;
  };

  return (
    <>
      <PageHead title="Upload documents" sub="Add scans one at a time or in bulk. Each file is read by OCR, then you confirm its details." />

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
                onDrop={(e) => { e.preventDefault(); setDragOver(false); fromFileList(e.dataTransfer.files); }}>
                <Icon name="upload" />
                <h2>Drag and drop files here</h2>
                <p>PDF, JPG, PNG or TIFF · multi-page files supported · single or bulk</p>
                <div className="dropzone-acts">
                  <label className="btn btn-primary" htmlFor="filepick">Browse files</label>
                  <button type="button" className="btn btn-light" onClick={() => addFiles(SAMPLE_FILES)}>Add sample files</button>
                </div>
                <input id="filepick" type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff"
                  onChange={(e) => { fromFileList(e.target.files); e.target.value = ''; }} />
              </div>
            </div>
          </div>

          <div className="card">
            {files.length === 0 ? (
              <div className="empty" style={{ padding: '28px 20px' }}><p>Files you add appear here. Each one is read by OCR before you check its details.</p></div>
            ) : (
              <>
                <div className="card-h">
                  <h2>Files in this batch ({files.length})</h2>
                  <button type="button" className="btn btn-sm btn-light" onClick={clear}>Clear all</button>
                </div>
                <ul className="filelist">
                  {files.map((f) => (
                    <li key={f.id} className={'filerow' + (f.id === selected ? ' sel' : '')} tabIndex={0}
                      onClick={() => setSelected(f.id)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setSelected(f.id); }}>
                      <Icon name="file" />
                      <span className="filemain">
                        <span className="fname">{f.name}</span>
                        <span className="fsub">{bytes(f.sizeKB)}{f.status === 'error' ? ' · use PDF, JPG, PNG or TIFF' : ''}</span>
                        {f.status === 'ocr' && <div className="ocrbar"><i /></div>}
                      </span>
                      <FileBadge file={f} />
                      <button type="button" className="iconbtn" aria-label={'Remove ' + f.name} title="Remove"
                        onClick={(e) => { e.stopPropagation(); remove(f.id); }}><Icon name="x" /></button>
                    </li>
                  ))}
                </ul>
                <div className="upbar">
                  <span>{summary}</span>
                  <button type="button" className="btn btn-primary" onClick={submit}>Submit for approval</button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="card">
          <MetaForm file={files.find((f) => f.id === selected)} showMissing={showMissing} onChange={setField} />
        </div>
      </div>
    </>
  );
}
