import { GeminiAdapter } from './adapters/gemini.adapter';
import { OpenAICompatibleAdapter } from './adapters/openai-compatible.adapter';
import { BaseAdapter, type StreamChunk } from './adapters/base.adapter';
import type { ChatMessage } from '../../utils/launch-safety';

export class LLMOrchestrator {
  constructor(private readonly providers: BaseAdapter[] = [
    ...(process.env.CEREBRAS_API_KEY ? [new OpenAICompatibleAdapter(
      'https://api.cerebras.ai/v1/chat/completions', process.env.CEREBRAS_API_KEY,
      process.env.CEREBRAS_CHAT_MODEL || 'gpt-oss-120b', 'CEREBRAS',
    )] : []),
    ...(process.env.GEMINI_API_KEY ? [new GeminiAdapter()] : []),
    ...(process.env.GROQ_API_KEY ? [new OpenAICompatibleAdapter(
      'https://api.groq.com/openai/v1/chat/completions', process.env.GROQ_API_KEY,
      process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-20b', 'GROQ',
    )] : []),
  ]) {}

  async *getActiveStream(prompt: string, history: ChatMessage[], signal: AbortSignal): AsyncGenerator<StreamChunk, void, unknown> {
    for (const provider of this.providers) {
      let started = false;
      let generator: AsyncGenerator<StreamChunk, void, unknown> | undefined;
      const attemptSignal = AbortSignal.any([signal, AbortSignal.timeout(45000)]);
      try {
        if (signal.aborted) throw signal.reason;
        generator = await provider.stream(prompt, history, attemptSignal);
        for await (const chunk of generator) {
          if (signal.aborted) throw signal.reason;
          if (!chunk.text) continue;
          started = true;
          yield chunk;
        }
        if (started) return;
        throw new Error('Empty provider stream.');
      } catch (error) {
        // A fallback after text has been emitted would splice two different answers.
        if (signal.aborted || started) throw error;
        console.warn('AI provider failed before output; trying the next configured provider.');
      } finally {
        if (generator) await generator.return(undefined).catch(() => {});
      }
    }
    throw new Error('All configured AI providers failed.');
  }
}
