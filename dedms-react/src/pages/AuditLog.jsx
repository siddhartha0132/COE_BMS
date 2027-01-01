import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty, PageHead, Pager } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { ROLE } from '../lib/lookups';
import { downloadCsv } from '../lib/csv';
import { dtm } from '../lib/format';

const PAGE_SIZE = 20;
const TONE = { Approve: 'ok', Reject: 'bad', Delete: 'bad', Archive: 'warn', Upload: 'info', 'Edit metadata': 'info', 'Sign-in failed': 'warn', 'Account locked': 'bad', 'Backup failed': 'bad', 'College-wide': 'warn' };
const who = (a) => a.name || (a.actor === 'system' ? 'System' : a.actor);      // a deleted account keeps its email here

export default function AuditLog() {
  const { can } = useSession();
  const toast = useToast();
  const [filter, setFilter] = useState({ user: '', action: '', range: '30', about: '' });
  const [page, setPage] = useState(1);
  const change = (key) => (e) => { setFilter((f) => ({ ...f, [key]: e.target.value })); setPage(1); };

  const [result, setResult] = useState(null);          // { total, entries } from the server
  const [people, setPeople] = useState([]);
  const [actions, setActions] = useState([]);
  const mayListUsers = can('users');
  const fetchPage = (p, size) => api('/audit?' + new URLSearchParams({ about: filter.about, user: filter.user, action: filter.action, days: filter.range === 'all' ? '' : filter.range, page: p, size }));

  useEffect(() => {
    let stale = false;                                 // a slower answer to an older filter must not replace this one
    fetchPage(page, PAGE_SIZE).then((r) => { if (!stale) setResult(r); }, (err) => { if (!stale) toast(err.message, 'bad'); });
    return () => { stale = true; };
  }, [filter, page, toast]);                           // oxlint-disable-line react-hooks/exhaustive-deps -- fetchPage changes only with the filter
  useEffect(() => {
    api('/audit/actions').then(setActions, () => {});
    if (mayListUsers) api('/users').then(setPeople, () => {});
  }, [mayListUsers]);
  const { total, entries: rows } = result || { total: 0, entries: [] };

  const exportCsv = async () => {
    try {
      const all = new Map();                           // by id: an entry added meanwhile shifts the pages by one
      for (let p = 1, pages = 1; p <= pages; p += 1) {
        const part = await fetchPage(p, 200);
        pages = Math.ceil(part.total / 200);
        part.entries.forEach((a) => all.set(a.id, a));
      }
      downloadCsv('dedms-audit-log.csv', ['Time', 'User', 'Email', 'Role', 'Action', 'Changed', 'Details', 'IP address'],
        [...all.values()].map((a) => [dtm(new Date(a.at)), who(a), a.actor, ROLE[a.role] || '', a.action, a.target, a.detail, a.ip]));
      toast('Audit log exported as CSV.', 'ok');
    } catch (err) { toast(err.message, 'bad'); }
  };

  return (
    <>
      <PageHead title="Audit log" sub="Every sign-in, upload, approval, view, download and change is recorded and cannot be edited."
        actions={<button type="button" className="btn btn-primary" onClick={exportCsv}><Icon name="download" />Export CSV</button>} />

      <div className="toolbar">
        <form className="inline" role="search" onSubmit={(e) => { e.preventDefault(); const about = new FormData(e.currentTarget).get('about').trim(); setFilter((f) => ({ ...f, about, ...(about && { range: 'all' }) })); setPage(1); }}>
          <input name="about" type="search" aria-label="About one student or document" placeholder="USN or DOC-…" style={{ width: 190 }} />
          <button className="btn btn-light">Find</button>
        </form>
        <label className="inline">User
          <select value={filter.user} onChange={change('user')}>
            <option value="">Everyone</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            <option value="system">System</option>
          </select>
        </label>
        <label className="inline">Action
          <select value={filter.action} onChange={change('action')}>
            <option value="">All actions</option>
            <option value="opened">Viewed, downloaded, printed or asked</option>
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
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Changed</th><th>Details</th><th>IP address</th></tr></thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td className="tnum">{dtm(new Date(a.at))}</td>
                      <td><strong>{who(a)}</strong><span className="sub">{ROLE[a.role] || ''}</span></td>
                      <td><span className={`badge badge-plain badge-${TONE[a.action] || 'mute'}`}>{a.action}</span></td>
                      <td className="mono">{a.target.startsWith('DOC-') ? <Link to={'/doc/' + a.target}>{a.target}</Link> : a.target || '–'}</td>
                      <td>{a.detail || '–'}</td>
                      <td className="mono">{a.ip || '–'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager total={total} page={page} size={PAGE_SIZE} onPage={(p) => { setPage(p); window.scrollTo(0, 0); }} />
          </>
        ) : result && <Empty title="No entries for these filters" />}
      </div>
    </>
  );
}
