import { Link, useParams } from 'react-router-dom';
import Icon from '../components/Icon';
import { Empty, PageHead, StatusBadge } from '../components/ui';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { useApi } from '../lib/useApi';
import { deptOf, isOn, progOf, typeByCode } from '../lib/lookups';
import { PER_SEMESTER, gradeCardsFiled, semestersDue, semestersTotal, sortIntoFile } from '../lib/students';
import { dmy, num } from '../lib/format';

/** One student's documents, segregated by semester and by type, with the gaps shown. */
export default function StudentFile() {
  const db = useDB();
  const { usn } = useParams();
  const { can } = useSession();
  const { data: found } = useApi('/documents?' + new URLSearchParams({ student: usn, size: 200 }));
  const register = useApi('/students/' + encodeURIComponent(usn));
  if (!found || !(register.data || register.error)) return null;
  // Someone missing from the register can still have documents that were accepted by hand.
  const student = register.data || found.documents[0];

  if (!student) {
    return (
      <div className="card">
        <Empty title="Student not found">
          <p>No student with USN {usn} is in the register, and no document carries it.</p>
          <Link className="btn btn-primary" to="/search?view=students">Back to students</Link>
        </Empty>
      </div>
    );
  }

  const staff = can('upload') || can('approve');
  const docs = found.documents.filter((d) => d.status !== 'Rejected');
  const { bySem, single } = sortIntoFile(docs);
  const total = semestersTotal(student);
  const due = semestersDue(student);
  const cards = gradeCardsFiled(student, docs);
  const graduated = total > 0 && due === total;
  const start = (sem) => student.batch + Math.floor((sem - 1) / 2);
  const year = (sem) => `${start(sem)}-${String((start(sem) + 1) % 100).padStart(2, '0')}`;
  const onceTypes = db.docTypes.filter((t) => isOn(t) && t.link === 'student' && !PER_SEMESTER.includes(t.code));
  // Only these are expected in every finished student's file; other types are optional.
  const expectedOnce = ['PDC', 'DC'];
  const absent = staff ? 'Missing' : 'Not available';

  const filed = (doc) => (
    <span className="slot">
      <Link to={'/doc/' + doc.id}>View</Link>
      <span className="muted tnum">{dmy(doc.uploaded)}</span>
      {doc.status !== 'Approved' && <StatusBadge status={doc.status} />}
    </span>
  );
  const missing = <span className="badge badge-warn"><Icon name="alert" />{absent}</span>;
  const none = (text) => <span className="slot-none">{text}</span>;

  return (
    <>
      <PageHead title={student.name}
        sub={<><span className="mono">{student.usn}</span> · {register.data ? student.email || 'no email in the register' : 'not in the student register'}</>}
        crumb={<><Link to="/search">Search</Link> › <Link to="/search?view=students">Students</Link> › {student.usn}</>}
        actions={can('upload') && <Link className="btn btn-primary" to="/upload"><Icon name="upload" />Upload documents</Link>} />

      <div className="tiles">
        <div className="tile"><span className="tile-l">Department / Branch</span><span className="tile-v" style={{ fontSize: 20 }}>{(deptOf(student.dept) || {}).short || student.dept}</span><span className="tile-s">{(deptOf(student.dept) || {}).name}</span></div>
        <div className="tile"><span className="tile-l">Program and batch</span><span className="tile-v" style={{ fontSize: 20 }}>{(progOf(student.prog) || {}).short || student.prog} · {student.batch}</span><span className="tile-s">{graduated ? 'course completed' : total ? `${due} of ${total} semesters completed` : 'research program'}</span></div>
        <div className="tile"><span className="tile-l">Grade cards filed</span><span className="tile-v">{cards.filed} of {cards.due}</span><span className="tile-s">{cards.filed === cards.due ? 'one for every completed semester' : `${num(cards.due - cards.filed)} ${staff ? 'missing' : 'not available yet'}`}</span></div>
        <div className="tile"><span className="tile-l">Documents in the file</span><span className="tile-v">{num(docs.length)}</span><span className="tile-s">{staff ? `${num(docs.filter((d) => d.status === 'Pending').length)} awaiting approval` : 'approved documents'}</span></div>
      </div>

      <div className="stack">
        {total > 0 && (
          <div className="card">
            <div className="card-h"><h2>Semester documents</h2><span className="hint">One grade card is expected for every completed semester.</span></div>
            <div className="tablewrap">
              <table className="tbl">
                <thead><tr><th>Semester</th><th>Academic year</th>{PER_SEMESTER.map((code) => <th key={code}>{(typeByCode(code) || {}).name || code}</th>)}</tr></thead>
                <tbody>
                  {Array.from({ length: total }, (_, i) => i + 1).map((sem) => {
                    const slot = bySem.get(sem) || {};
                    return (
                      <tr key={sem}>
                        <td><strong>Semester {sem}</strong></td>
                        <td className="tnum">{year(sem)}</td>
                        {PER_SEMESTER.map((code) => (
                          <td key={code}>
                            {slot[code] ? filed(slot[code]) : sem > due ? none('Not due yet') : code === 'GC' ? missing : none('–')}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="card">
          <div className="card-h"><h2>Certificates and records</h2></div>
          <div className="tablewrap">
            <table className="tbl">
              <thead><tr><th>Document</th><th>In the file</th></tr></thead>
              <tbody>
                {onceTypes.map((t) => (
                  <tr key={t.code}>
                    <td><strong>{t.name}</strong></td>
                    <td>{single[t.code] ? filed(single[t.code]) : expectedOnce.includes(t.code) ? (graduated ? missing : none('Not due yet')) : none('–')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
