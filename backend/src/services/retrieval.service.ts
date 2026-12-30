import { prisma } from '../lib/prisma';
import { clipText } from '../utils/launch-safety';

type Chunk = { id: string; content: string; sourceType: string; metadata: unknown; similarity: number };

function describe(chunk: Chunk): string {
  const meta = chunk.metadata && typeof chunk.metadata === 'object' && !Array.isArray(chunk.metadata)
    ? chunk.metadata as Record<string, unknown> : {};
  const unit = typeof meta.unit === 'number' || typeof meta.unit === 'string' ? String(meta.unit) : '';
  const year = typeof meta.year === 'number' || typeof meta.year === 'string' ? String(meta.year) : '';
  return '[Source ' + chunk.id + '; ' + chunk.sourceType + (unit ? '; unit ' + unit : '') +
    (year ? '; reported year ' + year : '') + ']\n' + clipText(chunk.content, 1400);
}

export async function retrieveRelevantContext(query: string, subjectId: string, vector: string | null, pyqOnly = false): Promise<string> {
  let chunks: Chunk[] = [];
  if (vector) {
    chunks = await prisma.$queryRaw<Chunk[]>`
      SELECT id, content, "sourceType", metadata, 1 - (embedding <=> ${vector}::vector) AS similarity
      FROM "KnowledgeChunk"
      WHERE "subjectId" = ${subjectId} AND (${!pyqOnly} OR "sourceType" = 'PYQ')
        AND 1 - (embedding <=> ${vector}::vector) > 0.3
      ORDER BY embedding <=> ${vector}::vector
      LIMIT 5
    `;
  }
  if (!chunks.length) {
    // A limited lexical fallback protects the app when the embedding API is unavailable.
    // It is not the planned hybrid/reranker upgrade.
    chunks = await prisma.$queryRaw<Chunk[]>`
      SELECT id, content, "sourceType", metadata,
        ts_rank(to_tsvector('simple', content), plainto_tsquery('simple', ${query})) AS similarity
      FROM "KnowledgeChunk"
      WHERE "subjectId" = ${subjectId} AND (${!pyqOnly} OR "sourceType" = 'PYQ')
        AND to_tsvector('simple', content) @@ plainto_tsquery('simple', ${query})
      ORDER BY similarity DESC, id
      LIMIT 5
    `;
  }
  return clipText(chunks.map(describe).join('\n\n'), 7000);
}
