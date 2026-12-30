import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { DocLine, Empty, PageHead, StatusBadge, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { approveDocs, rejectDoc, setDocStatus, updateDocMeta } from '../store/actions';
import { ROLE, applies, deptOf, docById, getv, listOpts, progOf, studentByUsn, typeOf, userOf } from '../lib/lookups';
import { bytes, count, dtm } from '../lib/format';

const SKELETON = [92, 100, 96, 100, 88, 100, 74];

export default function DocumentView() {
  const { id } = useParams();
  return <Viewer key={id} id={id} />;      // a fresh viewer (zoom, page, tab) for every document
}

function Viewer({ id }) {
  const db = useDB();
  const { user, can, canSee, log } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [view, setView] = useState({ zoom: 1, rot: 0, page: 1 });
  const [tab, setTab] = useState('details');
  const [modal, setModal] = useState(null);

  const doc = docById(id);
  const allowed = Boolean(doc) && canSee(doc);

  // Every opening of a document is written to the audit log, once.
  const logged = useRef(false);
  useEffect(() => {
    if (allowed && !logged.current) { logged.current = true; log('View', id); }
  });

  if (!allowed) {
    return (
      <div className="card">
        <Empty title="Document not found">
          <p>It may have been removed, or your account is not authorised to view it.</p>
          <Link className="btn btn-primary" to="/search">Back to search</Link>
        </Empty>
      </div>
    );
  }

  const type = typeOf(doc);
  const isStudentDoc = type.link === 'student';
  const metaFields = db.metaFields.filter((m) => m.active && applies(m, type));

  /* ── viewer controls ── */
  const zoomBy = (d) => setView((v) => ({ ...v, zoom: Math.max(0.5, Math.min(2.5, +(v.zoom + d).toFixed(2))) }));
  const pageBy = (d) => setView((v) => ({ ...v, page: Math.max(1, Math.min(doc.pages, v.page + d)) }));
  const w = 420 * view.zoom;
  const h = w * 1.414;
  const sideways = view.rot % 180 !== 0;

  /* ── actions ── */
  const print = () => { log('Print', id); toast(`Print recorded for ${id}. The prototype does not send anything to a printer.`); };
  const download = () => { log('Download', id); toast(`Download recorded for ${id}. The prototype has no file to save.`); };
  const approve = () => { approveDocs([id], user.id); toast(`${id} approved. It is now visible in search.`, 'ok'); };
  const restore = () => { setDocStatus(id, user.id, 'Approved', 'Restore'); toast(`${id} restored.`, 'ok'); };

  const openReject = () => setModal({
    title: 'Reject ' + id, intro: 'The uploader sees this reason and can upload a corrected scan.', submit: 'Reject upload', danger: true,
    fields: [{ key: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Scan is cut off at the bottom' }],
    onSubmit: (v) => { rejectDoc(id, user.id, v.reason); toast(`${id} rejected.`); },
  });
  const openEdit = () => setModal({
    title: 'Edit metadata · ' + id, submit: 'Save changes',
    fields: metaFields.map((m) => {
      const f = { key: m.key, label: m.label, value: getv(doc, m), required: m.required };
      if (m.type === 'list') { f.type = 'select'; f.options = [['', 'Select…'], ...listOpts(m.source)]; }
      else if (m.type !== 'text') f.type = m.type;
      return f;
    }),
    onSubmit: (v) => { updateDocMeta(id, user.id, v); toast(`Metadata saved for ${id}.`, 'ok'); },
  });
  const openArchive = () => setModal({
    title: 'Archive this document?', submit: 'Archive',
    intro: 'The document is kept, but it no longer appears in search for administrators or viewers. A Super Administrator can restore it.',
    onSubmit: () => { setDocStatus(id, user.id, 'Archived', 'Archive'); toast(`${id} archived.`); },
  });
  const openDelete = () => setModal({
    title: `Delete ${id} permanently?`, submit: 'Delete permanently', danger: true,
    intro: 'This removes the scan and its metadata. It cannot be undone. The deletion and your reason stay in the audit log.',
    fields: [{ key: 'reason', label: 'Reason for deleting', type: 'textarea', required: true }],
    onSubmit: (v) => { setDocStatus(id, user.id, 'Deleted', 'Delete', v.reason); toast(`${id} deleted.`); navigate('/search'); },
  });

  /* ── side panel ── */
  let panel;
  if (tab === 'ocr') {
    const dp = deptOf(doc.dept);
    const lines = [
      type.name.toUpperCase(), '',
      ...(isStudentDoc ? ['Name            : ' + doc.name, 'USN             : ' + doc.usn] : ['Subject         : ' + doc.title]),
      ...(dp ? ['Department      : ' + dp.name] : []),
      ...(doc.sem ? ['Semester        : ' + doc.sem] : []),
      ...(doc.ay ? ['Academic year   : ' + doc.ay] : []),
      '', '[ remaining text of the scanned page ]',
    ];
    panel = (
      <>
        <p className="hint">Text read from the scan by OCR, at {doc.conf}% confidence. It is indexed so the document can be found by keyword.</p>
        <pre className="ocrtext">{lines.join('\n')}</pre>
      </>
    );
  } else if (tab === 'activity') {
    const acts = db.audit.filter((a) => a.target === id).slice(0, 12);
    panel = acts.length ? (
      <ul className="actlist">
        {acts.map((a, i) => (
          <li key={i}>
            <strong>{a.action}{a.detail ? ' · ' + a.detail : ''}</strong>
            <span>{userOf(a.user).name} ({ROLE[userOf(a.user).role] || ''}) · {dtm(a.t)}</span>
          </li>
        ))}
      </ul>
    ) : <p className="hint">No activity recorded yet.</p>;
  } else {
    const show = (m) => {
      const v = getv(doc, m);
      if (m.key === 'dept') return (deptOf(v) || {}).name;
      if (m.key === 'prog') return (progOf(v) || {}).name;
      if (m.key === 'usn' && v) return <span className="mono">{v}</span>;
      return v;
    };
    panel = (
      <>
        <dl className="kv">
          <dt>Document ID</dt><dd><span className="mono">{doc.id}</span></dd>
          <dt>Document type</dt><dd>{type.name}</dd>
          {metaFields.map((m) => [
            <dt key={m.key + 't'}>{m.label}</dt>,
            <dd key={m.key + 'd'}>{show(m) || <span className="muted">–</span>}</dd>,
          ])}
          {isStudentDoc && studentByUsn(doc.usn) && <><dt>Student email</dt><dd>{studentByUsn(doc.usn).email}<br /><Link to={'/student/' + doc.usn}>Open student file</Link></dd></>}
          {doc.xcheck && <><dt>Cross-check</dt><dd>{doc.xcheck}</dd></>}
          <dt>File</dt><dd>{doc.fmt} · {count(doc.pages, 'page')} · {bytes(doc.sizeKB)}</dd>
          <dt>OCR confidence</dt><dd>{doc.conf}%</dd>
          <dt>Uploaded</dt><dd>{userOf(doc.by).name}<br /><span className="muted">{dtm(doc.uploaded)}</span></dd>
          {doc.status === 'Approved' && doc.approvedAt && (
            <><dt>Approved</dt><dd>{userOf(doc.approvedBy).name}<br /><span className="muted">{dtm(doc.approvedAt)}</span></dd></>
          )}
        </dl>
        <div className="side-acts">
          {can('editmeta') && <button type="button" className="btn btn-sm btn-light" onClick={openEdit}>Edit metadata</button>}
          {can('delete') && doc.status !== 'Archived' && <button type="button" className="btn btn-sm btn-light" onClick={openArchive}><Icon name="archive" />Archive</button>}
          {can('delete') && <button type="button" className="btn btn-sm btn-outline-danger" onClick={openDelete}>Delete</button>}
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead
        title={isStudentDoc ? type.name + (doc.sem ? ` · Semester ${doc.sem}` : '') : doc.title}
        sub={isStudentDoc ? <DocLine doc={doc} /> : type.name}
        actions={<StatusBadge status={doc.status} />}
        crumb={<><Link to="/search">Search</Link> › {doc.id}</>}
      />

      {doc.status === 'Pending' && can('approve') && (
        <div className="banner banner-warn">
          <span><Icon name="clock" /> Awaiting approval. Uploaded by {userOf(doc.by).name} on {dtm(doc.uploaded)}.</span>
          <span className="banner-acts">
            <button type="button" className="btn btn-sm btn-primary" onClick={approve}><Icon name="check" />Approve</button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={openReject}>Reject</button>
          </span>
        </div>
      )}
      {doc.status === 'Rejected' && (
        <div className="banner banner-bad"><span><Icon name="alert" /> Rejected: {doc.rejectReason}</span></div>
      )}
      {doc.status === 'Archived' && (
        <div className="banner banner-warn">
          <span><Icon name="archive" /> Archived. Hidden from search for everyone except Super Administrators.</span>
          <span className="banner-acts"><button type="button" className="btn btn-sm btn-light" onClick={restore}>Restore</button></span>
        </div>
      )}

      <div className="docgrid">
        <div className="card viewer">
          <div className="vbar" role="toolbar" aria-label="Viewer controls">
            <button type="button" className="iconbtn" aria-label="Previous page" title="Previous page" onClick={() => pageBy(-1)}><Icon name="left" /></button>
            <span className="vlabel">Page {view.page} of {doc.pages}</span>
            <button type="button" className="iconbtn" aria-label="Next page" title="Next page" onClick={() => pageBy(1)}><Icon name="right" /></button>
            <span className="sep" />
            <button type="button" className="iconbtn" aria-label="Zoom out" title="Zoom out" onClick={() => zoomBy(-0.25)}><Icon name="zoomout" /></button>
            <span className="vlabel" style={{ minWidth: 48 }}>{Math.round(view.zoom * 100)}%</span>
            <button type="button" className="iconbtn" aria-label="Zoom in" title="Zoom in" onClick={() => zoomBy(0.25)}><Icon name="zoomin" /></button>
            <button type="button" className="iconbtn" aria-label="Reset view" title="Reset view" onClick={() => setView((v) => ({ ...v, zoom: 1, rot: 0 }))}><Icon name="fit" /></button>
            <button type="button" className="iconbtn" aria-label="Rotate clockwise" title="Rotate clockwise" onClick={() => setView((v) => ({ ...v, rot: v.rot + 90 }))}><Icon name="rotate" /></button>
            <span className="grow" />
            <button type="button" className="btn btn-sm btn-light" onClick={print} disabled={!can('print')}
              title={can('print') ? undefined : 'Printing is not enabled for your role'}><Icon name="print" />Print</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={download} disabled={!can('download')}
              title={can('download') ? undefined : 'Downloading is not enabled for your role'}><Icon name="download" />Download</button>
          </div>
          <div className="vstage">
            <div className="pgwrap" style={{ width: sideways ? h : w, height: sideways ? w : h }}>
              <div className="pg" style={{ width: w, height: h, fontSize: 9 * view.zoom, transform: `translate(-50%,-50%) rotate(${view.rot}deg)` }}>
                <div className="pg-mark">SAMPLE</div>
                <div className="pg-in">
                  <div className="pg-head">
                    <span className="pg-seal" />
                    <div><div className="sk" style={{ width: '78%' }} /><div className="sk" style={{ width: '52%' }} /></div>
                  </div>
                  <div className="pg-title">{type.name}</div>
                  <div className="pg-kv"><span>Scanned page placeholder</span><span>Page {view.page} of {doc.pages}</span></div>
                  {SKELETON.map((pc, i) => <div key={'a' + i} className="sk" style={{ width: pc + '%' }} />)}
                  <div className="sk-box" />
                  {SKELETON.map((pc, i) => <div key={'b' + i} className="sk" style={{ width: pc + '%' }} />)}
                  <div className="pg-foot"><div className="sk" /><div className="sk" /></div>
                </div>
              </div>
            </div>
          </div>
          <div className="vnote">Placeholder page. The live viewer shows the scanned {doc.fmt} here, in the browser, with the same controls.</div>
        </div>

        <div>
          <Tabs value={tab} onChange={setTab} items={[['details', 'Details'], ['ocr', 'OCR text'], ['activity', 'Activity']]} />
          <div className="tabpanel"><div className="card-b">{panel}</div></div>
        </div>
      </div>

      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </>
  );
}
