/* The language models, run by Ollama on this machine: one that answers, one that turns text into vectors.
   Nothing here leaves the machine: Ollama's cloud models are refused. */
import { call, installedModels, ollamaUrl } from '../../dedms-reader/src/ollama.js';

export const DIMENSIONS = 512;

export function openLlm({ chatModel, embedModel }) {
  for (const model of [chatModel, embedModel]) {
    if (/[:-]cloud$/.test(model)) throw new Error(`${model} runs on Ollama's cloud, which would send student records off this machine. Choose a local model.`);
  }
  // Qwen's embedding model expects questions, but not documents, to carry an instruction.
  const asQuestion = (q) => (embedModel.startsWith('qwen3-embedding') ? `Instruct: Given a question, retrieve the examination documents that answer it\nQuery: ${q}` : q);
  // All on the GPU if there is one (24 times faster here than the processor). The small context leaves a 4 GB GPU
  // room for both models; loading them in turn would cost seconds per question.
  const embed = async (input) => (await call('/api/embed', { model: embedModel, input, dimensions: DIMENSIONS, keep_alive: '30m', options: { num_gpu: 99, num_ctx: 2048 } }, 120000)).embeddings;
  return {
    embedModel,
    embed,
    embedQuestion: async (q) => (await embed([asQuestion(q)]))[0],
    /** With `schema` the answer is JSON of that shape, already parsed. `signal` stops the model. */
    async chat(messages, { schema, maxTokens = 500, signal } = {}) {
      const data = await call('/api/chat', {
        model: chatModel, messages, stream: false, think: false, format: schema, keep_alive: '30m',
        options: { temperature: 0, num_ctx: 8192, num_predict: maxTokens },
      }, 180000, signal);
      const text = (data.message && data.message.content) || '';
      if (!schema) return text.trim();
      try { return JSON.parse(text); } catch { return {}; }
    },
    /** Empty when both models are ready, otherwise what is wrong. */
    async problem() {
      let have;
      try { have = await installedModels(); } catch { return `Ollama is not running at ${ollamaUrl}.`; }
      const missing = [chatModel, embedModel].filter((m) => !have.includes(m) && !have.includes(`${m}:latest`));
      return missing.length ? `Not installed yet: ${missing.join(', ')}. Run "ollama pull" for each on the server.` : '';
    },
  };
}
