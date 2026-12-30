import { createHash } from 'node:crypto';

export const CHAT_MODES = ['chat', 'pyq_analysis', 'prediction', 'revision_notes', 'sample_paper', 'mock_exam'] as const;
export type ChatMode = typeof CHAT_MODES[number];
export type ChatMessage = { role: 'user' | 'assistant'; content: string };
export type ChatInput = { subjectId: string; sessionId: string; type: ChatMode; prompt: string };

export const MAX_PROMPT_CHARS = 3000;
export const MAX_RESPONSE_CHARS = 32000;
export const MAX_HISTORY_CHARS = 8000;
export const MAX_HISTORY_MESSAGES = 10;
export const HISTORY_TTL_SECONDS = 86400;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function parseChatInput(body: unknown): ChatInput {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Provide a JSON request object.');
  const { subjectId, sessionId, type = 'chat', prompt } = body as Record<string, unknown>;
  if (typeof subjectId !== 'string' || !subjectId.trim() || subjectId.trim().length > 128) {
    throw new RequestError(400, 'A valid subjectId is required.');
  }
  if (typeof sessionId !== 'string' || !UUID_V4.test(sessionId.trim())) {
    throw new RequestError(400, 'sessionId must be a random UUID v4 generated for this conversation.');
  }
  if (typeof type !== 'string' || !(CHAT_MODES as readonly string[]).includes(type)) {
    throw new RequestError(400, 'Unsupported chat request type.');
  }
  if (prompt !== undefined && typeof prompt !== 'string') throw new RequestError(400, 'prompt must be text.');
  const cleanPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (cleanPrompt.length > MAX_PROMPT_CHARS) throw new RequestError(400, 'Maximum prompt length is 3000 characters.');
  if (!cleanPrompt && type !== 'sample_paper') throw new RequestError(400, 'A prompt is required.');
  return { subjectId: subjectId.trim(), sessionId: sessionId.trim().toLowerCase(), type: type as ChatMode, prompt: cleanPrompt };
}

export function scrubPersonalText(text: string): string {
  // Preserve bare IPs, hex/binary values and other numerical examples used in IT exams.
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/\b(?:phone|mobile|telephone|contact)(?:\s+(?:number|no\.?))?\s*[:=]\s*(?:\+?\d[\d\s().-]{7,17}\d)/gi, '[REDACTED_PHONE]');
}

export function clipText(text: string, limit: number): string {
  if (limit <= 0) return '';
  return text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)) + '…';
}

export function boundedHistory(messages: readonly ChatMessage[]): ChatMessage[] {
  // Keep whole recent turns where possible; never cut off a user/assistant pair between requests.
  let recent = messages.slice(-MAX_HISTORY_MESSAGES).map(message => ({
    role: message.role,
    content: clipText(message.content, message.role === 'user' ? MAX_PROMPT_CHARS : 5000),
  }));
  while (recent.reduce((n, message) => n + message.content.length, 0) > MAX_HISTORY_CHARS) recent = recent.slice(2);
  return recent;
}

export function isChatMessage(value: unknown): value is ChatMessage {
  if (value === null || typeof value !== 'object') return false;
  const message = value as Record<string, unknown>;
  return (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string';
}

export function conversationKey(sessionId: string, subjectId: string): string {
  return 'chat:v2:' + createHash('sha256').update(JSON.stringify([sessionId, subjectId])).digest('hex');
}

export function cacheScope(input: ChatInput, revision: number, history: readonly ChatMessage[]): string {
  // Exact replay only within an anonymous conversation and the same curriculum revision.
  // Legacy shared semantic answers are never read by this namespace.
  return 'v2:' + createHash('sha256').update(JSON.stringify([
    input.sessionId, input.subjectId, input.type, revision, boundedHistory(history), 'launch-prompt-v2',
  ])).digest('hex');
}

export class LocalHistoryStore {
  private readonly values = new Map<string, { messages: ChatMessage[]; expires: number }>();
  constructor(private readonly capacity = 1000, private readonly ttlMs = HISTORY_TTL_SECONDS * 1000) {}
  get(key: string, now = Date.now()): ChatMessage[] {
    const item = this.values.get(key);
    if (!item || item.expires <= now) {
      this.values.delete(key);
      return [];
    }
    return item.messages.map(message => ({ ...message }));
  }
  addTurn(key: string, prompt: string, answer: string, now = Date.now()): void {
    const messages = boundedHistory([...this.get(key, now), { role: 'user', content: prompt }, { role: 'assistant', content: answer }]);
    this.values.delete(key);
    while (this.values.size >= this.capacity) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
    this.values.set(key, { messages, expires: now + this.ttlMs });
  }
  clear(key: string) { this.values.delete(key); }
  prune(now = Date.now()) {
    for (const [key, item] of this.values) if (item.expires <= now) this.values.delete(key);
  }
}

export type SamplePaper = { sectionA: string[]; sectionB: string[]; sectionC: { unit: number; a: string; b: string }[] };
export function parseSamplePaper(raw: string): SamplePaper {
  const trimmed = raw.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1');
  const value: unknown = JSON.parse(trimmed);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sample paper object.');
  const { sectionA, sectionB, sectionC } = value as Record<string, unknown>;
  const usableQuestion = (q: unknown): q is string => typeof q === 'string' && q.trim().length >= 5 && q.length <= 1000;
  if (!Array.isArray(sectionA) || sectionA.length !== 7 || !sectionA.every(usableQuestion) ||
      !Array.isArray(sectionB) || sectionB.length !== 5 || !sectionB.every(usableQuestion) ||
      !Array.isArray(sectionC) || sectionC.length !== 5) throw new Error('Sample paper does not conform to the 70-mark structure.');
  const alternatives: SamplePaper['sectionC'] = sectionC.map((entry, i) => {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid Section C entry.');
    const row = entry as Record<string, unknown>;
    if (row.unit !== i + 1 || !usableQuestion(row.a) || !usableQuestion(row.b)) throw new Error('Section C must cover units 1–5 with two alternatives each.');
    return { unit: i + 1, a: row.a.trim(), b: row.b.trim() };
  });
  const all = [...sectionA, ...sectionB, ...alternatives.flatMap(row => [row.a, row.b])].map(q => q.trim().toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''));
  if (new Set(all).size !== all.length) throw new Error('Duplicate sample-paper questions.');
  return { sectionA: sectionA.map(q => q.trim()), sectionB: sectionB.map(q => q.trim()), sectionC: alternatives };
}

export function renderSamplePaper(paper: SamplePaper, subjectName: string): string {
  const letters = 'abcdefg';
  return [
    '# Practice Question Paper — ' + subjectName.replace(/[\r\n]/g, ' '),
    '**Maximum attempted marks: 70.** This is an AI-generated practice paper, not an official or predicted upcoming examination.',
    '## Section A — 14 marks\nAttempt all seven (2 marks each).',
    ...paper.sectionA.map((q, i) => 'Q1(' + letters[i] + ') ' + q),
    '## Section B — 21 marks\nAttempt any three of five (7 marks each).',
    ...paper.sectionB.map((q, i) => 'Q2(' + letters[i] + ') ' + q),
    '## Section C — 35 marks\nAttempt one alternative per question (7 marks each).',
    ...paper.sectionC.map((row, i) => '**Q' + (i + 3) + ' — Unit ' + row.unit + '**\n\n(a) ' + row.a + '\n\n**OR**\n\n(b) ' + row.b),
  ].join('\n\n');
}
