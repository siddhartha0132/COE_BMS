import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import logo from '../assets/img/bmsce_logo.jpg';
import Icon from './Icon';
import { useDB } from '../store/store';
import { useSession } from '../store/session';
import { NAV, ROLE, ROLES } from '../lib/lookups';
import { initials } from '../lib/format';

/** Page frame taken from the college site: top strip, white header with the banner, blue menu bar, dark footer. */
export default function Layout() {
  const db = useDB();
  const { role, user, can, home, signInAs, signOut } = useSession();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pending = db.docs.filter((d) => d.status === 'Pending').length;

  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  const quickFind = (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const kw = new FormData(form).get('kw').trim();
    navigate(kw ? `/search?kw=${encodeURIComponent(kw)}` : '/search');
    form.reset();
  };

  return (
    <>
      <div className="topstrip">
        <div className="container topstrip-in">
          <span className="topstrip-office">Office of the Controller of Examinations</span>
          <span className="topstrip-proto">
            <span className="pill pill-proto">Prototype · sample data</span>
            <label className="viewas">View as
              <select value={role} onChange={(e) => signInAs(e.target.value)}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE[r]}</option>)}
              </select>
            </label>
          </span>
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
            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { signOut(); navigate('/login'); }}>Sign out</button>
          </div>
        </div>
      </header>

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

      <main className="main"><div className="container"><Outlet /></div></main>

      <footer className="footer">
        <div className="container footer-in">
          <span>B.M.S. College of Engineering, Bengaluru · Examination Section</span>
          <span>DEDMS UI prototype · sample data only</span>
        </div>
      </footer>
    </>
  );
}
