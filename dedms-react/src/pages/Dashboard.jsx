import { Link } from 'react-router-dom';
import Icon from '../components/Icon';
import { ColChart, HBars } from '../components/Charts';
import { DocLine, PageHead, StatusBadge } from '../components/ui';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { typeOf, userOf } from '../lib/lookups';
import { DAY, MON, bytes, count, num, pad, uniq } from '../lib/format';

export default function Dashboard() {
  const db = useDB();
  const { can } = useSession();
  const now = Date.now();

  const live = db.docs.filter((d) => d.status === 'Approved' || d.status === 'Pending');
  const repo = live.filter((d) => d.status === 'Approved');
  const pending = live.filter((d) => d.status === 'Pending');
  const last30 = live.filter((d) => now - d.uploaded <= 30 * DAY).length;
  const prev30 = live.filter((d) => now - d.uploaded > 30 * DAY && now - d.uploaded <= 60 * DAY).length;
  const delta = prev30 ? Math.round(((last30 - prev30) / prev30) * 100) : null;
  const waitDays = Math.floor((now - Math.min(now, ...pending.map((d) => +d.uploaded))) / DAY);
  const usedKB = db.docs.filter((d) => d.status !== 'Deleted').reduce((a, d) => a + d.sizeKB, 0);
  const pct = (usedKB / (db.settings.capacityGB * 1048576)) * 100;

  const byDept = db.departments
    .map((dp) => ({ l: dp.short, full: dp.name, v: repo.filter((d) => d.dept === dp.code).length }))
    .filter((x) => x.v);
  const wide = repo.filter((d) => !d.dept).length;
  if (wide) byDept.push({ l: 'College-wide', full: 'College-wide documents (circulars)', v: wide });
  byDept.sort((a, b) => b.v - a.v);

  const byBatch = uniq(repo.map((d) => d.batch).filter(Boolean)).sort()
    .map((b) => ({ l: String(b), full: 'Batch admitted in ' + b, v: repo.filter((d) => d.batch === b).length }));
  const byType = db.docTypes
    .map((t) => ({ l: t.name, full: t.name, v: repo.filter((d) => d.type === t.code).length }))
    .filter((x) => x.v).sort((a, b) => b.v - a.v);
  const recent = [...live].sort((a, b) => b.uploaded - a.uploaded).slice(0, 6);

  return (
    <>
      <PageHead title="Dashboard" sub="Digitisation progress across the Examination Section."
        actions={can('upload') && <Link className="btn btn-primary" to="/upload"><Icon name="upload" />Upload documents</Link>} />

      <div className="tiles">
        <Link className="tile" to="/search">
          <span className="tile-l">Documents in repository</span>
          <span className="tile-v">{num(repo.length)}</span>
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
            <span className="tile-v">{num(pending.length)}</span>
            <span className="tile-s">
              {pending.length ? 'oldest waiting ' + (waitDays < 1 ? 'less than a day' : count(waitDays, 'day')) : 'nothing waiting'}
            </span>
          </Link>
        )}
        <div className="tile">
          <span className="tile-l">Storage used</span>
          <span className="tile-v">{bytes(usedKB)}</span>
          <div className="meter" role="img" aria-label={`${pct.toFixed(1)}% of allocated storage used`}>
            <i style={{ width: Math.min(100, pct).toFixed(2) + '%' }} />
          </div>
          <span className="tile-s">{pct < 0.1 ? 'under 0.1' : pct.toFixed(1)}% of {num(db.settings.capacityGB)} GB allocated</span>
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
          <div className="card-h"><h2>Recent uploads</h2><Link className="more" to="/search">View all ›</Link></div>
          <ul className="recent">
            {recent.map((d) => (
              <li key={d.id}>
                <Link to={'/doc/' + d.id}>
                  <span className="datebadge"><b>{pad(d.uploaded.getDate())}</b><i>{MON[d.uploaded.getMonth()]}</i></span>
                  <span className="recent-main">
                    <strong>{typeOf(d).name}{d.sem ? ` · Sem ${d.sem}` : ''}</strong>
                    <span><DocLine doc={d} /> · uploaded by {userOf(d.by).name}</span>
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
