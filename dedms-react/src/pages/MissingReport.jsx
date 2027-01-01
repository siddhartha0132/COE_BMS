import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty } from '../components/ui';
import { useDB } from '../store/store';
import { useApi } from '../lib/useApi';
import { downloadCsv } from '../lib/csv';
import { deptOf, isOn, typeByCode } from '../lib/lookups';
import { PER_SEMESTER } from '../lib/students';
import { num } from '../lib/format';

const KEYS = ['dept', 'batch', 'sem', 'type'];

/** The students without a grade card, a certificate and so on. What is asked for is in the address, so the assistant can link here. */
export default function MissingReport() {
  const [params, setParams] = useSearchParams();
  const q = Object.fromEntries(KEYS.map((k) => [k, params.get(k) || '']));
  const ask = (values) => setParams({ tab: 'missing', ...values });
  return (
    <>
      <Ask key={KEYS.map((k) => q[k]).join('|')} q={q} onAsk={ask} />
      {q.batch && q.type && <List q={q} />}
    </>
  );
}

function Ask({ q, onAsk }) {
  const db = useDB();
  const [type, setType] = useState(q.type || 'GC');
  const submit = (e) => { e.preventDefault(); onAsk(Object.fromEntries(new FormData(e.currentTarget))); };
  return (
    <form className="toolbar" style={{ padding: '14px 16px 0' }} onSubmit={submit}>
      <label className="inline">Document
        <select name="type" value={type} onChange={(e) => setType(e.target.value)}>{db.docTypes.filter((t) => isOn(t) && t.link === 'student').map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>
      </label>
      {PER_SEMESTER.includes(type) && (
        <label className="inline">Semester
          <select name="sem" defaultValue={q.sem} required><option value="">Select…</option>{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n}>{n}</option>)}</select>
        </label>
      )}
      <label className="inline">Year of admission <input name="batch" type="number" min="1940" max="2100" required defaultValue={q.batch} style={{ width: 92 }} /></label>
      <label className="inline">Department
        <select name="dept" defaultValue={q.dept}><option value="">All</option>{db.departments.filter(isOn).map((d) => <option key={d.code} value={d.code}>{d.short}</option>)}</select>
      </label>
      <button className="btn btn-primary">Show students</button>
    </form>
  );
}

function List({ q }) {
  useDB();
  const { data, error } = useApi('/reports/missing?' + new URLSearchParams(q));
  if (!data) return error ? <Empty title={error} /> : null;
  const { due, students } = data;
  const short = (code) => (deptOf(code) || {}).short || code;
  const what = `${q.dept ? (deptOf(q.dept) || {}).name : 'All departments'}, admitted ${q.batch}: ${q.sem ? `semester ${q.sem} ` : ''}${(typeByCode(q.type) || {}).name} missing`;
  const save = () => downloadCsv(`dedms-missing-${Object.values(q).filter(Boolean).join('-')}.csv`, ['USN', 'Name', 'Department'], students.map((s) => [s.usn, s.name, short(s.dept)]));
  return (
    <>
      <div className="card-h">
        <h2>{what}</h2>
        <span className="pagehead-actions">
          <button type="button" className="btn btn-sm btn-light" onClick={() => window.print()}><Icon name="print" />Print</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={save}><Icon name="download" />Export CSV</button>
        </span>
      </div>
      <p className="hint" style={{ padding: '10px 16px' }}>{num(students.length)} of {num(due)} students who should have it. Counted from the student register. A document waiting for approval is not counted as missing.</p>
      {students.length > 0 && (
        <div className="tablewrap">
          <table className="tbl">
            <thead><tr><th>USN</th><th>Name</th><th>Dept</th></tr></thead>
            <tbody>{students.map((s) => <tr key={s.usn}><td className="mono">{s.usn}</td><td>{s.name}</td><td>{short(s.dept)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
