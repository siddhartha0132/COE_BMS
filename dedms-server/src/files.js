/* The scans on disk. Each is encrypted with AES-256-GCM, which also reveals any later change to the file.
   The key is a separate file (KEY_FILE). Without it no scan can ever be opened again. */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

function loadKey(keyFile, dir) {
  if (!existsSync(keyFile)) {
    if (existsSync(dir)) throw new Error(`The key file ${path.resolve(keyFile)} is missing, but encrypted scans exist in ${path.resolve(dir)}. Put the key back; a new key cannot open them.`);
    mkdirSync(path.dirname(keyFile), { recursive: true });
    writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    console.warn(`Created the encryption key ${path.resolve(keyFile)}. Keep a copy in a safe place, apart from the backups: without it the scans cannot be opened.`);
  }
  const key = Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex');
  if (key.length !== 32) throw new Error(`${path.resolve(keyFile)} is not a valid key file`);
  return key;
}

export function openFiles(dir, keyFile) {
  const key = loadKey(keyFile, dir);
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
      await writeFile(`${at(name)}.tmp`, Buffer.concat([iv, cipher.getAuthTag(), body]));
      await rename(`${at(name)}.tmp`, at(name));                      // never leaves a half-written scan under its real name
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
