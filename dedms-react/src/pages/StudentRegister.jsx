import { useState } from 'react';
import { Empty, Pager } from '../components/ui';
import { useToast } from '../components/Toasts';
import { useApi } from '../lib/useApi';
import { api } from '../lib/api';
import { deptOf, progShort } from '../lib/lookups';
import { count, num } from '../lib/format';

const PAGE_SIZE = 25;

/** The list uploads are cross-checked against, and its import from a CSV file. A tab of Masters. */
export default function StudentRegister() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useApi('/students?' + new URLSearchParams({ q, page, size: PAGE_SIZE }));

  const load = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      setResult(await api('/students/import', { method: 'POST', body: file }));
      toast('The register was imported.', 'ok');
      reload();
    } catch (err) { toast(err.message, 'bad'); }
    setBusy(false);
  };

  return (
    <div className="tabpanel">
      <div className="toolbar" style={{ padding: '12px 16px', margin: 0 }}>
        <label className="inline">Find <input type="search" value={q} placeholder="USN or name" onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
        <label className={'btn btn-primary'} aria-disabled={busy}>{busy ? 'Importing…' : 'Import CSV'}
          <input type="file" className="sr-only" accept=".csv,text/csv" disabled={busy} onChange={load} />
        </label>
        <span className="hint">Columns: USN, Name, Department (or Branch); optional Email, Program, Batch. Adds and updates students, never removes any.</span>
      </div>
      {result && (
        <div className={'banner ' + (result.skipped ? 'banner-warn' : 'banner-ok')} role="status" style={{ margin: '0 16px 12px' }}>
          <span>
            {count(result.added, 'student')} added, {num(result.updated)} updated, {num(result.skipped)} skipped.
            {result.problems.slice(0, 10).map((p) => <span key={p.line} className="sub">Line {p.line}: {p.reason}</span>)}
            {result.skipped > 10 && <span className="sub">and {num(result.skipped - 10)} more</span>}
          </span>
        </div>
      )}
      {data && data.total > 0 ? (
        <>
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>Student</th><th>Email</th><th>Department</th><th>Program</th><th>Batch</th></tr></thead>
              <tbody>
                {data.students.map((s) => (
                  <tr key={s.usn}>
                    <td><strong>{s.name}</strong><span className="sub mono">{s.usn}</span></td>
                    <td>{s.email || '–'}</td><td>{(deptOf(s.dept) || {}).short || s.dept}</td><td>{progShort(s.prog)}</td><td className="tnum">{s.batch}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager total={data.total} page={page} size={PAGE_SIZE} onPage={setPage} />
        </>
      ) : (data || error) && <Empty title={error || (q ? 'No student matches' : 'The register is empty')}>{!error && !q && <p>Import it before uploading: without it no document can be matched to a student.</p>}</Empty>}
    </div>
  );
}
