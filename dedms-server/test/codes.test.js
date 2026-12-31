/* The emailed code: never without a way to send it, and no more guesses by asking for another one. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../src/util.js';
import { PASSWORD, start } from './helper.js';

const WHO = 'coe@college.example';
const codeIn = (mail) => mail.at(-1).text.match(/\b(\d{6})\b/)[1];
const wrongFor = (mail) => (codeIn(mail) === '999999' ? '888888' : '999999');
const logged = (s, action) => s.db.all('SELECT target, detail, user_id FROM audit WHERE action = ? ORDER BY id', action).map((r) => ({ ...r }));
/** An account that needs a code, and a browser that has just given the right password. */
async function asked(t) {
  const s = await start(t);
  const id = s.addUser(WHO, 'super');
  const b = s.browser();
  const guess = async (code) => b.post('/auth/code', { challenge: (await b.signIn(WHO)).body.challenge, code: code || wrongFor(s.mail) });
  return { ...s, id, b, guess };
}

test('without a way to send the code, an account that needs one is refused, and others are not', async (t) => {
  const s = await start(t, { mailer: null });
  s.addUser(WHO, 'super');
  s.addUser('own@college.example', 'viewer', { mfa: 1 });
  s.addUser('viewer@college.example', 'viewer');
  for (const who of [WHO, 'own@college.example']) {
    const r = await s.browser().signIn(who);
    assert.equal(r.status, 503);
    assert.match(r.body.error, /SMTP_URL/);
    assert.equal(r.setCookie, '');
  }
  assert.match(logged(s, 'Sign-in failed')[0].detail, /coe@college\.example.*mail server/);
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM login_codes').n, 0);
  assert.equal((await s.browser().signIn(WHO, 'wrong')).status, 401);                              // said only to those who know the password
  assert.equal((await s.browser().signIn('viewer@college.example')).status, 200);
});

test('codes go to the server log only if that is asked for', () => {
  assert.equal(readConfig({}).allowLogMfa, false);
  assert.equal(readConfig({ ALLOW_LOG_MFA: 'yes' }).allowLogMfa, false);
  assert.equal(readConfig({ ALLOW_LOG_MFA: 'true' }).allowLogMfa, true);
});

test('wrong codes count towards locking the account, however many codes are asked for', async (t) => {
  const s = await asked(t);
  for (let i = 0; i < 4; i += 1) assert.equal((await s.guess()).status, 401);                     // each on a new code
  const { challenge } = (await s.b.signIn(WHO)).body;
  assert.equal((await s.b.post('/auth/code', { challenge, code: wrongFor(s.mail) })).status, 401);
  assert.equal((await s.b.post('/auth/code', { challenge, code: codeIn(s.mail) })).status, 401);  // the fifth locked it: the right one is dead too
  assert.equal((await s.b.signIn(WHO)).status, 423);
  assert.equal(logged(s, 'Sign-in failed').length, 4);
  assert.deepEqual(logged(s, 'Sign-in failed')[0], { target: `user:${s.id}`, detail: `${WHO} (wrong code)`, user_id: null });
  assert.equal(logged(s, 'Account locked').length, 1);

  s.db.run('UPDATE users SET last_login = ? WHERE id = ?', new Date().toISOString(), s.id);
  s.db.run('UPDATE login_failures SET at = ?', new Date(Date.now() - 16 * 60000).toISOString());                        // as if the wait were over
  assert.equal((await s.guess()).status, 401);
  assert.equal((await s.b.post('/auth/code', { challenge: (await s.b.signIn(WHO)).body.challenge, code: codeIn(s.mail) })).status, 200);
  assert.equal(s.db.get('SELECT COUNT(*) AS n FROM login_failures WHERE user_id = ?', s.id).n, 0);        // getting in clears the count
});

test('wrong passwords and wrong codes share one count, also when sent together', async (t) => {
  const s = await asked(t);
  await Promise.all([1, 2, 3].map(() => s.browser().signIn(WHO, 'wrong')));
  assert.equal((await s.guess()).status, 401);
  assert.equal((await s.guess()).status, 401);
  assert.equal((await s.b.signIn(WHO)).status, 423);
});

test('a stranger cannot lock somebody else out; wrong codes and very many wrong passwords still lock the account everywhere', async (t) => {
  const s = await start(t, { trustProxy: true });
  const from = async (n, url, body) => { const r = await fetch(s.base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'dedms', 'x-forwarded-for': `10.0.0.${n}` }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const signIn = async (n, email, password = PASSWORD) => (await from(n, '/auth/login', { email, password })).status;
  const guess = async (n, email) => { for (let i = 0; i < 5; i += 1) assert.equal(await signIn(n, email, 'wrong'), 401); };

  const owner = 'owner@college.example';
  s.addUser(owner, 'viewer');
  await guess(1, owner);
  assert.equal(await signIn(1, owner), 423);
  assert.equal(await signIn(2, owner), 200);
  assert.equal(await signIn(1, owner), 423);                                                      // the owner getting in does not free the stranger
  await Promise.all([3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => guess(n, owner)));
  assert.equal(await signIn(2, owner), 423);

  const id = s.addUser(WHO, 'super');
  const { challenge } = (await from(20, '/auth/login', { email: WHO, password: PASSWORD })).body;
  for (let i = 0; i < 5; i += 1) assert.equal((await from(20 + i, '/auth/code', { challenge, code: wrongFor(s.mail) })).status, 401);
  assert.equal(await signIn(30, WHO), 423);                                                       // whoever has the password is no stranger
  const boss = s.browser();
  s.addUser('boss@college.example', 'super');
  await boss.signIn('boss@college.example');
  await boss.post('/auth/code', { challenge: (await boss.signIn('boss@college.example')).body.challenge, code: codeIn(s.mail) });
  assert.equal((await boss.post(`/users/${id}/reset-password`)).status, 200);
  assert.equal(await signIn(30, WHO), 401);                                                       // unlocked, with a new password
});

test('only a few codes are sent to one account in a while, unless they are used', async (t) => {
  const s = await asked(t);
  for (let i = 0; i < 5; i += 1) assert.equal((await s.b.signIn(WHO)).body.step, 'code');
  const more = await s.b.signIn(WHO);
  assert.equal(more.status, 429);
  assert.match(more.body.error, /minutes/);
  assert.equal(s.mail.length, 5);
  assert.equal(logged(s, 'Sign-in code').length, 5);
  assert.equal((await s.browser().signIn(WHO, 'wrong')).status, 401);

  const again = await asked(t);
  for (let i = 0; i < 7; i += 1) {
    const { challenge } = (await again.b.signIn(WHO)).body;
    assert.equal((await again.b.post('/auth/code', { challenge, code: codeIn(again.mail) })).status, 200, `sign-in ${i + 1}`);
  }
});
