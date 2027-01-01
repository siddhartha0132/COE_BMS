/* Who is signed in, and what they may do. The server decides both: it holds the session (a cookie
   scripts cannot read) and checks every request. `can()` here only decides what to show. */
import { createContext, useCallback, Fragment, useContext, useEffect, useRef, useState } from 'react';
import { mutate, useDB } from './store';
import { load, loadOrLeave } from './enter';
import { api } from '../lib/api';
import { NAV } from '../lib/lookups';
import { Loading } from '../components/ui';
import Login from '../pages/Login';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  useDB();
  const [user, setUser] = useState(undefined);        // undefined until the server has answered; null = signed out
  const [pending, setPending] = useState(0);          // documents waiting for approval, shown in the menu

  // The session of whoever works here ended. The page stays as it is, under a sign-in form, and what it asked for waits.
  const [ended, setEnded] = useState(null);           // null, or { user }: signed in again, but with a password to replace first
  const [left, setLeft] = useState(false);            // signed out by hand
  const waiting = useRef([]);
  const resume = useCallback((back) => { setEnded(null); waiting.current.splice(0).forEach((tell) => tell(back)); }, []);
  const working = useRef(false);
  useEffect(() => { working.current = Boolean(user && !user.mustChangePassword); }, [user]);

  /** Show the portal to `account`, with what was loaded for it. */
  const show = useCallback((account, loaded) => {
    if (loaded) { mutate((d) => Object.assign(d, loaded.data)); setPending(loaded.pending); }
    setUser(account);
  }, []);
  /** Enter as the account the server returned. If its data cannot be loaded, nobody is signed in. */
  const signIn = useCallback(async (account) => {
    try { show(account, await loadOrLeave(account)); } catch (err) { setUser(null); throw err; }
  }, [show]);
  const signInAgain = async (account) => {
    if (account.mustChangePassword) { setEnded({ user: account }); return; }
    show(account, await loadOrLeave(account));
    resume(account.id === user.id);                   // for somebody else the page starts afresh
  };
  const refresh = useCallback(async () => { const { user: account } = await api('/me'); show(account, await load(account)); }, [show]);
  const signOut = useCallback(async () => { await api('/auth/logout', { method: 'POST' }); setLeft(true); setUser(null); resume(false); }, [resume]);

  useEffect(() => {
    const signedOut = (e) => {
      if (!working.current) { setUser(null); return; }
      e.back = new Promise((ok) => { waiting.current.push(ok); });
      setEnded((now) => now || { user: null });
    };
    window.addEventListener('dedms-signed-out', signedOut);
    refresh().catch(() => setUser(null));
    return () => window.removeEventListener('dedms-signed-out', signedOut);
  }, [refresh]);

  const can = (perm) => Boolean(user && user.permissions[perm]);
  const limited = Boolean(user && user.role !== 'super' && user.dept);        // sees one department, and the server lets it file nothing outside it
  const first = NAV.find((n) => can(n.perm));

  const value = {
    user, limited, role: user ? user.role : null, signedIn: Boolean(user && !user.mustChangePassword), can, pending, signIn, refresh, signOut, left,
    home: '/' + (first ? first.to : 'search'),
  };
  if (user === undefined) return <Loading />;
  return (
    <SessionContext.Provider value={value}>
      <Fragment key={user ? user.id : 0}>{children}</Fragment>
      {ended && user && (
        <SessionContext.Provider value={{ ...value, user: ended.user, signedIn: false, signIn: signInAgain }}>
          <dialog className="relogin" aria-label="Sign in again" ref={(d) => { if (d && !d.open) d.showModal(); }} onClose={(e) => e.currentTarget.showModal()}><Login again={user.email} /></dialog>
        </SessionContext.Provider>
      )}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}
