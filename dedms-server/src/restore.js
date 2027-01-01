/* Puts a backup back:   npm run restore -- <backup folder>/dedms-<date>.sqlite.enc
   Stop the server first, and move the old DATA_DIR away: restore never overwrites. KEY_FILE and BACKUP_KEY_FILE must be the
   original keys. To practise, set DATA_DIR to an empty folder; the server can go on running. */
import { restore } from './backup.js';
import { readConfig } from './util.js';

const snapshot = process.argv[2];
if (!snapshot) { console.error('Usage: npm run restore -- <backup folder>/dedms-<date>.sqlite.enc'); process.exit(1); }
try {
  const { documents, missing } = await restore({ snapshot, ...readConfig() });
  console.log(`Restored ${documents} document(s).${missing ? ` WARNING: ${missing} scan(s) are missing from the backup.` : ' Every scan is present.'}`);
} catch (err) { console.error(err.message); process.exit(1); }
