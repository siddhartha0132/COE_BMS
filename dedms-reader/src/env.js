/** Is this an address that only this machine can reach? The backend uses this too. */
export const isLocal = (host) => /^(localhost|::1|127\.\d+\.\d+\.\d+)$/.test(host);

/** Reads a number from the environment. A wrong value stops the program at once with a message that says what to change. */
export function number(name, fallback, min, max = 1e6) {
  const raw = (process.env[name] || '').trim();
  const n = raw === '' ? fallback : Number(raw);
  if (Number.isInteger(n) && n >= min && n <= max) return n;
  console.error(`${name} must be a whole number from ${min} to ${max}, not "${raw}". Correct it in .env or the environment.`);
  return process.exit(1);
}
