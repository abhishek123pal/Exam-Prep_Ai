import { Redis } from 'ioredis';
import 'dotenv/config';

const redisUrl = process.env.REDIS_URL;
export const redis = redisUrl ? new Redis(redisUrl, {
  connectTimeout: 5000,
  commandTimeout: 3000,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  retryStrategy(times) { return Math.min(times * 100, 2000); },
}) : null;

redis?.on('connect', () => console.log('Redis connected.'));
redis?.on('error', () => console.warn('Redis connection unavailable.'));
if (!redisUrl) console.warn('REDIS_URL not set; using bounded single-process history and rate limits.');
