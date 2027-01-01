/* Passwords, sign-in sessions, emailed codes, and the checks every request goes through. */
import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { now } from './db.js';
import { PERMS } from './schema.js';
import { audit } from './util.js';

const scryptAsync = promisify(scrypt);
const SCRYPT = { N: 65536, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const COOKIE = 'dedms_session';
const ABSOLUTE_HOURS = 12;                 // a session ends after this long even if it is in use
const CODE_MINUTES = 10;
const CODE_ATTEMPTS = 5;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const fail = (status, message) => Object.assign(new Error(message), { status });

/* ── Passwords ── */

/** Stored as scrypt$N$r$p$salt$hash. The password itself is never stored. */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, 32, SCRYPT);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scryptAsync(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem });
  return timingSafeEqual(key, expected);
}

/** Returns a message if the password breaks the policy in Settings, or '' if it is acceptable. */
export function passwordProblem(password, policy) {
  if (typeof password !== 'string' || password.length < policy.minLen) return `The password must be at least ${policy.minLen} characters long`;
  if (password.length > 200) return 'The password is too long';
  if (policy.mixed && !(/[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password))) {
    return 'The password needs an upper-case letter, a lower-case letter, a digit and a symbol';
  }
  return '';
}

/** The same policy in words, for whoever has to choose a password. */
const passwordRules = ({ minLen, mixed }) => `At least ${minLen} characters${mixed ? ', with an upper-case letter, a lower-case letter, a digit and a symbol' : ''}`;

/** A password to hand to a new user. It satisfies the default policy and must be changed at first sign-in. */
export function temporaryPassword() {
  const pick = (chars) => chars[randomInt(chars.length)];
  const body = Array.from({ length: 10 }, () => pick('abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789')).join('');
  return `${pick('ABCDEFGHJKLMNPQRSTUVWXYZ')}${pick('abcdefghijkmnpqrstuvwxyz')}${pick('23456789')}${pick('#@%+=')}${body}`;
}

/* ── Who may do what ── */

export function permissionsOf(db, role) {
  if (role === 'super') return Object.fromEntries(PERMS.map((p) => [p, true]));       // cannot be taken away
  const rows = db.all('SELECT perm, allowed FROM role_permissions WHERE role = ?', role);
  return Object.fromEntries(PERMS.map((p) => [p, rows.some((r) => r.perm === p && r.allowed === 1)]));
}

/* ── Emergency account ── */
const EMERGENCY_HOURS = 12;
/** A Super Administrator that ends by itself and needs no emailed code. Only for tools/emergency.js, which runs on the server. */
export async function openEmergency(db, { by, reason }) {
  const at = now();
  const until = new Date(Date.now() + EMERGENCY_HOURS * 3600000).toISOString();
  const email = `emergency-${at.replace(/\D/g, '').slice(0, 14)}@dedms.local`;
  const password = temporaryPassword();
  const { lastInsertRowid } = db.run("INSERT INTO users (name, email, role, password_hash, until) VALUES (?, ?, 'super', ?, ?)", `Emergency (${by})`, email, await hashPassword(password), until);
  audit(db, null, 'Emergency access', { target: `user:${lastInsertRowid}`, detail: `${email} opened by ${by}: ${reason}. Ends ${until}` });
  return { email, password, until };
}
/** May this account be used now? */
export const isActive = (user) => user.active === 1 && !(user.until && user.until <= now());

/** Does this account have to enter an emailed code as well? Its own switch, or the policy in Settings. */
export function needsCode(db, user) {
  if (user.until) return false;                        // the mail server may be what is broken
  const policy = db.setting('security').mfa;
  return user.mfa === 1 || policy === 'all' || (policy === 'staff' && user.role !== 'viewer') || (policy === 'super' && user.role === 'super');
}

/** The account as the portal may see it: no password hash, no lockout counters. */
export function publicUser(db, user) {
  return {
    id: user.id, name: user.name, email: user.email, role: user.role, dept: user.dept, mfa: user.mfa === 1, active: isActive(user),
    mustChangePassword: user.must_change_password === 1, lastLogin: user.last_login, permissions: permissionsOf(db, user.role),
    ...(user.must_change_password === 1 && { passwordRules: passwordRules(db.setting('security')) }),
  };
}

/* ── Sessions ── */

export function startSession(db, res, user, req, config) {
  const token = randomBytes(32).toString('base64url');
  const at = now();
  const { expiryDays, sessionMin } = db.setting('security');
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  db.run('DELETE FROM sessions WHERE last_seen < ? OR created_at < ?', ago(sessionMin * 60000), ago(ABSOLUTE_HOURS * 3600000));       // those nobody came back to
  db.run('INSERT INTO sessions (id, user_id, created_at, last_seen, ip) VALUES (?, ?, ?, ?, ?)', sha256(token), user.id, at, at, req.ip || '');
  db.run('UPDATE users SET last_login = ? WHERE id = ?', at, user.id);
  db.run('DELETE FROM login_failures WHERE user_id = ? AND ip = ?', user.id, req.ip || '');
  // An expired password must be replaced before anything else.
  if (expiryDays > 0) db.run('UPDATE users SET must_change_password = 1 WHERE id = ? AND password_changed_at < ?', user.id, ago(expiryDays * 864e5));
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/' });
}

export function endSession(db, req, res) {
  if (req.sessionId) db.run('DELETE FROM sessions WHERE id = ?', req.sessionId);
  res.clearCookie(COOKIE, { path: '/' });
}

/** Signs out every browser of one account, for example after a password reset or deactivation. */
export const endAllSessions = (db, userId) => db.run('DELETE FROM sessions WHERE user_id = ?', userId);

function readCookie(req, name) {
  const found = String(req.headers.cookie || '').split(';').map((part) => part.trim().split('=')).find(([key]) => key === name);
  return found ? decodeURIComponent(found.slice(1).join('=')) : '';
}

/** Runs on every request: works out who is asking, from the session cookie. Sets req.user or leaves it unset. */
export function loadUser(db) {
  return (req, res, next) => {
    const token = readCookie(req, COOKIE);
    if (!token) return next();
    const id = sha256(token);
    const row = db.get('SELECT s.created_at, s.last_seen, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?', id);
    if (!row) return next();
    const idleLimit = db.setting('security').sessionMin * 60000;
    const stale = Date.now() - Date.parse(row.last_seen) > idleLimit || Date.now() - Date.parse(row.created_at) > ABSOLUTE_HOURS * 3600000;
    if (stale || !isActive(row)) { db.run('DELETE FROM sessions WHERE id = ?', id); return next(); }
    if (Date.now() - Date.parse(row.last_seen) > 5000) db.run('UPDATE sessions SET last_seen = ? WHERE id = ?', now(), id);
    req.sessionId = id;
    req.user = row;
    req.perms = permissionsOf(db, row.role);
    return next();
  };
}

export function requireUser(req, res, next) {
  next(req.user ? undefined : fail(401, 'Sign in to continue'));
}

/** Signed in, and not with a temporary password: that has to be changed before anything else. */
export function requireReady(req, res, next) {
  if (!req.user) return next(fail(401, 'Sign in to continue'));
  return next(req.user.must_change_password === 1 ? fail(403, 'Change your temporary password first') : undefined);
}

export const requirePerm = (perm) => (req, res, next) => requireReady(req, res, (err) => {
  next(err || (req.perms[perm] ? undefined : fail(403, 'Your account is not allowed to do this')));
});

/**
 * Requests that change something must carry the header `X-Requested-With: dedms`, which another website
 * cannot add to a request it tricks the browser into sending. Together with the SameSite cookie this
 * stops cross-site request forgery.
 */
export function requireOwnRequest(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.get('x-requested-with') === 'dedms') return next();
  return next(fail(403, 'This request did not come from the portal'));
}

/* ── Emailed codes ── */

/** Creates a 6-digit code for this sign-in, emails it, and returns the token the browser sends back with the code. */
export async function sendCode(db, user, mailer) {
  const code = String(randomInt(1000000)).padStart(6, '0');
  const challenge = randomBytes(24).toString('base64url');
  db.run('DELETE FROM login_codes WHERE user_id = ? OR expires_at < ?', user.id, now());
  db.run('INSERT INTO login_codes (challenge, user_id, code_hash, expires_at) VALUES (?, ?, ?, ?)',
    sha256(challenge), user.id, sha256(challenge + code), new Date(Date.now() + CODE_MINUTES * 60000).toISOString());
  await mailer.send({
    to: user.email,
    subject: 'Your DEDMS sign-in code',
    text: `Your sign-in code is ${code}. It is valid for ${CODE_MINUTES} minutes. If you did not try to sign in, tell the Examination Section.`,
  });
  return challenge;
}

/** Returns { user, right }: whose code it is, and if it was right. Throws if it has expired; it dies after too many wrong tries. */
export function checkCode(db, challenge, code) {
  const id = sha256(String(challenge || ''));
  const row = db.get('SELECT * FROM login_codes WHERE challenge = ?', id);
  if (!row || row.expires_at < now()) throw fail(401, 'This code has expired. Sign in again to get a new one.');
  if (row.attempts >= CODE_ATTEMPTS) { db.run('DELETE FROM login_codes WHERE challenge = ?', id); throw fail(401, 'Too many wrong codes. Sign in again to get a new one.'); }
  const given = Buffer.from(sha256(String(challenge) + String(code || '')));
  const right = timingSafeEqual(given, Buffer.from(row.code_hash));
  if (!right) {
    db.run('UPDATE login_codes SET attempts = attempts + 1 WHERE challenge = ?', id);
  } else db.run('DELETE FROM login_codes WHERE challenge = ?', id);
  return { user: db.get('SELECT * FROM users WHERE id = ? AND active = 1', row.user_id), right };
}

/* ── Slowing down password guessing ── */

/** At most 20 failed sign-ins from one address in 5 minutes, whatever account they are aimed at. Sign-ins that succeed
    do not count, because a whole office can share one address. No more than that are checked at once, so a burst gains
    nothing: the others wait for their turn. */
export function createLoginThrottle({ limit = 20, minutes = 5 } = {}) {
  const attempts = new Map();               // ip -> timestamps of recent sign-in attempts
  const checking = new Map();               // ip -> those of them without an answer yet, as promises
  return async (req, res, next) => {
    const key = req.ip || 'unknown';
    const inTime = () => (attempts.get(key) || []).filter((t) => Date.now() - t < minutes * 60000);
    const busy = checking.get(key) || checking.set(key, new Set()).get(key);
    while (inTime().length >= limit && busy.size) await Promise.race(busy);
    const recent = inTime();
    if (recent.length >= limit) return next(fail(429, 'Too many sign-in attempts. Wait a few minutes and try again.'));
    const mine = Date.now() + Math.random();           // unique, so that exactly this attempt can be taken back
    recent.push(mine);
    attempts.set(key, recent);
    const answered = new Promise((ok) => {
      res.on('close', () => {
        if (res.writableFinished && res.statusCode < 400) attempts.set(key, (attempts.get(key) || []).filter((t) => t !== mine));
        busy.delete(answered);
        if (!busy.size) checking.delete(key);
        ok();
      });
    });
    busy.add(answered);
    checking.set(key, busy);
    if (attempts.size > 5000) {                        // kept small, but an address at the limit stays blocked
      for (const [ip, times] of attempts) if (times.length < limit || Date.now() - times.at(-1) > minutes * 60000) attempts.delete(ip);
      attempts.set(key, recent);
    }
    return next();
  };
}
