import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response } from 'express';

// Run in the isolated node:test worker, without touching any configured Redis.
process.env.REDIS_URL = '';
process.env.MAX_CONCURRENT_CHAT = '2';
process.env.CHAT_REQUESTS_PER_MINUTE = '2';

function responseMock(closed = false) {
  const res = Object.assign(new EventEmitter(), {
    destroyed: closed,
    writableEnded: closed,
    statusCode: 200,
    setHeader() {},
    status(code: number) { this.statusCode = code; return this; },
    json() {},
  });
  return res;
}
const req = { ip: '192.0.2.40', socket: {} } as Request;
const asResponse = (res: ReturnType<typeof responseMock>) => res as unknown as Response;

test('already-disconnected requests do not admit streams or leak concurrency slots', async () => {
  const { limitConcurrentChat } = await import('../src/middlewares/rate-limit.middleware');
  for (let i = 0; i < 20; i++) {
    limitConcurrentChat(req, asResponse(responseMock(true)), () => assert.fail('Closed request admitted'));
  }
  const live = responseMock();
  let admitted = false;
  limitConcurrentChat(req, asResponse(live), () => { admitted = true; });
  assert.equal(admitted, true);
  live.emit('close');
});

test('concurrency slots release once on close or finish', async () => {
  const { limitConcurrentChat } = await import('../src/middlewares/rate-limit.middleware');
  const first = responseMock(), second = responseMock();
  let count = 0;
  limitConcurrentChat(req, asResponse(first), () => { count++; });
  limitConcurrentChat(req, asResponse(second), () => { count++; });
  assert.equal(count, 2);
  const busy = responseMock();
  limitConcurrentChat(req, asResponse(busy), () => assert.fail('Exceeded cap'));
  assert.equal(busy.statusCode, 503);
  first.emit('finish'); first.emit('close');
  const third = responseMock();
  limitConcurrentChat(req, asResponse(third), () => { count++; });
  assert.equal(count, 3);
  const stillBusy = responseMock();
  limitConcurrentChat(req, asResponse(stillBusy), () => assert.fail('Slot released twice'));
  assert.equal(stillBusy.statusCode, 503);
  second.emit('close'); third.emit('finish');
});

test('closed requests do not consume the local per-IP rate quota', async () => {
  const { chatRateLimit } = await import('../src/middlewares/rate-limit.middleware');
  for (let i = 0; i < 10; i++) {
    await chatRateLimit(req, asResponse(responseMock(true)), () => assert.fail('Closed request admitted'));
  }
  for (let i = 0; i < 2; i++) {
    let admitted = false;
    await chatRateLimit(req, asResponse(responseMock()), () => { admitted = true; });
    assert.equal(admitted, true);
  }
  const limited = responseMock();
  await chatRateLimit(req, asResponse(limited), () => assert.fail('Exceeded rate limit'));
  assert.equal(limited.statusCode, 429);
});
