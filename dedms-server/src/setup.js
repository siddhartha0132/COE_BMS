/* One-time setup: creates the database and the first Super Administrator.

     npm run setup -- --email you@college.example --name "Your Name"

   It prints a temporary password once. Sign in with it and you will be asked to choose your own.
   Running it again does nothing if a Super Administrator already exists. */
import path from 'node:path';
import { openDatabase } from './db.js';
import { hashPassword, temporaryPassword } from './auth.js';
import { audit, email, readConfig, text } from './util.js';

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const config = readConfig();
const file = path.join(config.dataDir, 'dedms.sqlite');
const db = openDatabase(file);
console.log(`Database ready: ${path.resolve(file)}`);

const existing = db.get("SELECT email FROM users WHERE role = 'super' AND active = 1 AND until IS NULL ORDER BY id LIMIT 1");
if (existing) {
  console.log(`A Super Administrator already exists (${existing.email}). Nothing to do.`);
} else {
  let address;
  let name;
  try {
    address = email(arg('email'));
    name = text(arg('name'), 'Name', { max: 120 });
  } catch (err) {
    console.error(`${err.message}.\nUsage: npm run setup -- --email you@college.example --name "Your Name"`);
    process.exit(1);
  }
  const password = temporaryPassword();
  const { lastInsertRowid } = db.run("INSERT INTO users (name, email, role, password_hash) VALUES (?, ?, 'super', ?)", name, address, await hashPassword(password));
  audit(db, null, 'User change', { target: `user:${lastInsertRowid}`, detail: `Created first Super Administrator ${address}`, user: null });
  console.log(`\nSuper Administrator created.\n  Email:              ${address}\n  Temporary password: ${password}\n\nThis password is shown only now. You will be asked to change it at first sign-in.`);
}
db.close();
