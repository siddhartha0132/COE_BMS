import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import { DocWhat, DocWho, Empty, PageHead, Pager, StatusBadge } from '../components/ui';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { deptOf, isOn, progShort, studentByUsn, typeByCode, typeOf } from '../lib/lookups';
import { semestersDue } from '../lib/students';
import { count, dmy, num, uniq } from '../lib/format';

const PAGE_SIZE = 15;
const CORE_FILTERS = ['kw', 'name', 'usn', 'dept', 'prog', 'batch', 'sem', 'type', 'ay', 'status'];
const LABELS = { kw: 'Keyword', name: 'Student name', usn: 'USN', dept: 'Department', prog: 'Program', batch: 'Batch', sem: 'Semester', type: 'Document type', ay: 'Academic year', status: 'Status' };

const SORT_VALUE = {
  type: (d) => typeOf(d).name,
  who: (d) => (d.name || d.title).toLowerCase(),
  dept: (d) => d.dept || '~',
  prog: (d) => d.prog || '~',
  batch: (d) => d.batch || 0,
  sem: (d) => d.sem || 0,
  uploaded: (d) => +d.uploaded,
  status: (d) => d.status,
};

function filterDocs(docs, q, custom) {
  const words = (q.kw || '').toLowerCase().split(/\s+/).filter(Boolean);
  const name = (q.name || '').toLowerCase();
  const usn = (q.usn || '').toLowerCase();
  return docs.filter((d) => {
    if (words.length) {
      const dp = deptOf(d.dept);
      const hay = [d.id, typeOf(d).name, d.name, d.usn, d.title, dp ? `${dp.name} ${dp.short}` : ''].join(' ').toLowerCase();
      if (words.some((w) => !hay.includes(w))) return false;
    }
    if (name && !d.name.toLowerCase().includes(name)) return false;
    if (usn && !d.usn.toLowerCase().includes(usn)) return false;
    if (q.dept && d.dept !== q.dept) return false;
    if (q.prog && d.prog !== q.prog) return false;
    if (q.batch && String(d.batch) !== q.batch) return false;
    if (q.sem && String(d.sem) !== q.sem) return false;
    if (q.type && d.type !== q.type) return false;
    if (q.ay && d.ay !== q.ay) return false;
    if (q.status && d.status !== q.status) return false;
    return custom.every((m) => {
      const want = (q['x_' + m.key] || '').toLowerCase();
      return !want || String((d.extra || {})[m.key] || '').toLowerCase().includes(want);
    });
  });
}

function TextFilter({ name, label, value, placeholder, className }) {
  return (
    <div className={'fld' + (className ? ' ' + className : '')}>
      <label htmlFor={'q_' + name}>{label}</label>
      <input id={'q_' + name} name={name} type="text" defaultValue={value || ''} placeholder={placeholder} />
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

/**
 * Two views of the same search: one row per document, or one row per student (their file).
 * Filters, view, sort order and page number all live in the URL, so a search can be bookmarked
 * and the back button works.
 */
export default function Search() {
  const db = useDB();
  const { can, visibleDocs } = useSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const custom = db.metaFields.filter((m) => !m.core && m.active && m.searchable);
  const filterKeys = [...CORE_FILTERS, ...custom.map((m) => 'x_' + m.key)];
  const q = {};
  filterKeys.forEach((k) => { if (params.get(k)) q[k] = params.get(k); });
  const active = Object.keys(q);

  const view = params.get('view') === 'students' ? 'students' : 'docs';
  const sortKey = SORT_VALUE[params.get('sort')] ? params.get('sort') : 'uploaded';
  const dir = params.get('dir') ? (params.get('dir') === 'asc' ? 1 : -1) : sortKey === 'uploaded' ? -1 : 1;
  const staff = can('upload') || can('approve');

  const all = visibleDocs();
  const value = SORT_VALUE[sortKey];
  const list = filterDocs(all, q, custom).sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return (x < y ? -1 : x > y ? 1 : 0) * dir || b.uploaded - a.uploaded;
  });

  // Student view: one row per student, with how many of the matching documents are theirs.
  const groups = [];
  if (view === 'students') {
    const byUsn = new Map();
    list.forEach((d) => {
      if (!d.usn) return;
      let g = byUsn.get(d.usn);
      if (!g) { g = { usn: d.usn, name: d.name, dept: d.dept, batch: d.batch, docs: 0 }; byUsn.set(d.usn, g); groups.push(g); }
      g.docs += 1;
    });
  }
  const gradeCards = new Map();      // USN -> semesters with a grade card on file
  if (view === 'students') {
    all.forEach((d) => {
      if (d.type !== 'GC' || !d.usn || !d.sem || d.status === 'Rejected') return;
      if (!gradeCards.has(d.usn)) gradeCards.set(d.usn, new Set());
      gradeCards.get(d.usn).add(d.sem);
    });
  }

  const total = view === 'students' ? groups.length : list.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(params.get('page')) || 1));
  const from = (page - 1) * PAGE_SIZE;
  const rows = list.slice(from, from + PAGE_SIZE);
  const studentRows = groups.slice(from, from + PAGE_SIZE);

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
    if (k === 'type') return (typeByCode(v) || {}).name || v;
    return v;
  };

  const batches = uniq(all.map((d) => d.batch).filter(Boolean)).sort().reverse();
  const years = uniq(all.map((d) => d.ay).filter(Boolean)).sort().reverse();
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
    ? <><strong>{count(groups.length, 'student')}</strong> with {active.length ? 'matching documents' : 'documents on file'}</>
    : <><strong>{count(list.length, 'document')}</strong> {active.length ? (list.length === 1 ? 'matches' : 'match') + ' these filters' : staff ? 'in total, all statuses' : 'in the repository'}</>;

  return (
    <>
      <PageHead title="Search documents" sub="Find a record by student, USN, department, batch, semester or document type." />

      {/* The key resets the inputs whenever the filters in the URL change (chip removed, quick find, back button). */}
      <form className="card" style={{ marginBottom: 20 }} onSubmit={onSubmit} key={filterKeys.map((k) => q[k] || '').join('|')}>
        <div className="card-b">
          <div className="filters">
            <TextFilter name="kw" label="Keyword" value={q.kw} placeholder="Any word: name, USN, title, document ID" className="span2" />
            <TextFilter name="name" label="Student name" value={q.name} placeholder="e.g. Sahana" />
            <TextFilter name="usn" label="USN / Register number" value={q.usn} placeholder="e.g. 1BM20CS001" />
            <SelectFilter name="dept" label="Department" value={q.dept} options={db.departments.filter(isOn).map((d) => [d.code, `${d.short} · ${d.name}`])} />
            <SelectFilter name="prog" label="Program" value={q.prog} options={db.programs.filter(isOn).map((p) => [p.code, p.name])} />
            <SelectFilter name="batch" label="Batch (year of admission)" value={q.batch} options={batches.map((b) => [b, b])} />
            <SelectFilter name="sem" label="Semester" value={q.sem} options={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, 'Semester ' + n])} />
            <SelectFilter name="type" label="Document type" value={q.type} options={db.docTypes.filter(isOn).map((t) => [t.code, t.name])} />
            <SelectFilter name="ay" label="Academic year" value={q.ay} options={years.map((y) => [y, y])} />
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
                  const student = studentByUsn(g.usn);
                  const due = student ? semestersDue(student) : 0;
                  const have = student ? [...(gradeCards.get(g.usn) || [])].filter((sem) => sem <= due).length : 0;
                  return (
                    <tr key={g.usn} className="click" tabIndex={0} onClick={() => navigate('/student/' + g.usn)}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) navigate('/student/' + g.usn); }}>
                      <td><strong>{student ? student.name : g.name}</strong><span className="sub mono">{g.usn}</span></td>
                      <td>{student ? student.email : <span className="muted">not in the register</span>}</td>
                      <td>{(deptOf(g.dept) || {}).short || '–'}</td>
                      <td className="tnum">{g.batch || '–'}</td>
                      <td className="num">{num(g.docs)}</td>
                      <td>
                        {due > 0 ? <>{have} of {due}{have < due && <>{' '}<span className="badge badge-warn badge-plain">{due - have} {staff ? 'missing' : 'not available'}</span></>}</> : '–'}
                      </td>
                      <td><span className="rowacts"><Link className="btn btn-sm btn-outline" to={'/student/' + g.usn} onClick={(e) => e.stopPropagation()}>Open file</Link></span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 0
          ? <Pager total={total} page={page} size={PAGE_SIZE} onPage={(p) => { go(q, { p }); window.scrollTo(0, 0); }} />
          : (
            <Empty title={view === 'students' ? 'No students match these filters' : 'No documents match these filters'}>
              <p>Check the USN or remove a filter and try again.</p>
              <button type="button" className="btn btn-light" onClick={() => go({})}>Clear all filters</button>
            </Empty>
          )}
      </div>
    </>
  );
}
