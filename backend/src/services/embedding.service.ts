export type EmbeddingTask = 'RETRIEVAL_QUERY' | 'RETRIEVAL_DOCUMENT';

export const getEmbedding = async (
  text: string,
  taskType: EmbeddingTask = 'RETRIEVAL_QUERY',
  signal?: AbortSignal,
): Promise<number[]> => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Gemini embeddings are not configured.');
  if (!text.trim()) throw new Error('Embedding input cannot be empty.');
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent', {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      model: 'models/gemini-embedding-001',
      content: { parts: [{ text }] },
      taskType,
      outputDimensionality: 768,
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('Embedding provider returned HTTP ' + response.status);
  }
  const result = await response.json() as { embedding?: { values?: number[] } };
  const values = result.embedding?.values;
  if (!Array.isArray(values) || values.length !== 768 || values.some(value => !Number.isFinite(value))) {
    throw new Error('Expected 768 finite embedding values.');
  }
  const magnitude = Math.hypot(...values);
  if (!Number.isFinite(magnitude) || magnitude === 0) throw new Error('Invalid embedding magnitude.');
  return values.map(value => value / magnitude);
};

export const toPgVector = (values: number[]) => {
  if (values.length !== 768 || values.some(value => !Number.isFinite(value))) throw new Error('Invalid pgvector dimensions.');
  return '[' + values.join(',') + ']';
};
