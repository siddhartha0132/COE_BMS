/* npm run bench, as its own process: nothing else starts the portal without scans and backups. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('the benchmark runs through to its verdict', { timeout: 60000 }, (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dedms-bench-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const out = execFileSync(process.execPath, ['--no-warnings', fileURLToPath(new URL('../tools/bench.js', import.meta.url)), dir, '2000'], { encoding: 'utf8', stdio: 'pipe' });
  assert.match(out, /\/?dashboard/i);
  assert.match(out, /PASS: every search within 3 seconds/);
});
