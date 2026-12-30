import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseChatInput, scrubPersonalText, cacheScope, conversationKey, LocalHistoryStore, boundedHistory, parseSamplePaper, renderSamplePaper } from '../src/utils/launch-safety';
import { parseIngestion, parseSubjectInput } from '../src/utils/ingestion';
import { splitTextIntoChunks } from '../src/utils/textSplitter';
import { readSseData } from '../src/utils/sse';
import { LLMOrchestrator } from '../src/core/llm/llm.factory';
import { BaseAdapter, type StreamChunk } from '../src/core/llm/adapters/base.adapter';
import { OpenAICompatibleAdapter } from '../src/core/llm/adapters/openai-compatible.adapter';

const sessionId = '11111111-1111-4111-8111-111111111111';
const session2 = '22222222-2222-4222-8222-222222222222';
const input = parseChatInput({ subjectId: 'subject-a', sessionId, prompt: 'TCP congestion control' });
test('rejects invalid requests and ignores client vectors', () => {
  for (const bad of [null, { ...input, sessionId: 'shared' }, { ...input, type: 'unsupported' }, { ...input, prompt: 'a'.repeat(3001) }, { ...input, subjectId: '' }, { ...input, prompt: [] }]) assert.throws(() => parseChatInput(bad));
  assert.deepEqual(parseChatInput({ ...input, embedding: [1], history: 'malicious' }), input);
});
test('preserves technical examples and redacts common labeled personal data', () => {
  assert.equal(scrubPersonalText('10.0.0.1 1010101010 0x1234'), '10.0.0.1 1010101010 0x1234');
  assert.equal(scrubPersonalText('a@example.com phone: +91 9876543210'), '[REDACTED_EMAIL] [REDACTED_PHONE]');
});
test('cache is scoped to subject, session, revision, mode and history', () => {
  const base = cacheScope(input, 0, []);
  for (const alternate of [
    cacheScope({ ...input, sessionId: session2 }, 0, []),
    cacheScope({ ...input, subjectId: 'subject-b' }, 0, []),
    cacheScope({ ...input, type: 'revision_notes' }, 0, []),
    cacheScope(input, 1, []),
    cacheScope(input, 0, [{ role: 'user', content: 'earlier' }]),
  ]) assert.notEqual(base, alternate);
});
test('local memory separates subjects and sessions, bounds size and expires', () => {
  const store = new LocalHistoryStore(2, 100);
  const a = conversationKey(sessionId, 'a'), b = conversationKey(sessionId, 'b'), c = conversationKey(session2, 'a');
  store.addTurn(a, 'question', 'answer', 0);
  assert.equal(store.get(a, 20).length, 2);
  assert.deepEqual(store.get(b, 20), []);
  assert.deepEqual(store.get(c, 20), []);
  store.addTurn(b, 'other', 'answer', 20);
  store.addTurn(c, 'third', 'answer', 30);
  assert.deepEqual(store.get(a, 31), []);
  assert.deepEqual(store.get(b, 120), []);
  assert.ok(boundedHistory(Array.from({ length: 12 }, () => ({ role: 'assistant' as const, content: 'x'.repeat(5000) }))).reduce((n, m) => n + m.content.length, 0) <= 8000);
});
const paper = { sectionA: Array.from({length:7},(_,i)=>'Short question ' + i), sectionB: Array.from({length:5},(_,i)=>'Long question ' + i), sectionC: Array.from({length:5},(_,i)=>({unit:i+1,a:'Explain concept ' + i,b:'Compare concepts ' + i})) };
test('renders exactly 14 + 21 + 35 attempted marks and labels paper unofficial', () => {
  const result = renderSamplePaper(parseSamplePaper(JSON.stringify(paper)), 'Algorithms');
  assert.match(result, /Maximum attempted marks: 70/);
  for (const marks of [14,21,35]) assert.match(result, new RegExp(marks + ' marks'));
  assert.match(result, /not an official/);
});
test('rejects duplicates, missing sections and incorrect units', () => {
  for (const bad of [ { ...paper, sectionA: ['too few'] }, { ...paper, sectionB: Array(5).fill('Repeated question') }, { ...paper, sectionC: paper.sectionC.map(x=>({...x,unit:1})) }]) assert.throws(() => parseSamplePaper(JSON.stringify(bad)));
});
const raw = { subjectId: 'abc', type: 'SYLLABUS', content: 'Unit 1: Introduction to cryptographic techniques. Topics: Encryption, Decryption', metadata: { unit: '1', title: 'Cryptography', topics: ['Encryption', 'Decryption'] } };
test('normalizes source data and creates deterministic ingestion hashes', () => {
  const first = parseIngestion(raw);
  assert.equal(first.type, 'SYLLABUS');
  if (first.type !== 'SYLLABUS') throw new Error('Expected syllabus import');
  assert.equal(first.metadata.unit, 1);
  assert.equal(first.ingestHash, parseIngestion({...raw, metadata: {...raw.metadata, unit: 1}}).ingestHash);
  assert.notEqual(first.ingestHash, parseIngestion({...raw, content: raw.content + ' Additional note.'}).ingestHash);
});
test('rejects malformed ingestion metadata and future paper years', () => {
  assert.throws(() => parseIngestion({...raw, metadata: {...raw.metadata, unit: 0}}));
  assert.throws(() => parseIngestion({...raw, metadata: {...raw.metadata, topics: []}}));
  const pyq = {...raw, type: 'PYQ', metadata:{year:'2025',examType:'Regular',fileUrl:'https://example.com/paper'}};
  const parsed = parseIngestion(pyq, 2026);
  if (parsed.type !== 'PYQ') throw new Error('Expected PYQ import');
  assert.equal(parsed.metadata.year, 2025);
  assert.throws(() => parseIngestion({...pyq, metadata:{...pyq.metadata,year:2027}},2026));
  assert.throws(() => parseIngestion({...pyq, metadata:{...pyq.metadata,fileUrl:'javascript:alert(1)'}},2026));
  assert.throws(() => parseSubjectInput({code:'X',name:'Name',semester:true,branch:'IT'}));
});
test('chunker enforces max size for long words', () => {
  assert.deepEqual(splitTextIntoChunks('  '), []);
  assert.equal(splitTextIntoChunks('x'.repeat(1700),800).join('').length,1700);
  assert.ok(splitTextIntoChunks('x'.repeat(1700),800).every(s=>s.length<=800));
});
function readerFor(text: string, split = 1) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({ start(controller) { for(let i=0;i<bytes.length;i+=split) controller.enqueue(bytes.slice(i,i+split)); controller.close(); } }).getReader();
}
async function collect<T>(generator: AsyncIterable<T>) { const out: T[] = []; for await (const item of generator) out.push(item); return out; }
test('SSE handles comments, CRLF, split UTF-8 and multiline events', async () => {
  assert.deepEqual(await collect(readSseData(readerFor(': heartbeat\r\ndata: नमस्ते\r\ndata: world\r\n\r\ndata: [DONE]\n\n'))), ['नमस्ते\nworld', '[DONE]']);
});
test('SSE rejects truncated event', async () => {
  await assert.rejects(collect(readSseData(readerFor('data: partial\n'))),/Truncated/);
});
class MockProvider extends BaseAdapter {
  constructor(private doFail: boolean, private text: string) { super(); }
  async stream(): Promise<AsyncGenerator<StreamChunk,void,unknown>> {
    const { doFail, text } = this;
    return (async function*() { if(text) yield {text,provider:'MOCK'}; if(doFail) throw new Error('provider failed'); })();
  }
}
test('fallback works only before emitting content', async () => {
  const success = new LLMOrchestrator([new MockProvider(true,''), new MockProvider(false,'complete')]);
  assert.deepEqual(await collect(success.getActiveStream('request',[],new AbortController().signal)),[{text:'complete',provider:'MOCK'}]);
  const fail = new LLMOrchestrator([new MockProvider(true,'partial'), new MockProvider(false,'wrong answer')]);
  const stream = fail.getActiveStream('request',[],new AbortController().signal);
  const first = await stream.next();
  assert.equal(first.done, false);
  if (first.done) throw new Error('Expected a partial chunk');
  assert.equal(first.value.text, 'partial');
  await assert.rejects(stream.next(),/provider failed/);
});
test('OpenAI-compatible upstream requires successful finish and DONE', async () => {
  const original = globalThis.fetch;
  const adapter = new OpenAICompatibleAdapter('https://example.invalid','test','model','TEST');
  const signal = new AbortController().signal;
  const frame = 'data: {"choices":[{"delta":{"content":"hello"}}]}\n\n';
  try {
    globalThis.fetch = async () => new Response(frame + 'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    assert.deepEqual(await collect(await adapter.stream('q',[],signal)),[{text:'hello',provider:'TEST'}]);
    globalThis.fetch = async () => new Response(frame);
    await assert.rejects(collect(await adapter.stream('q',[],signal)),/without/);
  } finally { globalThis.fetch = original; }
});

test('Gemini SSE hides reasoning parts and requires STOP', async () => {
  const { GeminiAdapter } = await import('../src/core/llm/adapters/gemini.adapter');
  const original = globalThis.fetch;
  const priorKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'mock-key';
  const adapter = new GeminiAdapter();
  const signal = new AbortController().signal;
  try {
    globalThis.fetch = async () => new Response('data: {"candidates":[{"content":{"parts":[{"thought":true,"text":"private"},{"text":"answer"}]},"finishReason":"STOP"}]}\n\n');
    assert.deepEqual(await collect(await adapter.stream('question', [], signal)), [{ text: 'answer', provider: 'GEMINI' }]);
    globalThis.fetch = async () => new Response('data: {"candidates":[{"content":{"parts":[{"text":"partial"}]}}]}\n\n');
    await assert.rejects(collect(await adapter.stream('question', [], signal)), /without successful finish/);
  } finally {
    globalThis.fetch = original;
    if (priorKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = priorKey;
  }
});

test('embedding validates dimensions and magnitude before writing pgvector', async () => {
  const { getEmbedding, toPgVector } = await import('../src/services/embedding.service');
  const original = globalThis.fetch;
  const priorKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'mock-key';
  try {
    globalThis.fetch = async () => Response.json({ embedding: { values: Array(768).fill(2) } });
    const vector = await getEmbedding('document', 'RETRIEVAL_DOCUMENT');
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-10);
    assert.equal(toPgVector(vector).slice(1, -1).split(',').length, 768);
    globalThis.fetch = async () => Response.json({ embedding: { values: [1, 2] } });
    await assert.rejects(getEmbedding('query'), /768/);
    globalThis.fetch = async () => Response.json({ embedding: { values: Array(768).fill(0) } });
    await assert.rejects(getEmbedding('query'), /magnitude/);
    assert.throws(() => toPgVector([1, 2]));
  } finally {
    globalThis.fetch = original;
    if (priorKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = priorKey;
  }
});
