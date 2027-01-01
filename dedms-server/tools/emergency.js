/* When no Super Administrator can sign in (left, ill, no mail server for the codes): a Super Administrator for 12 hours.

     npm run emergency -- --by "Who opens it" --reason "Why"

   Whoever can run this already has the database in their hands, so it gives nobody more than they had: guard the server's own
   account, with its password in a sealed envelope. It is in the audit log, emailed to the person named in Settings, and ends by itself. */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db.js';
import { openEmergency } from '../src/auth.js';
import { readConfig, text } from '../src/util.js';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
try {
  const file = path.join(readConfig().dataDir, 'dedms.sqlite');
  if (!existsSync(file)) throw new Error(`There is no database in ${path.dirname(path.resolve(file))}.`);
  const by = text(arg('by'), '--by, the name of who opens it,', { max: 120 });
  const reason = text(arg('reason'), '--reason', { max: 300 });
  const db = openDatabase(file);
  try {
    const { email, password, until } = await openEmergency(db, { by, reason });
    console.log(`Emergency account, until ${new Date(until).toLocaleString()}:\n  Email:              ${email}\n  Temporary password: ${password}\n\nIt is recorded in the audit log. Use it to put the real accounts in order, then sign out.`);
  } finally { db.close(); }
} catch (err) { console.error(err.message); process.exitCode = 1; }
