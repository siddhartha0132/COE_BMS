/* Sign-in by email address.
     POST /api/auth/login     email + password. Answers { step: 'done', user } or { step: 'code', challenge, sentTo }.
     POST /api/auth/code      challenge + the emailed 6-digit code.
     POST /api/auth/logout
     POST /api/auth/password  change your own password.
     GET  /api/me             who am I, and what may I do. */
import { Router } from 'express';
import { now } from '../db.js';
import {
  checkCode, createLoginThrottle, endSession, hashPassword, isActive, needsCode, passwordProblem, publicUser,
  requireUser, sendCode, startSession, verifyPassword,
} from '../auth.js';
import { Invalid, audit, email, text } from '../util.js';

const CODES = 5;                      // sent to one account in this many minutes, unless it gets in
const MINUTES = 15;
const WRONG = 'The email address or password is not correct';
const fail = (status, message) => Object.assign(new Error(message), { status });
// Hashing a password takes a moment. Doing the same work for an unknown address keeps the answer time
// the same, so the sign-in page does not reveal which addresses have accounts.
const DUMMY = 'scrypt$65536$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const mask = (address) => { const [name, domain] = address.split('@'); return `${name[0]}${'•'.repeat(Math.max(3, name.length - 1))}@${domain}`; };

export function authRoutes({ db, config, mailer }) {
  const router = Router();
  const loginThrottle = createLoginThrottle();

  /** Too many wrong passwords or codes lock the account for the address they came from, so that a stranger cannot lock its
      owner out. Wrong codes, which only someone with the password can send, and ten times as many tries lock it everywhere. */
  function locked(req, user) {
    const { lockout, lockMinutes } = db.setting('security');
    const n = db.get('SELECT COUNT(*) AS everywhere, SUM(ip = ?) AS here, SUM(is_code) AS codes FROM login_failures WHERE user_id = ? AND at > ?',
      req.ip || '', user.id, new Date(Date.now() - lockMinutes * 60000).toISOString());
    return n.here >= lockout || n.codes >= lockout || n.everywhere >= lockout * 10;
  }
  /** Counts a wrong password or code. Asking for another code does not start over. */
  function failed(req, user, detail, isCode = 0) {
    db.run('INSERT INTO login_failures (user_id, ip, at, is_code) VALUES (?, ?, ?, ?)', user.id, req.ip || '', now(), isCode);
    audit(db, req, locked(req, user) ? 'Account locked' : 'Sign-in failed', { detail, user: null, target: `user:${user.id}` });
  }

  /** Emails a code and returns its challenge. */
  function askForCode(req, user) {
    const target = `user:${user.id}`;
    if (!mailer) {
      audit(db, req, 'Sign-in failed', { detail: `${user.email} (no mail server to send the code)`, user: null, target });
      throw fail(503, 'This account needs an emailed code, and no mail server is set up to send it. SMTP_URL must be set on the server.');
    }
    const since = [new Date(Date.now() - MINUTES * 60000).toISOString(), user.last_login || ''].sort()[1];
    if (db.get("SELECT COUNT(*) AS n FROM audit WHERE target = ? AND action = 'Sign-in code' AND at > ?", target, since).n >= CODES) {
      throw fail(429, `Too many codes were sent to this account. Wait ${MINUTES} minutes and try again.`);
    }
    audit(db, req, 'Sign-in code', { detail: user.email, user: null, target });
    return sendCode(db, user, mailer);
  }

  router.post('/auth/login', loginThrottle, async (req, res) => {
    const address = email(req.body.email);
    const password = text(req.body.password, 'Password', { max: 200 });
    const user = db.get('SELECT * FROM users WHERE email = ?', address);

    if (!user || !isActive(user)) {
      await verifyPassword(password, DUMMY);
      audit(db, req, 'Sign-in failed', { detail: address, user: null });
      throw fail(401, WRONG);
    }
    if (locked(req, user)) {
      throw fail(423, 'This account is locked after too many wrong passwords. Try again later or ask an administrator.');
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      failed(req, user, address);
      throw fail(401, WRONG);
    }

    if (needsCode(db, user)) {
      const challenge = await askForCode(req, user);
      return res.json({ step: 'code', challenge, sentTo: mask(user.email) });
    }
    startSession(db, res, user, req, config);
    audit(db, req, 'Sign in', { detail: 'Email + password', user });
    return res.json({ step: 'done', user: publicUser(db, db.get('SELECT * FROM users WHERE id = ?', user.id)) });
  });

  router.post('/auth/code', loginThrottle, (req, res) => {
    const { user, right } = checkCode(db, req.body.challenge, text(req.body.code, 'Code', { max: 12 }));
    if (!user || locked(req, user)) throw fail(401, WRONG);
    if (!right) { failed(req, user, `${user.email} (wrong code)`, 1); throw fail(401, 'That code is not correct'); }
    startSession(db, res, user, req, config);
    audit(db, req, 'Sign in', { detail: 'Email + password + emailed code', user });
    res.json({ step: 'done', user: publicUser(db, db.get('SELECT * FROM users WHERE id = ?', user.id)) });
  });

  // Development only (OPEN_SIGNIN=true): enter as the first Super Administrator without a password.
  if (config.openSignIn) {
    router.post('/auth/open', (req, res) => {
      const user = db.get("SELECT * FROM users WHERE role = 'super' AND active = 1 ORDER BY id LIMIT 1");
      if (!user) throw fail(503, 'No Super Administrator exists yet. Run: npm run setup');
      startSession(db, res, user, req, config);
      audit(db, req, 'Sign in', { detail: 'Open sign-in (development setting)', user });
      console.warn(`WARNING: open sign-in, without a password, as ${user.email} from ${req.ip}`);
      res.json({ step: 'done', user: publicUser(db, db.get('SELECT * FROM users WHERE id = ?', user.id)) });
    });
  }

  router.post('/auth/logout', (req, res) => {
    if (req.user) audit(db, req, 'Sign out');
    endSession(db, req, res);
    res.json({ ok: true });
  });

  router.post('/auth/password', requireUser, async (req, res) => {
    const current = text(req.body.current, 'Current password', { max: 200 });
    const next = typeof req.body.next === 'string' ? req.body.next.trim() : '';      // as text() does at sign-in
    if (!(await verifyPassword(current, req.user.password_hash))) throw fail(401, 'The current password is not correct');
    const problem = passwordProblem(next, db.setting('security'));
    if (problem) throw new Invalid(problem);
    if (next === current) throw new Invalid('The new password must be different from the current one');
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = ? WHERE id = ?', await hashPassword(next), now(), req.user.id);
    // Every other browser of this account is signed out; this one stays in.
    db.run('DELETE FROM sessions WHERE user_id = ? AND id <> ?', req.user.id, req.sessionId);
    audit(db, req, 'Password changed');
    res.json({ ok: true });
  });

  router.get('/me', requireUser, (req, res) => {
    res.json({ user: publicUser(db, req.user), openSignIn: config.openSignIn });
  });

  return router;
}
