/* The reading service (../dedms-reader): a program on the college's own server that reads a scan with a
   locally run model and returns the fields. Set VITE_READER_URL to turn it on, for example
   VITE_READER_URL=http://localhost:8787 in a file named .env.local. Without it the Upload page runs in
   demo mode and takes the details from file names. */

export const readerUrl = (import.meta.env.VITE_READER_URL || '').replace(/\/$/, '');

/** { ok, model, message }. Never throws: a service that does not answer is reported as not ok. */
export async function readerHealth() {
  try {
    const res = await fetch(readerUrl + '/health', { signal: AbortSignal.timeout(5000) });
    return await res.json();
  } catch {
    return { ok: false, message: `The reading service at ${readerUrl} did not answer` };
  }
}

/**
 * Sends one scan to be read. `context` lists the document types and departments the model may choose from.
 * Resolves to { fields, sources, confidence, pages }; rejects with a message fit to show to the uploader.
 */
export async function readWithService(blob, name, context, signal) {
  const body = new FormData();
  body.append('file', blob, name);
  body.append('context', JSON.stringify(context));
  let res;
  try {
    res = await fetch(readerUrl + '/read', { method: 'POST', body, signal });
  } catch (cause) {
    if (signal && signal.aborted) throw cause;
    throw new Error('the reading service did not answer');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `the reading service answered ${res.status}`);
  return data;
}
