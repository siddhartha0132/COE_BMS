import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { DocWhat, DocWho, Empty, PageHead, Pager, StatusBadge, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { deptOf } from '../lib/lookups';
import { count, dmy, dtm, num } from '../lib/format';

const TABS = ['pending', 'approved', 'rejected'];
const PAGE_SIZE = 25;

export default function Approvals() {
  const { refresh } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'pending';
  const [picked, setPicked] = useState(() => new Set());
  const [everything, setEverything] = useState(null);  // when "select all" covers every page: the time the list was shown
  const [rejecting, setRejecting] = useState(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  const query = { pending: { status: 'Pending', sort: 'uploaded', dir: 'asc', page }, approved: { status: 'Approved', sort: 'approved' }, rejected: { status: 'Rejected', page } }[tab];
  const { data, error, reload } = useApi('/documents?' + new URLSearchParams({ ...query, size: PAGE_SIZE }));
  const rows = (data && data.documents.filter((d) => d.status === query.status)) || [];
  const [shownAt, setShownAt] = useState('');
  useEffect(() => { setShownAt(new Date().toISOString()); }, [data]);
  const total = data ? data.total : 0;
  const pageDone = rows.length > 0 && rows.every((d) => picked.has(d.id));

  const clear = () => { setPicked(new Set()); setEverything(null); };
  const turn = (p) => { setPage(p); window.scrollTo(0, 0); };
  const toggle = (id, on) => { setEverything(null); setPicked((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; }); };
  const act = async (path, body, done) => {
    setBusy(true);
    let ok = true;
    try { done(await api(path, { method: 'POST', body })); clear(); if (rows.length <= 1) setPage(1); reload(); refresh().catch(() => {}); } catch (err) { toast(err.message, 'bad'); ok = false; }
    setBusy(false);
    return ok;
  };
  const approveOne = (id) => act('/documents/approve', { ids: [id] }, () => toast(`${id} approved. It is now visible in search.`, 'ok'));
  const approveChosen = () => act('/documents/approve', everything ? { all: true, before: everything } : { ids: [...picked] }, (r) => toast(`${count(r.approved, 'document')} approved.${r.skipped ? ` Left out: ${count(r.skipped, 'upload')} of your own, for another person to approve.` : ''}`, r.approved ? 'ok' : 'bad'));

  const dept = (d) => (deptOf(d.dept) || {}).short || 'All';
  const open = (d) => <Link className="btn btn-sm btn-light" to={'/doc/' + d.id}>Open</Link>;

  let table;
  if (tab === 'pending' && rows.length) {
    table = (
      <table className="tbl">
        <thead>
          <tr>
            <th className="c">
              <input type="checkbox" aria-label="Select this page" title="Select this page" checked={pageDone}
                onChange={(e) => { setEverything(null); setPicked(new Set(e.target.checked ? rows.map((d) => d.id) : [])); }} />
            </th>
            <th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Uploaded</th><th>Cross-check</th><th className="num">OCR</th><th />
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td className="c"><input type="checkbox" aria-label={'Select ' + d.id} checked={picked.has(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} /></td>
              <td><DocWhat doc={d} /></td>
              <td><DocWho doc={d} /></td>
              <td>{dept(d)}</td>
              <td>{d.by}</td>
              <td className="tnum">{dtm(d.uploaded)}</td>
              <td>
                {d.xcheck === 'Verified' && <StatusBadge status="Approved" label="Verified" />}
                {d.xcheck && d.xcheck !== 'Verified' && <span className="badge badge-warn badge-plain">{d.xcheck}</span>}
                {!d.xcheck && '–'}
              </td>
              <td className="num tnum">
                {d.conf > 0 && d.conf < 88 && <><span className="badge badge-warn badge-plain" title="Low OCR confidence: check the details against the scan">Low</span>{' '}</>}
                {d.conf ? d.conf + '%' : '–'}
              </td>
              <td>
                <span className="rowacts">
                  {open(d)}
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => approveOne(d.id)}>Approve</button>
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setRejecting(d.id)}>Reject</button>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (tab === 'approved' && rows.length) {
    table = (
      <table className="tbl">
        <thead><tr><th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Approved by</th><th>Approved</th><th /></tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td><DocWhat doc={d} /></td><td><DocWho doc={d} /></td><td>{dept(d)}</td>
              <td>{d.by}</td><td>{d.approvedBy}</td><td className="tnum">{dtm(d.approvedAt)}</td>
              <td><span className="rowacts">{open(d)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (tab === 'rejected' && rows.length) {
    table = (
      <table className="tbl">
        <thead><tr><th>Document</th><th>Student / title</th><th>Uploaded by</th><th>Reason</th><th /></tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td><DocWhat doc={d} /></td><td><DocWho doc={d} /></td>
              <td>{d.by}<span className="sub tnum">{dmy(d.uploaded)}</span></td>
              <td>{d.rejectReason}</td>
              <td><span className="rowacts">{open(d)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <>
      <PageHead title="Approvals" sub="Uploads stay hidden from viewers until an administrator approves them."
        actions={tab === 'pending' && (
          <>
            <span className="muted">{num(everything ? total : picked.size)} selected</span>
            {pageDone && !everything && total > rows.length && <button type="button" className="btn btn-light" onClick={() => setEverything(shownAt)}>Select all {num(total)}</button>}
            <button type="button" className="btn btn-primary" disabled={busy || !(everything || picked.size)} onClick={approveChosen}><Icon name="check" />Approve selected</button>
          </>
        )} />

      <Tabs value={tab} onChange={(t) => { setParams(t === 'pending' ? {} : { tab: t }); setPage(1); clear(); }}
        items={[['pending', 'Pending'], ['approved', 'Recently approved'], ['rejected', 'Rejected']]} />
      <div className="tabpanel">
        {table ? (
          <>
            <div className="tablewrap">{table}</div>
            {tab !== 'approved' && <Pager total={total} page={page} size={PAGE_SIZE} onPage={turn} />}
          </>
        ) : (data || error) && (
          <Empty title={error || (tab === 'pending' ? 'Nothing is waiting for approval' : 'Nothing to show')}>
            {tab === 'pending' && <p>New uploads will appear here.</p>}
          </Empty>
        )}
      </div>

      {rejecting && (
        <FormModal title={'Reject ' + rejecting} intro="The uploader sees this reason and can upload a corrected scan." submit="Reject upload" danger
          fields={[{ key: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Scan is cut off at the bottom' }]}
          onSubmit={(v) => act(`/documents/${rejecting}/reject`, v, () => toast(`${rejecting} rejected.`))}
          onClose={() => setRejecting(null)} />
      )}
    </>
  );
}
