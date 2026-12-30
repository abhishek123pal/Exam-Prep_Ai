import { BaseAdapter, type StreamChunk } from './base.adapter';
import type { ChatMessage } from '../../../utils/launch-safety';
import { readSseData } from '../../../utils/sse';

export class GeminiAdapter extends BaseAdapter {
  async stream(prompt: string, history: ChatMessage[], signal: AbortSignal): Promise<AsyncGenerator<StreamChunk, void, unknown>> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Gemini is not configured.');
    const model = process.env.GEMINI_CHAT_MODEL || 'gemini-3.8-flash';
    const contents = [
      ...history.map(message => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: [{ text: message.content }] })),
      { role: 'user', parts: [{ text: prompt }] },
    ];
    const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':streamGenerateContent?alt=sse', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents, generationConfig: { maxOutputTokens: 6144 } }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error('Gemini returned HTTP ' + response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Gemini returned no stream.');
    return this.parseStream(reader);
  }

  private async *parseStream(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<StreamChunk, void, unknown> {
    let stopped = false;
    for await (const data of readSseData(reader)) {
      if (data === '[DONE]') break;
      const frame = JSON.parse(data);
      if (frame.error || frame.promptFeedback?.blockReason) throw new Error('Gemini blocked or failed the request.');
      const candidate = frame.candidates?.[0];
      if (candidate?.finishReason && candidate.finishReason !== 'STOP') throw new Error('Gemini did not finish successfully.');
      if (candidate?.finishReason === 'STOP') stopped = true;
      const parts = candidate?.content?.parts;
      if (Array.isArray(parts)) for (const part of parts) {
        if (!part.thought && typeof part.text === 'string' && part.text) yield { text: part.text, provider: 'GEMINI' };
      }
    }
    if (!stopped) throw new Error('Gemini stream ended without successful finish reason.');
  }
}
