/* The scans on disk. Each is encrypted with AES-256-GCM, which also reveals any later change to the file.
   The key is a separate file (KEY_FILE). Without it no scan can ever be opened again. */
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Reads a key file, or makes one. `name` says which key it is, `needed` why a new one will not do, if so. */
export function loadKey(keyFile, name, needed) {
  if (!existsSync(keyFile)) {
    if (needed) throw new Error(`The ${name} ${path.resolve(keyFile)} is missing, but ${needed}. Put the key back; a new key cannot open them.`);
    mkdirSync(path.dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    console.warn(`Created the ${name} ${path.resolve(keyFile)}. Keep a copy in a safe place, apart from the backups: what it encrypts cannot be opened without it.`);
  }
  const key = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`${path.resolve(keyFile)} is not a valid key file`);
  return key;
}

/** Leaves a folder (with what is in it) or a file to the account that runs the server, and on Windows also to its administrators. */
export function keepPrivate(at) {
  const full = path.resolve(at);
  try {
    if (full === path.parse(full).root) throw new Error('it is a whole drive; use a folder of its own');
    const isFolder = statSync(full).isDirectory();
    if (process.platform !== 'win32') { chmodSync(full, isFolder ? 0o700 : 0o600); return; }
    // Another machine does not know the accounts of this one, and could be left with a folder nobody can open. A mapped drive counts too.
    if (realpathSync.native(full).startsWith('\\\\')) throw new Error('it is on another machine; limit who can open it there');
    // By number, because a name can be that of the computer or of another account. By its full path: other programs are called whoami too.
    const [me] = execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' }).match(/S-1-[\d-]+/);
    const all = isFolder ? ':(OI)(CI)F' : ':F';
    // The other two are SYSTEM and Administrators, whose names differ between languages of Windows.
    execFileSync('icacls', [full, '/inheritance:r', '/remove:g', '*S-1-1-0', '*S-1-5-11', '*S-1-5-32-545', '/grant:r', `*${me}${all}`, `*S-1-5-18${all}`, `*S-1-5-32-544${all}`], { stdio: 'pipe' });
  } catch (err) { console.warn(`WARNING: other accounts of this machine may be able to open ${full}: ${String(err.stderr || err.message).trim()}`); }
}

export function openFiles(dir, keyFile) {
  const key = loadKey(keyFile, 'key file', existsSync(dir) && `encrypted scans exist in ${path.resolve(dir)}`);
  mkdirSync(dir, { recursive: true });
  const at = (name) => path.join(dir, name.slice(0, 2), name);        // spread over 256 folders
  return {
    dir,
    /** Encrypts and stores a scan; returns the name to find it by. */
    async write(data) {
      const name = randomUUID();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(name));
      const body = Buffer.concat([cipher.update(data), cipher.final()]);
      await mkdir(path.dirname(at(name)), { recursive: true });
      try {
        await writeFile(`${at(name)}.tmp`, Buffer.concat([iv, cipher.getAuthTag(), body]));
        await rename(`${at(name)}.tmp`, at(name));                    // never leaves a half-written scan under its real name
      } catch (err) { await rm(`${at(name)}.tmp`, { force: true }).catch(() => {}); throw err; }
      return name;
    },
    async read(name) {
      const raw = await readFile(at(name));
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12)).setAAD(Buffer.from(name)).setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
    },
    remove: (name) => rm(at(name), { force: true }),
  };
}
