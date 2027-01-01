import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import { DocWhat, DocWho, Empty, PageHead, Pager, StatusBadge } from '../components/ui';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { useApi } from '../lib/useApi';
import { deptOf, isOn, progShort, typeByCode } from '../lib/lookups';
import { semestersDue } from '../lib/students';
import { count, dmy, num } from '../lib/format';

const PAGE_SIZE = 15;
const CORE_FILTERS = ['kw', 'name', 'usn', 'dept', 'prog', 'batch', 'sem', 'type', 'ay', 'from', 'to', 'status', 'checkDept'];
const LABELS = { kw: 'Keyword', name: 'Student name', usn: 'USN', dept: 'Department', prog: 'Program', batch: 'Batch', sem: 'Semester', type: 'Document type', ay: 'Academic year', from: 'Uploaded from', to: 'Uploaded up to', status: 'Status', checkDept: 'Department' };

const SORTS = ['type', 'who', 'dept', 'prog', 'batch', 'sem', 'uploaded', 'status'];

function TextFilter({ name, label, value, placeholder, className, type = 'text' }) {
  return (
    <div className={'fld' + (className ? ' ' + className : '')}>
      <label htmlFor={'q_' + name}>{label}</label>
      <input id={'q_' + name} name={name} type={type} defaultValue={value || ''} placeholder={placeholder} />
    </div>
  );
}
function SelectFilter({ name, label, value, options }) {
  return (
    <div className="fld">
      <label htmlFor={'q_' + name}>{label}</label>
      <select id={'q_' + name} name={name} defaultValue={value || ''}>
        <option value="">Any</option>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}

/** Documents about the same thing as the keyword, whatever words they use. Shows nothing if the models are not running. */
function Similar({ query }) {
  const { data } = useApi('/documents/similar?' + query);
  if (!data || !data.documents.length) return null;
  return (
    <section className="card" style={{ marginTop: 20 }} aria-labelledby="similar">
      <div className="card-h"><h2 id="similar">Related by meaning</h2></div>
      <ul className="similar">
        {data.documents.map((d) => (
          <li key={d.id}>
            <Link to={'/doc/' + d.id}>{(typeByCode(d.type) || {}).name}{d.sem ? ` · Semester ${d.sem}` : ''} · {d.name || d.title}</Link>
            <p className="muted">{d.snippet}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Two views of the same search: one row per document, or one row per student (their file).
 * Filters, view, sort order and page number all live in the URL, so a search can be bookmarked
 * and the back button works.
 */
export default function Search() {
  const db = useDB();
  const { can } = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const custom = db.metaFields.filter((m) => !m.core && m.active && m.searchable);
  const filterKeys = [...CORE_FILTERS, ...custom.map((m) => 'x_' + m.key)];
  const q = {};
  filterKeys.forEach((k) => { if (params.get(k)) q[k] = params.get(k); });
  const active = Object.keys(q);

  const view = params.get('view') === 'students' ? 'students' : 'docs';
  const sortKey = SORTS.includes(params.get('sort')) ? params.get('sort') : 'uploaded';
  const dir = params.get('dir') ? (params.get('dir') === 'asc' ? 1 : -1) : sortKey === 'uploaded' ? -1 : 1;
  const staff = can('upload') || can('approve');

  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, error } = useApi(`/documents${view === 'students' ? '/students' : ''}?` + new URLSearchParams({ ...q, sort: sortKey, dir: dir > 0 ? 'asc' : 'desc', page, size: PAGE_SIZE }));
  const { data: facets = { batches: [], years: [] } } = useApi('/documents/facets');
  const total = data ? data.total : 0;
  const rows = (view === 'docs' && data && data.documents) || [];
  const studentRows = (view === 'students' && data && data.students) || [];

  const go = (nextQ, { sort = sortKey, d = dir, p = 1, v = view } = {}) => {
    const next = new URLSearchParams();
    Object.entries(nextQ).forEach(([k, val]) => { if (val) next.set(k, val); });
    if (v !== 'docs') next.set('view', v);
    if (sort !== 'uploaded' || d !== -1) { next.set('sort', sort); next.set('dir', d > 0 ? 'asc' : 'desc'); }
    if (p > 1) next.set('page', String(p));
    setParams(next);
  };
  const onSubmit = (e) => {
    e.preventDefault();
    const next = {};
    new FormData(e.currentTarget).forEach((val, k) => { if (String(val).trim()) next[k] = String(val).trim(); });
    go(next);
  };
  const sortBy = (k) => go(q, { sort: k, d: sortKey === k ? -dir : k === 'uploaded' ? -1 : 1 });
  const without = (k) => { const next = { ...q }; delete next[k]; return next; };

  const labelOf = (k) => LABELS[k] || (custom.find((m) => 'x_' + m.key === k) || {}).label || k;
  const valueOf = (k, v) => {
    if (k === 'dept') return (deptOf(v) || {}).short || v;
    if (k === 'prog') return progShort(v);
    if (k === 'checkDept') return 'not checked';
    if (k === 'type') return (typeByCode(v) || {}).name || v;
    return v;
  };

  const statuses = ['Approved', 'Pending', 'Rejected', ...(can('delete') ? ['Archived'] : [])];

  const sortHead = (k, label) => (
    <th key={k} aria-sort={sortKey === k ? (dir > 0 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="thsort" onClick={() => sortBy(k)}>
        {label}<span className="arr">{sortKey === k ? (dir > 0 ? '▲' : '▼') : ''}</span>
      </button>
    </th>
  );
  const heads = [['type', 'Document'], ['who', 'Student / title'], ['dept', 'Dept'], ['prog', 'Program'], ['batch', 'Batch'], ['sem', 'Sem'], ['uploaded', 'Uploaded'],
    ...(staff ? [['status', 'Status']] : [])];

  const summary = view === 'students'
    ? <><strong>{count(total, 'student')}</strong> with {active.length ? 'matching documents' : 'documents on file'}</>
    : <><strong>{count(total, 'document')}</strong> {active.length ? (total === 1 ? 'matches' : 'match') + ' these filters' : staff ? 'in total, all statuses' : 'in the repository'}</>;

  return (
    <>
      <PageHead title="Search documents" sub="Find a record by student, USN, department, batch, semester or document type." />

      {/* The key resets the inputs whenever the filters in the URL change (chip removed, quick find, back button). */}
      <form className="card" style={{ marginBottom: 20 }} onSubmit={onSubmit} key={filterKeys.map((k) => q[k] || '').join('|')}>
        <div className="card-b">
          <div className="filters">
            <TextFilter name="kw" label="Keyword" value={q.kw} placeholder="Any word: name, USN, title, document ID, scanned text" className="span2" />
            <TextFilter name="name" label="Student name" value={q.name} placeholder="e.g. Sahana" />
            <TextFilter name="usn" label="USN / Register number" value={q.usn} placeholder="e.g. 1BM20CS001" />
            <SelectFilter name="dept" label="Department" value={q.dept} options={db.departments.filter(isOn).map((d) => [d.code, `${d.short} · ${d.name}`])} />
            <SelectFilter name="prog" label="Program" value={q.prog} options={db.programs.filter(isOn).map((p) => [p.code, p.name])} />
            <SelectFilter name="batch" label="Batch (year of admission)" value={q.batch} options={facets.batches.map((b) => [b, b])} />
            <SelectFilter name="sem" label="Semester" value={q.sem} options={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, 'Semester ' + n])} />
            <SelectFilter name="type" label="Document type" value={q.type} options={db.docTypes.filter(isOn).map((t) => [t.code, t.name])} />
            <SelectFilter name="ay" label="Academic year" value={q.ay} options={facets.years.map((y) => [y, y])} />
            <TextFilter name="from" label="Uploaded from" type="date" value={q.from} />
            <TextFilter name="to" label="Uploaded up to" type="date" value={q.to} />
            {staff && <SelectFilter name="status" label="Status" value={q.status} options={statuses.map((s) => [s, s])} />}
            {custom.map((m) => <TextFilter key={m.key} name={'x_' + m.key} label={m.label} value={q['x_' + m.key]} />)}
          </div>
          <div className="filters-actions">
            <button className="btn btn-primary"><Icon name="search" />Search</button>
            <button type="button" className="btn btn-light" onClick={() => go({})}>Reset</button>
          </div>
        </div>
      </form>

      <div className="card">
        <div className="resbar">
          <span>{summary}</span>
          <span className="resbar-right">
            <span className="chips">
              {active.map((k) => (
                <span className="chip" key={k}>
                  {labelOf(k)}: {valueOf(k, q[k])}
                  <button type="button" aria-label={'Remove filter ' + labelOf(k)} onClick={() => go(without(k))}><Icon name="x" /></button>
                </span>
              ))}
            </span>
            <span className="seg" role="group" aria-label="View">
              <button type="button" aria-pressed={view === 'docs'} onClick={() => go(q, { v: 'docs' })}>Documents</button>
              <button type="button" aria-pressed={view === 'students'} onClick={() => go(q, { v: 'students' })}>Students</button>
            </span>
          </span>
        </div>

        {view === 'docs' && rows.length > 0 && (
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr>{heads.map(([k, label]) => sortHead(k, label))}<th /></tr></thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="click" tabIndex={0} onClick={() => navigate('/doc/' + d.id)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) navigate('/doc/' + d.id); }}>
                    <td><DocWhat doc={d} /></td>
                    <td><DocWho doc={d} /></td>
                    <td>{(deptOf(d.dept) || {}).short || 'All'}</td>
                    <td>{progShort(d.prog) || '–'}</td>
                    <td className="tnum">{d.batch || '–'}</td>
                    <td className="tnum">{d.sem || '–'}</td>
                    <td className="tnum">{dmy(d.uploaded)}</td>
                    {staff && <td><StatusBadge status={d.status} /></td>}
                    <td><span className="rowacts"><Link className="btn btn-sm btn-outline" to={'/doc/' + d.id} onClick={(e) => e.stopPropagation()}>View</Link></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view === 'students' && studentRows.length > 0 && (
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>Student</th><th>Email</th><th>Dept</th><th>Batch</th><th className="num">{active.length ? 'Matching documents' : 'Documents'}</th><th>Grade cards</th><th /></tr></thead>
              <tbody>
                {studentRows.map((g) => {
                  const student = g.register;
                  const due = student ? semestersDue(student) : 0;
                  const have = student ? g.gradeCards.filter((sem) => sem <= due).length : 0;
                  return (
                    <tr key={g.usn} className="click" tabIndex={0} onClick={() => navigate('/student/' + encodeURIComponent(g.usn))}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) navigate('/student/' + encodeURIComponent(g.usn)); }}>
                      <td><strong>{student ? student.name : g.name}</strong><span className="sub mono">{g.usn}</span></td>
                      <td>{student ? student.email : <span className="muted">not in the register</span>}</td>
                      <td>{(deptOf(g.dept) || {}).short || '–'}</td>
                      <td className="tnum">{g.batch || '–'}</td>
                      <td className="num">{num(g.docs)}</td>
                      <td>
                        {due > 0 ? <>{have} of {due}{have < due && <>{' '}<span className="badge badge-warn badge-plain">{due - have} {staff ? 'missing' : 'not available'}</span></>}</> : '–'}
                      </td>
                      <td><span className="rowacts"><Link className="btn btn-sm btn-outline" to={'/student/' + encodeURIComponent(g.usn)} onClick={(e) => e.stopPropagation()}>Open file</Link></span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 0
          ? <Pager total={total} page={page} size={PAGE_SIZE} onPage={(p) => { go(q, { p }); window.scrollTo(0, 0); }} />
          : (data || error) && (
            <Empty title={error || (view === 'students' ? 'No students match these filters' : active.length ? 'No documents match these filters' : 'No documents yet')}>
              {active.length > 0 && <><p>Check the USN or remove a filter and try again.</p>
              <button type="button" className="btn btn-light" onClick={() => go({})}>Clear all filters</button></>}
            </Empty>
          )}
      </div>
      {view === 'docs' && page === 1 && q.kw && <Similar key={params.toString()} query={new URLSearchParams(q).toString()} />}
    </>
  );
}
