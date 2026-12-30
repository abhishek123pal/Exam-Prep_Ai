import type { Request, Response } from 'express';
import { once } from 'node:events';
import { LLMOrchestrator } from '../core/llm/llm.factory';
import { generateStudyMaterial, generateSamplePaper } from '../services/ai.services';
import { memoryService } from '../services/memory.services';
import { getCachedAnswer, saveCachedAnswer } from '../services/cache.service';
import { getEmbedding, toPgVector } from '../services/embedding.service';
import { parseChatInput, scrubPersonalText, parseSamplePaper, renderSamplePaper, RequestError, MAX_RESPONSE_CHARS } from '../utils/launch-safety';
import type { ChatMessage } from '../utils/launch-safety';
import prisma from '../config/db';

const orchestrator = new LLMOrchestrator();

export const handleStreamingChat = async (req: Request, res: Response) => {
  if (res.destroyed || res.writableEnded) return;
  const disconnect = new AbortController();
  const duration = AbortSignal.timeout(100000);
  const signal = AbortSignal.any([disconnect.signal, duration]);
  const onClose = () => {
    if (!res.writableFinished) disconnect.abort();
  };
  res.on('close', onClose);
  let heartbeat: NodeJS.Timeout | undefined;
  const writable = () => !res.destroyed && !res.writableEnded && !disconnect.signal.aborted;
  const writeEvent = async (data: string) => {
    if (!writable()) throw new Error('Client disconnected.');
    signal.throwIfAborted();
    if (!res.write(data)) await once(res, 'drain', { signal });
  };
  const send = (value: object) => writeEvent('data: ' + JSON.stringify(value) + '\n\n');
  const complete = async () => {
    await writeEvent('data: [DONE]\n\n');
    res.end();
  };

  try {
    const input = parseChatInput(req.body);
    input.prompt = scrubPersonalText(input.prompt);
    const subject = await prisma.subject.findUnique({
      where: { id: input.subjectId },
      select: { id: true, code: true, name: true, branch: true, knowledgeRevision: true },
    });
    if (!subject) throw new RequestError(404, 'Subject not found.');
    signal.throwIfAborted();

    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
      'Connection': 'keep-alive',
    });
    res.flushHeaders();
    heartbeat = setInterval(() => {
      if (writable() && !res.writableNeedDrain) res.write(': heartbeat\n\n');
    }, 15000);
    heartbeat.unref();

    // Paper generation is stateless; chat history from another subject must never leak into it.
    let history: ChatMessage[] = [];
    let memoryAvailable = true;
    if (input.type !== 'sample_paper') {
      try { history = await memoryService.getHistory(input.sessionId, input.subjectId); }
      catch { memoryAvailable = false; console.warn('Conversation history unavailable; continuing without history or response cache.'); }
    }
    const persistTurn = async (answer: string) => {
      if (input.type !== 'sample_paper' && writable() && !signal.aborted) {
        try { await memoryService.addTurn(input.sessionId, input.subjectId, input.prompt, answer); }
        catch { console.warn('Conversation update unavailable.'); }
      }
    };
    let cached: string | null = null;
    if (memoryAvailable && input.type !== 'sample_paper') {
      try { cached = await getCachedAnswer(input, subject.knowledgeRevision, history); }
      catch { console.warn('Response cache unavailable; continuing.'); }
    }
    if (cached && cached.length <= MAX_RESPONSE_CHARS) {
      await send({ text: cached, provider: 'CACHE_HIT' });
      await persistTurn(cached);
      await complete();
      return;
    }

    let vector: string | null = null;
    if (input.type !== 'sample_paper') {
      // A limited history suffix assists follow-up retrieval without trusting client-provided vectors.
      const previous = history.filter(message => message.role === 'user').slice(-1)[0]?.content;
      const retrievalQuery = previous ? (previous + '\nFollow-up: ' + input.prompt).slice(-4000) : input.prompt;
      try { vector = toPgVector(await getEmbedding(retrievalQuery, 'RETRIEVAL_QUERY', signal)); }
      catch (error) {
        if (signal.aborted) throw error;
        console.warn('Embedding unavailable; using lexical retrieval.');
      }
    }

    const prompt = input.type === 'sample_paper'
      ? await generateSamplePaper(subject)
      : await generateStudyMaterial(subject, input.prompt, input.type, vector);
    let output = '';
    let provider = '';
    for await (const chunk of orchestrator.getActiveStream(prompt, history, signal)) {
      if (signal.aborted) throw signal.reason;
      if (output.length + chunk.text.length > MAX_RESPONSE_CHARS) throw new Error('Response exceeded launch limit.');
      provider = chunk.provider;
      output += chunk.text;
      // Buffer a generated paper until its structure has been validated.
      if (input.type !== 'sample_paper') await send(chunk);
    }
    if (!output.trim() || signal.aborted) throw new Error('Incomplete response.');
    if (input.type === 'sample_paper') {
      const paper = parseSamplePaper(output);
      output = renderSamplePaper(paper, subject.name);
      await send({ text: output, provider });
    } else {
      await persistTurn(output);
      if (memoryAvailable && vector && !signal.aborted && writable()) {
        // The scope contains the revision observed before retrieval, so later ingestion bypasses it.
        try { await saveCachedAnswer(input, subject.knowledgeRevision, history, vector, output); }
        catch { console.warn('Response cache write unavailable.'); }
      }
    }
    await complete();
  } catch (error) {
    if (!writable()) return;
    const publicMessage = error instanceof RequestError ? error.message
      : duration.aborted ? 'The request timed out. Please try again.'
      : 'The AI response could not be completed. Please try again.';
    if (!res.headersSent) {
      res.status(error instanceof RequestError ? error.status : 503).json({ error: publicMessage });
    } else {
      // Always notify the client, even after text has already streamed. Never send [DONE] on failure.
      res.write('data: ' + JSON.stringify({ error: publicMessage, incomplete: true }) + '\n\n');
      res.end();
    }
    console.warn('Chat request ended without a complete answer.');
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    res.off('close', onClose);
  }
};
