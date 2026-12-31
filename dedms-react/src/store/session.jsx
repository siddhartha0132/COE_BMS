/* Who is signed in, and what they may do. The server decides both: it holds the session (a cookie
   scripts cannot read) and checks every request. `can()` here only decides what to show. */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { mutate, useDB } from './store';
import { api } from '../lib/api';
import { NAV } from '../lib/lookups';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  useDB();
  const [user, setUser] = useState(undefined);        // undefined until the server has answered; null = signed out
  const [pending, setPending] = useState(0);          // documents waiting for approval, shown in the menu

  /** Enter as the account the server returned, after loading the masters and settings the pages read. */
  const signIn = useCallback(async (account) => {
    if (!account.mustChangePassword) {
      const may = account.permissions;
      const [masters, settings, waiting] = await Promise.all([
        api('/masters'), may.storage ? api('/settings') : null, may.approve && may.search ? api('/documents?status=Pending&size=1') : { total: 0 },
      ]);
      mutate((d) => Object.assign(d, masters, { settings }));
      setPending(waiting.total);
    }
    setUser(account);
  }, []);
  const refresh = useCallback(async () => signIn((await api('/me')).user), [signIn]);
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
