/* Sign-in by email address.
     POST /api/auth/login     email + password. Answers { step: 'done', user } or { step: 'code', challenge, sentTo }.
     POST /api/auth/code      challenge + the emailed 6-digit code.
     POST /api/auth/logout
     POST /api/auth/password  change your own password.
     GET  /api/me             who am I, and what may I do. */
import { Router } from 'express';
import { now } from '../db.js';
import {
  checkCode, createLoginThrottle, endSession, hashPassword, needsCode, passwordProblem, publicUser,
  requireUser, sendCode, startSession, verifyPassword,
} from '../auth.js';
import { Invalid, audit, email, text } from '../util.js';

const WRONG = 'The email address or password is not correct';
const fail = (status, message) => Object.assign(new Error(message), { status });
// Hashing a password takes a moment. Doing the same work for an unknown address keeps the answer time
// the same, so the sign-in page does not reveal which addresses have accounts.
const DUMMY = 'scrypt$65536$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
const mask = (address) => { const [name, domain] = address.split('@'); return `${name[0]}${'•'.repeat(Math.max(3, name.length - 1))}@${domain}`; };

export function authRoutes({ db, config, mailer }) {
  const router = Router();
  const loginThrottle = createLoginThrottle();

  router.post('/auth/login', loginThrottle, async (req, res) => {
    const address = email(req.body.email);
    const password = text(req.body.password, 'Password', { max: 200 });
    const user = db.get('SELECT * FROM users WHERE email = ?', address);

    if (!user || user.active !== 1) {
      await verifyPassword(password, DUMMY);
      audit(db, req, 'Sign-in failed', { detail: address, user: null });
      throw fail(401, WRONG);
    }
    if (user.locked_until && user.locked_until > now()) {
      throw fail(423, 'This account is locked after too many wrong passwords. Try again later or ask an administrator.');
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      const policy = db.setting('security');
      const failed = user.failed_logins + 1;
      const lock = failed >= policy.lockout ? new Date(Date.now() + policy.lockMinutes * 60000).toISOString() : null;
      db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', lock ? 0 : failed, lock, user.id);
      audit(db, req, lock ? 'Account locked' : 'Sign-in failed', { detail: address, user: null, target: `user:${user.id}` });
      throw fail(401, WRONG);
    }

    if (needsCode(db, user)) {
      const challenge = await sendCode(db, user, mailer);
      return res.json({ step: 'code', challenge, sentTo: mask(user.email) });
    }
    startSession(db, res, user, req, config);
    audit(db, req, 'Sign in', { detail: 'Email + password', user });
    return res.json({ step: 'done', user: publicUser(db, db.get('SELECT * FROM users WHERE id = ?', user.id)) });
  });

  router.post('/auth/code', loginThrottle, (req, res) => {
    const user = checkCode(db, req.body.challenge, text(req.body.code, 'Code', { max: 12 }));
    if (!user) throw fail(401, WRONG);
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
    const next = typeof req.body.next === 'string' ? req.body.next : '';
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
