/** Calls the backend (../dedms-server). Returns the JSON answer, or throws an Error whose message is fit to show. */
export async function api(path, { method = 'GET', body, signal } = {}) {
  const form = body instanceof FormData;               // files; the browser sets the content type itself
  const text = body instanceof Blob;                   // a CSV file
  let res;
  try {
    res = await fetch('/api' + path, {
      method,
      headers: { 'X-Requested-With': 'dedms', ...(body && !form && { 'Content-Type': text ? 'text/csv' : 'application/json' }) },
      body: form || text ? body : body && JSON.stringify(body),
      signal,
    });
  } catch { /* no connection: handled below, like a proxy that cannot reach the server */ }
  const data = res && await res.json().catch(() => null);
  if (res && res.ok && data) return data;
  // The session ended. /auth/ paths also answer 401, for a wrong password or code.
  if (res && res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('dedms-signed-out'));
  throw new Error((data && data.error) || 'The server is not responding. Try again in a moment.');
}
