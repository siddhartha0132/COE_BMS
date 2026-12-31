/* What the assistant is taught: the questions and answers in training.md, read at each start. The model's weights are not
   changed: the entries closest to a question are put in front of the model, so this works with any model and without a GPU. */
import { existsSync, readFileSync } from 'node:fs';

// Measured with qwen3-embedding:0.6b: other wordings of a taught question score 0.70 to 0.93, unrelated questions up to
// 0.60. Questions about the records reach 0.81, so those need nearly the same words. Measure again for another EMBED_MODEL.
const CLOSE = 0.65;
const SAME = 0.9;

export const parse = (md) => md.split(/^## /m).slice(1).map((entry) => {
  const [question, ...answer] = entry.split('\n');
  return { question: question.trim(), answer: answer.join('\n').trim() };
}).filter((e) => e.question && e.answer);

/** Returns a function that gives the entries about a question, best first. `records`: the question asks for records, which the database answers. */
export function openTraining(file, llm) {
  const entries = file && existsSync(file) ? parse(readFileSync(file, 'utf8')) : [];
  if (entries.length) console.log(`Assistant taught ${entries.length} answers from ${file}`);
  let vectors;
  return async (question, records) => {
    if (!entries.length) return [];
    vectors ||= await llm.embed(entries.map((e) => e.question));
    const [asked] = await llm.embed([question]);
    const score = (v) => v.reduce((sum, x, i) => sum + x * asked[i], 0) / (Math.hypot(...v) * Math.hypot(...asked) || 1);
    return entries.map((e, i) => ({ ...e, score: score(vectors[i]) })).filter((e) => e.score >= (records ? SAME : CLOSE))
      .sort((a, b) => b.score - a.score).slice(0, 3);
  };
}
