import { useState } from 'react';
import { Empty, Pager } from '../components/ui';
import FormModal from '../components/FormModal';
import { useToast } from '../components/Toasts';
import { useApi } from '../lib/useApi';
import { api } from '../lib/api';
import { deptOf, progShort } from '../lib/lookups';
import { count, dtm, num } from '../lib/format';

const PAGE_SIZE = 25;

/** Up to ten lines of the file, and how many more there are. */
function Lines({ title, list, total = list.length }) {
  if (!total) return null;
  return (
    <>
      <span className="sub"><strong>{title}</strong></span>
      {list.slice(0, 10).map((p) => <span key={p.line} className="sub">Line {p.line}: {p.usn && `${p.usn}: `}{p.reason || p.what}</span>)}
      {total > 10 && <span className="sub">and {num(total - 10)}{list.length === 200 && total === 200 && ' or more'} more</span>}
    </>
  );
}

/** The list uploads are cross-checked against, and its import from a CSV file. A tab of Masters. */
export default function StudentRegister() {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);           // what an import did, or would do while `file` is set
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const { data, error, reload } = useApi('/students?' + new URLSearchParams({ q, page, size: PAGE_SIZE }));
  const { data: imports, reload: reloadImports } = useApi('/students/imports/last');
  const last = imports && imports.last;

  const send = async (body, preview) => {
    setBusy(true);
    try {
      setResult(await api('/students/import' + (preview ? '?preview=1' : ''), { method: 'POST', body }));
      setFile(preview ? body : null);
      if (!preview) { toast('The register was imported.', 'ok'); reload(); reloadImports(); }
    } catch (err) { toast(err.message, 'bad'); }
    setBusy(false);
  };
  const choose = (e) => {
    const chosen = e.target.files[0];
    e.target.value = '';
    if (chosen) { setResult(null); setFile(null); send(chosen, true); }
  };
  const undo = async () => {
    try {
      const { removed, restored } = await api(`/students/imports/${last.id}/undo`, { method: 'POST' });
      toast(`Taken back: ${count(removed, 'student')} removed, ${num(restored)} put back as before.`, 'ok');
      setResult(null);
    } catch (err) { toast(err.message, 'bad'); }
    reload(); reloadImports();
  };
  const willChange = result && result.added + result.updated;

  return (
    <div className="tabpanel">
      <div className="toolbar" style={{ padding: '12px 16px', margin: 0 }}>
        <label className="inline">Find <input type="search" value={q} placeholder="USN or name" onChange={(e) => { setQ(e.target.value); setPage(1); }} /></label>
        <label className={'btn btn-primary'} aria-disabled={busy}>{busy ? 'Reading…' : 'Import CSV'}
          <input type="file" className="sr-only" accept=".csv,text/csv" disabled={busy} onChange={choose} />
        </label>
        {last && <button type="button" className="btn btn-light" onClick={() => setUndoing(true)}>Take back the last import</button>}
        <span className="hint">Columns: USN, Name, Department (or Branch); optional Email, Program, Batch. Adds and updates students, never removes any. You see what will change before anything is saved. <a href="register-template.csv" download>Download a template</a></span>
      </div>
      {result && (
        <div className={'banner ' + (result.skipped || result.doubtful.length ? 'banner-warn' : 'banner-ok')} role="status" style={{ margin: '0 16px 12px' }}>
          <span>
            {file && <strong>Nothing is saved yet. {file.name}: </strong>}
            {count(result.added, 'student')} {file ? 'to add' : 'added'}, {num(result.updated)} {file ? 'to change' : 'changed'}, {num(result.unchanged)} already the same, {num(result.skipped)} {file ? 'cannot be imported' : 'not imported'}.
            <Lines title={file ? 'Cannot be imported. Correct these lines in the file, or import the others without them:' : 'Not imported:'} list={result.problems} total={result.skipped} />
            <Lines title="Please check these lines:" list={result.doubtful} />
            <Lines title={file ? 'Already in the register, and will be changed:' : 'Changed:'} list={result.changes} total={result.updated} />
            {result.ignored.length > 0 && <span className="sub">Columns that are not used: {result.ignored.join(', ')}</span>}
            {file && (
              <span style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <button type="button" className="btn btn-primary" disabled={busy || !willChange} onClick={() => send(file, false)}>{willChange ? `Import ${count(willChange, 'student')}` : 'Nothing to import'}</button>
                <button type="button" className="btn btn-light" disabled={busy} onClick={() => { setFile(null); setResult(null); }}>Cancel</button>
              </span>
            )}
          </span>
        </div>
      )}
      {undoing && last && (
        <FormModal title="Take back the last import?" submit="Take it back" danger onClose={() => setUndoing(false)} onSubmit={undo}
          intro={`${last.by} imported it on ${dtm(last.at)}. ${count(last.added, 'student')} it added will be removed from the register, and ${count(last.updated, 'student')} it changed will be put back as before. Documents are not touched.`} />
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
