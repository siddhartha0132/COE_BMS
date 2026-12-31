/* Puts a backup back:   npm run restore -- <backup folder>/dedms-<date>.sqlite
   Stop the server first, and move the old DATA_DIR away: restore never overwrites. KEY_FILE must be the original key. */
import { restore } from './backup.js';
import { readConfig } from './util.js';

const snapshot = process.argv[2];
if (!snapshot) { console.error('Usage: npm run restore -- <backup folder>/dedms-<date>.sqlite'); process.exit(1); }
try {
  const { documents, missing } = await restore({ snapshot, dataDir: readConfig().dataDir });
  console.log(`Restored ${documents} document(s).${missing ? ` WARNING: ${missing} scan(s) are missing from the backup.` : ' Every scan is present.'}`);
} catch (err) { console.error(err.message); process.exit(1); }
