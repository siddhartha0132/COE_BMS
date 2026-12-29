/* Who is signed in, and what their role may do.
   People sign in with their email address; the account found for that address decides the role.
   The prototype does not check passwords or send email (see pages/Login.jsx). */
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { db, useDB } from './store';
import { logEvent } from './actions';
import { NAV } from '../lib/lookups';

const KEY = 'dedms-session';

function load() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    if (s && typeof s.userId === 'string') return { userId: s.userId };
  } catch { /* storage unavailable or empty */ }
  return { userId: null };
}

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  useDB();
  const [session, setSession] = useState(load);
  useEffect(() => {
    try { sessionStorage.setItem(KEY, JSON.stringify(session)); } catch { /* storage unavailable */ }
  }, [session]);

  const signIn = useCallback((userId) => setSession({ userId }), []);
  const signOut = useCallback(() => setSession({ userId: null }), []);
  // Prototype helper behind the "View as" switch: jump to the first active account holding a role.
  const signInAs = useCallback((role) => {
    const account = db.users.find((u) => u.role === role && u.active);
    if (account) setSession({ userId: account.id });
  }, []);

  // A deactivated or deleted account is signed out at once.
  const user = db.users.find((u) => u.id === session.userId && u.active) || null;
  const role = user ? user.role : null;
  const can = (perm) => Boolean(user && db.perms[role][perm]);
  // Viewers see approved documents only; archived ones are for Super Administrators.
  const canSee = (doc) => {
    if (doc.status === 'Approved') return true;
    if (doc.status === 'Archived') return can('delete');
    return can('upload') || can('approve');
  };
  const first = NAV.find((n) => can(n.perm));

  const value = {
    user, role, signedIn: Boolean(user), can, canSee, signIn, signInAs, signOut,
    home: '/' + (first ? first.to : 'search'),
    visibleDocs: () => db.docs.filter((d) => d.status !== 'Deleted' && canSee(d)),
    log: (action, target, detail) => { if (user) logEvent(user.id, action, target, detail); },
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}
