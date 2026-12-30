import express from 'express';
import cors from 'cors';
import aiRoutes from './routes/ai.routes';
import adminRoutes from './routes/admin.routes';
import { prisma } from './lib/prisma';
import { redis } from './config/redis';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  const trustedProxyHops = process.env.TRUST_PROXY_HOPS;
  if (trustedProxyHops) {
    const hopCount = Number(trustedProxyHops);
    if (!Number.isInteger(hopCount) || hopCount < 1) throw new Error('TRUST_PROXY_HOPS must be a positive integer.');
    app.set('trust proxy', hopCount);
  }
  const origins = new Set([
    ...(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3000', 'http://127.0.0.1:3000']),
    ...(process.env.FRONTEND_ORIGIN || '').split(',').map(origin => origin.trim()).filter(Boolean),
  ]);
  app.use(cors({
    origin: (origin, callback) => callback(null, !origin || origins.has(origin)),
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));
  app.use(express.json({ limit: '256kb' }));
  app.use('/api/ai', aiRoutes);
  app.use('/api/admin', adminRoutes);
  app.get('/health', (_req, res) => res.json({ status: 'HEALTHY' }));
  app.get('/ready', async (_req, res) => {
    let timeout: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all([prisma.$queryRaw`SELECT "knowledgeRevision" FROM "Subject" LIMIT 1`, redis ? redis.ping() : Promise.resolve()]),
        new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error('Readiness timeout')), 3000); }),
      ]);
      res.json({ status: 'READY' });
    } catch { res.status(503).json({ status: 'NOT_READY' }); }
    finally { if (timeout) clearTimeout(timeout); }
  });
  app.use((_req, res) => res.status(404).json({ error: 'Route not found.' }));
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    const status = err?.type === 'entity.too.large' ? 413 : err?.type === 'entity.parse.failed' ? 400 : 500;
    if (status === 500) console.warn('Unhandled API exception.');
    res.status(status).json({ success: false, error: status === 413 ? 'Request too large.' : status === 400 ? 'Malformed JSON.' : 'Internal server error.' });
  });
  return app;
}
