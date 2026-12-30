import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { DocWhat, DocWho, Empty, PageHead, Pager, StatusBadge, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { approveDocs, rejectDoc } from '../store/actions';
import { deptOf, userOf } from '../lib/lookups';
import { count, dmy, dtm } from '../lib/format';

const TABS = ['pending', 'approved', 'rejected'];
const PAGE_SIZE = 25;

export default function Approvals() {
  const db = useDB();
  const { user } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'pending';
  const [picked, setPicked] = useState(() => new Set());
  const [rejecting, setRejecting] = useState(null);
  const [page, setPage] = useState(1);

  const pending = db.docs.filter((d) => d.status === 'Pending').sort((a, b) => a.uploaded - b.uploaded);
  const approved = db.docs.filter((d) => d.status === 'Approved' && d.approvedAt).sort((a, b) => b.approvedAt - a.approvedAt).slice(0, 25);
  const rejected = db.docs.filter((d) => d.status === 'Rejected').sort((a, b) => b.uploaded - a.uploaded);
  const chosen = pending.filter((d) => picked.has(d.id));
  const current = Math.min(page, Math.max(1, Math.ceil(pending.length / PAGE_SIZE)));
  const pendingRows = pending.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const toggle = (id, on) => setPicked((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const approveOne = (id) => { approveDocs([id], user.id); toggle(id, false); toast(`${id} approved. It is now visible in search.`, 'ok'); };
  const approveChosen = () => {
    approveDocs(chosen.map((d) => d.id), user.id);
    toast(`${count(chosen.length, 'document')} approved.`, 'ok');
    setPicked(new Set());
  };

  const dept = (d) => (deptOf(d.dept) || {}).short || 'All';
  const open = (d) => <Link className="btn btn-sm btn-light" to={'/doc/' + d.id}>Open</Link>;

  let table;
  if (tab === 'pending' && pending.length) {
    table = (
      <table className="tbl">
        <thead>
          <tr>
            <th className="c">
              <input type="checkbox" aria-label={`Select all ${pending.length} pending`} title={`Select all ${pending.length} pending`} checked={chosen.length === pending.length}
                onChange={(e) => setPicked(new Set(e.target.checked ? pending.map((d) => d.id) : []))} />
            </th>
            <th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Uploaded</th><th>Cross-check</th><th className="num">OCR</th><th />
          </tr>
        </thead>
        <tbody>
          {pendingRows.map((d) => (
            <tr key={d.id}>
              <td className="c"><input type="checkbox" aria-label={'Select ' + d.id} checked={picked.has(d.id)} onChange={(e) => toggle(d.id, e.target.checked)} /></td>
              <td><DocWhat doc={d} /></td>
              <td><DocWho doc={d} /></td>
              <td>{dept(d)}</td>
              <td>{userOf(d.by).name}</td>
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
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => approveOne(d.id)}>Approve</button>
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setRejecting(d.id)}>Reject</button>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (tab === 'approved' && approved.length) {
    table = (
      <table className="tbl">
        <thead><tr><th>Document</th><th>Student / title</th><th>Dept</th><th>Uploaded by</th><th>Approved by</th><th>Approved</th><th /></tr></thead>
        <tbody>
          {approved.map((d) => (
            <tr key={d.id}>
              <td><DocWhat doc={d} /></td><td><DocWho doc={d} /></td><td>{dept(d)}</td>
              <td>{userOf(d.by).name}</td><td>{userOf(d.approvedBy).name}</td><td className="tnum">{dtm(d.approvedAt)}</td>
              <td><span className="rowacts">{open(d)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  } else if (tab === 'rejected' && rejected.length) {
    table = (
      <table className="tbl">
        <thead><tr><th>Document</th><th>Student / title</th><th>Uploaded by</th><th>Reason</th><th /></tr></thead>
        <tbody>
          {rejected.map((d) => (
            <tr key={d.id}>
              <td><DocWhat doc={d} /></td><td><DocWho doc={d} /></td>
              <td>{userOf(d.by).name}<span className="sub tnum">{dmy(d.uploaded)}</span></td>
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
            <span className="muted">{chosen.length} selected</span>
            <button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={approveChosen}><Icon name="check" />Approve selected</button>
          </>
        )} />

      <Tabs value={tab} onChange={(t) => setParams(t === 'pending' ? {} : { tab: t })}
        items={[['pending', 'Pending', pending.length], ['approved', 'Recently approved'], ['rejected', 'Rejected', rejected.length]]} />
      <div className="tabpanel">
        {table ? (
          <>
            <div className="tablewrap">{table}</div>
            {tab === 'pending' && <Pager total={pending.length} page={current} size={PAGE_SIZE} onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />}
          </>
        ) : (
          <Empty title={tab === 'pending' ? 'Nothing is waiting for approval' : 'Nothing to show'}>
            {tab === 'pending' && <p>New uploads will appear here.</p>}
          </Empty>
        )}
      </div>

      {rejecting && (
        <FormModal title={'Reject ' + rejecting} intro="The uploader sees this reason and can upload a corrected scan." submit="Reject upload" danger
          fields={[{ key: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Scan is cut off at the bottom' }]}
          onSubmit={(v) => { rejectDoc(rejecting, user.id, v.reason); toggle(rejecting, false); toast(`${rejecting} rejected.`); }}
          onClose={() => setRejecting(null)} />
      )}
    </>
  );
}
