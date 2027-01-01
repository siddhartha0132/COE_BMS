import { Suspense, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import logo from '../assets/img/bmsce_logo.jpg';
import FormModal from './FormModal';
import Icon from './Icon';
import { useToast } from './Toasts';
import { Loading } from './ui';
import { useSession } from '../store/session';
import { api } from '../lib/api';
import { NAV, ROLE } from '../lib/lookups';
import { dtm, initials } from '../lib/format';

/** Page frame taken from the college site: top strip, white header with the banner, blue menu bar, dark footer. */
export default function Layout() {
  const { role, user, can, home, pending, refresh, signOut } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  // Asking the server on every page keeps the session alive while someone works, and applies changed permissions.
  useEffect(() => { refresh().catch(() => {}); }, [pathname, refresh]);

  const [printed, setPrinted] = useState('');
  useEffect(() => {                                    // a printed list says whose it is, as a printed document does
    const stamp = () => flushSync(() => setPrinted(`Printed from DEDMS by ${user.name} (${user.email}), ${dtm(new Date())}`));
    window.addEventListener('beforeprint', stamp);
    return () => window.removeEventListener('beforeprint', stamp);
  }, [user.name, user.email]);

  const leave = () => signOut().catch((err) => toast(`You are still signed in. ${err.message}`, 'bad'));

  const [ownPassword, setOwnPassword] = useState(false);
  const changeOwnPassword = async ({ current, next, again }) => {
    if (next !== again) { toast('The two new passwords are not the same.', 'bad'); return false; }
    try { await api('/auth/password', { method: 'POST', body: { current, next } }); } catch (err) { toast(err.message, 'bad'); return false; }
    toast('Your password is changed.', 'ok');
    return true;
  };

  const quickFind = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const kw = new FormData(form).get('kw').trim();
    const usn = /^\d[A-Z]{2}\d{2}[A-Z]{2,3}\d{2,3}$/i.test(kw);
    const copy = kw.match(/\/doc\/DOC-\d+\?check=\w+$/);      // the square of a printed copy, typed by a hand-held scanner
    navigate(copy ? copy[0] : usn ? `/student/${kw.toUpperCase()}` : kw ? `/search?kw=${encodeURIComponent(kw)}` : '/search');
    form.reset();
  };

  return (
    <>
      <div className="topstrip">
        <div className="container topstrip-in">
          <span className="topstrip-office">Office of the Controller of Examinations</span>
        </div>
      </div>

      <header className="hdr">
        <div className="container hdr-in">
          <Link className="brand" to={home}><img src={logo} alt="B.M.S. College of Engineering, home" /></Link>
          <div className="sysname">
            <strong>Digital Examination Document Management System</strong>
            <span>DEDMS · Examination Section</span>
          </div>
          <div className="hdr-user">
            <span className="avatar" aria-hidden="true">{initials(user.name)}</span>
            <span className="hdr-user-txt" title={user.email}><strong>{user.name}</strong><span>{ROLE[role]}</span></span>
            <button type="button" className="btn btn-sm btn-light" onClick={() => setOwnPassword(true)}>Change password</button>
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={leave}>Sign out</button>
          </div>
        </div>
      </header>
      {ownPassword && (
        <FormModal title="Change your password" intro="You stay signed in here. Every other browser that uses your account is signed out."
          fields={[{ key: 'current', label: 'Current password', type: 'password', required: true, autoComplete: 'current-password' },
            { key: 'next', label: 'New password', type: 'password', required: true, autoComplete: 'new-password' },
            { key: 'again', label: 'New password again', type: 'password', required: true, autoComplete: 'new-password' }]}
          submit="Change password" onSubmit={changeOwnPassword} onClose={() => setOwnPassword(false)} />
      )}

      <nav className="mainnav" aria-label="Main">
        <div className="container mainnav-in">
          <div className="navlinks">
            {NAV.filter((n) => can(n.perm)).map((n) => (
              <NavLink key={n.to} to={'/' + n.to}
                className={({ isActive }) => 'navlink' + (isActive || (n.to === 'search' && /^\/(doc|student)\//.test(pathname)) ? ' active' : '')}>
                {n.label}
                {n.to === 'approvals' && pending > 0 && <span className="navcount">{pending}</span>}
              </NavLink>
            ))}
          </div>
          <form className="quick" role="search" onSubmit={quickFind}>
            <input name="kw" type="search" placeholder="Quick find: USN or name" aria-label="Quick find by USN or name" />
            <button aria-label="Search"><Icon name="search" /></button>
          </form>
        </div>
      </nav>

      <main className="main"><div className="container"><Suspense fallback={<Loading />}><Outlet /></Suspense><p className="printed">{printed}</p></div></main>

      <footer className="footer">
        <div className="container footer-in">
          <span>B.M.S. College of Engineering, Bengaluru · Examination Section</span>
          <span>DEDMS</span>
        </div>
      </footer>
    </>
  );
}
