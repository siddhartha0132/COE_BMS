import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import FormModal from '../components/FormModal';
import { DocWhat, DocWho, Empty, PageHead, Pager, StatusBadge, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { useApi } from '../lib/useApi';
import { alone, deptOf } from '../lib/lookups';
import { count, dmy, dtm, num } from '../lib/format';

const TABS = ['pending', 'approved', 'rejected'];
const PAGE_SIZE = 25;

export default function Approvals() {
  const { can, limited, refresh } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'pending';
  const [picked, setPicked] = useState(() => new Set());
  const [everything, setEverything] = useState(null);  // when "select all" covers every page: the time the list was shown
  const [rejecting, setRejecting] = useState(null);
  const [busy, setBusy] = useState(false);

  // In the address, so that going back from a document leads to the same page of the same search.
  const page = Math.max(1, Number(params.get('page')) || 1);
  const kw = params.get('kw') || '';
  const go = (next) => setParams(Object.fromEntries(Object.entries({ tab, kw, page, ...next }).filter(([k, v]) => v && v !== { tab: 'pending', page: 1 }[k])));
  const setPage = (p) => go({ page: p });

  const query = { pending: { status: 'Pending', sort: 'uploaded', dir: 'asc', page }, approved: { status: 'Approved', sort: 'approved' }, rejected: { status: 'Rejected', page } }[tab];
  const { data, error, reload } = useApi('/documents?' + new URLSearchParams({ ...query, ...(kw && { kw }), size: PAGE_SIZE }));
  const unsure = useApi('/documents?checkDept=1&size=1').data;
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
  const approveChosen = () => act('/documents/approve', everything && !kw ? { all: true, before: everything } : { ids: [...picked] }, (r) => toast(`${count(r.approved, 'document')} approved.${r.checked ? ` ${count(r.checked, 'document')} checked; a second person has to approve.` : ''}${r.skipped ? ` Left out: ${count(r.skipped, 'upload')} of your own, for another person to approve.` : ''}${r.marked ? ` Left out: ${count(r.marked, 'document')} to be opened and decided one by one.` : ''}`, r.approved ? 'ok' : 'bad'));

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
                {d.xcheck === 'Verified' && <StatusBadge status="Approved" label="Matches register" />}
                {d.xcheck && d.xcheck !== 'Verified' && <span className="badge badge-warn badge-plain">{d.xcheck}</span>}
                {!d.xcheck && '–'}
                {d.replaces && <span className="sub">Replaces {d.replaces}</span>}
                {d.checkedBy && <span className="sub">First check: {d.checkedBy}</span>}
              </td>
              <td className="num tnum">
                {d.conf > 0 && d.conf < 88 && <><span className="badge badge-warn badge-plain" title="Low OCR confidence: check the details against the scan">Low</span>{' '}</>}
                {d.conf ? d.conf + '%' : '–'}
              </td>
              <td>
                <span className="rowacts">
                  {open(d)}
                  {!alone(d) && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => approveOne(d.id)}>Approve</button>}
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
            {pageDone && !everything && !kw && total > rows.length && <button type="button" className="btn btn-light" onClick={() => setEverything(shownAt)}>Select all {num(total)}</button>}
            <button type="button" className="btn btn-primary" disabled={busy || !(everything || picked.size)} onClick={approveChosen}><Icon name="check" />Approve selected</button>
          </>
        )} />

      {unsure && unsure.total > 0 && can('editmeta') && !limited && (
        <div className="banner banner-warn">
          <span><Icon name="alert" /> {count(unsure.total, 'circular was', 'circulars were')} filed without a department, so every department can see {unsure.total === 1 ? 'it' : 'them'}.</span>
          <span className="banner-acts"><Link className="btn btn-sm btn-light" to="/search?checkDept=1">Look at {unsure.total === 1 ? 'it' : 'them'}</Link></span>
        </div>
      )}

      <Tabs value={tab} onChange={(t) => { go({ tab: t, page: 1 }); clear(); }}
        items={[['pending', 'Pending'], ['approved', 'Recently approved'], ['rejected', 'Rejected']]} />
      <div className="tabpanel">
        <form className="toolbar" role="search" style={{ padding: '12px 16px 0', marginBottom: 12 }} key={kw} onSubmit={(e) => { e.preventDefault(); clear(); go({ kw: new FormData(e.currentTarget).get('kw').trim(), page: 1 }); }}>
          <input name="kw" type="search" defaultValue={kw} placeholder="Find in this list: name, USN or document ID" aria-label="Find in this list by name, USN or document ID" style={{ maxWidth: 360 }} />
          <button className="btn btn-light">Find</button>
        </form>
        {table ? (
          <>
            <div className="tablewrap">{table}</div>
            {tab !== 'approved' && <Pager total={total} page={page} size={PAGE_SIZE} onPage={turn} />}
          </>
        ) : (data || error) && (
          <Empty title={error || (kw ? 'Nothing in this list matches' : tab === 'pending' ? 'Nothing is waiting for approval' : 'Nothing to show')}>
            {tab === 'pending' && !kw && <p>New uploads will appear here.</p>}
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
