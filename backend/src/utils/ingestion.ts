import { createHash } from 'node:crypto';
import { RequestError } from './launch-safety';

const fail = (message: string): never => { throw new RequestError(400, message); };
const string = (value: unknown, name: string, max: number): string => {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) return fail(name + ' is required (max ' + max + ' characters).');
  return value.trim();
};
const integer = (value: unknown, name: string, min: number, max: number): number => {
  const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value.trim())) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return fail(name + ' must be between ' + min + ' and ' + max + '.');
  return n;
};
export function parseSubjectInput(value: any) {
  return {
    code: string(value?.code, 'Subject code', 32).toUpperCase(),
    name: string(value?.name, 'Subject name', 150),
    semester: integer(value?.semester, 'Semester', 1, 12),
    branch: string(value?.branch, 'Branch', 40).toUpperCase(),
  };
}
export function parseIngestion(value: any, nowYear = new Date().getUTCFullYear()) {
  const subjectId = string(value?.subjectId, 'Subject ID', 100);
  const content = string(value?.content, 'Content', 40000).replace(/\r\n/g, '\n');
  if (content.length < 50) fail('Content must contain at least 50 characters.');
  const metadata = value?.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return fail('Source metadata is required.');
  if (value?.type === 'SYLLABUS') {
    const unit = integer(metadata.unit ?? metadata.unitNumber, 'Unit', 1, 20);
    const title = string(metadata.title, 'Unit title', 200);
    const rawTopics: unknown = metadata.topics ?? content.match(/Topics:\s*([^\n]+)/i)?.[1];
    const topics = Array.isArray(rawTopics) ? rawTopics : typeof rawTopics === 'string' ? rawTopics.split(',') : [];
    if (!topics.length || topics.length > 100 || topics.some(t => typeof t !== 'string' || !t.trim() || t.trim().length > 500)) return fail('Provide 1–100 valid unit topics.');
    const normalized = { unit, title, topics: [...new Set(topics.map(t => (t as string).trim()))] };
    return { subjectId, content, type: 'SYLLABUS' as const, metadata: normalized, ingestHash: hash('SYLLABUS', content, normalized) };
  }
  if (value?.type === 'PYQ') {
    const year = integer(metadata.year, 'Paper year', 1990, nowYear);
    const examType = string(metadata.examType, 'Exam type', 80);
    const fileUrl = metadata.fileUrl == null || metadata.fileUrl === '' ? '' : string(metadata.fileUrl, 'Source URL', 2048);
    if (fileUrl) {
      try { if (!['http:', 'https:'].includes(new URL(fileUrl).protocol)) fail('Source URL must be HTTP or HTTPS.'); }
      catch { return fail('Source URL must be HTTP or HTTPS.'); }
    }
    const normalized = { year, examType, fileUrl };
    return { subjectId, content, type: 'PYQ' as const, metadata: normalized, ingestHash: hash('PYQ', content, normalized) };
  }
  return fail('Unsupported source type.');
}
function hash(type: string, content: string, metadata: object) {
  return createHash('sha256').update(JSON.stringify([type, content, metadata])).digest('hex');
}
