import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import logo from '../assets/img/bmsce_logo.jpg';
import Icon from '../components/Icon';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { recordSignIn } from '../store/actions';
import { ROLE, ROLES, needsEmailCode, userByEmail } from '../lib/lookups';

/* TEMPORARY SWITCH. While true, nothing on this page has to be filled in:
   - "Sign in" with an empty form enters as the first active Super Administrator;
   - the emailed-code step may be left blank.
   Set it to false before this page is connected to real accounts. */
const DETAILS_OPTIONAL = true;

/** "anita.rao@college.in" -> "a••••••••@college.in" */
function mask(email) {
  const [name, domain] = email.split('@');
  return name[0] + '•'.repeat(Math.max(3, name.length - 1)) + '@' + domain;
}

/**
 * Sign-in is by email address.
 *   Step 1: email address and password. The account found for the address decides the role.
 *   Step 2: only for accounts with MFA on, a 6-digit code sent to the same address.
 *
 * PROTOTYPE: the password is not checked, no email is sent, and any 6 digits are accepted.
 * While DETAILS_OPTIONAL (above) is true, the form may even be submitted empty.
 * In the live system both steps are calls to the server; nothing here should decide access.
 */
export default function Login() {
  const db = useDB();
  const { signIn } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [awaiting, setAwaiting] = useState(null);     // the account waiting for its emailed code
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const finish = (account, method) => {
    recordSignIn(account.id, method);
    signIn(account.id);
    navigate('/');
  };

  const submitCredentials = (e) => {
    e.preventDefault();
    setInfo('');
    if (DETAILS_OPTIONAL && !email.trim()) {
      const fallback = db.users.find((u) => u.role === 'super' && u.active) || db.users.find((u) => u.active);
      if (fallback) { finish(fallback, 'No details entered (temporary open sign-in)'); return; }
    }
    const account = userByEmail(email);
    // One message for "no such address" and "wrong password", so the form does not reveal who has an account.
    if (!account) { setError('The email address or password is not correct.'); return; }
    if (!account.active) { setError('This account has been deactivated. Contact the Examination Section.'); return; }
    setError('');
    if (needsEmailCode(account)) { setAwaiting(account); setCode(''); return; }
    finish(account, 'Email + password');
  };

  const submitCode = (e) => {
    e.preventDefault();
    const skipped = DETAILS_OPTIONAL && code === '';
    if (!skipped && !/^\d{6}$/.test(code)) { setError('Enter the 6-digit code from the email.'); return; }
    finish(awaiting, skipped ? 'Email + password, code step skipped (temporary)' : 'Email + password + emailed code');
  };

  const forgot = () => {
    setError('');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError('Enter your email address first, then choose “Forgot password?”.'); return; }
    setInfo(`If ${email.trim()} has an account, a link to reset the password has been sent to it.`);
  };
  const startOver = () => { setAwaiting(null); setCode(''); setError(''); setInfo(''); setPassword(''); };

  // Prototype only: one sample account per role, so the demo can be entered without knowing an address.
  const samples = ROLES.map((r) => db.users.find((u) => u.role === r && u.active)).filter(Boolean);

  return (
    <div className="login">
      <div className="login-bar"><div className="container"><img src={logo} alt="B.M.S. College of Engineering" /></div></div>
      <div className="login-band"><div className="container">Office of the Controller of Examinations</div></div>
      <div className="login-main">
        <div className="login-card">
          <h1>Digital Examination Document Management System</h1>

          {!awaiting ? (
            <>
              <p>Sign in with your email address.</p>
              <form onSubmit={submitCredentials}>
                {error && <div className="banner banner-bad" role="alert"><span><Icon name="alert" /> {error}</span></div>}
                {info && <div className="banner banner-ok" role="status"><span><Icon name="check" /> {info}</span></div>}
                <div className="fld">
                  <label htmlFor="l_email">Email address</label>
                  <input id="l_email" name="email" type="email" required={!DETAILS_OPTIONAL} autoComplete="username" autoFocus
                    placeholder="name@college-domain" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="fld">
                  <label htmlFor="l_pass">Password</label>
                  <input id="l_pass" name="password" type="password" required={!DETAILS_OPTIONAL} autoComplete="current-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} />
                </div>
                <div className="login-row">
                  <button type="button" className="linkbtn" onClick={forgot}>Forgot password?</button>
                </div>
                <button className="btn btn-primary btn-block">Sign in</button>
              </form>

              <div className="login-samples">
                {DETAILS_OPTIONAL
                  ? 'For now you can press Sign in without filling anything in; you enter as Super Administrator. To enter as someone else, choose a sample account:'
                  : 'Prototype: the password is not checked and no email is sent. Choose a sample account to fill the form:'}
                <ul>
                  {samples.map((u) => (
                    <li key={u.id}>
                      <button type="button" onClick={() => { setEmail(u.email); setPassword('prototype'); setError(''); setInfo(''); }}>
                        <strong>{u.email}</strong><span>{ROLE[u.role]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <>
              <p>We sent a 6-digit code to <strong>{mask(awaiting.email)}</strong>. Enter it to finish signing in.</p>
              <form onSubmit={submitCode}>
                {error && <div className="banner banner-bad" role="alert"><span><Icon name="alert" /> {error}</span></div>}
                {info && <div className="banner banner-ok" role="status"><span><Icon name="check" /> {info}</span></div>}
                <div className="fld">
                  <label htmlFor="l_code">Code from the email</label>
                  <input id="l_code" name="code" className="codeinput" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
                    maxLength={6} value={code} onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setError(''); }} />
                </div>
                <button className="btn btn-primary btn-block">Verify and sign in</button>
                <div className="login-row">
                  <button type="button" className="linkbtn" onClick={() => { setError(''); setInfo('A new code has been sent.'); }}>Send a new code</button>
                  <button type="button" className="linkbtn" onClick={startOver}>Use a different account</button>
                </div>
              </form>
              <p className="login-note">
                Prototype: no email is sent. {DETAILS_OPTIONAL ? 'Leave the box empty or enter any 6 digits.' : 'Any 6 digits are accepted.'}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
