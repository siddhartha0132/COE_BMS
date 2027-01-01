/* Administration: user accounts, what each role may do, system settings, and the audit log.
     GET   /api/users                        POST /api/users              PATCH /api/users/:id
     POST  /api/users/:id/reset-password     DELETE /api/users/:id
     GET   /api/users/:id/leaving            GET and POST /api/users/review
     GET   /api/permissions                  PUT  /api/permissions/:role/:perm
     GET   /api/settings                     PUT  /api/settings/:key     POST /api/backup
     GET   /api/status                       what is in order and what is not, for the Settings page
     GET   /api/audit                        GET  /api/audit/actions */
import { Router } from 'express';
import { endAllSessions, hashPassword, permissionsOf, publicUser, requirePerm, temporaryPassword } from '../auth.js';
import { PERMS } from '../schema.js';
import { Invalid, audit, choice, email, flag, paging, text, whole } from '../util.js';
import { idOf, limitedTo, visible } from './documents.js';

const fail = (status, message) => Object.assign(new Error(message), { status });
const ROLE_NAME = { super: 'Super Administrator', admin: 'Administrator / Uploader', viewer: 'Viewer' };

export function adminRoutes({ db, backup, changed, watch, mailer }) {
  const router = Router();
  const userById = (id) => db.get('SELECT * FROM users WHERE id = ?', Number(id)) || (() => { throw fail(404, 'No such user'); })();
  const department = (value) => {
    if (!value) return '';
    if (!db.get('SELECT 1 AS x FROM departments WHERE code = ?', value)) throw new Invalid('That department is not in Masters');
    return value;
  };
  const otherSupers = (id) => db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'super' AND active = 1 AND until IS NULL AND id <> ?", id).n;

  /* ── Users ── */
  router.get('/users', requirePerm('users'), (req, res) => {
    res.json(db.all('SELECT * FROM users ORDER BY name').map((u) => publicUser(db, u)));
  });

  /** Every account, what it may do, and what somebody who reviews them has to look at. */
  const review = () => {
    const halfYear = new Date(Date.now() - 182 * 864e5).toISOString();
    const did = (column, at) => new Map(db.all(`SELECT ${column} AS id, COUNT(*) AS n FROM documents WHERE ${at} >= ? GROUP BY ${column}`, halfYear).map((r) => [r.id, r.n]));
    const [uploads, approvals] = [did('uploaded_by', 'uploaded_at'), did('approved_by', 'approved_at')];
    return db.all('SELECT * FROM users ORDER BY name').map((u) => {
      const { active } = publicUser(db, u);
      const idle = Math.floor((Date.now() - Date.parse(u.last_login || u.created_at)) / 864e5);
      const dormant = active && idle >= 90;
      return {
        id: u.id, name: u.name, email: u.email, role: u.role, dept: u.dept, active, created: u.created_at, lastLogin: u.last_login,
        may: PERMS.filter((p) => permissionsOf(db, u.role)[p]), uploads: uploads.get(u.id) || 0, approvals: approvals.get(u.id) || 0,
        flags: [active && !u.last_login && 'Never signed in', dormant && u.last_login && `Not signed in for ${idle} days`, dormant && u.role === 'super' && 'Dormant, and may do everything'].filter(Boolean),
      };
    });
  };
  router.get('/users/review', requirePerm('users'), (req, res) => res.json({
    accounts: review(), last: db.get("SELECT a.at, a.detail, COALESCE(u.name, a.actor) AS by FROM audit a LEFT JOIN users u ON u.id = a.user_id WHERE a.action = 'Access review' ORDER BY a.id DESC LIMIT 1") || null,
  }));
  router.post('/users/review', requirePerm('users'), (req, res) => {
    const note = text(req.body.note, 'What was decided', { max: 1000 });
    const all = review();
    audit(db, req, 'Access review', { detail: `${all.length} accounts, ${all.filter((a) => a.flags.length).length} to look at. ${note}` });
    res.json({ ok: true });
  });
  /** What somebody who is about to be deactivated leaves behind. Nothing is assigned to a person, so nothing has to be handed over. */
  router.get('/users/:id/leaving', requirePerm('users'), (req, res) => {
    const user = userById(req.params.id);
    const uploads = (status) => db.get('SELECT COUNT(*) AS n FROM documents WHERE uploaded_by = ? AND status = ?', user.id, status).n;
    const others = db.all('SELECT role FROM users WHERE active = 1 AND until IS NULL AND id <> ?', user.id);
    res.json({ waiting: uploads('Pending'), rejected: uploads('Rejected'), approvers: others.filter((u) => permissionsOf(db, u.role).approve).length, alerts: db.setting('alerts').email === user.email.toLowerCase() });
  });

  router.post('/users', requirePerm('users'), async (req, res) => {
    const values = {
      name: text(req.body.name, 'Full name', { max: 120 }), email: email(req.body.email),
      role: choice(req.body.role, 'Role', Object.keys(ROLE_NAME)), dept: department(req.body.dept), mfa: flag(req.body.mfa),
    };
    if (db.get('SELECT 1 AS x FROM users WHERE email = ?', values.email)) throw fail(409, `${values.email} already has an account`);
    const password = temporaryPassword();
    const { lastInsertRowid } = db.run('INSERT INTO users (name, email, role, dept, mfa, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
      values.name, values.email, values.role, values.dept, values.mfa, await hashPassword(password));
    audit(db, req, 'User change', { target: `user:${lastInsertRowid}`, detail: `Created user ${values.email} (${ROLE_NAME[values.role]})` });
    // The temporary password is shown to the administrator once, to pass on. It is not stored in readable form.
    res.status(201).json({ user: publicUser(db, userById(lastInsertRowid)), temporaryPassword: password });
  });

  router.patch('/users/:id', requirePerm('users'), (req, res) => {
    const user = userById(req.params.id);
    const b = req.body;
    const next = {
      name: 'name' in b ? text(b.name, 'Full name', { max: 120 }) : user.name,
      email: 'email' in b ? email(b.email) : user.email,
      role: 'role' in b ? choice(b.role, 'Role', Object.keys(ROLE_NAME)) : user.role,
      dept: 'dept' in b ? department(b.dept) : user.dept,
      mfa: 'mfa' in b ? flag(b.mfa) : user.mfa,
      active: 'active' in b ? flag(b.active) : user.active,
    };
    if (user.id === req.user.id && (next.active !== 1 || next.role !== user.role)) throw fail(403, 'You cannot deactivate your own account or change your own role');
    if (user.role === 'super' && user.active === 1 && (next.role !== 'super' || next.active !== 1) && otherSupers(user.id) === 0) {
      throw fail(409, 'This is the only Super Administrator. Make another one first.');
    }
    if (next.email !== user.email.toLowerCase() && db.get('SELECT 1 AS x FROM users WHERE email = ? AND id <> ?', next.email, user.id)) {
      throw fail(409, `${next.email} already has an account`);
    }
    db.run('UPDATE users SET name = ?, email = ?, role = ?, dept = ?, mfa = ?, active = ? WHERE id = ?',
      next.name, next.email, next.role, next.dept, next.mfa, next.active, user.id);
    // A change of role or a deactivation takes effect at once, not at the next sign-in.
    if (next.active !== 1 || next.role !== user.role) endAllSessions(db, user.id);
    const what = next.active !== user.active ? (next.active ? 'Activated' : 'Deactivated') : 'Edited';
    audit(db, req, 'User change', { target: `user:${user.id}`, detail: `${what} user ${next.email} (${ROLE_NAME[next.role]})` });
    res.json(publicUser(db, userById(user.id)));
  });

  router.post('/users/:id/reset-password', requirePerm('users'), async (req, res) => {
    const user = userById(req.params.id);
    // It signs the account out everywhere, so the page with the temporary password would be gone at once.
    if (user.id === req.user.id) throw fail(403, 'You cannot reset your own password. Use Change password at the top of the page.');
    const password = temporaryPassword();
    db.run('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?', await hashPassword(password), user.id);
    db.run('DELETE FROM login_failures WHERE user_id = ?', user.id);
    endAllSessions(db, user.id);
    audit(db, req, 'User change', { target: `user:${user.id}`, detail: `Reset password for ${user.email}` });
    res.json({ temporaryPassword: password });
  });

  // Only an account that has filed or approved nothing can go; otherwise its documents would lose their uploader.
  router.delete('/users/:id', requirePerm('users'), (req, res) => {
    const user = userById(req.params.id);
    if (user.id === req.user.id) throw fail(403, 'You cannot delete your own account');
    if (user.role === 'super' && user.active === 1 && otherSupers(user.id) === 0) throw fail(409, 'This is the only Super Administrator. Make another one first.');
    if (db.get('SELECT 1 AS x FROM documents WHERE ? IN (uploaded_by, approved_by, checked_by) LIMIT 1', user.id)) throw fail(409, `${user.name} has uploaded or approved documents. Deactivate the account instead.`);
    db.run('DELETE FROM users WHERE id = ?', user.id);
    audit(db, req, 'User change', { target: `user:${user.id}`, detail: `Deleted user ${user.email} (${ROLE_NAME[user.role]})` });
    res.json({ ok: true });
  });

  /* ── What each role may do ── */
  const matrix = () => {
    const rows = db.all('SELECT role, perm, allowed FROM role_permissions');
    return Object.fromEntries(Object.keys(ROLE_NAME).map((role) => [role, Object.fromEntries(PERMS.map((perm) => [
      perm, role === 'super' || rows.some((r) => r.role === role && r.perm === perm && r.allowed === 1),
    ]))]));
  };
  router.get('/permissions', requirePerm('users'), (req, res) => res.json(matrix()));

  router.put('/permissions/:role/:perm', requirePerm('users'), (req, res) => {
    const role = choice(req.params.role, 'Role', ['admin', 'viewer']);          // Super Administrator always has everything
    const perm = choice(req.params.perm, 'Permission', PERMS);
    const allowed = flag(req.body.allowed);
    db.run('INSERT INTO role_permissions (role, perm, allowed) VALUES (?, ?, ?) ON CONFLICT(role, perm) DO UPDATE SET allowed = excluded.allowed', role, perm, allowed);
    audit(db, req, 'Permission change', { detail: `${ROLE_NAME[role]}: ${perm} ${allowed ? 'allowed' : 'removed'}` });
    res.json(matrix());
  });

  /* ── Settings ── */
  const SETTINGS = {
    alerts: (b) => ({ email: b.email ? email(b.email) : '', diskGB: whole(b.diskGB, 'Free disk space', { max: 1000000 }) }),
    security: (b) => ({
      minLen: whole(b.minLen, 'Minimum password length', { min: 8, max: 64 }), mixed: Boolean(flag(b.mixed)),
      expiryDays: whole(b.expiryDays, 'Password expiry', { max: 3650 }), lockout: whole(b.lockout, 'Failed attempts before lock', { min: 3, max: 20 }),
      lockMinutes: whole(b.lockMinutes ?? 15, 'Lock duration', { min: 1, max: 1440 }),
      mfa: choice(b.mfa, 'Multi-factor authentication', ['off', 'super', 'staff', 'all']), sessionMin: whole(b.sessionMin, 'Session timeout', { min: 5, max: 720 }),
      selfApproval: Boolean(flag(b.selfApproval)),
    }),
    storage: (b) => ({ mode: b.mode === 'onprem' ? b.mode : (() => { throw new Invalid('Cloud storage is not connected. Only on-premise storage is available.'); })(), capacityGB: whole(b.capacityGB, 'Capacity', { min: 1, max: 1000000 }) }),
    backup: (b) => {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(b.time))) throw new Invalid('Backup time must look like 23:00');
      return { time: b.time, keepDaily: whole(b.keepDaily, 'Daily backups kept', { min: 1, max: 3650 }), keepMonthly: whole(b.keepMonthly, 'Monthly backups kept', { min: 0, max: 600 }) };
    },
  };
  router.get('/status', requirePerm('storage'), async (req, res) => res.json({ signals: await watch.signals(), recent: watch.recent(), mail: Boolean(mailer) }));
  router.get('/settings', requirePerm('storage'), (req, res) => {
    res.json({ ...Object.fromEntries(Object.keys(SETTINGS).map((key) => [key, db.setting(key)])), lastBackup: backup.last(), usedKB: changed.usedKB() });
  });
  router.put('/settings/:key', requirePerm('storage'), (req, res) => {
    const read = SETTINGS[req.params.key];
    if (!read) throw fail(404, 'Not found');
    const value = read(req.body);
    const old = db.setting(req.params.key);
    const differ = Object.keys(value).filter((k) => value[k] !== old[k]).map((k) => `${k} "${old[k] ?? ''}" → "${value[k]}"`);
    db.run('UPDATE settings SET value = ? WHERE key = ?', JSON.stringify(value), req.params.key);
    audit(db, req, 'Settings change', { detail: `${req.params.key} settings: ${differ.join(', ') || 'nothing changed'}` });
    res.json(value);
  });

  router.post('/backup', requirePerm('storage'), async (req, res) => {
    const { ok, detail } = await backup.run(req);
    if (!ok) throw fail(503, `The backup failed: ${detail}`);
    res.json(backup.last());
  });

  /* ── Audit log (read only) ── */
  router.get('/audit', requirePerm('audit'), (req, res) => {
    const { size, page, offset } = paging(req.query, 20);
    const where = [];
    const params = [];
    if (req.query.user === 'system') where.push('a.user_id IS NULL');
    else if (req.query.user) { where.push('a.user_id = ?'); params.push(Number(req.query.user) || 0); }
    if (req.query.action === 'opened') where.push("a.action IN ('View', 'Download', 'Print', 'Ask')");
    else if (req.query.action) { where.push('a.action = ?'); params.push(String(req.query.action)); }
    if (req.query.target) { where.push('a.target = ?'); params.push(String(req.query.target)); }
    if (req.query.about) {                             // a document, or a student: then every document of theirs, and where the USN itself is named
      const about = String(req.query.about).trim().toUpperCase();
      const ids = db.all('SELECT id FROM documents WHERE usn = ? LIMIT 200', about).map((d) => idOf(d.id));
      // Only a question to the assistant names a document in its details that it is not about or that is not a version of one of these.
      where.push(`(a.target IN (${[about, ...ids].map(() => '?').join(', ')}) OR instr(upper(a.detail), ?)${ids.length ? ` OR (a.action = 'Ask' AND (${ids.map(() => 'instr(a.detail, ?)').join(' OR ')}))` : ''})`);
      params.push(about, ...ids, about, ...ids);
    }
    const days = Number(req.query.days);
    if (days > 0) { where.push('a.at >= ?'); params.push(new Date(Date.now() - days * 864e5).toISOString()); }
    if (limitedTo(req.user)) {                         // what happened to documents it may see, and what else its own people did
      const { where: seen, params: values } = visible(req);
      where.push(`CASE WHEN a.target LIKE 'DOC-%' THEN EXISTS (SELECT 1 FROM documents d WHERE d.id = CAST(substr(a.target, 5) AS INTEGER) AND ${seen.join(' AND ')}) ELSE u.dept = ? AND u.role <> 'super' END`);
      params.push(...values, limitedTo(req.user));
    }
    const sql = `FROM audit a LEFT JOIN users u ON u.id = a.user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
    res.json({
      total: db.get(`SELECT COUNT(*) AS n ${sql}`, ...params).n,
      page, size,
      entries: db.all(`SELECT a.id, a.at, a.user_id AS userId, a.actor, a.action, a.target, a.detail, a.ip, u.name, u.role
                       ${sql} ORDER BY a.id DESC LIMIT ? OFFSET ?`, ...params, size, offset),
    });
  });
  router.get('/audit/actions', requirePerm('audit'), (req, res) => {
    res.json(db.all('SELECT DISTINCT action FROM audit ORDER BY action').map((r) => r.action));
  });

  return router;
}
