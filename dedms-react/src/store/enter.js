/* What a signed-in account reads before its first page. Apart from session.jsx so that it can be tested without a browser. */
import { api } from '../lib/api.js';

/** The masters, the settings and the number of documents waiting, as far as the account may see them. */
export async function load(account) {
  if (account.mustChangePassword) return null;         // it may read nothing yet
  const may = account.permissions;
  const [masters, settings, waiting] = await Promise.all([
    api('/masters'), may.storage ? api('/settings') : null, may.approve && may.search ? api('/documents?status=Pending&size=1') : { total: 0 },
  ]);
  return { data: { ...masters, settings }, pending: waiting.total };
}

/** For signing in: if loading fails the server's session is ended too, or the account would be signed in there and stuck on the login page here. */
export async function loadOrLeave(account) {
  try { return await load(account); } catch (err) {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    throw err;
  }
}
