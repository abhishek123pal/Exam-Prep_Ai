import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma';

export const getAllSubjects = async (req: Request, res: Response) => {
  try {
    const { semester, branch } = req.query;
    const number = typeof semester === 'string' && /^\d+$/.test(semester) ? Number(semester) : NaN;
    if (semester !== undefined && (!Number.isInteger(number) || number < 1 || number > 12)) return res.status(400).json({ error: 'Invalid semester.' });
    if (branch !== undefined && (typeof branch !== 'string' || !branch.trim() || branch.length > 40)) return res.status(400).json({ error: 'Invalid branch.' });
    const subjects = await prisma.subject.findMany({
      where: {
        ...(semester !== undefined ? { semester: number } : {}),
        ...(typeof branch === 'string' ? { branch: { equals: branch.trim(), mode: 'insensitive' as const } } : {}),
      },
      select: { id: true, code: true, name: true, semester: true, branch: true },
      orderBy: [{ name: 'asc' }, { code: 'asc' }],
    });
    return res.json(subjects);
  } catch {
    console.warn('Subject list unavailable.');
    return res.status(503).json({ error: 'Could not retrieve subjects.' });
  }
};
