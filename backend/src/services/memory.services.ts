import { redis } from '../config/redis';
import { boundedHistory, conversationKey, HISTORY_TTL_SECONDS, isChatMessage, LocalHistoryStore } from '../utils/launch-safety';
import type { ChatMessage } from '../utils/launch-safety';

const local = new LocalHistoryStore();

export const memoryService = {
  async getHistory(sessionId: string, subjectId: string): Promise<ChatMessage[]> {
    const key = conversationKey(sessionId, subjectId);
    if (!redis) return local.get(key);
    const rows = await redis.lrange(key, -10, -1);
    const messages: ChatMessage[] = [];
    for (const row of rows) {
      try {
        const value: unknown = JSON.parse(row);
        if (isChatMessage(value)) messages.push(value);
      } catch { /* Ignore invalid legacy/corrupt entries without returning them to the model. */ }
    }
    return boundedHistory(messages);
  },

  async addTurn(sessionId: string, subjectId: string, prompt: string, answer: string): Promise<void> {
    const key = conversationKey(sessionId, subjectId);
    if (!redis) { local.addTurn(key, prompt, answer); return; }
    const messages = boundedHistory([{ role: 'user', content: prompt }, { role: 'assistant', content: answer }]);
    const result = await redis.multi()
      .rpush(key, ...messages.map(message => JSON.stringify(message)))
      .ltrim(key, -10, -1)
      .expire(key, HISTORY_TTL_SECONDS)
      .exec();
    if (!result || result.some(([error]) => error)) throw new Error('Conversation update failed.');
  },
};
