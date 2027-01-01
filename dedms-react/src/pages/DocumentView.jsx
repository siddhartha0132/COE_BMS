import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import Chat from '../components/Chat';
import FormModal from '../components/FormModal';
import { DocLine, Empty, PageHead, StatusBadge, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { printPages } from '../lib/printPages';
import { MARKED, ROLE, WIDE, applies, deptOf, fieldOpts, getv, progOf, typeOf } from '../lib/lookups';
import { bytes, count, dmy, dtm } from '../lib/format';

export default function DocumentView() {
  const { id } = useParams();
  return <Viewer key={id} id={id} />;      // a fresh viewer (zoom, page, tab) for every document
}

function Viewer({ id }) {
  const db = useDB();
  const { can, limited, refresh } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const check = useSearchParams()[0].get('check');     // from the square on a printed copy
  const [view, setView] = useState({ zoom: 1, rot: 0, page: 1 });
  const [ratio, setRatio] = useState(1.414);           // height by width of the page shown
  const [broken, setBroken] = useState(false);
  const [tab, setTab] = useState('details');
  const [find, setFind] = useState('');
  const [modal, setModal] = useState(null);
  const [printing, setPrinting] = useState(false);
  const at = '/documents/' + encodeURIComponent(id);
  const { data: doc, error, reload } = useApi(at);

  if (!doc) {
    return error ? (
      <div className="card">
        <Empty title={error}>
          <p>It may have been removed, or your account is not authorised to view it.</p>
          <Link className="btn btn-primary" to="/search">Back to search</Link>
        </Empty>
      </div>
    ) : null;
  }

  const type = typeOf(doc);
  const isStudentDoc = type.link === 'student';
  const metaFields = db.metaFields.filter((m) => m.active && applies(m, type));

  const barred = doc.xcheck === MARKED[1] && !can('override');

  /* ── viewer controls ── */
  const zoomBy = (d) => setView((v) => ({ ...v, zoom: Math.max(0.5, Math.min(2.5, +(v.zoom + d).toFixed(2))) }));
  const pageBy = (d) => { setBroken(false); setView((v) => ({ ...v, page: Math.max(1, Math.min(doc.pages, v.page + d)) })); };
  const showPage = (page) => { setBroken(false); setView((v) => ({ ...v, page })); };
  const w = 560 * view.zoom;
  const h = w * ratio;
  const sideways = view.rot % 180 !== 0;

  /* ── actions ── */
  /** Sends one change and shows the document as it now stands. Answers false if the server refused. */
  const act = async (path, method, body, message, tone) => {
    try { await api(at + path, { method, body }); } catch (err) { toast(err.message, 'bad'); if (err.stale) reload(); return false; }
    toast(message, tone);
    if (method !== 'DELETE') reload();
    refresh().catch(() => {});
    return true;
  };
  const print = async () => {
    setPrinting(true);
    try { await printPages(await api(`${at}/print`, { method: 'POST' }), doc.pages); reload(); } catch (err) { toast(err.message, 'bad'); }
    setPrinting(false);
  };
  const approve = async () => {
    let r;
    try { r = await api('/documents/approve', { method: 'POST', body: { ids: [id] } }); } catch (err) { toast(err.message, 'bad'); return; }
    toast(r.checked ? `Your check of ${id} is recorded. Now a second person has to approve it.` : `${id} approved. It is now visible in search.`, 'ok');
    reload(); refresh().catch(() => {});
  };
  const restore = () => act('/restore', 'POST', undefined, `${id} restored.`, 'ok');

  const openReject = () => setModal({
    title: 'Reject ' + id, intro: 'The uploader sees this reason and can upload a corrected scan.', submit: 'Reject upload', danger: true,
    fields: [{ key: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Scan is cut off at the bottom' }],
    onSubmit: (v) => act('/reject', 'POST', v, `${id} rejected.`),
  });
  const openEdit = () => setModal({
    title: 'Edit metadata · ' + id, submit: 'Save changes',
    fields: [...metaFields.map((m) => {
      const f = { key: m.key, label: m.label, value: getv(doc, m), required: m.required };
      if (m.type === 'list') { f.type = 'select'; f.options = [['', 'Select…'], ...fieldOpts(m, type, (can('wide') && !limited) || !doc.dept)]; }
      else if (m.type !== 'text') f.type = m.type;
      if (m.key === 'dept' && !doc.dept) f.value = doc.checkDept && can('wide') ? '' : WIDE;      // whoever may decide it has to choose
      return f;
    }), ...(can('override') ? [{ key: 'override', label: 'Reason, if the cross-check fails', type: 'textarea', hint: 'Needed only to save details that do not match the register. It is kept in the audit log.' }] : [])],
    onSubmit: (v) => act('', 'PATCH', { ...v, version: doc.version }, `Metadata saved for ${id}.`, 'ok'),
  });
  const openArchive = () => setModal({
    title: 'Archive this document?', submit: 'Archive',
    intro: 'The document is kept, but it no longer appears in search for administrators or viewers. A Super Administrator can restore it.',
    onSubmit: () => act('/archive', 'POST', undefined, `${id} archived.`),
  });
  const openDelete = () => setModal({
    title: `Delete ${id} permanently?`, submit: 'Delete permanently', danger: true,
    intro: 'This removes the scan and its metadata. It cannot be undone. The deletion and your reason stay in the audit log.',
    fields: [{ key: 'reason', label: 'Reason for deleting', type: 'textarea', required: true }],
    onSubmit: async (v) => { const ok = await act('', 'DELETE', v, `${id} deleted.`); if (ok) navigate('/search'); return ok; },
  });

  /* ── side panel ── */
  let panel;
  if (tab === 'ask') {
    panel = <Chat doc={doc} onPage={showPage} examples={['Summarise this document.']} />;
  } else if (tab === 'ocr') {
    const pages = doc.text.split('\f');
    const word = find.trim().toLowerCase();
    const hits = word ? pages.flatMap((t, i) => t.split('\n').filter((l) => l.toLowerCase().includes(word)).map((l) => [i + 1, l.trim()])) : [];
    panel = (
      <>
        <p className="hint">{doc.text ? `Text read from the scan${doc.conf ? `, at ${doc.conf}% confidence` : ''}. It is indexed so the document can be found by keyword.` : 'No text was read from this scan.'}</p>
        {doc.text && (
          <div className="fld" style={{ marginTop: 10 }}>
            <label htmlFor="findin">Find in this document</label>
            <input id="findin" type="search" value={find} onChange={(e) => setFind(e.target.value)} />
          </div>
        )}
        {word && <p className="hint" role="status">{hits.length ? `${count(hits.length, 'line')} found` : 'Not found in this document'}</p>}
        {word
          ? <ul className="actlist">{hits.slice(0, 100).map(([n, l], i) => <li key={i}><button type="button" className="linkbtn" onClick={() => showPage(n)}>Page {n}</button><span>{l}</span></li>)}</ul>
          : doc.text && pages.map((t, i) => <pre key={i} className="ocrtext">{t.trim()}</pre>)}
      </>
    );
  } else if (tab === 'activity') {
    const acts = doc.activity;
    panel = acts.length ? (
      <ul className="actlist">
        {acts.map((a, i) => (
          <li key={i}>
            <strong>{a.action}{a.detail ? ' · ' + a.detail : ''}</strong>
            <span>{a.name || a.actor}{a.role && ` (${ROLE[a.role]})`} · {dtm(a.at)}</span>
          </li>
        ))}
      </ul>
    ) : <p className="hint">No activity recorded yet.</p>;
  } else {
    const show = (m) => {
      const v = getv(doc, m);
      if (m.key === 'dept') return v ? (deptOf(v) || {}).name : 'Whole college';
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
          {isStudentDoc && doc.usn && <><dt>Student email</dt><dd>{doc.student ? doc.student.email || '–' : 'Not in the register'}<br /><Link to={'/student/' + encodeURIComponent(doc.usn)}>Open student file</Link></dd></>}
          {doc.xcheck && <><dt>Cross-check</dt><dd>{doc.xcheck === 'Verified' ? 'Matches the student register' : doc.xcheck}</dd></>}
          <dt>File</dt><dd>{doc.fmt} · {count(doc.pages, 'page')} · {bytes(doc.sizeKB)}</dd>
          <dt>OCR confidence</dt><dd>{doc.conf ? doc.conf + '%' : '–'}</dd>
          <dt>Uploaded</dt><dd>{doc.by}<br /><span className="muted">{dtm(doc.uploaded)}</span></dd>
          {doc.status === 'Approved' && doc.approvedAt && (
            <><dt>Approved</dt><dd>{doc.approvedBy}<br /><span className="muted">{dtm(doc.approvedAt)}</span></dd></>
          )}
        </dl>
        {doc.versions.length > 1 && (
          <>
            <h3 style={{ marginTop: 16 }}>Versions</h3>
            <ul className="actlist">
              {doc.versions.map((v) => (
                <li key={v.id}>
                  <strong>{v.id === doc.id ? v.id : <Link to={'/doc/' + v.id}>{v.id}</Link>}{v.current ? ' · current' : v.status === 'Pending' ? ' · waiting for approval' : ''}{v.id === doc.id && ' · shown here'}</strong>
                  <span>{dmy(v.uploaded)}{v.reason && ` · ${v.reason}`}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="side-acts">
          {can('editmeta') && !doc.replacedBy && <button type="button" className="btn btn-sm btn-light" onClick={openEdit}>Edit metadata</button>}
          {can('delete') && doc.status === 'Approved' && <button type="button" className="btn btn-sm btn-light" onClick={openArchive}><Icon name="archive" />Archive</button>}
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

      {check && (check === doc.code ? (
        <div className="banner banner-ok"><span><Icon name="check" /> <strong>The code on the paper belongs to this scan.</strong> Now compare the paper with the scan: a code can be copied onto another paper.</span></div>
      ) : (
        <div className="banner banner-bad"><span><Icon name="alert" /> <strong>The code on the paper does not belong to this scan.</strong> Do not accept the paper. Ask whoever brought it where it was printed.</span></div>
      ))}
      {doc.status === 'Pending' && can('approve') && (
        <div className="banner banner-warn">
          <span><Icon name="clock" /> Awaiting approval. Uploaded by {doc.by} on {dtm(doc.uploaded)}.
            {MARKED.includes(doc.xcheck) && <><br /><strong>{doc.xcheck}.</strong> {doc.check}</>}
            {doc.replaces && <><br />When approved, it replaces <Link to={'/doc/' + doc.replaces}>{doc.replaces}</Link>: {doc.replaceReason}. Compare both.</>}
            {type.twoPeople && <><br />{doc.checkedBy ? `Checked by ${doc.checkedBy}. Another person has to approve it.` : 'Two people have to approve this type of document. You would be the first.'}</>}
            {barred && <><br />Only a Super Administrator, or somebody who may accept failed checks, can approve it. You can still reject it.</>}</span>
          <span className="banner-acts">
            <button type="button" className="btn btn-sm btn-primary" disabled={barred} onClick={approve}><Icon name="check" />{type.twoPeople && !doc.checkedBy ? 'Checked, pass on' : 'Approve'}</button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={openReject}>Reject</button>
          </span>
        </div>
      )}
      {doc.checkDept && can('editmeta') && !limited && (
        <div className="banner banner-warn">
          <span><Icon name="alert" /> Filed without its department, so every department can see it. Compare it with the scan, then choose its department{can('wide') && ' or the whole college'}.</span>
          <span className="banner-acts"><button type="button" className="btn btn-sm btn-light" onClick={openEdit}>Choose</button></span>
        </div>
      )}
      {doc.status === 'Rejected' && (
        <div className="banner banner-bad"><span><Icon name="alert" /> Rejected: {doc.rejectReason}</span></div>
      )}
      {doc.replacedBy && (
        <div className="banner banner-warn">
          <span><Icon name="clock" /> <strong>This is an older version.</strong> It was replaced by {doc.replacedBy}.</span>
          <span className="banner-acts"><Link className="btn btn-sm btn-primary" to={'/doc/' + doc.replacedBy}>Open the newer one</Link></span>
        </div>
      )}
      {doc.status === 'Archived' && !doc.replacedBy && (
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
            <button type="button" className="btn btn-sm btn-light" onClick={print} disabled={!can('print') || printing}
              title={can('print') ? undefined : 'Printing is not enabled for your role'}><Icon name="print" />{printing ? 'Preparing…' : 'Print'}</button>
            {can('download') && doc.fmt === 'PDF' && <a className="btn btn-sm btn-light" href={`/api${at}/file?open`} target="_blank" rel="noreferrer" title="Open the original in the browser's own PDF viewer, in a new tab">Open PDF</a>}
            {can('download')
              ? <a className="btn btn-sm btn-primary" href={`/api${at}/file`} download><Icon name="download" />Download</a>
              : <button type="button" className="btn btn-sm btn-primary" disabled title="Downloading is not enabled for your role"><Icon name="download" />Download</button>}
          </div>
          <div className="vstage" tabIndex={0} role="region" aria-label="Page of the document">
            {broken ? <Empty title="This page could not be opened" /> : (
              <div className="pgwrap" style={{ width: sideways ? h : w, height: sideways ? w : h }}>
                <img className="pg" src={`/api${at}/pages/${view.page}`} alt={`Page ${view.page} of ${id}`} style={{ width: w, height: h, transform: `translate(-50%,-50%) rotate(${view.rot}deg)` }}
                  onLoad={(e) => setRatio(e.target.naturalHeight / e.target.naturalWidth)} onError={() => setBroken(true)} />
              </div>
            )}
          </div>
        </div>

        <div>
          <Tabs value={tab} onChange={setTab} items={[['details', 'Details'], ['ask', 'Ask'], ['ocr', 'OCR text'], ['activity', 'Activity']]} />
          <div className="tabpanel"><div className="card-b">{panel}</div></div>
        </div>
      </div>

      {modal && <FormModal {...modal} onClose={() => setModal(null)} />}
    </>
  );
}
