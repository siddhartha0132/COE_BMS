import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import logo from '../assets/img/bmsce_logo.jpg';
import Icon from '../components/Icon';
import { useSession } from '../store/session';
import { api } from '../lib/api';

/**
 * Sign-in is by email address. The server checks every step; nothing here decides access.
 *   Step 1: email address and password.
 *   Step 2: only if the account or the policy in Settings asks for it, a 6-digit code emailed to that address.
 *   Step 3: only with a temporary password, choosing a new one.
 */
export default function Login({ again = '' }) {       // `again`: the address of whoever was working when the session ended
  const { user, signedIn, signIn, signOut } = useSession();
  const { state } = useLocation();
  const [email, setEmail] = useState(again);
  const [password, setPassword] = useState('');
  const [awaiting, setAwaiting] = useState(null);     // { challenge, sentTo } while waiting for the emailed code
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  if (signedIn) return <Navigate to={(state && state.at) || '/'} replace />;

  /** Runs one step against the server and shows its message if it refuses. */
  const attempt = async (step) => {
    setBusy(true); setError(''); setInfo('');
    try { await step(); } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const submitCredentials = async () => {
    const answer = await api('/auth/login', { method: 'POST', body: { email, password } });
    if (answer.step === 'code') { setAwaiting(answer); setCode(''); } else await signIn(answer.user);
  };
  const submitCode = async () => {
    const answer = await api('/auth/code', { method: 'POST', body: { challenge: awaiting.challenge, code } });
    setAwaiting(null);                                 // the code is used up, also if signing in fails now
    await signIn(answer.user);
  };
  const changePassword = async (form) => {
    const v = Object.fromEntries(new FormData(form));
    if (v.next !== v.again) throw new Error('The two new passwords are not the same.');
    await api('/auth/password', { method: 'POST', body: { current: v.current, next: v.next } });
    startOver();                                       // the temporary password and its code no longer work
    await signIn({ ...user, mustChangePassword: false });
  };
  const onSubmit = (step) => (e) => { e.preventDefault(); const form = e.currentTarget; attempt(() => step(form)); };
  const startOver = () => { setAwaiting(null); setCode(''); setError(''); setInfo(''); setPassword(''); };

  const messages = (
    <>
      {error && <div className="banner banner-bad" role="alert"><span><Icon name="alert" /> {error}</span></div>}
      {info && <div className="banner banner-ok" role="status"><span><Icon name="check" /> {info}</span></div>}
    </>
  );

  let step;
  if (user) {                                          // signed in, but with a temporary password
    step = (
      <>
        <p>Your password is temporary. Choose a new one to continue.</p>
        <form key="password" onSubmit={onSubmit(changePassword)}>
          {messages}
          <input type="hidden" name="username" autoComplete="username" value={user.email} readOnly />
          <div className="fld"><label htmlFor="l_cur">Temporary password</label><input id="l_cur" name="current" type="password" required autoComplete="current-password" autoFocus /></div>
          <div className="fld"><label htmlFor="l_new">New password</label><input id="l_new" name="next" type="password" required autoComplete="new-password" aria-describedby="l_rules" />{user.passwordRules && <small id="l_rules">{user.passwordRules}</small>}</div>
          <div className="fld"><label htmlFor="l_again">New password again</label><input id="l_again" name="again" type="password" required autoComplete="new-password" /></div>
          <button className="btn btn-primary btn-block" disabled={busy}>Save and continue</button>
          <div className="login-row"><button type="button" className="linkbtn" onClick={() => attempt(async () => { await signOut(); startOver(); })}>Use a different account</button></div>
        </form>
      </>
    );
  } else if (awaiting) {
    step = (
      <>
        <p>We sent a 6-digit code to <strong>{awaiting.sentTo}</strong>. Enter it to finish signing in.</p>
        <form key="code" onSubmit={onSubmit(submitCode)}>
          {messages}
          <div className="fld">
            <label htmlFor="l_code">Code from the email</label>
            <input id="l_code" name="code" className="codeinput" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
              required pattern="[0-9]{6}" title="6 digits" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </div>
          <button className="btn btn-primary btn-block" disabled={busy}>Verify and sign in</button>
          <div className="login-row">
            <button type="button" className="linkbtn" disabled={busy} onClick={() => attempt(async () => { await submitCredentials(); setInfo('A new code has been sent.'); })}>Send a new code</button>
            <button type="button" className="linkbtn" onClick={startOver}>Use a different account</button>
          </div>
        </form>
        {import.meta.env.DEV && <p className="login-note">Development: with ALLOW_LOG_MFA=true the code is printed in the dedms-server log.</p>}
      </>
    );
  } else {
    step = (
      <>
        <p>{again ? 'Your session has ended. Sign in again to go on where you were; nothing on the page is lost.' : 'Sign in with your email address.'}</p>
        <form key="credentials" onSubmit={onSubmit(submitCredentials)}>
          {messages}
          <div className="fld">
            <label htmlFor="l_email">Email address</label>
            <input id="l_email" name="email" type="email" required autoComplete="username" autoFocus
              placeholder="name@college-domain" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="fld">
            <label htmlFor="l_pass">Password</label>
            <input id="l_pass" name="password" type="password" required autoComplete="current-password"
              value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="login-row">
            <button type="button" className="linkbtn" onClick={() => { setError(''); setInfo('Ask a Super Administrator to reset it. They will give you a temporary password.'); }}>Forgot password?</button>
          </div>
          <button className="btn btn-primary btn-block" disabled={busy}>Sign in</button>
        </form>
      </>
    );
  }

  return (
    <div className="login">
      <div className="login-bar"><div className="container"><img src={logo} alt="B.M.S. College of Engineering" /></div></div>
      <div className="login-band"><div className="container">Office of the Controller of Examinations</div></div>
      <div className="login-main">
        <div className="login-card">
          <h1>Digital Examination Document Management System</h1>
          {step}
        </div>
      </div>
    </div>
  );
}
