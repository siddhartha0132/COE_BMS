import { useSearchParams } from 'react-router-dom';
import MissingReport from './MissingReport';
import Retention from './Retention';
import Icon from '../components/Icon';
import { Empty, PageHead, Tabs } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { useApi } from '../lib/useApi';
import { ROLE } from '../lib/lookups';
import { downloadCsv } from '../lib/csv';
import { bytes, dtm, num, uniq } from '../lib/format';

const TABS = [['dept', 'Department-wise'], ['batch', 'Batch-wise'], ['type', 'Document type'], ['user', 'User activity'], ['storage', 'Storage utilisation'], ['missing', 'Missing documents'], ['retention', 'Past retention']];
const OWN = { missing: MissingReport, retention: Retention };      // these fetch and draw themselves
const RANGES = [['all', 'All time'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months']];

/**
 * Builds one report as plain columns and rows, so the same data feeds the table and the CSV export.
 * Column flags: n = numeric, bar = the column drawn as the share bar, nosum = leave out of the totals row, f = formatter.
 */
function buildReport(db, tab, { groups, students, users }) {
  const n = (list, test = () => true) => list.filter(test).reduce((a, g) => a + g.n, 0);
  const sum = (list, key) => list.reduce((a, g) => a + g[key], 0);
  const pendingIn = (list) => n(list, (g) => g.status === 'Pending');

  if (tab === 'batch') {
    return {
      file: 'batch-wise',
      cols: [{ h: 'Batch' }, { h: 'Students covered', n: 1 }, { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
      rows: uniq(groups.map((g) => g.batch).filter(Boolean)).sort().map((b) => {
        const x = groups.filter((g) => g.batch === b);
        return ['Batch ' + b, students[b] || 0, pendingIn(x), n(x)];
      }),
    };
  }
  if (tab === 'type') {
    return {
      file: 'document-type',
      cols: [{ h: 'Document type' }, { h: 'Pages', n: 1 }, { h: 'Avg. OCR confidence', n: 1, nosum: 1, f: (v) => (v ? v + '%' : '–') }, { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
      rows: db.docTypes.map((t) => {
        const x = groups.filter((g) => g.type === t.code);
        return [t.name, sum(x, 'pages'), n(x) ? Math.round(sum(x, 'conf') / n(x)) : 0, pendingIn(x), n(x)];
      }).sort((a, b) => b[4] - a[4]),
    };
  }
  if (tab === 'user') {
    return {
      file: 'user-activity',
      cols: [{ h: 'User' }, { h: 'Role' }, { h: 'Uploads', n: 1, bar: 1 }, { h: 'Approvals', n: 1 }, { h: 'Views', n: 1 }, { h: 'Downloads and prints', n: 1 }, { h: 'Last sign-in' }],
      rows: users.map((u) => [u.name, ROLE[u.role], u.uploads, u.approvals, u.views, u.taken, u.lastLogin ? dtm(u.lastLogin) : u.lastLogin === null ? 'Never' : '–']),
    };
  }
  if (tab === 'storage') {
    return {
      file: 'storage-utilisation',
      cols: [{ h: 'Document type' }, { h: 'Files', n: 1 }, { h: 'Pages', n: 1 }, { h: 'Avg. file size', n: 1, nosum: 1, f: bytes }, { h: 'Storage used', n: 1, bar: 1, f: bytes }],
      rows: db.docTypes.map((t) => {
        const x = groups.filter((g) => g.type === t.code);
        return [t.name, n(x), sum(x, 'pages'), n(x) ? Math.round(sum(x, 'sizeKB') / n(x)) : 0, sum(x, 'sizeKB')];
      }).sort((a, b) => b[4] - a[4]),
    };
  }
  const wide = groups.filter((g) => !g.dept);
  return {
    file: 'department-wise',
    cols: [{ h: 'Department' }, ...db.programs.map((p) => ({ h: p.short, n: 1 })), { h: 'Pending approval', n: 1 }, { h: 'Total documents', n: 1, bar: 1 }],
    rows: [
      ...db.departments.map((dp) => {
        const x = groups.filter((g) => g.dept === dp.code);
        return [dp.name, ...db.programs.map((p) => n(x, (g) => g.prog === p.code)), pendingIn(x), n(x)];
      }),
      ['College-wide (circulars)', ...db.programs.map(() => 0), pendingIn(wide), n(wide)],
    ].sort((a, b) => b.at(-1) - a.at(-1)),
  };
}

export default function Reports() {
  const db = useDB();
  const { can } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tabs = TABS.filter(([k]) => k !== 'retention' || can('delete'));
  const tab = tabs.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'dept';
  const Own = OWN[tab];
  const range = RANGES.some(([k]) => k === params.get('range')) ? params.get('range') : 'all';
  const set = (next) => {
    const merged = { tab, range, ...next };
    const out = {};
    if (merged.tab !== 'dept') out.tab = merged.tab;
    if (merged.range !== 'all') out.range = merged.range;
    setParams(out);
  };

  const { data, error } = useApi('/reports' + (range === 'all' ? '' : '?days=' + range));
  if (!data) return error ? <div className="card"><Empty title={error} /></div> : null;
  const report = buildReport(db, tab, data);
  const seesPending = can('upload') || can('approve');
  const shown = (_, i) => seesPending || report.cols[i].h !== 'Pending approval';
  const cols = report.cols.filter(shown);
  const rows = report.rows.map((r) => r.filter(shown));
  const barCol = cols.findIndex((c) => c.bar);
  const max = Math.max(1, ...rows.map((r) => r[barCol]));
  const show = (c, v) => (c.f ? c.f(v) : c.n ? num(v) : v);

  const exportCsv = () => {
    downloadCsv(`dedms-${report.file}-report.csv`, cols.map((c) => c.h), rows.map((r) => r.map((v, i) => (cols[i].f ? cols[i].f(v) : v))));
    toast('Report exported as CSV.', 'ok');
  };

  return (
    <>
      <PageHead title="Reports" sub={!Own && `Counts cover approved ${seesPending ? 'and pending ' : ''}documents.`}
        actions={!Own && (
          <>
            <button type="button" className="btn btn-light" onClick={() => window.print()}><Icon name="print" />Print</button>
            <button type="button" className="btn btn-primary" onClick={exportCsv}><Icon name="download" />Export CSV</button>
          </>
        )} />

      {!Own && <div className="toolbar">
        <label className="inline">Uploaded
          <select value={range} onChange={(e) => set({ range: e.target.value })}>
            {RANGES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </label>
      </div>}

      <Tabs value={tab} onChange={(t) => set({ tab: t })} items={tabs} />
      {Own ? <div className="tabpanel"><Own /></div> : <div className="tabpanel">
        <div className="tablewrap">
          <table className="tbl">
            <thead>
              <tr>{cols.map((c) => <th key={c.h} className={c.n ? 'num' : undefined}>{c.h}</th>)}<th>Share</th></tr>
            </thead>
            <tbody>
              {rows.map((r, row) => (
                <tr key={row}>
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
      </div>}
    </>
  );
}
