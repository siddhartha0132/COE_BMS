/* A very small client for the Ollama server running on this machine (https://docs.ollama.com/api).
   Only three calls are used: version, the list of installed models, and chat with an image. */

export const ollamaUrl = (process.env.OLLAMA_URL || 'http://localhost:11434').replace(/\/$/, '');

/** `signal`, if given, gives up early; Ollama then stops working on it. */
export async function call(path, body, timeoutMs, signal) {
  let res;
  try {
    res = await fetch(ollamaUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    });
  } catch (cause) {
    const slow = cause.name === 'TimeoutError';
    const err = new Error(slow ? `The model did not answer within ${Math.round(timeoutMs / 1000)} seconds` : `Ollama is not reachable at ${ollamaUrl}`);
    err.status = slow ? 504 : 503;
    throw err;
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 200) }; }
  if (!res.ok) {
    // Ollama reports errors as { "error": "..." }; 404 means the model is not installed.
    const err = new Error(data.error || `Ollama answered ${res.status}`);
    err.status = res.status === 404 ? 503 : 502;
    throw err;
  }
  return data;
}

export const version = () => call('/api/version', null, 3000).then((d) => d.version);
export const installedModels = () => call('/api/tags', null, 5000).then((d) => (d.models || []).map((m) => m.name));

/** One question about one or more images. `schema` forces the reply into that JSON shape. Returns the parsed reply. */
export async function ask({ model, system, prompt, images, schema, numCtx, timeoutMs }) {
  const data = await call('/api/chat', {
    model,
    stream: false,
    think: false,                            // some models think before they answer, for up to a minute a page
    format: schema,
    keep_alive: '30m',                       // keep the model in memory between files of a batch
    options: { temperature: 0, ...(numCtx ? { num_ctx: numCtx } : {}) },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt, images: images.map((img) => img.toString('base64')) },
    ],
  }, timeoutMs);
  const text = (data.message && data.message.content) || '';
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('The model did not return valid JSON');
    err.status = 502;
    throw err;
  }
}
