import prisma from '../config/db';
import { cacheScope } from '../utils/launch-safety';
import type { ChatInput, ChatMessage } from '../utils/launch-safety';

export async function getCachedAnswer(input: ChatInput, revision: number, history: ChatMessage[]): Promise<string | null> {
  // Never read approximate shared responses or a different student's conversation.
  if (input.type === 'sample_paper' || process.env.ENABLE_RESPONSE_CACHE !== 'true') return null;
  const scope = cacheScope(input, revision, history);
  const results = await prisma.$queryRaw<{ response: string }[]>`
    SELECT response FROM "SemanticCache"
    WHERE "subjectId" = ${input.subjectId} AND "requestType" = ${scope} AND query = ${input.prompt}
      AND "createdAt" > NOW() - INTERVAL '24 hours'
    LIMIT 1
  `;
  return results[0]?.response ?? null;
}

export async function saveCachedAnswer(input: ChatInput, revision: number, history: ChatMessage[], vector: string, answer: string) {
  if (input.type === 'sample_paper' || process.env.ENABLE_RESPONSE_CACHE !== 'true') return;
  const scope = cacheScope(input, revision, history);
  await prisma.$executeRaw`
    INSERT INTO "SemanticCache" ("subjectId", "requestType", query, response, embedding)
    VALUES (${input.subjectId}, ${scope}, ${input.prompt}, ${answer}, ${vector}::vector)
    ON CONFLICT ("subjectId", "requestType", query) DO UPDATE SET
      response = EXCLUDED.response, embedding = EXCLUDED.embedding, "createdAt" = NOW()
  `;
}
