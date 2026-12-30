import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { splitTextIntoChunks } from '../utils/textSplitter';
import { getEmbedding, toPgVector } from '../services/embedding.service';
import { parseIngestion, parseSubjectInput } from '../utils/ingestion';
import { RequestError } from '../utils/launch-safety';

export const ingestKnowledge = async (req: Request, res: Response) => {
  const disconnected = new AbortController();
  const onClose = () => { if (!res.writableFinished) disconnected.abort(); };
  res.on('close', onClose);
  const signal = AbortSignal.any([disconnected.signal, AbortSignal.timeout(120000)]);
  try {
    const input = parseIngestion(req.body);
    const { subjectId, type, content, metadata, ingestHash } = input;
    const duplicateQuery = Prisma.sql`SELECT 1 FROM "KnowledgeChunk" WHERE "subjectId" = ${subjectId} AND "metadata"->>'ingestHash' = ${ingestHash} LIMIT 1`;
    const subject = await prisma.subject.findUnique({ where: { id: subjectId }, select: { id: true } });
    if (!subject) throw new RequestError(404, 'Subject not found.');
    if ((await prisma.$queryRaw<unknown[]>(duplicateQuery)).length) return res.json({ success: true, duplicate: true, message: 'Document already imported.' });
    const chunks = splitTextIntoChunks(content, 800);
    const vectors: string[] = [];
    for (const chunk of chunks) {
      signal.throwIfAborted();
      vectors.push(toPgVector(await getEmbedding(chunk, 'RETRIEVAL_DOCUMENT', signal)));
    }
    signal.throwIfAborted();
    const metadataJson = JSON.stringify({ ...metadata, ingestHash });
    const inserted = await prisma.$transaction(async tx => {
      // Serialize imports for this subject so concurrent identical requests cannot insert twice.
      const locked = await tx.$queryRaw<unknown[]>`SELECT id FROM "Subject" WHERE id = ${subjectId} FOR UPDATE`;
      if (!locked.length) throw new RequestError(404, 'Subject not found.');
      if ((await tx.$queryRaw<unknown[]>(duplicateQuery)).length) return false;
      signal.throwIfAborted();
      if (input.type === 'SYLLABUS') {
        const { unit, title, topics } = input.metadata;
        const existing = await tx.syllabus.findFirst({ where: { subjectId, unitNumber: unit }, orderBy: { createdAt: 'asc' } });
        if (existing) await tx.syllabus.update({ where: { id: existing.id }, data: { title, topics: [...new Set([...existing.topics, ...topics])] } });
        else await tx.syllabus.create({ data: { subjectId, unitNumber: unit, title, topics } });
      } else {
        const { year, examType, fileUrl } = input.metadata;
        const existing = await tx.pYQ.findFirst({ where: { subjectId, year, examType, content } });
        if (!existing) await tx.pYQ.create({ data: { subjectId, year, examType, fileUrl, content } });
      }
      const rows = chunks.map((chunk, index) => Prisma.sql`(gen_random_uuid()::text, ${subjectId}, ${type}, ${metadataJson}::jsonb, ${chunk}, ${vectors[index]}::vector, NOW())`);
      await tx.$executeRaw(Prisma.sql`INSERT INTO "KnowledgeChunk" ("id", "subjectId", "sourceType", "metadata", "content", "embedding", "createdAt") VALUES ${Prisma.join(rows)}`);
      await tx.subject.update({ where: { id: subjectId }, data: { knowledgeRevision: { increment: 1 } } });
      return true;
    }, { timeout: 15000, maxWait: 5000 });
    if (!res.destroyed) return res.json({ success: true, duplicate: !inserted, message: inserted ? 'Imported ' + chunks.length + ' chunks and source records.' : 'Document already imported.' });
  } catch (error) {
    if (res.destroyed) return;
    if (error instanceof RequestError) return res.status(error.status).json({ success: false, error: error.message });
    console.warn('Knowledge import failed.');
    return res.status(503).json({ success: false, error: 'Import could not complete. Retry the same document safely.' });
  } finally { res.off('close', onClose); }
};
export const addSubject = async (req: Request, res: Response) => {
  try {
    const data = parseSubjectInput(req.body);
    const existing = await prisma.subject.findFirst({ where: { code: { equals: data.code, mode: 'insensitive' } } });
    if (existing) return res.status(409).json({ success: false, error: 'Subject code already exists.' });
    const newSubject = await prisma.subject.create({ data });
    return res.status(201).json({ success: true, data: newSubject });
  } catch (error) {
    if (error instanceof RequestError) return res.status(error.status).json({ success: false, error: error.message });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return res.status(409).json({ success: false, error: 'Subject code already exists.' });
    console.warn('Subject creation failed.');
    return res.status(500).json({ success: false, error: 'Failed to create subject.' });
  }
};
