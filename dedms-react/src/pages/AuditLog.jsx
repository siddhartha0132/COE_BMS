import { useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty, PageHead, Pager } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { ROLE, docById, userOf } from '../lib/lookups';
import { downloadCsv } from '../lib/csv';
import { DAY, dtm, uniq } from '../lib/format';

const PAGE_SIZE = 20;
const TONE = { Approve: 'ok', Reject: 'bad', Delete: 'bad', Archive: 'warn', Upload: 'info', 'Edit metadata': 'info' };

export default function AuditLog() {
  const db = useDB();
  const toast = useToast();
  const [filter, setFilter] = useState({ user: '', action: '', range: '30' });
  const [page, setPage] = useState(1);
  const change = (key) => (e) => { setFilter((f) => ({ ...f, [key]: e.target.value })); setPage(1); };

  const now = Date.now();
  const list = db.audit.filter((a) => (!filter.user || a.user === filter.user)
    && (!filter.action || a.action === filter.action)
    && (filter.range === 'all' || now - a.t <= Number(filter.range) * DAY));
  const current = Math.min(page, Math.max(1, Math.ceil(list.length / PAGE_SIZE)));
  const rows = list.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const actions = uniq(db.audit.map((a) => a.action)).sort();

  const exportCsv = () => {
    downloadCsv('dedms-audit-log.csv', ['Time', 'User', 'Role', 'Action', 'Document', 'Details', 'IP address'],
      list.map((a) => { const u = userOf(a.user); return [dtm(a.t), u.name, ROLE[u.role] || '', a.action, a.target, a.detail, a.ip]; }));
    toast('Audit log exported as CSV.', 'ok');
  };

  return (
    <>
      <PageHead title="Audit log" sub="Every sign-in, upload, approval, view, download and change is recorded and cannot be edited."
        actions={<button type="button" className="btn btn-primary" onClick={exportCsv}><Icon name="download" />Export CSV</button>} />

      <div className="toolbar">
        <label className="inline">User
          <select value={filter.user} onChange={change('user')}>
            <option value="">Everyone</option>
            {db.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            <option value="system">System</option>
          </select>
        </label>
        <label className="inline">Action
          <select value={filter.action} onChange={change('action')}>
            <option value="">All actions</option>
            {actions.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="inline">Period
          <select value={filter.range} onChange={change('range')}>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="all">All time</option>
          </select>
        </label>
      </div>

      <div className="card">
        {rows.length ? (
          <>
            <div className="tablewrap">
              <table className="tbl">
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Document</th><th>Details</th><th>IP address</th></tr></thead>
                <tbody>
                  {rows.map((a, i) => {
                    const u = userOf(a.user);
                    return (
                      <tr key={`${+a.t}-${i}`}>
                        <td className="tnum">{dtm(a.t)}</td>
                        <td><strong>{u.name}</strong><span className="sub">{ROLE[u.role] || ''}</span></td>
                        <td><span className={`badge badge-plain badge-${TONE[a.action] || 'mute'}`}>{a.action}</span></td>
                        <td className="mono">{a.target ? (docById(a.target) ? <Link to={'/doc/' + a.target}>{a.target}</Link> : a.target) : '–'}</td>
                        <td>{a.detail || '–'}</td>
                        <td className="mono">{a.ip || '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager total={list.length} page={current} size={PAGE_SIZE} onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />
          </>
        ) : <Empty title="No entries for these filters" />}
      </div>
    </>
  );
}
