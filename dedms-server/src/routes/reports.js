/* Figures for the dashboard and the reports.
     GET /api/dashboard
     GET /api/reports?days=30      documents counted by department, program, batch and type, and what each user did */
import { Router } from 'express';
import { requirePerm } from '../auth.js';
import { limitedTo, select, visible } from './documents.js';

export function reportRoutes({ db, changed }) {
  const router = Router();
  const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const scope = (req) => (limitedTo(req.user) ? { sql: "AND dept IN (?, '')", params: [req.user.dept] } : { sql: '', params: [] });

  /** One row per combination, so the portal can add them up any way it needs without seeing every document. */
  const groups = (req, since) => {
    const { sql, params } = scope(req);
    return db.all(`SELECT status, dept, prog, batch, type, COUNT(*) AS n, SUM(pages) AS pages, SUM(size_kb) AS sizeKB, SUM(conf) AS conf
                   FROM documents WHERE status IN ('Approved', 'Pending') AND uploaded_at >= ? ${sql} GROUP BY status, dept, prog, batch, type`, since, ...params);
  };
  const saved = (req, key, work) => changed.remember(`${limitedTo(req.user)}|${key}`, work);

  router.get('/dashboard', requirePerm('reports'), (req, res) => {
    const { sql, params } = scope(req);
    const { where, params: seen } = visible(req);
    res.json({
      ...saved(req, 'dashboard', () => {
        const uploads = (from, to) => db.get(`SELECT COUNT(*) AS n FROM documents WHERE status IN ('Approved', 'Pending') AND uploaded_at >= ? AND uploaded_at < ? ${sql}`, from, to, ...params).n;
        return {
          groups: groups(req, ''), last30: uploads(daysAgo(30), '9'), prev30: uploads(daysAgo(60), daysAgo(30)),
          oldestPending: db.get(`SELECT MIN(uploaded_at) AS t FROM documents WHERE status = 'Pending' ${sql}`, ...params).t,
        };
      }),
      recent: select(db, `WHERE ${where.join(' AND ')} AND d.status IN ('Approved', 'Pending') ORDER BY d.id DESC LIMIT 6`, ...seen),
      usedKB: changed.usedKB(), capacityGB: db.setting('storage').capacityGB,
    });
  });

  router.get('/reports', requirePerm('reports'), (req, res) => {
    const days = Number(req.query.days) || 0;
    const since = days > 0 ? daysAgo(days) : '';
    res.json(saved(req, `report${days}`, () => {
      const { sql, params } = scope(req);
      const per = (column) => new Map(db.all(`SELECT ${column} AS id, COUNT(*) AS n FROM documents WHERE status IN ('Approved', 'Pending') AND uploaded_at >= ? ${sql} GROUP BY ${column}`, since, ...params).map((r) => [r.id, r.n]));
      const uploads = per('uploaded_by');
      const approvals = per('approved_by');
      const events = db.all("SELECT user_id AS id, action, COUNT(*) AS n FROM audit WHERE action IN ('View', 'Download', 'Print') AND at >= ? GROUP BY user_id, action", since);
      const did = (id, ...actions) => events.filter((e) => e.id === id && actions.includes(e.action)).reduce((a, e) => a + e.n, 0);
      return {
        groups: groups(req, since),
        students: Object.fromEntries(db.all(`SELECT batch, COUNT(DISTINCT usn) AS n FROM documents WHERE status IN ('Approved', 'Pending') AND usn <> '' AND batch IS NOT NULL AND uploaded_at >= ? ${sql} GROUP BY batch`, since, ...params).map((r) => [r.batch, r.n])),
        users: db.all('SELECT id, name, role, last_login FROM users ORDER BY name').map((u) => ({
          name: u.name, role: u.role, lastLogin: u.last_login, uploads: uploads.get(u.id) || 0, approvals: approvals.get(u.id) || 0, views: did(u.id, 'View'), taken: did(u.id, 'Download', 'Print'),
        })),
      };
    }));
  });
  return router;
}

/** Call after any change to documents: keeps the total size. */
export function changes(db) {
  let used = db.get('SELECT COALESCE(SUM(size_kb), 0) AS n FROM documents').n;
  const figures = new Map();
  const changed = (kb = 0) => { used += kb; };
  changed.usedKB = () => used;
  /** Reuses a figure for twenty times as long as it took to work out: always fresh when small, never a burden when large. */
  changed.remember = (key, work) => {
    const known = figures.get(key);
    if (known && Date.now() < known.until) return known.value;
    const at = Date.now();
    const value = work();
    figures.set(key, { until: Date.now() + (Date.now() - at) * 20, value });
    return value;
  };
  return changed;
}
