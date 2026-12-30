import { BaseAdapter, type StreamChunk } from './base.adapter';
import type { ChatMessage } from '../../../utils/launch-safety';
import { readSseData } from '../../../utils/sse';

export class OpenAICompatibleAdapter extends BaseAdapter {
  constructor(
    private apiUrl: string,
    private apiKey: string,
    private modelName: string,
    private providerName: string,
  ) { super(); }

  async stream(prompt: string, history: ChatMessage[], signal: AbortSignal): Promise<AsyncGenerator<StreamChunk, void, unknown>> {
    if (!this.apiKey) throw new Error('Provider is not configured.');
    const response = await fetch(this.apiUrl, {
      method: 'POST',
      signal,
      headers: { Authorization: 'Bearer ' + this.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.modelName,
        messages: [...history, { role: 'user', content: prompt }],
        stream: true,
        max_completion_tokens: 6144,
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(this.providerName + ' returned HTTP ' + response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Provider returned no stream.');
    return this.parseStream(reader);
  }

  private async *parseStream(reader: ReadableStreamDefaultReader<Uint8Array>): AsyncGenerator<StreamChunk, void, unknown> {
    let stopped = false;
    for await (const data of readSseData(reader)) {
      if (data === '[DONE]') {
        if (!stopped) throw new Error('Missing successful provider finish reason.');
        return;
      }
      const frame = JSON.parse(data);
      if (frame.error) throw new Error('Provider reported a streaming error.');
      const choice = frame.choices?.[0];
      if (choice?.finish_reason && choice.finish_reason !== 'stop') throw new Error('Provider did not finish successfully.');
      if (choice?.finish_reason === 'stop') stopped = true;
      const text = choice?.delta?.content;
      if (typeof text === 'string' && text) yield { text, provider: this.providerName };
    }
    throw new Error('Provider stream ended without [DONE].');
  }
}
