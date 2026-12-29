import { useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import { PageHead, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { ROLE } from '../lib/lookups';
import { downloadCsv } from '../lib/csv';
import { DAY, bytes, dtm, num, uniq } from '../lib/format';

const TABS = [['dept', 'Department-wise'], ['batch', 'Batch-wise'], ['type', 'Document type'], ['user', 'User activity'], ['storage', 'Storage utilisation']];
const RANGES = [['all', 'All time'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months']];

/**
 * Builds one report as plain columns and rows, so the same data feeds the table and the CSV export.
 * Column flags: n = numeric, bar = the column drawn as the share bar, nosum = leave out of the totals row, f = formatter.
 */
function buildReport(db, tab, range) {
  const now = Date.now();
  const inRange = (t) => range === 'all' || now - t <= Number(range) * DAY;
  const docs = db.docs.filter((d) => (d.status === 'Approved' || d.status === 'Pending') && inRange(d.uploaded));
  const events = db.audit.filter((a) => inRange(a.t));
  const n = (list, test) => list.filter(test).length;
  const sum = (list, get) => list.reduce((a, d) => a + get(d), 0);
  const pendingIn = (list) => n(list, (d) => d.status === 'Pending');

  if (tab === 'batch') {
    return {
      file: 'batch-wise',
      cols: [{ h: 'Batch' }, { h: 'Students covered', n: 1 }, { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
      rows: uniq(docs.map((d) => d.batch).filter(Boolean)).sort().map((b) => {
        const x = docs.filter((d) => d.batch === b);
        return ['Batch ' + b, uniq(x.map((d) => d.usn).filter(Boolean)).length, pendingIn(x), x.length];
      }),
    };
  }
  if (tab === 'type') {
    return {
      file: 'document-type',
      cols: [{ h: 'Document type' }, { h: 'Pages', n: 1 }, { h: 'Avg. OCR confidence', n: 1, nosum: 1, f: (v) => (v ? v + '%' : '–') }, { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
      rows: db.docTypes.map((t) => {
        const x = docs.filter((d) => d.type === t.code);
        return [t.name, sum(x, (d) => d.pages), x.length ? Math.round(sum(x, (d) => d.conf) / x.length) : 0, pendingIn(x), x.length];
      }).sort((a, b) => b[4] - a[4]),
    };
  }
  if (tab === 'user') {
    return {
      file: 'user-activity',
      cols: [{ h: 'User' }, { h: 'Role' }, { h: 'Uploads', n: 1, bar: 1 }, { h: 'Approvals', n: 1 }, { h: 'Views', n: 1 }, { h: 'Downloads and prints', n: 1 }, { h: 'Last sign-in' }],
      rows: db.users.map((u) => {
        const mine = events.filter((a) => a.user === u.id);
        return [u.name, ROLE[u.role], n(docs, (d) => d.by === u.id), n(docs, (d) => d.approvedBy === u.id && d.status === 'Approved'),
          n(mine, (a) => a.action === 'View'), n(mine, (a) => a.action === 'Download' || a.action === 'Print'), u.lastLogin ? dtm(u.lastLogin) : 'Never'];
      }),
    };
  }
  if (tab === 'storage') {
    return {
      file: 'storage-utilisation',
      cols: [{ h: 'Document type' }, { h: 'Files', n: 1 }, { h: 'Pages', n: 1 }, { h: 'Avg. file size', n: 1, nosum: 1, f: bytes }, { h: 'Storage used', n: 1, bar: 1, f: bytes }],
      rows: db.docTypes.map((t) => {
        const x = docs.filter((d) => d.type === t.code);
        const kb = sum(x, (d) => d.sizeKB);
        return [t.name, x.length, sum(x, (d) => d.pages), x.length ? Math.round(kb / x.length) : 0, kb];
      }).sort((a, b) => b[4] - a[4]),
    };
  }
  const wide = docs.filter((d) => !d.dept);
  return {
    file: 'department-wise',
    cols: [{ h: 'Department' }, { h: 'UG', n: 1 }, { h: 'PG', n: 1 }, { h: 'Ph.D.', n: 1 }, { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
    rows: [
      ...db.departments.map((dp) => {
        const x = docs.filter((d) => d.dept === dp.code);
        return [dp.name, n(x, (d) => d.prog === 'UG'), n(x, (d) => d.prog === 'PG'), n(x, (d) => d.prog === 'PHD'), pendingIn(x), x.length];
      }),
      ['College-wide (circulars)', 0, 0, 0, pendingIn(wide), wide.length],
    ].sort((a, b) => b[5] - a[5]),
  };
}

export default function Reports() {
  const db = useDB();
  const { log } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'dept';
  const range = RANGES.some(([k]) => k === params.get('range')) ? params.get('range') : 'all';
  const set = (next) => {
    const merged = { tab, range, ...next };
    const out = {};
    if (merged.tab !== 'dept') out.tab = merged.tab;
    if (merged.range !== 'all') out.range = merged.range;
    setParams(out);
  };

  const report = buildReport(db, tab, range);
  const { cols, rows } = report;
  const barCol = cols.findIndex((c) => c.bar);
  const max = Math.max(1, ...rows.map((r) => r[barCol]));
  const show = (c, v) => (c.f ? c.f(v) : c.n ? num(v) : v);

  const exportCsv = () => {
    downloadCsv(`dedms-${report.file}-report.csv`, cols.map((c) => c.h), rows.map((r) => r.map((v, i) => (cols[i].f ? cols[i].f(v) : v))));
    log('Report export', '', report.file);
    toast('Report exported as CSV.', 'ok');
  };

  return (
    <>
      <PageHead title="Reports" sub="Counts cover approved and pending documents."
        actions={(
          <>
            <button type="button" className="btn btn-light" onClick={() => window.print()}><Icon name="print" />Print</button>
            <button type="button" className="btn btn-primary" onClick={exportCsv}><Icon name="download" />Export CSV</button>
          </>
        )} />

      <div className="toolbar">
        <label className="inline">Uploaded
          <select value={range} onChange={(e) => set({ range: e.target.value })}>
            {RANGES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
      </div>

      <Tabs value={tab} onChange={(t) => set({ tab: t })} items={TABS} />
      <div className="tabpanel">
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>{cols.map((c) => <th key={c.h} className={c.n ? 'num' : undefined}>{c.h}</th>)}<th>Share</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r[0]}>
                  {cols.map((c, i) => <td key={c.h} className={c.n ? 'num' : undefined}>{i === 0 ? <strong>{r[i]}</strong> : show(c, r[i])}</td>)}
                  <td className="sharecell">{r[barCol] > 0 && <i className="sharebar" style={{ width: ((r[barCol] / max) * 100).toFixed(1) + '%' }} />}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                {cols.map((c, i) => (
                  <td key={c.h} className={c.n ? 'num' : undefined}>
                    {i === 0 ? 'Total' : c.n && !c.nosum ? show(c, rows.reduce((a, r) => a + r[i], 0)) : ''}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );
}
