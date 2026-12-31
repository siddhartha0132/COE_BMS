/* Who is signed in, and what they may do. The server decides both: it holds the session (a cookie
   scripts cannot read) and checks every request. `can()` here only decides what to show. */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { mutate, useDB } from './store';
import { load, loadOrLeave } from './enter';
import { api } from '../lib/api';
import { NAV } from '../lib/lookups';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  useDB();
  const [user, setUser] = useState(undefined);        // undefined until the server has answered; null = signed out
  const [pending, setPending] = useState(0);          // documents waiting for approval, shown in the menu

  /** Show the portal to `account`, with what was loaded for it. */
  const show = useCallback((account, loaded) => {
    if (loaded) { mutate((d) => Object.assign(d, loaded.data)); setPending(loaded.pending); }
    setUser(account);
  }, []);
  /** Enter as the account the server returned. If its data cannot be loaded, nobody is signed in. */
  const signIn = useCallback(async (account) => {
    try { show(account, await loadOrLeave(account)); } catch (err) { setUser(null); throw err; }
  }, [show]);
  const refresh = useCallback(async () => { const { user: account } = await api('/me'); show(account, await load(account)); }, [show]);
  const signOut = useCallback(async () => { await api('/auth/logout', { method: 'POST' }); setUser(null); }, []);

  useEffect(() => {
    const signedOut = () => setUser(null);
    window.addEventListener('dedms-signed-out', signedOut);
    refresh().catch(signedOut);
    return () => window.removeEventListener('dedms-signed-out', signedOut);
  }, [refresh]);

  const can = (perm) => Boolean(user && user.permissions[perm]);
  const first = NAV.find((n) => can(n.perm));

  const value = {
    user, role: user ? user.role : null, signedIn: Boolean(user && !user.mustChangePassword), can, pending, signIn, refresh, signOut,
    home: '/' + (first ? first.to : 'search'),
  };
  if (user === undefined) return null;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}
