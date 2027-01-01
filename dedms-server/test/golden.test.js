/* The questions of tools/golden-set.js that the database and training.md answer by themselves. The others need Ollama: npm run golden. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, runGolden } from '../tools/golden.js';

test('the assistant answers the golden questions that need no language model', { timeout: 120000 }, async () => {
  const results = await runGolden();
  assert.ok(results.length >= 45, String(results.length));
  assert.deepEqual(results.filter((r) => !r.good).map((r) => `${r.q} → ${r.answer} (truth: ${r.truth})`), []);
});

test('a golden run is compared question by question with the one before', () => {
  const r = (q, good, answer) => ({ q, who: 'all', good, answer });
  const told = compare([r('a', true, '1'), r('b', false, '1'), r('c', true, '1'), r('d', true, '1')], [r('a', false, '2'), r('b', true, '2'), r('c', true, '2'), r('d', true, '1'), r('e', true, '1')]);
  assert.deepEqual(told.map(([what, x]) => [what, x.q]), [['NOW WRONG', 'a'], ['now right', 'b'], ['other words', 'c'], ['new', 'e']]);
});
