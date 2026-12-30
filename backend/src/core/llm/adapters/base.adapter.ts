import type { ChatMessage } from '../../../utils/launch-safety';

export interface StreamChunk {
  text: string;
  provider: string;
}

export abstract class BaseAdapter {
  abstract stream(prompt: string, history: ChatMessage[], signal: AbortSignal): Promise<AsyncGenerator<StreamChunk, void, unknown>>;
}
