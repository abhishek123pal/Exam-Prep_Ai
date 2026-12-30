import type { Request, Response, NextFunction } from 'express';
import { createHash } from 'node:crypto';
import { redis } from '../config/redis';

const WINDOW_MS = 60000;
const configuredLimit = (name: string, fallback: number, maximum: number) => {
  const value = Number(process.env[name]);
  return Number.isSafeInteger(value) && value >= 1 && value <= maximum ? value : fallback;
};
const MAX_REQUESTS = configuredLimit('CHAT_REQUESTS_PER_MINUTE', 30, 500);
const MAX_CONCURRENT = configuredLimit('MAX_CONCURRENT_CHAT', 10, 100);
const MAX_LOCAL_KEYS = 10000;
const buckets = new Map<string, { count: number; resetAt: number }>();
let inFlight = 0;

export const chatRateLimit = async (req: Request, res: Response, next: NextFunction) => {
  if (res.destroyed || res.writableEnded) return;
  const key = 'examprep:ratelimit:v2:' + createHash('sha256').update(req.ip || req.socket.remoteAddress || 'unknown').digest('hex');
  const now = Date.now();
  let count: number, ttlMs: number;
  try {
    if (redis) {
      const result = await redis.eval(`
        local count = redis.call('INCR', KEYS[1])
        if count == 1 or redis.call('PTTL', KEYS[1]) < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
        return {count, redis.call('PTTL', KEYS[1])}
      `, 1, key, WINDOW_MS) as [number, number];
      [count, ttlMs] = result;
    } else {
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        if (!bucket && buckets.size >= MAX_LOCAL_KEYS) {
          for (const [k, current] of buckets) if (current.resetAt <= now) buckets.delete(k);
          if (buckets.size >= MAX_LOCAL_KEYS) return res.status(503).json({ error: 'Server busy. Please try again.' });
        }
        bucket = { count: 0, resetAt: now + WINDOW_MS };
        buckets.set(key, bucket);
      }
      count = ++bucket.count;
      ttlMs = bucket.resetAt - now;
    }
  } catch {
    // Avoid unbounded provider spend if a configured shared rate limiter is down.
    if (res.destroyed || res.writableEnded) return;
    return res.status(503).json({ error: 'Chat temporarily unavailable. Please retry shortly.' });
  }
  // The client may have disconnected during the asynchronous Redis operation.
  if (res.destroyed || res.writableEnded) return;
  if (count > MAX_REQUESTS) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(ttlMs / 1000))));
    return res.status(429).json({ error: 'Too many chat requests. Please try again shortly.' });
  }
  next();
};

export const limitConcurrentChat = (_req: Request, res: Response, next: NextFunction) => {
  // A close event that already fired cannot release a newly acquired slot.
  if (res.destroyed || res.writableEnded) return;
  if (inFlight >= MAX_CONCURRENT) {
    res.setHeader('Retry-After', '10');
    return res.status(503).json({ error: 'AI is busy. Please retry in a few seconds.' });
  }
  inFlight++;
  let released = false;
  const release = () => {
    if (!released) { released = true; inFlight--; }
  };
  res.once('close', release);
  res.once('finish', release);
  next();
};

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}, WINDOW_MS).unref();
