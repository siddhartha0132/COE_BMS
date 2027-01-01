import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { ColChart, HBars } from '../components/Charts';
import { DocLine, Empty, PageHead, StatusBadge } from '../components/ui';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { useApi } from '../lib/useApi';
import { typeOf } from '../lib/lookups';
import { DAY, MON, bytes, count, num, pad, uniq } from '../lib/format';

const Alert = ({ text, to }) => <div className="banner banner-warn" role="alert"><span><Icon name="alert" /> {text}</span>{to && <Link to={to}>Open</Link>}</div>;
/** Only for those who upload: others may not ask for the state of the reading service. */
function ReaderAlert() {
  const { data } = useApi('/read/health');
  return data && !data.ok ? <Alert text={`${data.message}. No scan can be uploaded until it runs.`} /> : null;
}

/** The newest twelve one by one and the rest together, so that decades of old records do not fill the page. */
const latest = (newestFirst, earlier) => [...newestFirst.slice(0, 12), ...(newestFirst.length > 12 ? [{ l: 'Earlier', full: earlier, v: newestFirst.slice(12).reduce((a, x) => a + x.v, 0) }] : [])];

export default function Dashboard() {
  const db = useDB();
  const { can } = useSession();
  const { data, error } = useApi('/dashboard');
  if (!data) return error ? <div className="card"><Empty title={error} /></div> : null;

  const { groups, last30, prev30, recent, usedKB, capacityGB } = data;
  const total = (test) => groups.filter(test).reduce((a, g) => a + g.n, 0);
  const inRepo = (test) => total((g) => g.status === 'Approved' && test(g));
  const pending = total((g) => g.status === 'Pending');
  const delta = prev30 ? Math.round(((last30 - prev30) / prev30) * 100) : null;
  const waitDays = data.oldestPending ? Math.floor((Date.now() - new Date(data.oldestPending)) / DAY) : 0;
  const pct = (usedKB / (capacityGB * 1048576)) * 100;

  const byDept = db.departments.map((dp) => ({ l: dp.short, full: dp.name, v: inRepo((g) => g.dept === dp.code) })).filter((x) => x.v);
  const wide = inRepo((g) => !g.dept);
  if (wide) byDept.push({ l: 'College-wide', full: 'College-wide documents (circulars)', v: wide });
  byDept.sort((a, b) => b.v - a.v);
  const byBatch = latest(uniq(groups.filter((g) => g.batch && g.status === 'Approved').map((g) => g.batch)).sort().reverse()
    .map((b) => ({ l: String(b), full: 'Batch admitted in ' + b, v: inRepo((g) => g.batch === b) })), 'Earlier batches').reverse();
  const byType = db.docTypes.map((t) => ({ l: t.name, full: t.name, v: inRepo((g) => g.type === t.code) })).filter((x) => x.v).sort((a, b) => b.v - a.v);

  const noYear = data.years.filter((y) => !y.ay).reduce((a, y) => a + y.n, 0);
  const byYear = [...latest(data.years.filter((y) => y.ay).map((y) => ({ l: y.ay, full: 'Academic year ' + y.ay, v: y.n })), 'Earlier academic years'),
    ...(noYear ? [{ l: 'No year', full: 'No academic year recorded, such as certificates', v: noYear }] : [])];

  return (
    <>
      <PageHead title="Dashboard" sub="Digitisation progress across the Examination Section."
        actions={can('upload') && <Link className="btn btn-primary" to="/upload"><Icon name="upload" />Upload documents</Link>} />

      {data.alerts.map((a) => <Alert key={a.text} {...a} />)}
      {can('upload') && <ReaderAlert />}

      <div className="tiles">
        <Link className="tile" to="/search">
          <span className="tile-l">Documents in repository</span>
          <span className="tile-v">{num(inRepo(() => true))}</span>
          <span className="tile-s">approved and searchable</span>
        </Link>
        <div className="tile">
          <span className="tile-l">Uploaded in the last 30 days</span>
          <span className="tile-v">{num(last30)}</span>
          <span className="tile-s">
            {delta == null ? 'no uploads in the 30 days before' : (
              <><span className={delta >= 0 ? 'delta-up' : 'delta-down'}>{delta >= 0 ? '▲' : '▼'} {Math.abs(delta)}%</span> vs the previous 30 days</>
            )}
          </span>
        </div>
        {can('approve') && (
          <Link className="tile" to="/approvals">
            <span className="tile-l">Pending approval</span>
            <span className="tile-v">{num(pending)}</span>
            <span className="tile-s">
              {pending ? 'oldest waiting ' + (waitDays < 1 ? 'less than a day' : count(waitDays, 'day')) : 'nothing waiting'}
            </span>
          </Link>
        )}
        <div className="tile">
          <span className="tile-l">Storage used</span>
          <span className="tile-v">{bytes(usedKB)}</span>
          <div className="meter" role="img" aria-label={`${pct.toFixed(1)}% of allocated storage used`}>
            <i style={{ width: Math.min(100, pct).toFixed(2) + '%' }} />
          </div>
          <span className="tile-s">{pct < 0.1 ? 'under 0.1' : pct.toFixed(1)}% of {num(capacityGB)} GB allocated</span>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <div className="card-h"><h2>Documents by department</h2><Link className="more" to="/reports?tab=dept">Open report ›</Link></div>
          <div className="card-b"><HBars items={byDept} unit="documents" labelWidth={92} /></div>
        </div>
        <div className="card">
          <div className="card-h"><h2>Documents by batch (year of admission)</h2><Link className="more" to="/reports?tab=batch">Open report ›</Link></div>
          <div className="card-b"><ColChart items={byBatch} unit="documents" /></div>
        </div>
        <div className="card">
          <div className="card-h"><h2>Documents by type</h2><Link className="more" to="/reports?tab=type">Open report ›</Link></div>
          <div className="card-b"><HBars items={byType} unit="documents" labelWidth={212} /></div>
        </div>
        <div className="card">
          <div className="card-h"><h2>Documents by academic year</h2></div>
          <div className="card-b"><HBars items={byYear} unit="documents" labelWidth={92} /></div>
        </div>
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-h"><h2>Recent uploads</h2><Link className="more" to="/search">View all ›</Link></div>
          {recent.length === 0 && <div className="card-b"><p className="hint">Nothing has been uploaded yet.</p></div>}
          <ul className="recent">
            {recent.map((d) => (
              <li key={d.id}>
                <Link to={'/doc/' + d.id}>
                  <span className="datebadge"><b>{pad(new Date(d.uploaded).getDate())}</b><i>{MON[new Date(d.uploaded).getMonth()]}</i></span>
                  <span className="recent-main">
                    <strong>{typeOf(d).name}{d.sem ? ` · Sem ${d.sem}` : ''}</strong>
                    <span><DocLine doc={d} /> · uploaded by {d.by}</span>
                  </span>
                  <StatusBadge status={d.status} />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}
